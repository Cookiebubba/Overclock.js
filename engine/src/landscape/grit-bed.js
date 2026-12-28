import {hash,noise} from './noise.js'

// A sparse strip around the cut, at 64 subdivisions of a half metre
// terrain cell. Use the ground's diagonal, including when resting a
// chip between vertices. Distances across the strip are only a few cm.
const grid=128,step=1/grid,stride=2048
const clamp=x=>Math.min(1,Math.max(0,x))

export function gritBed(row,normal,depth,seed,turf){
  const ox=Math.floor(row[0]*grid)-stride/2,oz=Math.floor(row[2]*grid)-stride/2
  const levels=new Map()
  // A plug of loose material fans out to its angle of rest. Overlap
  // by taking the higher surface, including at a turn in the cut.
  function spread(x,z,trap){
    const patch=noise(x*4.31,z*4.31,seed+558)
    const grain=noise(x*17.61,z*17.61,seed+559)
    const drift=clamp(.29+1.76*patch+.99*grain)
    const top=depth*(.54+.46*trap)*drift**1.28
    if(top<.001)return
    const u=x*grid-ox,v=z*grid-oz
    const radius=top*grid/.51
    for(let j=Math.ceil(v-radius);j<=v+radius;j++)for(let i=Math.ceil(u-radius);i<=u+radius;i++){
      const k=j*stride+i
      const h=top-.51*step*Math.sqrt((i-u)**2+(j-v)**2)
      if(h>(levels.get(k)??0))levels.set(k,h)
    }
  }
  function build({position,normal:n,color,burial,index,uv},ground,edge){
    const vertices=new Map(),cells=new Set()
    for(const [k,h] of levels){
      const ix=ox+k%stride,iz=oz+Math.floor(k/stride)
      levels.set(k,h*(.79+.36*hash(ix,iz,seed+560)/4294967296))
      cells.add(k);cells.add(k-1);cells.add(k-stride);cells.add(k-1-stride)
    }
    function vertex(k){
      const known=vertices.get(k)
      if(known!==undefined)return known
      const i=burial.length,ix=ox+k%stride,iz=oz+Math.floor(k/stride)
      const x=ix*step,z=iz*step,h=levels.get(k)
      position.push(x,ground(x,z)+(h??-.0025),z)
      const nx=normal[0]/normal[1]+((levels.get(k-1)??0)-(levels.get(k+1)??0))*.5*grid
      const nz=normal[2]/normal[1]+((levels.get(k-stride)??0)-(levels.get(k+stride)??0))*.5*grid
      const w=1/Math.sqrt(nx*nx+1+nz*nz)
      n.push(nx*w,w,nz*w)
      const light=.74+.45*hash(ix,iz,seed+561)/4294967296
      const humus=clamp((h??0)/depth)
      const tint=light*(.81-.42*humus)
      color.push(tint*.9,tint*.84,tint*.78)
      uv.push(1,turf*(.92-.77*humus))
      burial.push(Math.max(depth+.005,depth*1.15+.001))
      vertices.set(k,i)
      return i
    }
    for(const k of cells){
      const x=(ox+k%stride)*step,z=(oz+Math.floor(k/stride))*step
      if(x< -edge||z< -edge||x+step>edge||z+step>edge)continue
      const a=vertex(k),b=vertex(k+1),c=vertex(k+stride),d=vertex(k+stride+1)
      index.push(a,c,b,b,c,d)
    }
    return vertices.size
  }
  function lift(x,z){
    const u=x*grid-ox,v=z*grid-oz,i=Math.floor(u),j=Math.floor(v),k=j*stride+i
    const a=u-i,b=v-j,l=levels.get(k+1)??-.0025,r=levels.get(k+stride)??-.0025
    return Math.max(0,a+b<=1?l*a+r*b+(levels.get(k)??-.0025)*(1-a-b):
      l*(1-b)+r*(1-a)+(levels.get(k+stride+1)??-.0025)*(a+b-1))
  }
  return {spread,build,lift,step}
}
