import {placementMotion} from './render/placement-motion.js'
import {detailRadius} from './render/detail.js'
import {sunShadow} from './render/sun-coverage.js'
import {viewBatches,plantViews} from './plant-views.js'
import {virtualViews} from './virtual/plants.js'
import {virtualOf} from './virtual/index.js'
import {placedPage} from './placed-plants.js'
import {Box3,Group,InstancedMesh,LOD,Matrix4,Mesh,PCFShadowMap,PCFSoftShadowMap,Quaternion,Sphere,Vector2,Vector3} from "../node_modules/three/build/three.webgpu.js"
import {checksum} from './scene/source.js'

// Plain placement records. A seed is tied to a name, never to the
// traversal order or a particular camera. Coordinates and sizes are metres.
const u32=x=>Number.isInteger(x)&&x>=0&&x<=0xffffffff
const named=x=>typeof x==='string'&&x.length>0
const positive=x=>Number.isFinite(x)&&x>0
const cuts=a=>Array.isArray(a)&&Array.from(a).every((v,i)=>positive(v)&&(!i||a[i-1]>v))
const compare=(a,b)=>a<b?-1:a>b?1:0
function plantSeed(seed,id){
  let h=seed
  for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),16777619)
  h=Math.imul(h^(h>>>16),0x7feb352d)
  h=Math.imul(h^(h>>>15),0x846ca68b)
  return (h^(h>>>16))>>>0
}

export function plantLayout({version,plants,species,seed=1,cell=12,batching='cell'}){
  if(!['cell','view'].includes(batching)||version!==1||!u32(seed)||!positive(cell)||!Array.isArray(plants)||!species)
    throw RangeError('Invalid plant layout')
  const ids=new Set(),rows=[],digest=checksum()
  digest.add([version,seed,cell])
  if(batching==='view')digest.add(batching)
  for(const key of Object.keys(species).sort()){
    const {variants,thresholds=[],shadowThresholds=thresholds,minPixels=0,minShadowPixels=minPixels,motion=0,cast=true,receive=true}=species[key]
    if(!named(key)||!Number.isSafeInteger(variants)||variants<=0||!cuts(thresholds)||
      !cuts(shadowThresholds)||shadowThresholds.length!==thresholds.length||!Number.isFinite(motion)||motion<0||
      typeof cast!=='boolean'||typeof receive!=='boolean')throw RangeError('Invalid species '+key)
    if(![minPixels,minShadowPixels].every(x=>Number.isFinite(x)&&x>=0)||
       batching==='cell'&&(minPixels||minShadowPixels))throw RangeError('Invalid minimum size for '+key)
    if(minPixels||minShadowPixels)digest.add([minPixels,minShadowPixels])
    digest.add([key,variants,thresholds,motion,cast,receive])
    if(shadowThresholds.some((q,i)=>q!==thresholds[i]))digest.add(shadowThresholds)
  }
  for(const plant of plants){
    const {id,kind,position,scale=1}=plant
    if(!named(id)||ids.has(id))throw Error('Expected a distinct plant ID')
    ids.add(id)
    if(!named(kind)||!Object.hasOwn(species,kind))throw Error('Unknown species '+kind)
    const n=species[kind].variants,s=plant.seed??plantSeed(seed,id)
    const variant=plant.variant??s%n,yaw=plant.yaw??(s/2**32)*2*Math.PI
    if(!u32(s)||!Number.isSafeInteger(variant)||variant<0||variant>=n||!positive(scale)||
      !Number.isFinite(yaw)||!Array.isArray(position)||position.length!==3||!Array.from(position).every(Number.isFinite))
      throw RangeError('Invalid plant '+id)
    const [x,y,z]=position
    rows.push({id,kind,position:[x,y,z],scale,yaw,variant,seed:s,cx:Math.floor(x/cell),cz:Math.floor(z/cell)})
  }
  rows.sort((a,b)=>a.cx-b.cx||a.cz-b.cz||compare(a.kind,b.kind)||a.variant-b.variant||compare(a.id,b.id))
  const batches=[]
  let batch,cells=0
  for(const p of rows){
    digest.add(p)
    const same=batch&&batch.cx===p.cx&&batch.cz===p.cz
    if(!same)cells++
    if(!same||batch.kind!==p.kind||batch.variant!==p.variant){
      batch={cx:p.cx,cz:p.cz,kind:p.kind,variant:p.variant,plants:[]}
      batches.push(batch)
    }
    batch.plants.push(p)
  }
  return {count:rows.length,cells,batches,hash:digest.hex()}
}

// Pixels of the largest individual plant at the near edge of this batch.
// Shadow and mirror cameras choose from their own projection and target.
// A band on either side of the switch prevents alternating every frame.
export function plantLevel(pixels,thresholds,previous,band=.08){
  let i=0
  while(i<thresholds.length){
    const scale=previous==null?1:previous>i?1+band:1-band
    if(pixels>=thresholds[i]*scale)break
    i++
  }
  return i
}

function measure(variant,tapered=false,pivot=0){
  const box=new Box3(),root=tapered&&new Vector3(0,pivot,0)
  const levels=variant.levels.map(level=>{
    const bound=new Box3()
    if(!level.length)throw Error('Empty plant level')
    for(const {geometry:g,material:m} of level){
      if(!g?.attributes.position||!m?.isMaterial)throw TypeError('Expected plant geometry and material')
      if(!g.boundingBox)g.computeBoundingBox()
      bound.union(g.boundingBox)
    }
    // The last vertex can reach an anchor outside the original box.
    if(root)bound.expandByPoint(root)
    box.union(bound)
    return {centre:bound.getCenter(new Vector3()),half:bound.getSize(new Vector3()).multiplyScalar(.5)}
  })
  return {box,levels}
}

function projections({height,isShadow,renderer,camera,sun,shadowCutouts=false}){
  const shadow=c=>sun&&sunShadow(sun,c)
  isShadow??=c=>!!shadow(c)
  if(height==null&&renderer){
    // Choose detail in the final picture, even during compilation.
    // A mirror or shadow pass has a separate output of its own.
    const size=new Vector2()
    height=c=>shadow(c)?.mapSize.y??(c!==camera?renderer.getRenderTarget()?.height:null)??
      Math.max(1,renderer.getDrawingBufferSize(size).y)
  }
  height??=1080
  // Only known sun views with ordinary depth filtering. A change of
  // shadow mode must also rebuild the selected material for a still view.
  const depthOnly=shadowCutouts?c=>{
    const map=renderer?.shadowMap
    const light=shadow(c)
    return light&&!light.filterNode&&isShadow(c)&&map?.transmitted===false&&
      (map.type===PCFShadowMap||map.type===PCFSoftShadowMap)
  }:null
  return {height,isShadow,shadowCutouts:depthOnly}
}

function place(batch,box,packed,motion){
  const {plants}=batch,extent=new Box3(),model=new Matrix4(),point=new Vector3()
  const vertical=new Vector3(0,1,0),rotation=new Quaternion(),tilt=new Matrix4()
  let size=0
  const matrices=new Float32Array(plants.length*16)
  const spheres=[],sizes=[]
  let cell=0
  plants.forEach(({position,yaw,scale,girth=1,depth=girth,up},i)=>{
    model.makeRotationY(yaw)
    if(up){
      rotation.setFromUnitVectors(vertical,point.fromArray(up).normalize())
      model.premultiply(tilt.makeRotationFromQuaternion(rotation))
    }
    model.scale(point.set(scale*girth,scale,scale*depth)).setPosition(...position)
    model.toArray(matrices,i*16)
    const part=box.clone().applyMatrix4(model)
    const metres=(packed?Math.max(box.max.y-box.min.y,(box.max.x-box.min.x)*girth,(box.max.z-box.min.z)*depth):box.max.y-box.min.y)*scale
    size=Math.max(size,metres)
    if(packed){
      if(i>=batch.cells[cell].end)cell++
      // The instance matrix is rounded to float32 on upload. Include
      // that rounding and any declared sway in both bounds.
      const guard=Math.max(1,metres,point.fromArray(position).length(),part.min.length(),part.max.length())*1e-6
      part.expandByScalar(motion+guard)
      batch.cells[cell].bounds.union(part)
      const bound=part.getBoundingSphere(new Sphere())
      bound.margin=motion+guard
      spheres.push(bound)
      sizes.push(metres)
    }else{
      extent.union(part)
    }
  })
  return {size,matrices,spheres,sizes,extent}
}

// Assets stay with the caller. Each variant has levels of ordinary mesh
// parts and an optional array of static parts for field lighting. Matrices
// are fixed per cell by default. With batching:'view', a larger stand
// reuses one draw per kind, variant, level and part across all cells.
// No camera ever rewrites another camera's list of potential casters.
export function plantStand(recipe,assets,options={}){
  const {track=false}=options
  const {height,isShadow,shadowCutouts}=projections(options)
  const full=detailRadius(options.renderer,options.system??'plants')
  const layout=plantLayout(recipe),packed=recipe.batching==='view',plans=[]
  const prepass=recipe.prepass??'off'
  if(prepass!=='off'&&(!packed||!['cutouts','equal'].includes(prepass)))throw RangeError('Use plant prepass cutouts or equal with view batching, or off')
  const batches=packed?viewBatches(layout):layout.batches
  const group=new Group(),field=new Group(),boxes=new Map(),draws=[]
  group.name='Plants';field.name='Plant lighting shapes'
  const point=new Vector3(),sphere=new Sphere()
  const sent=new WeakMap()
  // Optional diagnostic on actual Three draw callbacks. Whole cells are
  // submitted. These counts do not imply that every plant had a lit pixel.
  function mark(renderer,camera,batch){
    const frame=renderer.info.frame
    let current=sent.get(camera)
    if(!current)sent.set(camera,current={frame,batches:new Set()})
    if(current.frame!==frame){current.batches.clear();current.frame=frame}
    current.batches.add(batch)
  }
  let fieldCount=0,casters=0
  for(const batch of batches){
    const {kind,variant,plants}=batch
    const {variants,thresholds=[],shadowThresholds=thresholds,motion=0,cast=true,receive=true}=recipe.species[kind]
    const asset=assets[kind]?.[variant]
    if(assets[kind]?.length!==variants||asset?.levels?.length!==thresholds.length+1)
      throw Error('Missing variant or detail level for '+kind)
    if(!boxes.has(asset))boxes.set(asset,measure(asset))
    const {box,levels:bounds}=boxes.get(asset)
    const {size,matrices,spheres,sizes,extent}=place(batch,box,packed,motion)
    const key=[layout.hash,batch.cx??'*',batch.cz??'*',kind,variant].join('/')
    const make=({geometry,material},name)=>{
      const mesh=new InstancedMesh(geometry,material,plants.length)
      mesh.instanceMatrix.array.set(matrices)
      mesh.name=name
      mesh.userData.sourceId=name
      mesh.userData.noMerge=true
      return mesh
    }
    if(cast&&asset.levels[0].some(part=>part.cast!==false))casters+=plants.length
    if(packed){
      // The compiled layout must not change if the caller edits its recipe.
      const settings={...recipe.species[kind],thresholds:[...thresholds],shadowThresholds:[...shadowThresholds]}
      plans.push({key,batch,asset,cast,receive,matrices,spheres,bounds,sizes,settings})
    }else{
      const bound=extent.expandByScalar(motion).getBoundingSphere(new Sphere())
      const lod=new LOD(),state=new WeakMap(),shown=full?new WeakMap():state
      lod.name=key
      asset.levels.forEach((parts,i)=>{
        const level=new Group()
        for(const part of parts){
          const mesh=make(part,key+'/'+i+'/'+level.children.length)
          mesh.boundingSphere=bound.clone()
          mesh.castShadow=cast&&part.cast!==false
          mesh.receiveShadow=receive&&part.receive!==false
          mesh.userData.noDag=mesh.userData.noField=true
          if(track){
            mesh.onBeforeShadow=(r,o,c,shadow)=>mark(r,shadow,batch)
            mesh.onBeforeRender=(r,scene,c)=>{if(!scene.overrideMaterial?.isShadowPassMaterial)mark(r,c,batch)}
          }
          level.add(mesh)
        }
        level.visible=i===0
        lod.addLevel(level,i)
      })
      lod.update=camera=>{
        const h=typeof height==='function'?height(camera):height
        if(!positive(h))throw RangeError('Invalid plant target height')
        sphere.copy(bound).applyMatrix4(lod.matrixWorld)
        const d=camera.isOrthographicCamera?1:Math.max(camera.near||.001,
          point.setFromMatrixPosition(camera.matrixWorld).distanceTo(sphere.center)-sphere.radius)
        const pixels=size*lod.matrixWorld.getMaxScaleOnAxis()*Math.abs(camera.projectionMatrix.elements[5])*h*.5/d
        const regular=plantLevel(pixels,isShadow(camera)?shadowThresholds:thresholds,state.get(camera))
        state.set(camera,regular)
        // A legacy cell is indivisible. Promote the whole cell when
        // its bound touches the reference distance, also for the sun.
        const near=full&&point.setFromMatrixPosition((options.camera??camera).matrixWorld)
          .distanceTo(sphere.center)-sphere.radius<full
        const next=near?0:regular
        if(full)shown.set(camera,next)
        for(let i=0;i<lod.levels.length;i++)lod.levels[i].object.visible=i===next
      }
      group.add(lod)
      draws.push({batch,state:shown})
    }
    if(asset.field?.length){
      fieldCount+=plants.length
      for(const part of asset.field)field.add(make(part,key+'/field/'+field.children.length))
    }
  }
  const views=packed?plantViews(plans,{height,isShadow,shadowCutouts,track,choose:plantLevel,prepass,full,observer:options.camera}):null
  if(views){
    views.lod.userData.sourceLayout=layout.hash
    group.add(views.lod)
  }
  // Copy through the authored parent's transform just before the shared
  // snapshot. This root stays detached from all raster passes.
  const lighting=()=>{
    group.updateWorldMatrix(true,false)
    field.matrixAutoUpdate=false
    field.matrix.copy(group.matrixWorld)
    field.matrixWorldNeedsUpdate=true
    return field
  }
  function stats(camera){
    const levels=[],digest=checksum()
    let selected=0
    for(const {batch,state} of draws){
      const i=state.get(camera)
      if(i==null)continue
      const n=batch.plants.length
      while(levels.length<=i)levels.push(0)
      levels[i]+=n
      selected+=n
      digest.add(i)
    }
    const last=sent.get(camera)
    let submitted
    if(last){
      const ids=checksum()
      let plants=0
      for(const {batch} of draws)if(last.batches.has(batch))for(const p of batch.plants){
        ids.add(p.id)
        plants++
      }
      submitted={frame:last.frame,plants,hash:ids.hex()}
    }
    return {selected,levels,hash:digest.hex(),submitted}
  }
  return {group,lighting,layout,selection:views?.selection??stats,release:views?.release,stats:()=>({plants:layout.count,cells:layout.cells,
    batches:batches.length,hash:layout.hash,casters,field:fieldCount,prepass}),
    dispose(){
      views?.dispose()
      group.removeFromParent()
      for(const root of [group,field])root.traverse(o=>{if(o.isInstancedMesh)o.dispose()})
    }}
}

// Streamed stands keep their geometry, materials and per-view buffers.
// Nearby cells can be replaced between frames without changing the set
// of models or their levels. Coordinates and focus are in stand space.
// Local scale is [girth,1,depth] times scale. Yaw happens before aligning
// +Y to optional up. A model can opt into per-instance linear RGB tint
// and one scalar variation for its material.
export function plantPopulation(models,options={}){
  const {focus,wind,taper,prepass='off',capacity=256,track=false,clipRadius=0,localFrame=false,shadowSlack=0,shadowInputs='all'}=options
  if(!['all','placement'].includes(shadowInputs))throw RangeError('Use shadowInputs all or placement')
  if(taper&&wind)throw RangeError('Pass the taper to the plant wind')
  const deformation=taper?{position:placementMotion(focus,taper),taperEnd:taper.far,motion:0}:wind
  // Extra roots must collapse to a point in the vertex shader. A
  // second observer-dependent material or mesh needs an exact list.
  if(!Number.isFinite(shadowSlack)||shadowSlack<0||shadowSlack&&(!focus?.isVector3||!positive(deformation?.taperEnd)||
     clipRadius||models.some(a=>a.interior||a.detail?.closeRadius)))throw RangeError('Invalid tapered shadow margin')
  if(typeof localFrame!=='boolean'||localFrame&&!focus?.isVector3)throw RangeError('A local plant frame requires a focus')
  // Only specify this when the material itself clips to this sphere.
  if(clipRadius!==0&&(!focus||!positive(clipRadius)))throw RangeError('Invalid plant clip radius')
  if(!models.length||!Number.isSafeInteger(capacity)||capacity<1||!['off','cutouts','equal'].includes(prepass))
    throw RangeError('Invalid plant population')
  if(wind&&(!wind.position?.isNode||!positive(wind.motion)))throw RangeError('Invalid plant wind')
  const batch=kind=>({kind,variant:0,plants:[],cells:[],active:[],used:0})
  const three=a=>a?.length===3&&Number.isFinite(a[0])&&Number.isFinite(a[1])&&Number.isFinite(a[2])
  const plans=models.map((asset,i)=>{
    const {id,detail={},levels}=asset
    const {thresholds=[],shadowThresholds=thresholds,cast=true,receive=true,motion=0,closeRadius}=detail
    // An optional extra first level refines the finest projected mesh
    // only near the placement. Its bounds participate in every pass.
    const close2=closeRadius===undefined?0:closeRadius*closeRadius
    if(detail.matchShadow!==undefined&&typeof detail.matchShadow!=='boolean')throw RangeError('Invalid shadow match')
    if(closeRadius!==undefined&&(!focus||!positive(closeRadius)||!positive(close2)))throw RangeError('Invalid close radius')
    if(!named(id)||!cuts(thresholds)||!cuts(shadowThresholds)||shadowThresholds.length!==thresholds.length||
       (asset.variation!==undefined&&typeof asset.variation!=='boolean')||
       levels.length!==thresholds.length+(close2?2:1)||!Number.isFinite(motion)||motion<0)
      throw RangeError('Invalid plant model '+i)
    // An optional second material for whole instances well inside
    // the observer's transition. Keep one history per placement.
    if(asset.interior!==undefined&&(!focus||!positive(asset.interior)||!levels.every(parts=>parts.every(p=>p.interior?.isMaterial))))
      throw RangeError('Invalid interior plant material or radius')
    const {box,levels:bounds}=measure(asset,!!deformation?.taperEnd,taper?.pivot)
    const settings={...detail,thresholds,shadowThresholds,motion:Math.max(motion,wind?.motion??0)}
    return {key:id+'/'+i,batch:batch(id),capacity,reserve:capacity,asset,close2,interior:asset.interior,cast,receive,box,bounds,settings}
  })
  const full=detailRadius(options.renderer,options.system??'plants')
  const virtual=options.virtual??virtualOf(options.renderer)
  const asked={...projections(options),virtual,sun:options.sun,renderer:options.renderer,focus,track,wind:deformation,prepass,localFrame,shadowSlack,shadowInputs,includeView:options.includeView,clipRadius,
    choose:plantLevel,full,observer:options.camera},ordinary=()=>plantViews(plans,asked)
  // first: what these draw is made into clusters before other things.
  // What has no taper of its own is not dropped at the end of its reach by
  // them, but shrinks away before. ease: the share of the reach at which that
  // begins, if not the usual one. (Scene checker.)
  const shrinks=!!virtual&&!deformation?.taperEnd&&!clipRadius&&models.every(a=>!a.visibilityNode)
  const views=virtual?virtualViews(plans,{...asked,stand:ordinary,first:options.first,ease:shrinks&&options.ease?options.ease:!deformation?.taperEnd}):ordinary()
  const field={root:new Group(),matrices:new Map(),revision:0}
  field.root.name='Streamed plant lighting'
  for(const p of plans){
    p.templates=(p.asset.field??[]).map(({geometry,material},i)=>{
      const mesh=new Mesh(geometry,material)
      mesh.name=p.key+'/light/'+i
      field.root.add(mesh)
      field.matrices.set(mesh,[])
      return mesh
    })
  }
  // A worker page that stays resident can keep its placement data.
  // The token belongs to this particular stand (its model bounds and
  // motion limits). Editing the original rows never edits the snapshot.
  const prepared=new WeakMap()
  function build(cell){
    if(!cell?.[Symbol.iterator])throw TypeError('Invalid plant cell')
    const groups=new Map()
    for(const p of cell){
      const {model,position,scale,yaw,girth=1,depth=girth,up,tint,variation,reach}=p
      if(!Number.isInteger(model)||!plans[model]||!positive(scale)||!positive(girth)||!positive(depth)||
        !Number.isFinite(yaw)||!named(p.id)||focus&&!positive(reach)||(taper||shadowSlack)&&reach<deformation.taperEnd||
        up!==undefined&&(!three(up)||!positive(up[0]**2+up[1]**2+up[2]**2))||
        variation!==undefined&&(!plans[model].asset.variation||!Number.isFinite(variation)||!Number.isFinite(Math.fround(variation)))||
        tint!==undefined&&(!plans[model].asset.tinted||!three(tint)||!(tint[0]>=0&&tint[1]>=0&&tint[2]>=0))||
        !three(position))throw RangeError('Invalid plant placement')
      const rows=groups.get(model)
      if(rows)rows.push(p);else groups.set(model,[p])
    }
    return placedPage(groups,plans)
  }
  function prepare(cell){
    const token={}
    prepared.set(token,build(cell))
    return token
  }
  let count=0,revision=0,appends=0,published=[]
  // For the ordinary draws: the plants of each model in one list, and where
  // the pages lie in it.
  function arrange(list){
    // Workers normally append to the previous publication. Every
    // member and model offset of that prefix stays valid. Keep it
    // intact while building the next one, including on an error.
    const extend=published.length>0&&published.length<=list.length&&published.every((p,i)=>p.page===list[i][0].page)
    const pages=extend?published.slice():[]
    const rows=plans.map(p=>{
      const next=batch(p.asset.id)
      if(extend){
        next.plants=p.batch.plants.slice()
        next.cells=p.batch.cells.slice()
      }
      return next
    })
    for(let at=pages.length;at<list.length;at++){
      const chunks=list[at]
      // Keep both traversals in publication order. A view can drop a
      // whole page before gathering the surviving runs for each model.
      const members=[]
      let count=0,casters=0
      for(const chunk of chunks){
        const {plants,cells}=rows[chunk.model],start=plants.length
        for(const p of chunk.plants)plants.push(p)
        const member={start,end:plants.length,bounds:chunk.bounds,chunk,index:cells.length}
        cells.push(member)
        members.push(member)
        count+=chunk.count
        if(plans[chunk.model].cast)casters+=chunk.count
      }
      pages.push({page:chunks[0].page,members,count,casters})
    }
    return {rows:rows.map(batch=>({batch})),pages,
      kept(){
        if(extend&&published.length<pages.length)appends++
        published=pages
      }}
  }
  // Where something came or went that the eye can see (render/changes.js).
  // What lies beyond its reach is not drawn, and what shrinks away before that
  // is less than a twentieth of its size over the last eighth of the way.
  const late=(from,to)=>from+(to-from)*.87
  const share=shrinks&&!full?late(options.ease||virtual.ease,1):1,end=taper&&!full?late(taper.near,taper.far):Infinity
  let shown=new Set()
  function differences(list){
    const now=new Set(list),boxes=[]
    const seen=({positions:p,reaches},bounds)=>!focus||reaches.some((r,i)=>
      (p[3*i]-focus.x)**2+(p[3*i+1]-focus.y)**2+(p[3*i+2]-focus.z)**2<Math.min(Math.max(r,full)*share,end)**2)&&
      !(clipRadius&&bounds().distanceToPoint(focus)>=clipRadius)
    for(const [these,others] of [[shown,now],[now,shown]])for(const chunks of these)
      if(!others.has(chunks))for(const c of chunks)if(seen(c,()=>c.bounds))boxes.push(c.bounds)
    shown=now
    return boxes
  }
  function replace(cells){
    const list=[]
    for(const cell of cells){
      const chunks=prepared.get(cell)??build(cell)
      if(chunks.length)list.push(chunks)
    }
    const news=differences(list)
    if(virtual)views.replace(list,arrange,news)
    else{
      const {rows,pages,kept}=arrange(list)
      views.replace(rows,pages)
      kept()
    }
    count=0
    // The lighting field gets the cells' own matrices, a list of them a model.
    const lit=plans.map(p=>p.templates.length?[]:null)
    for(const chunks of list)for(const c of chunks){count+=c.count;lit[c.model]?.push(c.matrices)}
    plans.forEach((p,i)=>{for(const mesh of p.templates)field.matrices.set(mesh,lit[i])})
    revision++
    field.revision=revision
    return news
  }
  return {group:views.lod,full,shrinks,prepare,replace,get settled(){return views.settled??true},get clusters(){return !!views.clusters},get relieved(){return !!views.relieved},field:field.matrices.size?field:null,selection:views.selection,shadows:views.shadows,release:views.release,
    stats:()=>({count,revision,appends,prepass,shadowInputs,capacity:plans.map(p=>p.capacity),...views.stats&&{virtual:views.stats()}}),
    dispose(){views.lod.removeFromParent();views.dispose()}}
}
