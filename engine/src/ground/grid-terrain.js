import {BufferGeometry,BufferAttribute,StreamDrawUsage,Matrix4,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {diamonds} from './diamonds.js'
import {surfaceAt} from '../terrain/collision.js'
import {block,units} from './bed.js'
import {range} from './materials.js'

// Split a single CPU allowance between the authority and its terrain
// view. Finish outstanding geometry first so a new tick cannot continually
// pre-empt the previous one, including after a camera window moves.
export function gridAdvance(world,pending,update){
  return function advance(to,ms=world.budgetMs){
    if(ms!==Infinity)range(ms,'budget',0,1000)
    const start=performance.now()
    // The two stages stop at yield points. Keep a shared margin for the
    // last chunk and publication instead of spending each stage's margin
    // again on the next one. Very short slices still get to make progress.
    const stop=start+ms-Math.min(.18,ms*.12)
    const left=()=>Math.max(0,stop-performance.now())
    if(pending())update(left())
    const result=world.advance(to,left())
    if(!pending()||left()>0)update(left())
    return {...result,simulationMs:result.ms,ms:performance.now()-start,viewPending:pending()}
  }
}

// Optional layout hint for an ordinary indexed, row-major terrain. A
// PlaneGeometry rotated onto XZ *before* authoring heights has this layout.
// The same interpolation is used by the game, the solver and the renderer.
export function terrainGrid(mesh,[cols,rows],cell){
  const {index,attributes:{position:p,normal}}=mesh.geometry
  mesh.updateWorldMatrix(true,false)
  const m=mesh.matrixWorld.elements.slice()
  const spacing=(p.getX(1)-p.getX(0))/cell
  const x0=(p.getX(0)+m[12])/cell,z0=(p.getZ(0)+m[14])/cell
  if(![cols,rows,x0,z0,spacing].every(Number.isSafeInteger)||!normal||
    cols<1||rows<1||p.count!==(cols+1)*(rows+1)||index?.count!==cols*rows*6||
    spacing<1||spacing&(spacing-1)||(p.getZ(cols+1)-p.getZ(0))/cell!==spacing||
    m.slice(0,12).some((v,k)=>v!==+(k%5===0)))
    throw RangeError('Expected an aligned, translated XZ grid with power-of-two spacing in ground cells')
  const heightAt=(x,z)=>{
    const u=Math.max(0,Math.min(cols,(x/cell-x0)/spacing))
    const v=Math.max(0,Math.min(rows,(z/cell-z0)/spacing))
    const i=Math.min(cols-1,Math.floor(u)),j=Math.min(rows-1,Math.floor(v))
    const k=i+(cols+1)*j,a=u-i,b=v-j
    return m[13]+surfaceAt(p.getY(k),p.getY(k+1),p.getY(k+cols+1),p.getY(k+cols+2),a,b)
  }
  return {x0,z0,cols,rows,spacing,heightAt}
}

// A uniform layer moves the original ground once, regardless of its size.
// A partially melted cap with variable starting depths needs a correction
// at the game's existing vertices instead. Never add a simulation grid.
export function mantleShift(mesh,world){
  const start=mesh.position.clone(),axis=new Vector3(0,1,0)
  if(mesh.parent){
    const inverse=new Matrix4().copy(mesh.parent.matrixWorld).invert()
    axis.applyMatrix4(inverse).sub(new Vector3().applyMatrix4(inverse))
  }
  let shift=0,variable=false
  function update(){
    const height=world.uniformRise
    variable=height===null||(!mesh.matrixAutoUpdate&&height!==0)
    const next=variable?0:height
    if(next===shift)return false
    shift=next
    mesh.position.copy(start).addScaledVector(axis,next)
    return true
  }
  return {update,get variable(){return variable},dispose(){if(shift)mesh.position.copy(start)}}
}

// Keep the game's vertex order and extend its buffers geometrically as
// footprints arrive. Only the two halves of a split and their descendants
// change indices. The renderer uses the populated prefix of each buffer.
function buffers(source,grid){
  const {cols,rows,spacing}=grid
  let geo,rest,baseNormal,attributes,capacity=0
  const original=source.attributes.position.count
  const retired=[]
  let first=Infinity,last=-1,firstIndex=Infinity,newStart=original
  const tree=diamonds(cols,rows,spacing,vertex,face)
  function grow(){
    const old=geo??source
    capacity=capacity?capacity+(capacity-original):original+2048
    geo=new BufferGeometry()
    attributes=[]
    for(const [name,a] of Object.entries(old.attributes)){
      const size=a.itemSize,data=new Float32Array(capacity*size)
      if(a.array instanceof Float32Array&&!a.isInterleavedBufferAttribute)data.set(a.array)
      else for(let i=0;i<a.count;i++)for(let j=0;j<size;j++)data[i*size+j]=a.getComponent(i,j)
      // Preserve normal virtual admission for the game's original mesh.
      // Only edited buffers need to follow every write immediately.
      const attr=new BufferAttribute(data,size).setUsage(StreamDrawUsage)
      geo.setAttribute(name,attr)
      attributes.push(attr)
    }
    const n=old.index.array
    const indices=new Uint32Array(source.index.count+6*(capacity-original))
    indices.set(n)
    geo.setIndex(new BufferAttribute(indices,1).setUsage(StreamDrawUsage))
    const heights=new Float32Array(capacity),normals=new Float32Array(capacity*3)
    if(rest){
      heights.set(rest);normals.set(baseNormal)
      retired.push(old)
    }else{
      for(let k=0;k<original;k++)heights[k]=source.attributes.position.getY(k)
      normals.set(geo.attributes.normal.array)
    }
    rest=heights;baseNormal=normals
    geo.boundingSphere=source.boundingSphere.clone()
    newStart=original
  }
  if(!source.boundingSphere)source.computeBoundingSphere()
  grow()
  function vertex(i,a,b){
    if(i>=capacity)grow()
    for(const attr of attributes){
      const s=attr.itemSize,d=attr.array
      for(let j=0;j<s;j++)d[i*s+j]=(d[a*s+j]+d[b*s+j])*.5
    }
    rest[i]=(rest[a]+rest[b])*.5
    geo.attributes.position.setY(i,rest[i])
    for(let j=0;j<3;j++)
      geo.attributes.normal.array[i*3+j]=baseNormal[i*3+j]=(baseNormal[a*3+j]+baseNormal[b*3+j])*.5
  }
  function face(slot,a,b,c){
    const indices=geo.index.array,k=slot*3
    indices[k]=a;indices[k+1]=b;indices[k+2]=c
    firstIndex=Math.min(k,firstIndex)
  }
  let reach=0
  function offset(id,y,gx,gz){
    const {position,normal}=geo.attributes
    position.setY(id,rest[id]+y)
    const k=id*3,h=baseNormal[k+1]
    const x=baseNormal[k]-gx*h,z=baseNormal[k+2]-gz*h
    const inv=1/Math.sqrt(x*x+h*h+z*z||1)
    normal.setXYZ(id,x*inv,h*inv,z*inv)
    first=Math.min(first,id);last=Math.max(last,id)
    reach=Math.max(reach,Math.abs(y))
  }
  function finish(){
    for(const old of retired)old.dispose()
    retired.length=0
    const {points,triangles}=tree
    geo.boundingSphere.radius=source.boundingSphere.radius+reach
    geo.index.count=triangles*3
    geo.setDrawRange(0,triangles*3)
    if(firstIndex!==Infinity){
      geo.index.needsUpdate=true
      geo.index.addUpdateRange(firstIndex,triangles*3-firstIndex)
    }
    for(const attr of attributes){
      attr.count=points
      const deform=attr===geo.attributes.position||attr===geo.attributes.normal
      const start=deform?Math.min(first,newStart):newStart
      const end=newStart<points?points:deform?last+1:0
      if(end<=start)continue
      attr.addUpdateRange(start*attr.itemSize,(end-start)*attr.itemSize)
      attr.needsUpdate=true
    }
    firstIndex=first=Infinity;last=-1;newStart=points
    return geo
  }
  function* refresh(start,write){
    const p=geo.attributes.position
    const count=tree.points
    for(let i=start;i<count;i++){
      write(Math.round((p.getX(i)-p.getX(0))*spacing/(p.getX(1)-p.getX(0))),
        Math.round((p.getZ(i)-p.getZ(0))*spacing/(p.getZ(cols+1)-p.getZ(0))))
      if(i%128===127)yield
    }
  }
  return {tree,offset,finish,refresh,dispose(){
    for(const old of retired)old.dispose()
    geo.dispose()
  }}
}

export function gridTerrain(mesh,source,world,grid){
  const {cols,rows,x0,z0,spacing}=grid,width=cols*spacing,height=rows*spacing
  const stride=width+3,key=(i,j)=>i+1+(j+1)*stride
  const region=world.region(x0-1,z0-1,width+2,height+2,true)
  const mantle=mantleShift(mesh,world)
  const levels=new Map(),records=new Map(),dirty=new Set()
  let version=-1,climate=0,buffer=null,job=null
  function reset(){
    mesh.geometry=source
    buffer?.dispose()
    buffer=null
    levels.clear();records.clear();dirty.clear()
  }
  function page(u,v,rows){
    const id=u+','+v,prev=records.get(id)
    if(rows)records.set(id,rows)
    else records.delete(id)
    const oldEnd=prev?.length??0,newEnd=rows?.length??0
    let p=0,r=0
    while(p<newEnd||r<oldEnd){
      const a=p<newEnd?rows[p]:Infinity,b=r<oldEnd?prev[r]:Infinity
      const column=Math.min(a,b),at=p
      if(a<=b)p+=5
      if(b<=a)r+=5
      const i=u-x0+column%block,j=v-z0+Math.floor(column/block)
      if(i< -1||i>width+1||j< -1||j>height+1)continue
      const k=key(i,j)
      if(a>b)levels.delete(k)
      else{
        const soil=rows[at+1]-Math.round(rows[at+2]*world.material.packing)
        const snow=rows[at+3]-Math.round(rows[at+4]*world.snowMaterial.packing)
        const y=(soil+snow)/units
        if(levels.get(k)===y)continue
        levels.set(k,y)
      }
      dirty.add(k)
      if(i>-1)dirty.add(k-1)
      if(i<=width)dirty.add(k+1)
      if(j>-1)dirty.add(k-stride)
      if(j<=height)dirty.add(k+stride)
    }
  }
  function* revise(){
    version=region.revision
    const changed=[]
    region.drain((x,z,rows)=>changed.push([x,z,rows]))
    for(const args of changed){page(...args);yield}
    const moved=mantle.update()
    if(!levels.size&&!mantle.variable){
      const had=!!buffer
      reset()
      climate=0
      return had||moved
    }
    if(!buffer){
      buffer=buffers(source,grid)
      if(mantle.variable)climate=-1
      yield
    }
    const {tree,offset}=buffer,scale=.5/world.cell
    const write=(i,j)=>{
      if(i<0||i>width||j<0||j>height)return
      tree.ensure(i,j)
      const k=key(i,j)
      const gx=((levels.get(k+1)??0)-(levels.get(k-1)??0))*scale
      const gz=((levels.get(k+stride)??0)-(levels.get(k-stride)??0))*scale
      offset(tree.lookup(i,j),(levels.get(k)??0)+(mantle.variable?world.rise(i+x0,j+z0):0),gx,gz)
    }
    const before=tree.points
    let n=0
    for(const k of dirty){
      write(k%stride-1,Math.floor(k/stride)-1)
      if(++n%32===0)yield
    }
    dirty.clear()
    const epoch=mantle.variable?region.climate+1:0
    if(climate!==epoch||mantle.variable)yield* buffer.refresh(climate!==epoch?0:before,write)
    climate=epoch
    mesh.geometry=buffer.finish()
    return true
  }
  // The GPU keeps the previous draw range and attribute versions until
  // the full edit is ready. Geometry never shows a half-built footprint.
  const pending=()=>!!job||version!==region.revision
  function update(ms=Infinity){
    if(!pending())return false
    const end=performance.now()+ms-Math.min(.14,ms*.25)
    let done=false
    while(pending()&&performance.now()<end){
      job??=revise()
      const part=job.next()
      if(part.done){job=null;done||=part.value}
    }
    return done
  }
  return {source,update,pending,dispose(){job=null;reset();mantle.dispose();region.dispose()}}
}
