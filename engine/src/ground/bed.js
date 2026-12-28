import {groundMaterial,range} from './materials.js'
import {surfaceAt} from '../terrain/collision.js'

export const units=1e6  // loose thickness in integer micrometres
export const block=16
export const clamp=x=>Math.max(0,Math.min(1,x))

// Each sample owns cell² of ground, even on the boundary. Separate loose
// amount and packed share so that pressing out air never deletes mass.
function layer(m,n){
  return {m,amount:new Float64Array(n),packed:new Float64Array(n),wet:m.wetness,ice:0}
}

export function depth(l,k){
  return l.amount[k]-Math.round(l.packed[k]*l.m.packing)
}

export function surface(b,k){
  return b.floor[k]+depth(b.base,k)+depth(b.snow,k)
}

export function change(b,k,priority=2){
  b.heights[k]=surface(b,k)
  const x=k%b.nx,z=Math.floor(k/b.nx)
  const tile=Math.floor(z/block)*b.cols+Math.floor(x/block)
  b.dirty[tile]=1
  const awake=b.awake
  awake[tile]=Math.max(priority,awake[tile])
  // Edges are owned by the top left sample of each quad. Only a
  // changed first row/column can give work to a neighbouring owner.
  if(x&&x%block===0)awake[tile-1]=Math.max(priority,awake[tile-1])
  if(z&&z%block===0){
    const above=tile-b.cols
    awake[above]=Math.max(priority,awake[above])
    if(x&&x%block===0)awake[above-1]=Math.max(priority,awake[above-1])
  }
}

// Inverse of compaction. Remove the same fraction of both populations.
// Returned amount can be poured back as *loose* grains.
export function remove(l,k,n){
  const a=l.amount[k]
  if(!a)return 0
  n=Math.min(n,a)
  l.packed[k]-=Math.round(l.packed[k]*n/a)
  l.amount[k]-=n
  return n
}

export function writeCell(b,k,out){
  const d=depth(b.snow,k),h=b.heights[k]-b.floor[k]
  const l=d?b.snow:b.base
  out[k*4]=b.heights[k]/units
  out[k*4+1]=l.amount[k]?l.packed[k]/l.amount[k]:0
  out[k*4+2]=d/units
  out[k*4+3]=h/units
}

// A solver scratch area is filled from the sparse store before it is
// read. Only a bounded display bed needs two RGBA fields and a rest pass.
export function workBed(nx,nz,cell,seed,m,ice){
  const n=nx*nz,cols=Math.ceil(nx/block),tiles=cols*Math.ceil(nz/block)
  const b={nx,nz,cell,cols,seed,floor:new Float64Array(n),heights:new Float64Array(n),
    base:layer(m,n),snow:layer(ice,n),dirty:new Uint8Array(tiles),awake:new Uint8Array(tiles)}
  b.primary=m.snow?b.snow:b.base
  return b
}

export function makeBed({cells=[192,256],cell=.015,centre=[0,0],bed=0,depth:thickness=.16,
                         material='drySand',snow='powder',seed=1}={}){
  const [nx,nz]=cells
  if(!Number.isInteger(nx)||!Number.isInteger(nz)||Math.min(nx,nz)<2||Math.max(nx,nz)>2048||
     nx*nz>1048576||!Number.isSafeInteger(seed))throw RangeError('Invalid ground grid or seed')
  range(cell,'spacing',.002,2)
  const x0=range(centre[0],'x',-1e7,1e7)-(nx-1)*cell/2
  const z0=range(centre[1],'z',-1e7,1e7)-(nz-1)*cell/2
  const m=groundMaterial(material),ice=m.snow?m:groundMaterial(snow)
  if(!ice.snow)throw RangeError('Expected a snow material')
  const b=workBed(nx,nz,cell,seed,m,ice),{floor}=b
  b.x0=x0;b.z0=z0
  const front=b.front=new Float32Array(nx*nz*4)
  const sample=(f,x,z)=>typeof f==='function'?f(x,z):f
  for(let j=0,k=0;j<nz;j++)for(let i=0;i<nx;i++,k++){
    const x=x0+i*cell,z=z0+j*cell
    floor[k]=Math.round(range(sample(bed,x,z),'bed',-1e7,1e7)*units)
    b.primary.amount[k]=Math.round(range(sample(thickness,x,z),'thickness',0,1000)*units)
    b.heights[k]=surface(b,k)
    writeCell(b,k,front)
  }
  if(typeof bed==='function'||typeof thickness==='function')b.awake.fill(2)
  b.back=front.slice()
  return b
}

// Same two triangles as the display mesh. Coordinates beyond the last
// sample are outside this patch. Callers can fall back to their own terrain.
export function readCell(b,x,z,channel=0){
  const u=(x-b.x0)/b.cell,v=(z-b.z0)/b.cell
  if(!(u>=-1e-8&&u<=b.nx-1+1e-8&&v>=-1e-8&&v<=b.nz-1+1e-8))return null
  const i=Math.max(0,Math.min(Math.floor(u),b.nx-2)),j=Math.max(0,Math.min(Math.floor(v),b.nz-2))
  const a=u-i,c=v-j,p=b.front,k=(j*b.nx+i)*4+channel,r=4*b.nx
  return surfaceAt(p[k],p[k+4],p[k+r],p[k+r+4],a,c)
}

export function mass(b,l){
  let amount=0
  for(let k=0;k<l.amount.length;k++)amount+=l.amount[k]
  return amount*b.cell*b.cell*l.m.density/units
}
