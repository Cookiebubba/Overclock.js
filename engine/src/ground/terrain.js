import {Mesh,MeshStandardNodeMaterial,Vector3,Vector4,Matrix4,BufferGeometry,BufferAttribute,StreamDrawUsage} from "../../node_modules/three/build/three.webgpu.js"
import {compileSamples} from '../render/compile-samples.js'
import {surfaceIndex} from '../queries.js'
import {normalWorldGeometry,uniform} from "../../node_modules/three/build/three.tsl.js"
import {grains} from './grains.js'
import {groundLook} from './surface.js'
import {refineTerrain} from './refine.js'
import {block,units} from './bed.js'
import {createGroundWorld} from './world.js'
import {terrainGrid,gridTerrain,mantleShift,gridAdvance} from './grid-terrain.js'
import {surfaceAt} from '../terrain/collision.js'

// While the original terrain is virtual, its first edited draw can need
// a different vertex layout and shadow pipeline. Register one example per
// material/layout for world.compile(), without creating an edit or drawing
// any triangles. Keep the sample alive until unload, like ground-patches.
export function registerGroundLayout(mesh){
  if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||Array.isArray(mesh.material))
    throw RangeError('Expected one stationary ground mesh with one material')
  const geometry=new BufferGeometry()
  for(const [name,{itemSize}] of Object.entries(mesh.geometry.attributes))
    geometry.setAttribute(name,new BufferAttribute(new Float32Array(itemSize),itemSize).setUsage(StreamDrawUsage))
  geometry.setIndex(new BufferAttribute(new Uint32Array(),1).setUsage(StreamDrawUsage))
  const sample=new Mesh(geometry,mesh.material)
  sample.userData.noVirtual=sample.userData.movingShadow=true
  sample.castShadow=mesh.castShadow
  sample.receiveShadow=mesh.receiveShadow
  sample.layers.mask=mesh.layers.mask
  const unregister=compileSamples(mesh,[sample])
  return ()=>{
    unregister()
    sample.removeFromParent()
    geometry.dispose()
    sample.dispose()
  }
}

// Ordinary ground material. It works on the game's original triangles
// without any deformation system. One shared grain map per material.
export function terrainFinish(world,bedColour=[.105,.077,.051]){
  const grain=grains(world.seed),material=new MeshStandardNodeMaterial()
  const moisture=uniform(new Vector4()),state=uniform(new Vector4())
  groundLook(material,world.material,world.snowMaterial,grain,normalWorldGeometry,state,moisture,bedColour)
  function update(){
    const {wet,ice,snowWet,snowIce}=world.moisture
    moisture.value.set(wet,ice,snowWet,snowIce)
    const rise=world.uniformRise??0,depth=Math.max(0,(world.uniformDepth??1)+rise)
    state.value.set(0,world.material.snow?depth:rise,depth,0)
  }
  update()
  return {material,update,dispose(){material.dispose();grain.dispose()}}
}

// Let the engine index the original triangle surface on first contact.
// Never query the edited mesh as its own rest height. Extend the rim
// outside the bounds for samples in a brush's halo.
function originalHeight(mesh){
  const root=new Mesh(mesh.geometry,mesh.material)
  mesh.updateWorldMatrix(true,false)
  root.matrixWorld.copy(mesh.matrixWorld)
  const index=surfaceIndex([{root}],{},{})
  const {min,max}=root.geometry.boundingBox.clone().applyMatrix4(root.matrixWorld)
  const probe=new Vector3(),options={above:0,below:max.y-min.y+2,heightOnly:true}
  return (x,z)=>{
    probe.set(Math.max(min.x,Math.min(max.x,x)),max.y+1,Math.max(min.z,Math.min(max.z,z)))
    return index.at(probe,options)??min.y
  }
}

// Give any stationary terrain mesh the material. Supply a shared world
// for terrain split across meshes. If a game has a ground routine, it
// supplies the initial TOP of the mantle. Keep the original mesh and all
// its attribute values until there is a reason to change the geometry.
export function dressGround(mesh,options={}){
  if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||Array.isArray(mesh.material))
    throw RangeError('Expected one stationary terrain mesh with one material')
  const grid=options.grid&&terrainGrid(mesh,options.grid,options.world?.cell??options.cell??.015)
  const {depth=.16,keepMaterial=false}=options
  const heightAt=options.heightAt??(options.bed===undefined&&!options.world?
    grid?.heightAt??originalHeight(mesh):null)
  const bed=heightAt?(x,z)=>heightAt(x,z)-(typeof depth==='function'?depth(x,z):depth):options.bed
  const world=options.world??createGroundWorld({...options,depth,bed})
  const {cell}=world
  const source=mesh.geometry,original=mesh.material,shadow=mesh.userData.movingShadow
  const finish=keepMaterial?null:terrainFinish(world)
  if(finish)mesh.material=finish.material
  mesh.userData.movingShadow=true
  function restore(){
    mesh.material=original
    if(shadow===undefined)delete mesh.userData.movingShadow
    else mesh.userData.movingShadow=shadow
    finish?.dispose()
  }
  if(grid){
    const surface=gridTerrain(mesh,source,world,grid)
    surface.update()
    function update(ms=Infinity){finish?.update();return surface.update(ms)}
    const advance=gridAdvance(world,surface.pending,update)
    return {world,mesh,update,advance,get pending(){return surface.pending()},
      dispose(){surface.dispose();restore()}}
  }
  mesh.updateWorldMatrix(true,false)
  if(!source.boundingBox)source.computeBoundingBox()
  const box=source.boundingBox.clone().applyMatrix4(mesh.matrixWorld)
  const i0=Math.floor(box.min.x/cell)-1,j0=Math.floor(box.min.z/cell)-1
  const nx=Math.ceil(box.max.x/cell)-i0+1,nz=Math.ceil(box.max.z/cell)-j0+1
  const region=world.region(i0,j0,nx,nz)
  const mantle=mantleShift(mesh,world)
  const inv=new Matrix4().copy(mesh.matrixWorld).invert()
  const up=new Vector3(0,1,0).applyMatrix4(inv).sub(new Vector3().applyMatrix4(inv))
  const key=(i,j)=>i-i0+(nx+1)*(j-j0)
  let layout=-1,revision=-1,refined=null,rest=null
  const levels=new Map()
  function change(i,j){
    return (levels.get(key(i,j))??0)+(mantle.variable?world.rise(i,j):0)
  }
  function offset(x,z){
    const i=Math.floor(x),j=Math.floor(z),a=x-i,b=z-j
    return surfaceAt(change(i,j),change(i+1,j),change(i,j+1),change(i+1,j+1),a,b)
  }
  function release(){
    mesh.geometry=source
    refined?.geometry.dispose()
    refined=rest=null
  }
  function update(){
    finish?.update()
    if(region.revision===revision)return false
    revision=region.revision
    const rects=[]
    levels.clear()
    region.eachPage((x,z,rows)=>{
      rects.push([x,z])
      for(let p=0;p<rows.length;p+=5){
        const a=rows[p+1]-Math.round(rows[p+2]*world.material.packing)
        const b=rows[p+3]-Math.round(rows[p+4]*world.snowMaterial.packing)
        levels.set(key(x+rows[p]%block,z+Math.floor(rows[p]/block)),(a+b)/units)
      }
    })
    const moved=mantle.update()
    if(!rects.length&&!mantle.variable){
      const was=!!refined
      release()
      return was||moved
    }
    if(!refined||layout!==region.layout){
      release()
      refined=refineTerrain(mesh,source,rects,cell)
      mesh.geometry=refined.geometry
      rest=mesh.geometry.attributes.position.array.slice()
      layout=region.layout
    }
    const {coords,geometry}=refined,p=geometry.attributes.position
    for(let i=0;i<p.count;i++){
      const d=offset(coords[2*i],coords[2*i+1])
      p.setXYZ(i,rest[i*3]+d*up.x,rest[i*3+1]+d*up.y,rest[i*3+2]+d*up.z)
    }
    p.needsUpdate=true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    return true
  }
  update()
  return {world,mesh,update,dispose(){
    release()
    mantle.dispose()
    restore()
    region.dispose()
  }}
}
