import * as T from "../../node_modules/three/build/three.webgpu.js"
import {registerShadowBlock} from '../render/shadow-layer.js'
import {treeStride} from './forest.js'
import {treeCardMaterial,treeShadowMaterial} from '../render/tree-cards.js'
import {streamedDepth} from '../render/merged-draw.js'
import {canopyShadow} from '../render/canopy-shadow.js'
import {drawRanges,drawsTogether} from '../render/draw-ranges.js'
import {geometryPool} from '../render/geometry-pool.js'
import {together} from '../render/changes.js'

// A distant capture looks at the shadow camera. Only the mesh fade
// depends on the eye. Beyond its outer end every fragment is eligible,
// including the displaced branch tips. The nearest margin at an anchor
// bounds how far the eye can move without checking the roots again.
export function fixedTreeBlock(geometry,{focus,detail}){
  const {minimum,maximum,ratio,fade=0}=detail
  const centre=new T.Vector3()
  const sites=geometry.attributes.treeSite.data
  const {array,version}=sites,count=geometry.instanceCount
  let margin=0
  return ()=>{
    if(geometry.attributes.treeSite.data!==sites||version!==sites.version||count!==geometry.instanceCount)return false
    if(centre.distanceTo(focus)<margin)return true
    let room=Infinity
    for(let i=0;i<count*treeStride;i+=treeStride){
      const range=Math.hypot(focus.x-array[i],focus.y-array[i+1],focus.z-array[i+2])
      const end=Math.min(maximum,Math.max(minimum,array[i+3]*ratio))+fade
      // Include slack for rounded uniforms, even far from the origin.
      const scale=Math.max(Math.abs(focus.x),Math.abs(focus.y),Math.abs(focus.z),range,end)
      room=Math.min(room,range-end-Math.max(1,scale*1e-5))
      if(!(room>0))return false
    }
    centre.copy(focus)
    margin=room
    return true
  }
}

// A large block sphere can touch the sun map with every tree outside.
// Require a projected tree centre before spending a pass on a layer.
// This is only a cost test. Without a layer all blocks still draw
// with the static casters. Recheck when either transform changes.
function treeInMap(mesh,camera){
  const clip=new T.Matrix4(),point=new T.Vector3()
  let last,inside
  return ()=>{
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrixWorld)
    if(last?.equals(clip))return inside
    last??=new T.Matrix4()
    last.copy(clip)
    const {attributes,instanceCount}=mesh.geometry,a=attributes.treeSite.data.array
    const near=camera.coordinateSystem===T.WebGPUCoordinateSystem?0:-1
    inside=false
    for(let i=0;i<instanceCount*treeStride;i+=treeStride){
      point.set(a[i],a[i+1]+a[i+3]*.5,a[i+2]).applyMatrix4(clip)
      if(Math.abs(point.x)<=1&&Math.abs(point.y)<=1&&point.z>=near&&point.z<=1){
        inside=true
        break
      }
    }
    return inside
  }
}

// Combine adjacent pages in a single instanced draw. Only a block
// whose membership changed needs repacking. The same bounds are used
// when culling the colour and the sun's views. With a WebGPU renderer all
// blocks share one buffer and are one object for Three (draw-ranges.js).
export function distantForest(source,atlas,{span=4,skyView=null,near=null,renderer,sun,canopy=null,crowns=null,tints=null,light,cover=null,depth=false,cacheBlocks=false}={}){
  if(![false,true,'equal'].includes(depth))throw RangeError('Invalid forest depth mode')
  if(typeof cacheBlocks!=='boolean')throw RangeError('Invalid tree shadow cache setting')
  const {region,radius}=source
  const material=treeCardMaterial(atlas,{radius,skyView,near,crowns,tints,light})
  const cardLight={indirect:light?.indirect??false,filter:material.userData.irradianceFilter??'load',
    screenWeight:material.userData.irradianceScreenWeight??1}
  const early=depth?streamedDepth(material,{equal:depth==='equal'}):null
  const shade=canopy&&canopyShadow(renderer,sun,radius,canopy,treeShadowMaterial(atlas))
  const object=new T.Group(),blocks=new Map(),dirty=new Set()
  const plane=new T.PlaneGeometry()
  object.name='Forest'
  if(near)object.add(near.object)
  let total=0,updates=0,bytes=0,packed=new Float32Array(0)
  const shared=drawsTogether(renderer)?stand():null
  const reach=atlas.bounds.reduce((r,b)=>Math.max(r,Math.hypot(b.width*.5,b.height*.5+Math.abs(b.offset))),0)
  function change(p,news){
    const key=Math.floor(p.x/span)+','+Math.floor(p.z/span)
    let block=blocks.get(key)
    const before=block?.pages.get(p.key)
    if(before)news.push(around(before.data))
    if(p.removed||!p.data.length){
      if(!block?.pages.delete(p.key))return
    }else{
      if(!block){
        block={key,pages:new Map()}
        blocks.set(key,block)
      }
      block.pages.set(p.key,p)
      news.push(around(p.data))
    }
    dirty.add(block)
  }
  function stand(){
    const g=new T.InstancedBufferGeometry().copy(plane),count=plane.index.count
    const rows=new T.InstancedInterleavedBuffer(new Float32Array(treeStride),treeStride)
    g.setAttribute('treeSite',new T.InterleavedBufferAttribute(rows,4,0))
    g.setAttribute('treeForm',new T.InterleavedBufferAttribute(rows,4,4))
    const pool=geometryPool(renderer,g,{rows:['treeSite','treeForm'],name:'Trees'}),ranges=drawRanges()
    const whole=on=>{
      g.setDrawRange(0,on?count:0)
      g.instanceCount=on?pool.whole().rows:1
    }
    whole(false)
    const mesh=new T.Mesh(g,material)
    mesh.castShadow=mesh.receiveShadow=true
    mesh.raycast=()=>{}
    mesh.userData.noDag=mesh.userData.noField=mesh.userData.noMerge=true
    mesh.name='Trees'
    ranges.drive(mesh,{whole})
    object.add(mesh)
    early?.attach(mesh)
    if(early)ranges.drive(mesh.userData.depthTwin,{whole})
    shade?.add(g,m=>ranges.drive(m,{whole}))
    // This one lays them flat on the ground, away from their bounds.
    cover?.add(g,m=>ranges.drive(m,{whole,every:true}))
    return {pool,ranges,mesh,count}
  }
  function release(block){
    if(block.part){
      total-=block.part.instances
      shared.ranges.remove(block.part)
      shared.pool.give(block.part)
      block.part=null
    }
    const mesh=block.mesh
    if(!mesh)return
    total-=mesh.geometry.instanceCount
    bytes-=mesh.geometry.attributes.treeSite.data.array.byteLength
    block.removeBlock?.()
    block.removeDepth?.()
    block.removeCaster?.()
    block.removeCover?.()
    object.remove(mesh)
    mesh.geometry.dispose()
    // Three keeps a mesh it has drawn until it is told. (Scene checker.)
    mesh.dispose()
    block.mesh=null
  }
  const pos=new T.Vector3(),box=new T.Box3(),stem=new T.Box3()
  function rebuild(block){
    if(!block.pages.size){
      release(block)
      blocks.delete(block.key)
      return
    }
    const pages=[...block.pages.values()].sort((a,b)=>a.x-b.x||a.z-b.z)
    const n=pages.reduce((s,p)=>s+p.data.length,0)/treeStride
    if(shared){place(block,pages,n);return}
    let g=block.mesh?.geometry
    if(!g||g.attributes.treeSite.data.count<n){
      release(block)
      g=new T.InstancedBufferGeometry().copy(plane)
      const array=new Float32Array(Math.ceil(n/512)*512*treeStride)
      const buffer=new T.InstancedInterleavedBuffer(array,treeStride)
      g.setAttribute('treeSite',new T.InterleavedBufferAttribute(buffer,4,0))
      g.setAttribute('treeForm',new T.InterleavedBufferAttribute(buffer,4,4))
      const mesh=block.mesh=new T.Mesh(g,material)
      mesh.castShadow=mesh.receiveShadow=true
      mesh.userData.noDag=mesh.userData.noField=mesh.userData.noMerge=true
      mesh.name='Trees '+block.key
      bytes+=array.byteLength
      object.add(mesh)
      block.removeDepth=early?.attach(mesh)
      block.removeCaster=shade?.add(g)
      block.removeCover=cover?.add(g)
    }else total-=g.instanceCount
    const data=g.attributes.treeSite.data
    pack(pages,data.array)
    data.needsUpdate=true
    g.instanceCount=n
    if(cacheBlocks&&near&&!near.band&&sun?.isDirectionalLight){
      const fixed=fixedTreeBlock(g,near),mesh=block.mesh,camera=sun.shadow.camera
      // An equal-depth prepass installs its own colour material.
      const caster=mesh.material,shape=atlas.shape,version=shape.version,inMap=treeInMap(mesh,camera)
      block.removeBlock?.()
      block.removeBlock=registerShadowBlock(camera,mesh,()=>{
        const y=camera.matrixWorld.elements[9]
        return y>0&&y<.3&&mesh.geometry===g&&mesh.material===caster&&
          atlas.shape===shape&&shape.version===version&&fixed()
      },inMap)
    }
    g.boundingBox=box.clone()
    g.boundingSphere=box.getBoundingSphere(new T.Sphere())
    total+=n
    updates++
  }
  function place(block,pages,n){
    const {pool,ranges,count}=shared
    if(block.part&&!pool.resize(block.part,n))release(block)
    if(block.part)total-=block.part.instances
    else block.part=ranges.add(pool.take(n,{room:Math.ceil(n/512)*512}))
    if(packed.length<n*treeStride)packed=new Float32Array(Math.ceil(n*1.5)*treeStride)
    pack(pages,packed)
    pool.write(block.part,'treeSite',packed.subarray(0,n*treeStride))
    Object.assign(block.part,{first:0,count,instances:n,instance:block.part.row,
      box:[box.min.x,box.min.y,box.min.z,box.max.x,box.max.y,box.max.z]})
    ranges.changed()
    total+=n
    updates++
  }
  // The trees of these pages one after the other, and the box around them.
  function pack(pages,out){
    let offset=0
    box.makeEmpty()
    for(const p of pages){
      const a=p.data
      out.set(a,offset)
      offset+=a.length
      around(a,box)
    }
  }
  // What the trees of a page take up, with what is in the box.
  function around(a,box=new T.Box3()){
    for(let i=0;i<a.length;i+=treeStride){
      const height=a[i+3]
      pos.set(a[i],a[i+1]+height*.5,a[i+2])
      const r=height*Math.max(1,a[i+5])*reach
      stem.min.copy(pos).addScalar(-r)
      stem.max.copy(pos).addScalar(r)
      box.union(stem)
    }
    return box
  }
  // How many blocks each of them draws, as one object or as many.
  const counted=s=>s&&{...s.stats(),...shared?{blocks:blocks.size}:null}
  return {object,field:near?.field,measure:near?.measure,
    // Returns what that changes (render/changes.js).
    update(x,z,eye){
      const news=[]
      region.update(x,z)
      region.flush(p=>change(p,news))
      for(const block of dirty)rebuild(block)
      const changed=dirty.size>0
      if(changed&&!shared)object.children.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
      dirty.clear()
      shade?.update(eye,changed,region.settled)
      cover?.update(eye,changed,region.settled)
      return together(near?.update(eye)??false,news.length>0&&news)
    },
    get settled(){return region.settled&&(near?.settled??true)},
    stats:()=>({...region.stats(),trees:total,blocks:blocks.size,bytes:shared?.pool.stats().bytes??bytes,updates,depth:early?shared?blocks.size:early.meshes.length:0,equalDepth:depth==='equal',atlas:atlas.stats(),cacheBlocks:cacheBlocks&&!shared&&!near?.band,crowns:material.userData.crowns,cardLight,canopy:counted(shade),cover:counted(cover),near:near?.stats()}),
    dispose(){
      object.removeFromParent()
      for(const block of blocks.values())release(block)
      blocks.clear()
      early?.restore()
      shade?.dispose()
      cover?.dispose()
      if(shared){shared.mesh.removeFromParent();shared.pool.dispose()}
      near?.dispose()
      material.dispose();plane.dispose();region.dispose();atlas.dispose()
    }}
}
