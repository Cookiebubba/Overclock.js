import {gatherProbeShader,gatherReduceShader,gatherFilterShader,gatherResolveShader,gatherMirrorShader,GATHER_BYTES} from './gather-wgsl.js'
import {searchingRays} from './field-wgsl.js'
import {TILE} from './light-wgsl.js'

// View depth from a depth-buffer value under Three's projection matrix
// `m` (column-major elements): depth = b / (z + a).
export const depthTerms=m=>[m[10],m[14]]
// x and y projection scales, then the subpixel or off-axis lens shift.
export const gatherLens=m=>[m[0],m[5],m[8],m[9]]
export const viewDepth=(z,[a,b])=>b/(z+a)
// Screen rays start at the eye. toPixel maps a world-oriented offset
// to [pixel.x * depth, pixel.y * depth, depth]. fromPixel is the inverse.
// Three columns per mat3, each padded to four words. The previous view
// includes only the motion between the two eyes, even far from (0,0,0).
export function gatherSpace(data,[width,height],view,[sx,sy,ox,oy],eye,before){
  const fx=width*.5*sx,fy=-height*.5*sy
  const cx=width*.5*(1-ox),cy=height*.5*(1+oy)
  const prior=before?.view??view,last=before?.eye??eye
  data.set(prior,24)
  for(let i=0;i<3;i++){
    const j=i*4,right=view[j],up=view[j+1],forward=-view[j+2]
    data[j]=right*fx+forward*cx
    data[j+1]=up*fy+forward*cy
    data[j+2]=forward
    data[12+i]=right/fx
    data[16+i]=up/fy
    data[20+i]=forward-right*cx/fx-up*cy/fy
    data[36+i]=prior[i]*(eye[0]-last[0])+prior[4+i]*(eye[1]-last[1])+prior[8+i]*(eye[2]-last[2])
  }
}

// Where tile t's probe sits this frame (probe_pixel in gather-wgsl.js).
export const probePixel=(t,jitter,size,tile=TILE)=>[0,1].map(a=>Math.min(t[a]*tile+Math.floor(jitter[a]),size[a]-1))
// Distance along a ray of screen step i of n (screen_ray): squares, so
// that half the steps lie in the first quarter of the reach.
export const marchDistance=(i,n,shake,reach)=>reach*((i+shake)/n)**2
// The share of a new gather the history takes: the running mean while it
// is young, `blend` once it is old (the resolve pass), scaled by how well
// this frame's probes fit the pixel.
export const historyShare=(samples,trust,blend)=>trust*Math.max(blend,1/(samples+1))
// The tap weight of gatherFetch: bilinear share, plane distance, validity.
export function tapWeight(share,tap,p,n,valid){
  const range=Math.max(-p[2],.01),off=((tap[0]-p[0])*n[0]+(tap[1]-p[1])*n[1]+(tap[2]-p[2])*n[2])/(.02*range+.05)
  return (share+.01)*Math.exp(-off*off)*valid
}

// gatherFetch on the CPU: read(x, y, layer) gives the four floats of a
// texel of a layer; at: pixels; pv, nv: eye space; dims: pixels of a
// layer; lens: projection scale; basis: the four SH weights. Returns
// [r, g, b, trust].
export function fetchGather(read,at,pv,nv,dims,lens,basis){
  const g=at.map(v=>v-.5),c=g.map(Math.floor),f=g.map((v,a)=>v-c[a]),sum=[0,0,0]
  let total=0
  for(let k=0;k<4;k++){
    const o=[k&1,k>>1],q=c.map((v,a)=>Math.min(dims[a]-1,Math.max(0,v+o[a]))),data=read(q[0],q[1],3)
    const ndc=[(q[0]+.5)/dims[0]*2-1,1-(q[1]+.5)/dims[1]*2],tap=[(ndc[0]+(lens[2]??0))*data[0]/lens[0],(ndc[1]+(lens[3]??0))*data[0]/lens[1],-data[0]]
    const w=tapWeight((o[0]?f[0]:1-f[0])*(o[1]?f[1]:1-f[1]),tap,pv,nv,data[1])
    for(let ch=0;ch<3;ch++)sum[ch]+=w*read(q[0],q[1],ch).reduce((s,v,i)=>s+v*basis[i],0)
    total+=w
  }
  const t=Math.min(1,Math.max(0,(total-.02)/.18))
  return [...sum.map(v=>Math.max(0,v/Math.max(total,1e-5))),t*t*(3-2*t)]
}

// Layers of the resolved image: three of SH, the pixel's data, the mirror ray.
export const LAYERS=5

// Seven coefficient and normal images and 64 ray results per tile.
// Keep two half-resolution frames, including edge pixels.
export function gatherShape(size,tile,mirror,limit=Infinity){
  const half=size.map(v=>Math.ceil(v/2)),tiles=size.map(v=>Math.ceil(v/tile))
  const layers=mirror?LAYERS:LAYERS-1
  const gpuBytes=8*(tiles[0]*tiles[1]*(7+64)+half[0]*half[1]*2*layers)
  const extent=[half[0],half[1]*layers]
  if(extent[1]>limit)throw RangeError('Screen gather exceeds the texture height limit of '+limit)
  return {half,tiles,layers,gpuBytes,extent}
}

const halton=(i,b)=>{let f=1,r=0;for(;i>0;i=Math.floor(i/b)){f/=b;r+=f*(i%b)}return r}

// light: a gpuLight, or its promise with an explicit group zero layout.
// All programs and the light must be ready before the first gather.
// steps 0 turns the screen trace off (rays start in the field).
// mirror: {steps, reach, up} adds the mirror layer (one ray a pixel of the
// half-size image along the reflection of the eye's ray, for surfaces
// whose normal has at least `up` of y). A forward host can supply the
// two history textures. It owns them and replaces them on resize.
// rays: 'plain' works each step of a ray out anew, for comparison with
// 'straight' (`field_trace` in field-wgsl.js). Both give the same light.
// text: writes a shader for the form the field has (gpuFields.text); a light
// that is ready knows it.
export async function gpuGather(device,{light:ready,worldLayout=ready.bind.layout,tile=TILE,reach=200,steps=8,far=140,blend=.08,thick=.06,march=.2,most=24,spike=16,spread=1,mirror=null,allocate=null,rays:form='straight',text=ready.bind?.text??(code=>code)}){
  const U=GPUBufferUsage,T=GPUTextureUsage,C=GPUShaderStage.COMPUTE
  const fill=code=>text(form==='plain'?searchingRays(code):code).replaceAll('@TILE@',String(Math.round(tile))).replaceAll('@REACH@',reach.toFixed(1))
  const layout=entries=>device.createBindGroupLayout({entries:entries.map((e,binding)=>({binding,visibility:C,...e}))})
  const store={storageTexture:{format:'rgba16float',access:'write-only'}},sampled={texture:{}},uniform={buffer:{type:'uniform'}},depthTexture={texture:{sampleType:'depth'}}
  const probeLayout=layout([uniform,depthTexture,sampled,store])
  const reduceLayout=layout([uniform,depthTexture,sampled,sampled,store,store,store,store])
  let layers=0
  const resolveLayout=layout([uniform,depthTexture,sampled,sampled,sampled,sampled,sampled,sampled,store])
  const mirrorLayout=layout([uniform,depthTexture,sampled,store])
  const filterLayout=layout([uniform,depthTexture,sampled,sampled,sampled,sampled,sampled,store,store,store])
  const compile=async(code,label)=>{
    code=fill(code)
    const module=device.createShaderModule({code,label})
    const error=(await module.getCompilationInfo()).messages.find(m=>m.type==='error')
    if(error)throw Error(`${label}:${error.lineNum}:${error.linePos} ${error.message} | ${code.split(String.fromCharCode(10))[error.lineNum-1]}`)
    return module
  }
  const pipe=async(code,label,entryPoint,bindGroupLayouts,constants)=>{
    const layout=device.createPipelineLayout({bindGroupLayouts})
    const module=await compile(code,label)
    return device.createComputePipelineAsync({layout,compute:{module,entryPoint,constants}})
  }
  const [light,mirrorPipe,probe,resolve,filter,reduce]=await Promise.all([
    ready,
    mirror&&pipe(gatherMirrorShader,'gather mirror','trace_mirror',[worldLayout,mirrorLayout],{materialSky:!!mirror.materialSky}),
    pipe(gatherProbeShader,'gather probe','trace_probe',[worldLayout,probeLayout]),
    pipe(gatherResolveShader,'gather resolve','resolve',[resolveLayout]),
    pipe(gatherFilterShader,'gather filter','filter_probes',[filterLayout]),
    pipe(gatherReduceShader,'gather reduce','reduce_probe',[reduceLayout])
  ])
  const buffer=device.createBuffer({size:GATHER_BYTES,usage:U.UNIFORM|U.COPY_DST})
  const data=new Float32Array(GATHER_BYTES/4),words=new Uint32Array(data.buffer)
  const group=(l,resources)=>device.createBindGroup({layout:l,entries:resources.map((r,binding)=>({binding,resource:r instanceof GPUBuffer?{buffer:r}:r}))})
  let size=[0,0],half=[0,0],tiles=[0,0],sh=[],smooth=[],stack=null,banks=null,rays=null,owned=[],probeGroup=null,reduceGroup=null,filterGroup=null,resolveGroups=null,mirrorGroups=null,bound=[]
  let frame=0,first=0,now=0,valid=false,before=null,resolved=null,gpuBytes=0
  function bind(depth,colour){
    if(depth.width!==size[0]||depth.height!==size[1]){
      const shape=gatherShape([depth.width,depth.height],tile,mirror,device.limits.maxTextureDimension2D)
      owned.forEach(t=>t.destroy())
      size=[depth.width,depth.height]
      half=shape.half;tiles=shape.tiles;layers=shape.layers;gpuBytes=shape.gpuBytes
      const tex=(size,usage)=>device.createTexture({size,format:'rgba16float',usage})
      sh=[0,1,2,3].map(()=>tex(tiles,T.TEXTURE_BINDING|T.STORAGE_BINDING))
      stack=allocate?allocate(...shape.extent):[0,1].map(()=>tex(shape.extent,T.TEXTURE_BINDING|T.STORAGE_BINDING|T.COPY_SRC))
      smooth=[0,1,2].map(()=>tex(tiles,T.TEXTURE_BINDING|T.STORAGE_BINDING))
      // What each ray returned: 8 by 8 texels a probe.
      rays=tex(tiles.map(v=>v*8),T.TEXTURE_BINDING|T.STORAGE_BINDING)
      owned=[...sh,...smooth,rays]
      if(!allocate)owned.push(...stack)
      banks=stack.map(t=>t.createView())
      valid=false
    }
    const views=[depth.createView({aspect:'depth-only'}),colour.createView()],shViews=sh.map(t=>t.createView())
    probeGroup=group(probeLayout,[buffer,...views,rays.createView()])
    reduceGroup=group(reduceLayout,[buffer,...views,rays.createView(),...shViews])
    filterGroup=group(filterLayout,[buffer,...views,...shViews,...smooth.map(t=>t.createView())])
    // Each group reads the older image and writes the next one.
    resolveGroups=[0,1].map(to=>group(resolveLayout,[buffer,...views,...smooth.map(t=>t.createView()),shViews[3],banks[to^1],banks[to]]))
    mirrorGroups=mirror&&banks.map(bank=>group(mirrorLayout,[buffer,...views,bank]))
    bound=[depth,colour]
  }
  // depth, colour: the textures of the frame the host drew last, with the
  // matrices it was drawn with (column-major, as Three keeps them):
  // view = world to eye, projection = eye to clip. `still` false drops the
  // history (a cut).
  // blend: the least share of this frame in the history, when
  // the caller knows better than the default (light changing: more).
  function render(encoder,{depth,colour,view,projection,eye,still=true,blend:share=blend}){
    if(depth!==bound[0]||colour!==bound[1])bind(depth,colour)
    const lens=gatherLens(projection),prior=before?.lens??lens,terms=depthTerms(projection)
    gatherSpace(data,size,view,lens,eye,before)
    const sample=frame-first
    data.set(eye,40);words[43]=sample
    data.set([...size,Math.floor(halton(sample%64+1,2)*tile),Math.floor(halton(sample%64+1,3)*tile),...half,prior[2],prior[3],prior[0],prior[1],
      ...terms,share,thick,march,most,far,valid&&still&&before?1:0,spread,mirror?.reach??0,mirror?.up??-1,mirror?.steps??0],44)
    words[66]=steps;data[67]=spike
    device.queue.writeBuffer(buffer,0,data)
    now^=1
    let pass=encoder.beginComputePass()
    pass.setPipeline(probe);pass.setBindGroup(0,light.bind.group);pass.setBindGroup(1,probeGroup);pass.dispatchWorkgroups(tiles[0],tiles[1]);pass.end()
    pass=encoder.beginComputePass()
    pass.setPipeline(reduce);pass.setBindGroup(0,reduceGroup);pass.dispatchWorkgroups(Math.ceil(tiles[0]/8),Math.ceil(tiles[1]/8));pass.end()
    pass=encoder.beginComputePass()
    pass.setPipeline(filter);pass.setBindGroup(0,filterGroup);pass.dispatchWorkgroups(Math.ceil(tiles[0]/8),Math.ceil(tiles[1]/8));pass.end()
    pass=encoder.beginComputePass()
    pass.setPipeline(resolve);pass.setBindGroup(0,resolveGroups[now]);pass.dispatchWorkgroups(Math.ceil(half[0]/8),Math.ceil(half[1]/8));pass.end()
    if(mirror){
      pass=encoder.beginComputePass()
      pass.setPipeline(mirrorPipe);pass.setBindGroup(0,light.bind.group);pass.setBindGroup(1,mirrorGroups[now]);pass.dispatchWorkgroups(Math.ceil(half[0]/8),Math.ceil(half[1]/8));pass.end()
    }
    before={view:Float32Array.from(view),lens,eye:eye.slice()}
    resolved={view:before.view,lens,half:half.slice(),texture:stack[now],index:now,layers,mirror:!!mirror}
    valid=true
    frame++
  }
  return {render,
    // What the last render resolved: the stacked image, the eye space
    // and lens it is in, the size of a layer. Null before the first.
    get resolved(){return resolved},
    drop(){valid=false;first=frame;before=null},
    get stats(){return {gpuBytes,size,half,tiles,tile,reach,steps,far,frame,mirror,layers,rays:form,
      storage:allocate?'pair':'owned',index:resolved?.index??null}}}
}
