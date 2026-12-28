import {Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {hash,noise} from './noise.js'

// Soil lifted with the roots and lodged between their first forks.
// Build a flattened irregular core and smaller fragments further out.
// All pieces sit on the same centre lines as their supporting roots.
export function rootEarth(foot,roots,seed,level){
  const pick=(id,k)=>hash(id,k,seed+1101)/4294967296
  const clods=[]
  let vertices=0,indices=0
  function lump(id,c,r,depth,n){
    const rings=n/2-1
    vertices+=2+rings*(n+1)
    indices+=6*n*rings
    clods.push({id,c,r,depth,n})
  }
  function draw({vertex,stitch,seams,triangle},{id,c,r,depth,n}){
    const m=n/2,layer=seed+181+id
    const u=pick(id,1),v=pick(id,2),turn=2*Math.PI
    function add(i,j){
      const a=(i%n)*turn/n,b=Math.PI*(j/m-.5)
      const x=Math.sin(a)*Math.cos(b),z=Math.cos(a)*Math.cos(b),y=Math.sin(b)
      const lobe=noise(x*2+z*.51,2*z-y*.97,layer)
      const crumbs=noise(x*5.3-y*1.3,4*y+z*3.9,layer+1)
      const grain=noise(x*17+7*y,15*z+7*y,layer+2)
      const size=r*Math.max(.42,1+.49*lobe+.35*crumbs+.21*grain)
      const point=new Vector3(x*size,y*depth*size,z*size).add(c)
      // Each hemisphere has its own disc. A longitude seam at the
      // pole would pinch the grain on the broad exposed face.
      const rho=Math.min(j/m,1-j/m)*r*.78
      return vertex(point,u+Math.sin(a)*rho,v+Math.cos(a)*rho,-1,
        Math.max(.16,.59+.46*lobe+.41*crumbs+.29*grain))
    }
    const lo=add(0,0),hi=add(0,m)
    let prior
    for(let j=1;j<m;j++){
      const row=add(0,j)
      for(let i=1;i<=n;i++)add(i,j)
      seams.push([row,row+n])
      if(j>1)stitch(prior,row,n)
      else for(let i=0;i<n;i++)triangle(lo,row+i+1,row+i)
      if(j===m-1)for(let i=0;i<n;i++)triangle(hi,row+i,row+i+1)
      prior=row
    }
  }
  const base=foot.clone()
  base.y-=.3
  lump(0,base,1.09,.49,[60,26,14,8][level])
  if(level<3)for(const {curve,key,order} of roots){
    if(order==null||order>2||order&&level>=2||order===2&&(level>0||pick(key,7)<.45))continue
    const along=order?.17+.32*pick(key,4):.39+.31*pick(key,4)
    const r=order===2?.026+.076*pick(key,6):order?.076+.161*pick(key,6):.19+.34*pick(key,6)
    const centre=curve.getPoint(along)
    centre.y+=r*.24
    lump(key,centre,r,.78,order===2?8:order?[14,6][level]:[22,12,6][level])
  }
  return {vertices,indices,emit(mesh){for(const clod of clods)draw(mesh,clod)}}
}
