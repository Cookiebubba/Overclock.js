import {BufferGeometry,BufferAttribute,StreamDrawUsage,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {block} from './bed.js'

// Subdivide only the triangles of an existing mesh near changed columns.
// Every new vertex is a midpoint or a centroid on its original face.
// Interpolate all vertex attributes before displacement, including UVs,
// authored normals and colour. Neighbours split common edges identically.
export function refineTerrain(mesh,source,rects,cell){
  const {position}=source.attributes
  const coords=[],parents=[],middles=new Map(),finished=[],faces=[]
  const world=new Vector3(),matrix=mesh.matrixWorld
  function insert(x,z,from){
    const index=coords.length/2
    coords.push(x,z)
    if(from)parents.push(from)
    return index
  }
  for(let i=0;i<position.count;i++){
    world.fromBufferAttribute(position,i).applyMatrix4(matrix)
    insert(world.x/cell,world.z/cell)
  }
  const x=i=>coords[2*i],z=i=>coords[2*i+1]
  const pair=(i,j)=>i<j?i*2**26+j:j*2**26+i
  function midpoint(i,j){
    const id=pair(i,j)
    if(!middles.has(id))middles.set(id,insert((x(i)+x(j))/2,(z(i)+z(j))/2,[i,j]))
    return middles.get(id)
  }
  // Reject squares beyond the diagonal as well as the four axis
  // bounds. A long original edge otherwise refines the whole hillside.
  function outside(a,b,c,u,v){
    const dx=x(b)-x(a),dz=z(b)-z(a)
    const cross=dx*(v-z(a))-dz*(u-x(a))
    const limit=(Math.abs(dx)+Math.abs(dz))*(block/2+1)
    return dx*(z(c)-z(a))>dz*(x(c)-x(a))?cross< -limit:cross>limit
  }
  function divide(a,b,c,areas){
    const left=Math.min(x(a),x(b),x(c))-1,right=Math.max(x(a),x(b),x(c))+1
    const top=Math.min(z(a),z(b),z(c))-1,bottom=Math.max(z(a),z(b),z(c))+1
    let hits=null
    if(right-left>3.001||bottom-top>3.001){
      for(const area of areas){
        const [i,j]=area
        if(i>right||i+block<left||j>bottom||j+block<top)continue
        const u=i+block/2,v=j+block/2
        if(outside(a,b,c,u,v)||outside(b,c,a,u,v)||outside(c,a,b,u,v))continue
        ;(hits??=[]).push(area)
      }
    }
    if(!hits){finished.push(a,b,c);return}
    const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a)
    divide(a,ab,ca,hits)
    divide(b,bc,ab,hits)
    divide(c,ca,bc,hits)
    divide(ab,bc,ca,hits)
  }
  const get=i=>source.index?source.index.getX(i):i
  const count=source.index?.count??position.count
  for(let i=0;i<count;i+=3)divide(get(i),get(i+1),get(i+2),rects)
  const ring=[]
  function edge(a,b){
    const mid=middles.get(pair(a,b))
    if(mid===undefined)ring.push(a)
    else{edge(a,mid);edge(mid,b)}
  }
  for(let i=0;i<finished.length;i+=3){
    const a=finished[i],b=finished[i+1],c=finished[i+2]
    ring.length=0
    edge(a,b);edge(b,c);edge(c,a)
    if(ring.length===3)faces.push(a,b,c)
    else{
      const center=insert((x(a)+x(b)+x(c))/3,(z(a)+z(b)+z(c))/3,[a,b,c])
      for(let j=0;j<ring.length;j++)faces.push(ring[j],ring[(j+1)%ring.length],center)
    }
  }
  const geometry=new BufferGeometry()
  for(const [name,attr] of Object.entries(source.attributes)){
    const n=coords.length/2,size=attr.itemSize
    const out=new BufferAttribute(new Float32Array(n*size),size)
    if(name==='position'||name==='normal')out.setUsage(StreamDrawUsage)
    for(let i=0;i<attr.count;i++)for(let k=0;k<size;k++)out.setComponent(i,k,attr.getComponent(i,k))
    for(let i=0;i<parents.length;i++){
      const from=parents[i]
      for(let k=0;k<size;k++){
        let sum=0
        for(const p of from)sum+=out.getComponent(p,k)
        out.setComponent(i+position.count,k,sum/from.length)
      }
    }
    geometry.setAttribute(name,out)
  }
  geometry.setIndex(faces)
  return {geometry,coords}
}
