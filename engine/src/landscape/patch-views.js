import {Box3,Frustum,LOD,Matrix4,Mesh} from "../../node_modules/three/build/three.webgpu.js"
import {visibilityProjection} from '../render/history.js'
import {markRange} from '../render/update-range.js'
import {PATCH_FLOATS} from './pyramid.js'

// Visit a small square before moving along the row. A four by
// four block uses just 25 distinct vertices for its 32 triangles.
// Keep the two original triangles in every cell, including the
// partial blocks of a grid whose width is not a multiple of four.
export function patchIndices(cells){
  const row=cells+1,index=[]
  for(let z=0;z<cells;z+=4)for(let x=0;x<cells;x+=4){
    const endZ=Math.min(z+4,cells),endX=Math.min(x+4,cells)
    for(let j=z;j<endZ;j++)for(let i=x;i<endX;i++){
      const a=j*row+i
      index.push(a,a+row,a+1,a+1,a+row,a+row+1)
    }
  }
  return index
}

// Index by physical atlas slot. Eviction or a failed upload must
// never leave an old decision attached to the next tile. The vertex
// grid (including the skirt) stays between the outer texel centres.
// The two control samples come from the same slots as the heights.
export function emptyHabitat(slots,columns,side,channel,sediment=false){
  if(!Number.isInteger(channel)||channel<0||channel>3)throw RangeError('Invalid habitat channel')
  const empty=new Uint8Array(slots)
  function write(slot,control,blanket){
    empty[slot]=0
    if(control?.length!==side*side*4)return
    for(let k=channel;k<control.length;k+=4)if(control[k])return
    if(sediment&&blanket)for(let k=0;k<blanket.length;k++)if(blanket[k])return
    empty[slot]=1
  }
  const clear=(p,i)=>empty[(p[i]+columns*p[i+1])/side]===1
  function test(p,i){
    return clear(p,i+4)&&clear(p,i+8)
  }
  return {write,test}
}

// Allow the full excursion between the two resident height tiles, even
// if one is a distant fallback. Both vertex grids stay inside the same
// XZ rectangle during the morph. The skirt and curvature can lower it.
export function patchBounds(out,patches,extents,count,cells,eye,curve,skirt){
  for(let i=0;i<count;i++){
    const k=i*PATCH_FLOATS,x=patches[k],z=patches[k+1],s=patches[k+2]
    const dx=Math.max(Math.abs(x-eye.x),Math.abs(x+s-eye.x))
    const dz=Math.max(Math.abs(z-eye.z),Math.abs(z+s-eye.z))
    const bend=(dx*dx+dz*dz)*curve,edge=skirt*s/cells
    const low=extents[2*i]-Math.max(bend,0)-Math.max(edge,0)
    const high=extents[2*i+1]-Math.min(bend,0)-Math.min(edge,0)
    const box=out[i]??=new Box3()
    box.min.set(x,low,z)
    box.max.set(x+s,high,z+s)
    const guard=Math.max(1,dx,dz,Math.abs(x),Math.abs(z),Math.abs(low),Math.abs(high),s)*2e-6
    box.expandByScalar(guard)
  }
}

// Use the reduced material only when every corner lies farther
// along -Z than its last transition. Camera depth underestimates
// Euclidean distance. Allow for roundoff in the model-view multiply.
function beyond(box,m,limit){
  const {min,max}=box
  const x=m[2]*(m[2]>0?max.x:min.x)
  const y=m[6]*(m[6]>0?max.y:min.y)
  const z=m[10]*(m[10]>0?max.z:min.z)
  const guard=1e-5*(Math.abs(x)+Math.abs(y)+Math.abs(z)+Math.abs(m[14])+1)
  return -(x+y+z+m[14])>limit+guard
}

// The eye can have a shadow pass nested inside it. Keep every
// instance list independent. Never ask for new tiles from here.
// unseen: a byte a patch, 1 for ground that lies hidden from the place the
// patches were chosen for. A camera that stands there leaves it out.
export function patchViews(geometry,material,{patches,extents,unseen=null,cells,eye,curve,skirt,depth=null,distant=null,absent=null,light=null,preparing=null}){
  if(distant&&(!Number.isFinite(distant.from)||distant.from<=0||!distant.material))throw RangeError('Invalid distant patch material')
  const object=new LOD(),states=new Map(),boxes=[]
  // Compare all fields as raw words, including atlas addresses,
  // the parent slope and the signs of zeros.
  const words=array=>new Uint32Array(array.buffer,array.byteOffset,array.length)
  const source=words(patches)
  const projection=new Matrix4(),view=new Matrix4(),frustum=new Frustum(),unmoved=new Matrix4()
  let last,count=0,chosen=null
  // Measure only on request. Use the actual compacted lists, including
  // nested passes. A page used by several views counts once, with the
  // main camera taking precedence over other views and then shadows.
  let records,active,main,shadow
  function begin(camera,track){
    main=track?camera:null
    shadow=typeof track==='function'?track:null
    active=null
    if(!track)return null
    const size=patches.length/PATCH_FLOATS
    records??={gap:new Uint8Array(size),distance:new Float64Array(size),use:new Uint8Array(size)}
    active=records
    active.use.fill(0)
    return active
  }
  function usage(){
    if(!active)return null
    const group=()=>({patches:0,fallbackPatches:0,fallback4x:0,nearestFallback:null})
    const groups=[group(),group(),group(),group()]
    for(let i=0;i<count;i++){
      const g=groups[active.use[i]]
      g.patches++
      if(active.gap[i]){
        g.fallbackPatches++
        if(active.gap[i]===2)g.fallback4x++
        g.nearestFallback=Math.min(g.nearestFallback??Infinity,active.distance[i])
      }
    }
    const [unused,shadowOnly,other,eye]=groups
    return {eye,other,shadowOnly,unused}
  }
  function draw(material,depth){
    const g=geometry.clone(),mesh=new Mesh(g,material)
    mesh.name='Ground patches'
    mesh.frustumCulled=false
    mesh.userData.noDag=mesh.userData.noField=mesh.userData.noMerge=true
    object.add(mesh)
    mesh.updateWorldMatrix(false,false)
    const buffer=g.getAttribute('lsPatch').data
    return {mesh,buffer,words:words(buffer.array),length:0,start:Infinity,end:0,detach:depth?.attach(mesh)}
  }
  function make(camera){
    const base=draw(material,depth)
    const perspective=camera.isPerspectiveCamera&&!camera.isArrayCamera
    const far=distant&&perspective?draw(distant.material,distant.depth):null
    const plain=absent&&perspective?draw(absent.material,absent.depth):null
    const state={base,far,plain,draws:[base,far,plain].filter(Boolean)}
    states.set(camera,state)
    return state
  }
  object.update=camera=>{
    const state=states.get(camera)??make(camera)
    if(last&&last!==state)for(const {mesh} of last.draws)mesh.visible=false
    light?.hide()
    last=state
    const {base,far,plain,draws}=state
    projection.multiplyMatrices(visibilityProjection(camera),camera.matrixWorldInverse).multiply(object.matrixWorld)
    frustum.setFromProjectionMatrix(projection,camera.coordinateSystem,camera.reversedDepth)
    if(far)view.multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld)
    const warm=(active||draws.length>1)&&preparing?.()
    const use=active&&!warm?active.use:null
    const kind=use?(camera===main?3:shadow?.(camera)?1:2):0
    const at=camera.matrixWorld.elements,hides=!!chosen&&camera.isPerspectiveCamera&&!camera.isArrayCamera&&
      at[12]===chosen[0]&&at[13]===chosen[1]&&at[14]===chosen[2]&&object.matrixWorld.equals(unmoved)
    state.hides=hides
    for(const d of draws){d.length=d.end=0;d.start=Infinity}
    for(let i=0;i<count;i++){
      if(hides&&unseen[i]||!frustum.intersectsBox(boxes[i]))continue
      if(use&&use[i]<kind)use[i]=kind
      const first=i*PATCH_FLOATS
      const d=far&&beyond(boxes[i],view.elements,distant.from)?far:plain&&absent.test(patches,first)?plain:base
      const {words:a,length}=d
      d.length+=PATCH_FLOATS
      let j=0
      while(j<PATCH_FLOATS&&a[length+j]===source[first+j])j++
      if(j===PATCH_FLOATS)continue
      if(d.start===Infinity)d.start=length
      d.end=d.length
      for(;j<PATCH_FLOATS;j++)a[length+j]=source[first+j]
    }
    // Warm all variants even when the starting view needs just one.
    const warmVariants=draws.length>1&&warm
    // Where the pass allows it the same patches are lit by the pixel.
    // A list that is not drawn itself keeps its edits until it is.
    const lit=light?.show(object,camera,draws,!!preparing?.())
    for(const {mesh,buffer,length,start,end} of draws){
      mesh.material.shadowSide=material.shadowSide
      mesh.layers.mask=object.layers.mask
      if(mesh.userData.depthTwin)mesh.userData.depthTwin.layers.mask=object.layers.mask
      mesh.castShadow=object.castShadow
      mesh.receiveShadow=object.receiveShadow
      mesh.visible=!lit&&(length>0||!!warmVariants)
      mesh.geometry.instanceCount=warmVariants?1:length/PATCH_FLOATS
      markRange(buffer,start,end)
    }
  }
  // from: the place unseen holds for, if it does.
  function update(n,from=null){
    count=n
    chosen=unseen&&from?[...from]:null
    patchBounds(boxes,patches,extents,count,cells,eye.value,curve.value,skirt.value)
  }
  function stats(){
    return [...states].map(([camera,{base,far,plain,hides}])=>{
      const distant=(far?.length??0)/PATCH_FLOATS,without=(plain?.length??0)/PATCH_FLOATS
      return {camera:camera.id,orthographic:!!camera.isOrthographicCamera,patches:base.length/PATCH_FLOATS+distant+without,distant,without,...hides&&{hides}}
    })
  }
  function release(camera){
    const state=states.get(camera)
    if(!state)return
    if(last===state)last=null
    for(const {mesh,detach} of state.draws){
      detach?.()
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.dispose()
    }
    states.delete(camera)
    light?.release(camera)
  }
  return {object,stats,begin,usage,update,release,dispose(){for(const c of states.keys())release(c)}}
}
