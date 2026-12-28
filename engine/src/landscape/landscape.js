import {patchUV} from './patch-uv.js'
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,attribute,uniform,vec4,uniformArray,int,vec2,vec3,float,ivec2,floor,min,max,clamp,mix,smoothstep,sqrt,normalize,length,dot,log2,textureLoad,texture,sampler,varying,transformNormalToView,positionWorld} from "../../node_modules/three/build/three.tsl.js"
import {spanCells} from './patch-heights.js'
import {PLACE_MADE,PLACE_COOKED,openPyramid,selectPatches,splitDistances,morphBand,frustumPlanes,PATCH_FLOATS} from './pyramid.js'
import {heightIndex,heightLookup} from './height-lookup.js'
import {tileStream} from './stream.js'
import {tileNews} from './tile-news.js'
import {terrainMapsFrom} from './terrain-maps.js'
import {answersOf} from '../kept-answers.js'
import {groundParams,groundSurface} from './ground.js'
import {sedimentAtlas} from './sediment.js'
import {groundCover} from './cover.js'
import {barrenCover} from './cover-barren.js'
import {emptyHabitat,patchIndices,patchViews} from './patch-views.js'
import {patchLight} from './patch-light.js'
import {streamedDepth} from '../render/merged-draw.js'
import {detailRadius} from '../render/detail.js'
import {compiling} from '../render/three-adapter.js'
import {staticPlacement} from '../render/static-placement.js'
import {castsWhole} from '../render/bare-shadows.js'

// Prepare the regional maps alongside scene assets. The workers hand
// over the final elevation and optional rockfall buffers, then exit.
export function prepareTerrainMaps(recipe,options,{threads=Math.max(1,Math.min(6,(globalThis.navigator?.hardwareConcurrency??4)-2))}={}){
  return terrainMapsFrom(recipe,options,{threads,spawn:()=>new Worker(new URL('./terrain-maps-worker.js',import.meta.url),{type:'module'})})
}

// One BC7 block of flat grey green, for a tile that has no colour page.
const GREY_BLOCK=[192,86,11,6,67,161,254,127,0,0,0,0,0,0,0,0]
// Of so many new tiles news() knows where they are.
const A_LOT=1024

// A streamed landscape: tens of kilometres of height data drawn from a
// pyramid of tiles (cooked by tools/engine/cook-land.js), with the
// detail where the eye is.
//
// One grid of cells x cells quads is drawn once per patch (pyramid.js).
// Height tiles live in one atlas texture; the vertex stage reads its
// two tiles there, bilinearly, and morphs between them, and the pixel
// stage reads the normal of every node from the same texels, so the
// lighting has the detail of the data even where the triangles are
// several nodes wide. Tiles arrive over the network as the eye moves.
//
//   const land=await landscape(renderer,'/land/land.json',{colour})
//   scene.add(land.object)
//   each frame: land.update(camera,viewportHeightInPixels)
//
// Options. The resolution dials (src/scene/tiers.js has a set per
// device tier; `quality` changes them while running): pixels (the size
// of a grid cell on screen), finest (no cell or height sample smaller
// than this many metres), coarsen (levels by which the height data is
// coarser than four samples a cell), bands ([[distance, cell], ...]:
// beyond a distance, no cell smaller than a size). Fixed at creation:
// slots (resident tiles, the memory dial: 0.26 MB each), cells (quads
// along a patch), curve (1 / (2 * planet radius) to drop the
// ground with distance, 0 for flat), colour ({position, normal} in
// world space, albedo: the ground's colour, far: the colour pages' node
// or null} => colour node),
// source (optional generator field with hire() for the corresponding tile worker,
// cache:false for unrecordable callbacks). No change to built-in recipes by default.
// shade (optional function of {position, vertexPosition, eye, normal, habitat, sediment, snowDust, albedo}, returns
// material node overrides. Habitat channels are forest, rock, snow, shore),
// heightRadius (metres around the viewer where groundHeight can
// sample the selected height tiles from another shader, 0 disables),
// pages (false: do not load the landscape's colour pages), workers, keep (hold the resident tiles
// on the CPU as well, for heightAt), ground (a material set from
// ground.js: the ground up close is drawn from it where the landscape
// has control pages).
// detail, a dial like the others: {range (metres from the eye inside
// which the materials are drawn; 0 for none), tint (how much the far
// colour tints them), depth (how soft two materials meet, 0..1), bend
// (strength of their normals), wide ([from, to, times]: between two
// distances a material grows to so many times its size, so that its
// repeats do not show from afar)}.
// tileRefill: allow one extra batch in play. true starts each job
// as a worker finishes. 'queued' sends it to the worker in advance.
// tileOrder: 'coarse' for broad coverage, 'angular' to favour large
// apparent source steps in perspective views after startup.
// tilePrefetch: maximum unused predictions in otherwise free slots.
// Tilting towards the horizon may use up to one third of an idle batch.
// tileLead: prioritise already requested tiles under the eye and up
// to this many steps ahead while playing. Zero keeps coarse priority.
// loadAhead: how many tiles each worker may have waiting while the first
// view loads (loadOnly), for a page that is busy with other things then.
// occlusionBeyond: opt into horizon culling past this radius in metres.
// Requires a continuous surface and an eye above it. Keep height consumers
// and other views within that radius or protect their ground with retain. Zero disables it.
// skipUnseen: with occlusionBeyond and cullPatches, the eye's own view also leaves
// out the nearer ground that it cannot see. Shadows and mirrors still draw it.
// boundsBeside: how low and how high generated ground lies in a square is worked out by the
// tile workers and not by the page (patch-choice.js, ask). false: by the page, as they are needed.
// reusePatches: keep a settled selection until one of its inputs changes.
// A custom retain predicate must expose an integer revision for reuse.
// cullPatches: compact selected patches for each camera or shadow
// projection. Release temporary cameras with land.release(camera).
// earlyDepth: draw depth before the ground material. Both draws use
// the same height samples, patch order, morph, curve and skirts.
// shadePixels: shade each visible pixel once instead of once for every
// triangle that touches its block (patch-light.js). Needs cullPatches and
// earlyDepth. Passes it cannot serve, such as mirrors, keep the ordinary draw.
// irradianceFilter: 'linear' uses the height atlas sampler for the light volume.
// cover: grass and other ground cover (cover.js: its rules by ground
// material and its dials), or null for none.
export async function landscape(renderer,url,{pixels=5,finest=0,coarsen=0,bands=[],slots=400,cells=64,curve=0,colour,shade,pages=true,workers=4,tileRefill=false,tileLead=0,tileOrder='coarse',tilePrefetch=0,loadAhead=1,maxPatches=4096,includeRadius=0,occlusionBeyond=0,skipUnseen=true,boundsBeside=true,reusePatches=false,cullPatches=false,earlyDepth=false,shadePixels=false,lightApart=false,irradianceFilter='load',roughness=1,keep=false,heightRadius=0,ground=null,detail={},cover=null,source}={}){
  if(typeof reusePatches!=='boolean')throw TypeError('Expected reusePatches to be a boolean')
  if(typeof tileRefill!=='boolean'&&tileRefill!=='queued')throw TypeError('Expected tileRefill to be a boolean or queued')
  if(!Number.isSafeInteger(tilePrefetch)||tilePrefetch<0||tilePrefetch>slots)throw RangeError('Invalid tile prefetch')
  if(tileOrder!=='coarse'&&tileOrder!=='angular')throw RangeError('Invalid tile order')
  if(!Number.isInteger(tileLead)||tileLead<0||tileLead>8)throw RangeError('Invalid tile lead')
  if(!Number.isFinite(occlusionBeyond)||occlusionBeyond<0)throw RangeError('Invalid terrain occlusion distance')
  if(typeof skipUnseen!=='boolean')throw TypeError('Expected skipUnseen to be a boolean')
  if(!['load','linear'].includes(irradianceFilter))throw RangeError('Use a load or linear irradiance filter')
  if(typeof shadePixels!=='boolean'||shadePixels&&!(cullPatches&&earlyDepth))throw RangeError('Pixel shading of the ground needs patch lists and a depth pass')
  if(typeof lightApart!=='boolean'||lightApart&&!shadePixels)throw RangeError('Light apart from the ground needs its pixel shading')
  // url: the manifest's address, or the manifest itself (its files are then found from manifest.base).
  const given=typeof url==='object'?url:null,base=new URL(given?given.base??'.':url,globalThis.location?.href)
  const response=given?null:await fetch(base)
  if(response&&!response.ok)throw Error('Failed to load '+base+' ('+response.status+')')
  const pyramid=openPyramid(given??await response.json(),source),{tile,cell,levels}=pyramid,side=tile+1
  const reference=detailRadius(renderer,'terrain')
  const indexTable=heightRadius===0?null:heightIndex(pyramid,heightRadius)
  const cols=Math.ceil(Math.sqrt(slots)),width=cols*side
  slots=cols*cols

  // The atlas: allocated empty, written a tile at a time.
  const atlas=new T.DataTexture(null,width,width,T.RGBAFormat,T.UnsignedByteType)
  atlas.magFilter=atlas.minFilter=T.LinearFilter
  atlas.generateMipmaps=false
  atlas.source.dataReady=false
  atlas.needsUpdate=true
  try{renderer.initTexture(atlas)}finally{atlas.source.dataReady=true}
  const backend=renderer.backend,gpu=backend.get(atlas).texture
  if(!backend.isWebGPUBackend||!gpu)throw Error('The landscape needs WebGPU')

  // Colour pages: a second atlas of BC7 blocks, a page in the slot of its height tile.
  let paged=pages&&!!pyramid.colour,pagesAtlas=null,pagesGpu=null,blank=null
  const cside=paged?pyramid.colour.texels+2*pyramid.colour.gutter:0,cwidth=cols*cside
  if(paged&&(pyramid.colour.format!=='bc7-srgb'||cside%4||!backend.device.features.has('texture-compression-bc'))){
    console.warn('landscape: colour pages need BC texture compression; drawing without them')
    paged=false
  }
  if(paged){
    pagesAtlas=new T.CompressedTexture([{data:null,width:cwidth,height:cwidth}],cwidth,cwidth,T.RGBA_BPTC_Format,T.UnsignedByteType)
    pagesAtlas.colorSpace=T.SRGBColorSpace
    pagesAtlas.magFilter=pagesAtlas.minFilter=T.LinearFilter
    pagesAtlas.generateMipmaps=false
    pagesAtlas.source.dataReady=false
    pagesAtlas.needsUpdate=true
    try{renderer.initTexture(pagesAtlas)}finally{pagesAtlas.source.dataReady=true}
    pagesGpu=backend.get(pagesAtlas).texture
    if(!pagesGpu)throw Error('The landscape could not make its colour atlas')
    // A tile without a page: mid grey (BC7 mode 6, both ends 128, all weights 0).
    blank=new Uint8Array(cside*cside)
    for(let k=0;k<blank.length;k+=16)blank.set(GREY_BLOCK,k)
  }
  // Control pages: a third atlas, four bytes a texel, read texel by texel.
  const grounded=!!(ground&&pyramid.control&&pyramid.control.format==='rgba8')
  // The control pages are read by the ground's materials and by the cover.
  const habitat=!!(shade||cover)&&pyramid.control?.format==='habitat'
  const controlled=habitat||!!((ground||cover)&&pyramid.control&&pyramid.control.format==='rgba8')
  const mside=habitat?side:controlled?pyramid.control.texels+2*pyramid.control.gutter:0,mwidth=cols*mside
  let controlAtlas=null,controlGpu=null,noControl=null
  if(controlled){
    controlAtlas=new T.DataTexture(null,mwidth,mwidth,T.RGBAFormat,T.UnsignedByteType)
    controlAtlas.magFilter=controlAtlas.minFilter=habitat?T.LinearFilter:T.NearestFilter
    controlAtlas.generateMipmaps=false
    controlAtlas.source.dataReady=false
    controlAtlas.needsUpdate=true
    try{renderer.initTexture(controlAtlas)}finally{controlAtlas.source.dataReady=true}
    controlGpu=backend.get(controlAtlas).texture
    if(!controlGpu)throw Error('The landscape could not make its control atlas')
    noControl=new Uint8Array(mside*mside*4)
  }
  const barren=habitat&&cover?.cullBarren?barrenCover(slots,cols,tile):null
  const clear=habitat&&cullPatches&&shade?.absent?emptyHabitat(slots,cols,side,shade.absent.channel,shade.absent.sediment):null
  const snowDust=!!(habitat&&shade?.snowDust)
  const sediment=habitat&&(shade?.sediment||snowDust)?sedimentAtlas(renderer,tile,cols,atlas,snowDust):null
  const hire=source?.hire??(()=>new Worker(new URL('./tile-worker.js',import.meta.url),{type:'module'}))
  const pool=Array.from({length:workers},hire),jobs=new Map()
  // What a tile that is made depends on, all but its place: a run before this one may have written it down.
  const making=pyramid.generate?{recipe:pyramid.generate,origin:pyramid.origin,cell,patch:pyramid.patch,tile,
    control:controlled?{format:pyramid.control.format,sediment:!!sediment,snowDust,texels:pyramid.control.texels,gutter:pyramid.control.gutter,materials:pyramid.generate.materials??[{}]}:null}:null
  const answers=making&&source?.cache!==false?answersOf(hire,{...making,cells,quanta:Object.values(levels).map(l=>l.quantum)}):null
  let nextJob=0,fatal=null
  const backlog=new Uint32Array(pool.length)
  // A simple tile can finish well before the worker next to it.
  // Keep the usual rotation for ties, but take a free worker first.
  function give(job,message){
    let worker=job%pool.length
    for(let i=0;i<pool.length&&backlog[worker];i++)if(backlog[i]<backlog[worker])worker=i
    backlog[worker]++
    pool[worker].postMessage(message)
  }
  // How low and how high the ground lies in squares that are looked at for the first time (patch-choice.js). A dozen
  // take a worker some milliseconds. A jump asks for hundreds: then each worker gets a part.
  const ask=making&&boundsBeside?(places,answer)=>{
    const squares=places.length/3,parts=Math.min(pool.length,Math.ceil(squares/16))
    for(let k=0;k<parts;k++){
      const from=Math.floor(k*squares/parts),to=Math.floor((k+1)*squares/parts),id=nextJob++
      jobs.set(id,{generated:true,ok:({bounds})=>answer(bounds,from),no(){}})
      give(id,{id,recipe:pyramid.generate,squares:places.slice(from*3,to*3)})
    }
  }:null
  for(const [i,w] of pool.entries())w.onmessage=({data})=>{
    backlog[i]--
    const job=jobs.get(data.id)
    jobs.delete(data.id)
    if(data.pressed)answers.add(job.place,data.pressed.bytes,data.pressed.ms)
    if(data.error){
      const error=Error(data.error)
      if(job.generated)fatal=error
      job.no(error)
    }else job.ok(data)
  }
  for(const w of pool)w.onerror=e=>{fatal=Error('Landscape worker failed. '+e.message)}
  let atlasRevision=0,came=[],walked=false
  const kept=[]
  const stream=tileStream(pyramid,{slots,tileRefill,tileLead,tileOrder,tilePrefetch,loadAhead,concurrent:Math.max(6,workers),
    load:(L,x,z)=>new Promise((ok,no)=>{
      const where=pyramid.place(L,x,z),e=where===PLACE_MADE?null:pyramid.cooked(L,x,z),id=nextJob++
      const place=[L,x,z],kept=where===PLACE_MADE?answers?.find(place)??null:null
      jobs.set(id,{place,generated:where===PLACE_MADE,ok:where===PLACE_COOKED?ok:data=>{pyramid.learn(L,x,z,...data.made);ok(data)},no})
      const c=paged&&e?pyramid.colourEntry(L,x,z):null,m=controlled&&e?pyramid.controlEntry(L,x,z):null
      const make=where===PLACE_COOKED?null:kept?{}:{...making,L,x,z,spans:spanCells*2**L>=cells,base:e?.[2]??0}
      give(id,{id,make,kept,keep:where===PLACE_MADE&&!!answers?.record,url:e?new URL(levels[L].file,base).href:null,offset:e?.[0],length:e?.[1],tile,step:pyramid.step(L),q:levels[L].quantum,
        colour:c?{url:new URL(pyramid.colour.levels[L].file,base).href,offset:c[0],length:c[1]}:null,
        control:m?{url:new URL(pyramid.control.levels[L].file,base).href,offset:m[0],length:m[1]}:null})
    }),
    write:(slot,{texels,step,colour,control,sediment:blanket},L,x,z)=>{
      atlasRevision++
      if(came.length<A_LOT)came.push({L,x,z,step})
      barren?.write(slot,control)
      clear?.write(slot,control,blanket)
      sediment?.write(slot,blanket)
      const sx=slot%cols,sy=Math.floor(slot/cols)
      if(keep)kept[slot]=texels
      backend.device.queue.writeTexture({texture:gpu,origin:[sx*side,sy*side]},texels,{bytesPerRow:side*4},[side,side])
      if(paged)backend.device.queue.writeTexture({texture:pagesGpu,origin:[sx*cside,sy*cside]},colour??blank,{bytesPerRow:cside*4,rowsPerImage:cside/4},[cside,cside])
      if(controlled)backend.device.queue.writeTexture({texture:controlGpu,origin:[sx*mside,sy*mside]},control??noControl,{bytesPerRow:mside*4},[mside,mside])
    }})

  // The patch grid, with a skirt hanging from its rim.
  const row=cells+1,positions=[],index=patchIndices(cells)
  for(let j=0;j<row;j++)for(let i=0;i<row;i++)positions.push(i,0,j)
  const rim=[]
  for(let i=0;i<cells;i++)rim.push([i,0])
  for(let j=0;j<cells;j++)rim.push([cells,j])
  for(let i=cells;i>0;i--)rim.push([i,cells])
  for(let j=cells;j>0;j--)rim.push([0,j])
  const first=positions.length/3
  for(const [i,j] of rim)positions.push(i,1,j)
  for(let k=0;k<rim.length;k++){
    const k1=(k+1)%rim.length,a=rim[k][1]*row+rim[k][0],b=rim[k1][1]*row+rim[k1][0]
    index.push(a,b,first+k,b,first+k1,first+k)
  }
  const geometry=new T.InstancedBufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geometry.setIndex(index)
  // The opaque sort uses the template's sphere, before any vertex
  // displacement. Raised patches can use its centre as a draw order hint.
  geometry.computeBoundingSphere()
  const patches=new Float32Array(maxPatches*PATCH_FLOATS),buffer=new T.InstancedInterleavedBuffer(patches,PATCH_FLOATS,1)
  // Each selection already marks its live range and bumps the version.
  // With DynamicDrawUsage a second pass can send the entire capacity
  // again after the depth draw consumes that range.
  buffer.setUsage(T.StreamDrawUsage)
  for(const [k,name] of ['lsPatch','lsA','lsB','lsS','lsGrade'].entries())geometry.setAttribute(name,new T.InterleavedBufferAttribute(buffer,4,k*4))
  geometry.instanceCount=0

  const uEye=uniform(new T.Vector3()),uMorph=uniformArray(Array.from({length:32},()=>new T.Vector2(1e12,2e12))),uCurve=uniform(curve),uSkirt=uniform(1.5),uSkirtTint=uniform(new T.Color(0,0,0))
  const lookup=indexTable?heightLookup(indexTable,atlas,cols,uEye.value,uCurve):null
  const g=attribute('position','vec3'),iPatch=attribute('lsPatch','vec4'),iA=attribute('lsA','vec4'),iB=attribute('lsB','vec4'),iS=attribute('lsS','vec4')
  const grade=attribute('lsGrade','vec4')
  // Metres a height unit, by tile level, from the manifest.
  const uQuantum=uniformArray(Array.from({length:32},(_,L)=>levels[L]?.quantum??0),'float')
  // Usually the grid lands exactly on the nodes of both height pages.
  // A coarser page can fill in while streaming. Keep bilinear heights
  // there and in the last cell at the upper edge of the page.
  const heightAt=(t,step,baseHeight,slope,p)=>Fn(()=>{
    const u=clamp(p.sub(t.zw).div(step),0,tile),i=min(floor(u),tile-1),f=u.sub(i),c=ivec2(t.xy.add(i))
    const read=(x,z)=>{const s=textureLoad(atlas,c.add(ivec2(x,z)));return floor(s.r.mul(255).add(.5)).add(floor(s.g.mul(255).add(.5)).mul(256))}
    const h=read(0,0).toVar()
    If(f.x.notEqual(0).or(f.y.notEqual(0)),()=>{
      h.assign(mix(mix(h,read(1,0),f.x),mix(read(0,1),read(1,1),f.x),f.y))
    })
    return h.mul(uQuantum.element(int(log2(step.div(cell)).add(.5)))).add(baseHeight).add(dot(u,slope))
  })()
  const cellSize=iPatch.z.div(cells),grid=vec2(g.x,g.z)
  const p0=iPatch.xy.add(grid.mul(cellSize)),p1=iPatch.xy.add(floor(grid.mul(.5)).mul(2).mul(cellSize))
  const hA=heightAt(iA,iS.x,iS.z,grade.xy,p0),hB=heightAt(iB,iS.y,iS.w,grade.zw,p1)
  // Fully on the parent's grid and data where the parent takes over.
  const band=uMorph.element(int(iPatch.w))
  const k=smoothstep(band.x,band.y,length(vec3(p0.x,hA,p0.y).sub(uEye)))
  const xz=mix(p0,p1,k),away=xz.sub(uEye.xz)
  const y=mix(hA,hB,k).sub(g.y.mul(cellSize).mul(uSkirt)).sub(uCurve.mul(dot(away,away)))
  // An open height field has no solid back. The sun must see the
  // uphill surface where the ray enters the ground. Using the exit
  // face leaks light where the receiver is itself that face.
  const material=castsWhole(new T.MeshStandardNodeMaterial({roughness,metalness:0,shadowSide:T.FrontSide}))
  // Each slot can describe a different patch in the previous view.
  // Reproject this point on the land through the previous camera.
  // A grid coordinate or a different slot's data is never its old pose.
  const vertexPosition=vec3(xz.x,y,xz.y)
  material.positionNode=staticPlacement(vertexPosition)
  const pagesUV=patchUV(xz,iA,iB,iS,side,cols)
  const uv=pagesUV(side),vA=uv.xy,vB=uv.zw,vK=varying(k)
  const normalAt=uv=>{const s=texture(atlas,uv),x=s.b.mul(2).sub(1),z=s.a.mul(2).sub(1);return vec3(x,sqrt(max(float(1).sub(x.mul(x)).sub(z.mul(z)),.0001)),z)}
  const normal=normalize(mix(normalAt(vA),normalAt(vB),vK))
  material.normalNode=transformNormalToView(normal)
  // The colour pages, read like the heights: the tile's and the parent tile's, by the morph.
  let albedo=null
  if(paged){
    const {gutter}=pyramid.colour
    const cuv=pagesUV(cside,1,gutter)
    albedo=mix(texture(pagesAtlas,cuv.xy).rgb,texture(pagesAtlas,cuv.zw).rgb,vK)
  }
  const plain=mix(vec3(.23,.3,.16),vec3(.42,.4,.38),smoothstep(.55,.8,float(1).sub(normal.y)))
  // Up close the ground is its materials, laid out by the control page of the patch's own tile.
  const uDetail=uniform(new T.Vector4(0,.85,.2,1)),uWide=uniform(new T.Vector3(10,40,3.7))
  let surface=null
  if(grounded){
    const {texels,gutter}=pyramid.control
    const at=varying(iA.xy.div(side).mul(mside).add(gutter).add(xz.sub(iA.zw).div(iS.x).mul(texels/tile)))
    const distance=length(positionWorld.sub(uEye)),fade=float(1).sub(smoothstep(uDetail.x.mul(.55),uDetail.x,distance))
    surface=groundSurface({set:ground,params:groundParams(ground,pyramid.control.materials),control:controlAtlas,at,position:positionWorld,normal,far:albedo??plain,
      opts:vec4(fade.mul(uDetail.x.greaterThan(0).select(1,0)),albedo||pyramid.generate?uDetail.y:0,uDetail.z,uDetail.w),
      wide:vec3(smoothstep(uWide.x,uWide.y,distance),uWide.z,pyramid.generate?1:0)})
    material.normalNode=transformNormalToView(surface.normal)
    material.roughnessNode=surface.roughness.mul(roughness)
    material.aoNode=surface.occlusion
  }
  const setDetail=d=>{detail={range:300,tint:.85,depth:.2,bend:1,wide:[10,40,3.7],...detail,...d};uDetail.value.set(detail.range,detail.tint,detail.depth,detail.bend);uWide.value.set(...detail.wide)}
  setDetail(detail)
  const ground0=surface?.colour??albedo
  material.colorNode=colour?colour({position:positionWorld,normal,albedo:ground0,far:albedo}):ground0??plain

  let distant=null,absent=null
  if(shade){
    const weights=habitat?mix(texture(controlAtlas,vA),texture(controlAtlas,vB),vK):null
    const deposit=sediment?.sample(pagesUV,vK)
    const inputs={position:positionWorld,vertexPosition,eye:uEye,normal,habitat:weights,sediment:deposit?.x,
      snowDust:snowDust?deposit.y:null,albedo:material.colorNode}
    Object.assign(material,shade(inputs))
    function variant(sample){
      const m=Object.assign(material.clone(),sample(inputs))
      return {material:m,depth:earlyDepth?streamedDepth(m):null}
    }
    if(cullPatches&&shade.distant)distant={from:shade.distant.from,...variant(shade.distant.sample)}
    if(clear)absent={test:clear.test,...variant(shade.absent.sample)}
  }

  // Off unless a test wants to see how much skirt shows (a skirt in view is a crack it is hiding).
  material.emissiveNode=uSkirtTint.mul(varying(g.y))

  const variants=[distant,absent].filter(Boolean)
  for(const v of variants)v.material.emissiveNode=material.emissiveNode
  if(irradianceFilter==='linear'){
    // All draws already read the normal in the height atlas. Its
    // bilinear clamp sampler also works for the volume's third axis.
    const source=sampler(atlas)
    for(const m of [material,...variants.map(v=>v.material)]){
      m.userData.irradianceFilter=irradianceFilter
      m.irradianceSamplerNode=source
    }
  }
  const extents=cullPatches?new Float32Array(maxPatches*2):null,unseen=cullPatches&&skipUnseen&&occlusionBeyond>0?new Uint8Array(maxPatches):null
  const depth=earlyDepth?streamedDepth(material):null
  const light=shadePixels?patchLight(renderer,{geometry,materials:[material,...variants.map(v=>v.material)],inputs:{xz,k,a:iA,b:iB,step:iS},apart:lightApart}):null
  const views=cullPatches?patchViews(geometry,material,{patches,extents,unseen,cells,eye:uEye,curve:uCurve,skirt:uSkirt,depth,distant,absent,light,preparing:()=>compiling(renderer)}):null
  const object=views?.object??new T.Mesh(geometry,material)
  object.frustumCulled=false
  object.receiveShadow=true
  object.visible=false
  object.name='landscape'
  if(!views)depth?.attach(object)
  const view={eye:[0,0,0],planes:new Float64Array(24),split:null,focal:0},m=new T.Matrix4()
  const growth=cover?groundCover({pyramid,atlas,pages:pagesAtlas,control:controlAtlas,side,cside,mside,cells,set:ground,barren},cover):null,heights=growth?new Float32Array(maxPatches*2):null
  if(growth){await growth.prepare(renderer);object.add(growth.object)}
  const budget={occluded:0,fallbackPatches:0,reusePatches,patchReuses:0}
  let count=0,pending=0,previous=null,chosen=null
  function same(a,b){
    if(a.length!==b.length)return false
    for(let i=0;i<a.length;i++)if(!Object.is(a[i],b[i]))return false
    return true
  }
  return {object,pyramid,material,sortCentre:geometry.boundingSphere.center,groundHeight:lookup?.sample,
    // Chooses and uploads this frame's patches for a camera drawn
    // `height` pixels tall. Returns the number of tiles still wanted.
    // `eye` ([x, y, z]) chooses the detail for another point than the
    // camera's: a test uses it to draw one view with the detail of the
    // frame before. During initial loading, loadOnly keeps the object
    // hidden and requests the same tiles without building any draws.
    // retain can also request ground in a shadow projection.
    // With per-view culling, trackPatches enables patchUsage() for
    // this update. Pass a predicate to identify shadow cameras.
    update(camera,height,{eye,retain,time=performance.now()/1000,coverFrom=null,loadOnly=false,traceMark,trackPatches=false}={}){
      if(fatal)throw fatal
      camera.updateMatrixWorld()
      m.multiplyMatrices(camera.projectionMatrix,m.copy(camera.matrixWorld).invert())
      frustumPlanes(m.elements,view.planes)
      // Only the four sides: near and far depend on the depth convention.
      view.planes.fill(0,16,24);view.planes[19]=view.planes[23]=1
      const e=camera.matrixWorld.elements,[x,y,z]=view.eye
      view.eye[0]=eye?.[0]??e[12];view.eye[1]=eye?.[1]??e[13];view.eye[2]=eye?.[2]??e[14]
      walked||=x!==view.eye[0]||y!==view.eye[1]||z!==view.eye[2]
      const focal=camera.projectionMatrix.elements[5]*height/2
      view.focal=camera.isPerspectiveCamera?focal:0
      view.split=splitDistances(pyramid,{range:focal/pixels,cells,finest,bands,detail:reference})
      for(let p=0;p<view.split.length-1;p++){const b=morphBand(pyramid,view.split,p,cells);uMorph.array[p].set(b[0],Math.max(b[1],b[0]+1e-3))}
      uEye.value.set(view.eye[0],view.eye[1],view.eye[2])
      const floor=finest>0?Math.max(0,Math.ceil(Math.log2(finest/cell)-1e-9)):0
      budget.occlusionBeyond=camera.isPerspectiveCamera&&!camera.isArrayCamera&&!eye&&!uCurve.value&&uSkirt.value>=0?occlusionBeyond:0
      // Only a complete visible selection can be kept. Compare the
      // actual split distances in case a band was edited in place.
      const reusable=reusePatches&&!loadOnly&&(!retain||Number.isSafeInteger(retain.revision))
      const repeat=reusable&&previous&&previous.atlas===atlasRevision&&previous.terrain===pyramid.revision&&
        previous.retain===retain&&previous.revision===retain?.revision&&previous.occlusion===budget.occlusionBeyond&&
        previous.floor===floor&&previous.coarsen===coarsen&&same(previous.eye,view.eye)&&
        same(previous.planes,view.planes)&&same(previous.split,view.split)
      const fallback=views?.begin(camera,!loadOnly&&trackPatches)
      if(repeat){
        // A reused selection has no missing sources. The last tracked
        // draw may predate several untracked selections.
        fallback?.gap.fill(0,0,count)
        budget.patchReuses++
      }else{
        previous=null
        const suggest=tilePrefetch&&!loadOnly&&!eye&&!reference&&camera.isPerspectiveCamera&&!camera.isArrayCamera
          ?stream.look(view.eye,-e[8],-e[9],-e[10]):null
        count=selectPatches(pyramid,view,stream,patches,{cells,atlasCols:cols,full:reference>0,coarsen,minTile:floor,minLevel:floor,heights,extents,fallback,suggest,unseen,includeRadius,retain,occlusionBeyond:budget.occlusionBeyond,budget,ask:reference?null:ask})
        chosen=budget.occlusionBeyond?view.eye:null
      }
      if(reference){
        budget.terrainDetail={distance:reference,morph:uMorph.array[0].x,cell}
        if(budget.coarsened||budget.dropped)throw RangeError('Terrain reference exceeds '+maxPatches+' patches. Reduce the distance or raise maxPatches')
      }
      traceMark?.('patches')
      if(!loadOnly)growth?.update(view,patches,count,heights,uMorph.array,time,coverFrom,atlasRevision)
      traceMark?.('grass')
      // The height index and the stream stamps describe one selection.
      // Advance both together or neither. Never wait on a frozen stream.
      if(!repeat){
        if(!loadOnly)lookup?.update(stream,view.eye)
        pending=stream.pump(loadOnly,view.eye,reference?0:floor,budget.boundsAwaited>0)
      }
      if(reference){
        if(stream.failed)throw Error('Failed to load terrain for reference')
        if(stream.starved&&stream.settled)throw RangeError('Terrain reference exceeds '+slots+' tile slots. Reduce the distance or raise slots')
      }
      object.visible=!loadOnly&&count>0
      if(loadOnly)return pending
      if(views){if(!repeat)views.update(count,chosen)}
      else{
        if(depth)object.userData.depthTwin.layers.mask=object.layers.mask
        geometry.instanceCount=count
        if(!repeat){buffer.clearUpdateRanges();buffer.addUpdateRange(0,count*PATCH_FLOATS);buffer.needsUpdate=true}
      }
      if(reusable&&!repeat&&!pending&&!budget.boundsAwaited&&stream.settled&&!stream.failed&&!stream.starved){
        previous={eye:view.eye.slice(),planes:view.planes.slice(),split:view.split,floor,coarsen,atlas:atlasRevision,
          terrain:pyramid.revision,retain,revision:retain?.revision,occlusion:budget.occlusionBeyond}
      }
      return pending
    },
    // What the updates since the last call have changed for whoever keeps a
    // picture of the ground (render/changes.js).
    news(){
      const depth=Math.log2(pyramid.tile/cells)-coarsen,lost=came.length===A_LOT,moved=walked&&'walked'
      const boxes=tileNews(came,{pyramid,eye:view.eye,morph:L=>uMorph.array[Math.max(0,L+depth)]})
      came=[];walked=false
      return lost||(boxes.length?boxes:moved)
    },
    // The height of the ground from the finest tile resident there, or
    // null where none is (needs `keep`). Exact at the nodes of that tile.
    // at: an array that is given that tile's level.
    heightAt(x,z,at=null){
      for(let L=0;L<=pyramid.rootLevel;L++){
        const size=pyramid.size(L),tx=Math.floor((x-pyramid.origin[0])/size),tz=Math.floor((z-pyramid.origin[1])/size),r=stream.tile(L,tx,tz),t=r&&kept[r.slot]
        if(!t)continue
        if(at)at[0]=L
        const step=pyramid.step(L),u=Math.min(tile-1e-6,(x-pyramid.origin[0]-tx*size)/step),v=Math.min(tile-1e-6,(z-pyramid.origin[1]-tz*size)/step),i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j
        const entry=pyramid.entry(L,tx,tz),[sx,sz]=entry[5]??[0,0]
        const h=(i,j)=>{const k=(j*side+i)*4;return t[k]+t[k+1]*256+i*sx+j*sz}
        return ((h(i,j)*(1-a)+h(i+1,j)*a)*(1-b)+(h(i,j+1)*(1-a)+h(i+1,j+1)*a)*b+entry[2])*levels[L].quantum
      }
      return null
    },
    set pixels(v){pixels=v},get pixels(){return pixels},
    // Changes the resolution dials while running.
    quality(q){({pixels=pixels,finest=finest,coarsen=coarsen,bands=bands}=q);if(q.detail)setDetail(q.detail);if(q.cover)growth?.quality(q.cover)},
    cover:growth,light,
    get grounded(){return grounded},
    release(camera){views?.release(camera);growth?.release(camera)},
    set curve(v){uCurve.value=v;views?.update(count)},
    set skirt(v){uSkirt.value=v;views?.update(count,v>=0?chosen:null)},skirtTint:uSkirtTint.value,
    get settled(){return stream.settled&&!budget.boundsAwaited},
    patchUsage:()=>views?.usage()??null,
    // The patches drawn last (PATCH_FLOATS floats each: see selectPatches), for checks.
    get patches(){return patches.subarray(0,count*PATCH_FLOATS)},
    // For a held offline frame only. Three cannot see the instance
    // counts written by the cover compute pass to its indirect draws.
    async measure(camera){
      const patches=views?views.stats().find(v=>v.camera===camera.id)?.patches:count
      const terrain=patches!=null?{patches,triangles:patches*index.length/3,depthTriangles:depth?patches*index.length/3:0}:undefined
      if(!growth)return {terrain}
      const live=await growth.audit(null,camera),{coverTriangles,coverMissing,curveCells,coverDepth,coverNear}=growth.stats()
      const cells=growth.cellCounts()
      const shoots=live?.reduce((t,v)=>t+v.shoots,0)
      const trimmed=live?.reduce((t,v)=>t+v.trimmed,0)
      const submitted=live?.reduce((t,v)=>t+v.submitted,0),late=live?.reduce((t,v)=>t+v.late,0)
      const pixelLight=!!live?.[0]?.pixelLight
      const triangles=live?.reduce((t,v)=>t+v.triangles,0)??coverTriangles
      const casters=live?.reduce((t,v)=>t+(v.castShadow?v.shoots:0),0)
      const castTriangles=live?.reduce((t,v)=>t+v.castTriangles,0)
      const receivers=live?.[0]?.receivers.map(({camera,width},j)=>({camera,width,
        submitted:live.reduce((n,v)=>n+v.receivers[j].submitted,0),
        triangles:live.reduce((n,v)=>n+v.receivers[j].triangles,0)}))
      return {terrain,grass:{near:coverNear,cells,curveCells,shoots,trimmed,submitted,late,triangles,casters,castTriangles,receivers,
        depthTriangles:coverDepth?(pixelLight?1:triangles):0,pixelLight,missing:coverMissing}}
    },
    stats:()=>({...budget,heightRadius,irradianceFilter,...light?.stats(),earlyDepth:(depth?.meshes.length??0)+(distant?.depth?.meshes.length??0)+(absent?.depth?.meshes.length??0),absentChannel:absent?shade.absent.channel:null,distantFrom:distant?.from,shadowSide:material.shadowSide,patches:count,views:views?.stats(),triangles:count*index.length/3,pending,atlas:width,atlasMB:+(width*width*4/1048576).toFixed(0),colourMB:+(cwidth*cwidth/1048576).toFixed(0),sedimentMB:+((sediment?.bytes??0)/1048576).toFixed(2),controlMB:+(mwidth*mwidth*4/1048576).toFixed(0),...stream.stats(),...pyramid.spanStats?.(),...growth?.stats()}),
    dispose(){
      for(const w of pool)w.terminate()
      views?.dispose();light?.dispose();depth?.restore()
      for(const v of variants){v.depth?.restore();v.material.dispose()}
      geometry.dispose();material.dispose();atlas.dispose();pagesAtlas?.dispose();controlAtlas?.dispose()
      sediment?.dispose();growth?.dispose();shade?.dispose?.()
    }
  }
}
