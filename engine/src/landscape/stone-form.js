import {finishIndexedSurface} from '../indexed-surface.js'
import {IcosahedronGeometry,Float32BufferAttribute} from "../../node_modules/three/build/three.webgpu.js"
import {mergeVertices} from "../../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js"
import {hash,noise} from './noise.js'

// Weld a direction grid once per resolution per library. Each stone
// deforms its own copy and owns all of its attributes and indices.
function directions(segments){
  const sphere=new IcosahedronGeometry(1,segments-1)
  sphere.deleteAttribute('normal')
  sphere.deleteAttribute('uv')
  return mergeVertices(sphere,.00001)
}

// Cut a convex fragment along slightly skew joint planes. Rounding rolls
// off the corners first. The last traces of a seam survive in the grain.
// Sample this same radial function at every density. A single radius per
// direction keeps the shell closed, even on the coarsest shadow shape.
export function stoneForm(seed,wear,templates){
  if(!Number.isSafeInteger(seed)||!Number.isFinite(wear)||wear<0||wear>1)
    throw RangeError('Invalid stone form')
  const draw=i=>hash(seed,931,i)/4294967296
  const faces=[]
  function cut(x,y,z,d){
    const f=1/(Math.sqrt(x*x+y*y+z*z)*d)
    faces.push([x*f,y*f,z*f])
  }
  for(let j=0;j<6;j++){
    const axis=[.39*(draw(5*j)-.5),.27*(draw(5*j+1)-.5),.39*(draw(5*j+2)-.5)]
    axis[j%3]=j<3?-1:1
    cut(...axis,.76+.18*draw(5*j+3))
  }
  for(let i=32;i<112;i+=5)cut(draw(i)-.5,draw(i+1)-.5,draw(i+2)-.5,.89+.33*draw(i+3))
  const seamY=.53*(draw(112)-.5),dip=.22*(draw(113)-.5)
  const groove=.018+.041*draw(114),grain=.075+.1*draw(115)
  function shell(segments){
    if(!Number.isInteger(segments)||segments<1||segments>48)throw RangeError('Invalid stone resolution')
    if(templates&&!templates.has(segments))templates.set(segments,directions(segments))
    const geometry=templates?templates.get(segments).clone():directions(segments)
    const position=geometry.attributes.position
    const coordinates=new Float32Array(position.count*2)
    for(let i=0;i<position.count;i++){
      const x=position.getX(i),y=position.getY(i),z=position.getZ(i)
      let plane=0
      for(const [a,b,c] of faces)plane=Math.max(plane,a*x+b*y+c*z)
      const radius=1/plane
      const n=noise(x*1.74+.37*y,z*1.42-.81*y,seed+117)
      const broad=noise(x*.89-.65*z,y*1.1+.49*x,seed+118)
      const chip=noise(x*5.78+z*4.81,y*6.77-x*1.04,seed+119)
      const grit=noise(x*16.41+z*8.13,y*19.11+x*2.37,seed+120)
      const bed=(y+dip*z)*radius+.032*n+.009*chip
      const split=Math.max(0,1-Math.abs(bed-seamY)/grain)
      const line=Math.max(0,1-Math.abs(bed-seamY-.247)/(.68*grain))
      const fracture=split*split+.55*line*line
      const irregular=.15*broad+.092*n+.035*chip+.016*grit
      const facet=radius+wear*(1-radius)
      const r=.5*(facet+irregular*(1.18-.66*wear)-groove*fracture*(1-wear))
      position.setXYZ(i,r*x,r*y,r*z)
      coordinates[2*i]=bed
      coordinates[2*i+1]=1-(1-wear)*fracture*.38
    }
    geometry.setAttribute('uv',new Float32BufferAttribute(coordinates,2))
    finishIndexedSurface(geometry,{bounds:true})
    geometry.computeBoundingSphere()
    return geometry
  }
  return {shell}
}
