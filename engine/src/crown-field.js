import {BufferGeometry,Float32BufferAttribute,Vector3} from "../node_modules/three/build/three.webgpu.js"

// A coarse shape for indirect light. Work from the actual needle triangles,
// never a camera-selected level. The cells store surface area and first
// moments. Nearby small needles become one closed shape. Gaps stay empty.
// Use leafArea below one for a card whose triangles include transparent air.
export function crownField(source,{cell=1.5,leafArea=1,margin=.34,minRadius=.2}={}){
  if(![cell,leafArea,margin,minRadius].every(Number.isFinite)||cell<=0||leafArea<0||margin<0||minRadius<0)
    throw RangeError('Invalid crown field settings')
  const pos=source?.attributes?.position,index=source?.index,count=index?.count??pos?.count
  if(pos?.itemSize!==3||!count||count%3)throw TypeError('Expected triangles in local plant space')
  const cells=new Map(),a=new Vector3(),b=new Vector3(),c=new Vector3(),centre=new Vector3()
  const vertex=(v,k)=>v.fromBufferAttribute(pos,index?index.getX(k):k)
  let area=0
  for(let k=0;k<count;k+=3){
    vertex(a,k);vertex(b,k+1);vertex(c,k+2)
    centre.copy(a).add(b).add(c).multiplyScalar(1/3)
    const d=b.sub(a).cross(c.sub(a)).length()*.5
    if(!Number.isFinite(d))throw RangeError('Invalid crown triangle')
    if(!d)continue
    area+=d
    const key=Math.round(centre.x/cell)+','+Math.round(centre.y/cell)+','+Math.round(centre.z/cell)
    let bin=cells.get(key)
    if(!bin)cells.set(key,bin={area:0,sum:new Vector3()})
    bin.sum.addScaledVector(centre,d)
    bin.area+=d
  }
  // Mean projection of randomly oriented leaves is half their area.
  // Allow overlap within a cell. The mean projected area of an octahedron
  // is sqrt(3) * r^2. Pull the surface in by the width the field trace
  // adds to distant objects, and drop remnants too small to survive it.
  const positions=[],indices=[]
  for(const bin of cells.values()){
    const coverage=-Math.expm1(-.5*bin.area*leafArea/(cell*cell))
    const r=cell*Math.sqrt(coverage/Math.sqrt(3))-margin
    if(r<=0||r<minRadius)continue
    const {x,y,z}=bin.sum.divideScalar(bin.area),v=positions.length/3
    positions.push(x+r,y,z, x,y,z-r, x-r,y,z, x,y,z+r, x,y+r,z, x,y-r,z)
    for(let i=0;i<4;i++){
      const j=v+(i+1)%4
      indices.push(v+i,j,v+4, j,v+i,v+5)
    }
  }
  if(!positions.length)return null
  const result=new BufferGeometry()
  result.setAttribute('position',new Float32BufferAttribute(positions,3))
  result.setIndex(indices)
  result.userData.crown={area,cells:cells.size,shapes:positions.length/18}
  return result
}
