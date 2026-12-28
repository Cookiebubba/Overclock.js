import {DataTexture,FloatType,RGFormat} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,float,ivec2,mix,smoothstep,textureLoad,uint} from "../../node_modules/three/build/three.tsl.js"
import {beddingCoordinate,shelfDistances,shelfSettings} from './rock-shelves.js'

// One repeated column, independent of world size. A single unfiltered
// load gives both ends of an interval. The final one meets layer zero
// of the next column without wrapping the layer index used by the hash.
export function shelfLayers(column,thickness){
  const layer=beddingCoordinate(column,thickness)
  const width=256,count=Math.ceil(column.span*4),height=Math.ceil(count/width)
  const data=new Float32Array(width*height*2)
  let next=0
  for(let i=0;i<count;i++){
    data[i*2]=next
    next=layer((i+1)/count*column.span)
    data[i*2+1]=next
  }
  return {data,width,height,count,total:next}
}

// Same integer operations as noise.js. Convert negative indices to
// signed integers first, then reinterpret their low 32 bits.
function blockHash(x,z,seed){
  const a=x.toInt().toUint().mul(uint(0x27d4eb2d))
  const b=z.toInt().toUint().mul(uint(0x165667b1))
  let h=a.bitXor(b).bitXor(uint(Math.imul(seed,0x9e3779b1)>>>0))
  h=h.bitXor(h.shiftRight(uint(15))).mul(uint(0x2c1b3c6d))
  h=h.bitXor(h.shiftRight(uint(12))).mul(uint(0x297a2d39))
  return h.bitXor(h.shiftRight(uint(15)))
}

// The largest bends in the two sets of cuts. Match the first octave
// of noise.js with the same eight corner gradients and quintic blend.
function warp(x,z,seed){
  const u=x.fract(),v=z.fract()
  function corner(i,j){
    const h=blockHash(x.floor().add(i),z.floor().add(j),seed)
    const dx=u.sub(i),dz=v.sub(j)
    const sx=float(h.bitAnd(uint(1))).mul(2).oneMinus()
    const zBit=float(h.bitAnd(uint(2)))
    const axial=mix(dx,dz,zBit.mul(.5)).mul(sx)
    const diagonal=dx.mul(sx).add(dz.mul(zBit.oneMinus())).mul(Math.SQRT1_2)
    return mix(axial,diagonal,float(h.bitAnd(uint(4))).mul(.25))
  }
  const ease=t=>t.pow2().mul(t).mul(t.mul(t.mul(6).sub(15)).add(10))
  const s=ease(u)
  return mix(mix(corner(0,0),corner(1,0),s),mix(corner(0,1),corner(1,1),s),ease(v))
}

// Positive turns face under a projecting block. Negative turns expose
// the top of a step. Both follow the mesh as it retracts. No baked
// lighting or extra casters. Local chips need not match exactly.
export function shelfRelief(column,recipe,input){
  const {reach,projection,thickness,joint,fade,chipping,undercut,hold}=shelfSettings(input)
  const {minimum=0}=input
  if(!Number.isFinite(minimum)||minimum<0)throw RangeError('Invalid shelf minimum')
  const {near,far}=shelfDistances(reach,minimum,hold)
  const {seed,range}=recipe,layered=range.style==='bedded'
  // The distant terrain shader starts at or beyond 193 m.
  const end=180
  if(!projection||near>=end)return null
  const grid=layered?shelfLayers(column,thickness):null
  const map=grid&&new DataTexture(grid.data,grid.width,grid.height,RGFormat,FloatType)
  if(map){
    map.name='Shelf layers'
    map.needsUpdate=true
  }
  function layerAt(bed,p){
    const offset=warp(p.x.sub(p.y.mul(.39)).div(3.9),p.z.div(4.8),seed+1201).mul(.45)
    if(!grid)return p.y.add(p.x.mul(.47)).add(p.z.mul(.23)).add(offset).div(thickness*1.6)
    const repeat=bed.add(offset).div(column.span)
    const sample=repeat.fract().mul(grid.count)
    const i=sample.floor().min(grid.count-1)
    const ends=textureLoad(map,ivec2(i.mod(grid.width),i.div(grid.width).floor()))
    return mix(ends.x,ends.y,sample.sub(i)).add(repeat.floor().mul(grid.total))
  }
  const lip=k=>float(blockHash(k,float(3),seed+1232)).div(4294967296).sub(.5).mul(.57)
  const seam=j=>float(blockHash(j,float(7),seed+1233)).div(4294967296).sub(.5).mul(.58)
  // Normalised protrusion. The common 0.16 base and 0.62 scale in
  // blockDepth cancel when comparing a pair in units of its range.
  const depth=(k,j)=>float(blockHash(k,j,seed+1242).bitAnd(uint(65535))).div(65535).pow2()
  const depthScale=Math.min(1.6,projection/thickness*(1.1+.84*undercut))
  function bend(p,up,bed,d,exposed,grain){
    const t=smoothstep(near,far,d)
    const amount=(fade==='late'?t.pow2():t).mul(smoothstep(115,end,d).oneMinus())
      .mul(smoothstep(.55,.75,up).oneMinus()).mul(Math.min(1,projection/.48))
    // Take all texture derivatives before the branch, even on a
    // partially covered patch. Share the rock's filtered breakup.
    return Fn(()=>{
      const chips=grain.toVar()
      const turn=float(0).toVar()
      If(exposed.and(amount.greaterThan(0)),()=>{
        const u=layerAt(bed,p).add(chips.y.mul(.13))
        const lateral=warp(p.x.div(6.3),p.z.add(p.y.mul(.48)).div(6.1),seed+1203)
        const v=p.z.sub(p.x.mul(.41)).add(p.y.mul(.049)).add(lateral.mul(1.25)).div(joint).add(chips.x.mul(.36))
        // Search for the first lip whose upper bevel has not ended.
        // Each lip is within 0.285 of its nominal height. The nearest
        // integer to u - bevel and one neighbour bracket that height.
        const bevel=.15,c=u.add(.5-bevel).floor()
        const offset=lip(c),above=u.sub(c).sub(offset).greaterThan(bevel)
        const adjacent=lip(c.add(above.select(1,-1))).toVar()
        const k=c.add(above.select(1,0)),j=v.add(.5).floor()
        const h=u.sub(k)
        const du=h.sub(above.select(adjacent,offset))
        const lower=h.add(1).sub(above.select(offset,adjacent))
        const dv=v.sub(j).sub(seam(j))
        // At the largest lateral jitter (0.29), the blend still meets
        // the same block on either side of a half-integer in v.
        const w=smoothstep(-.18,.18,dv)
        const row=i=>mix(depth(i,j.sub(1)),depth(i,j),w)
        const step=row(k).sub(row(k.sub(1)))
        // A deeper offset can shade more of a steep face. Convert the
        // projection in metres to layer units and soften chipped ends.
        const strength=smoothstep(0,.49,step)
        const steep=smoothstep(.23,.48,up).oneMinus()
        const broken=chips.x.mul(2*chipping).clamp(-.45,.75).add(1)
        const protrusion=step.clamp().mul(steep.mul(.43).add(.16)).mul(depthScale).mul(broken)
        const span=protrusion.add(.22)
        const edge=smoothstep(span.negate(),span.mul(-.33),du).mul(smoothstep(.02,bevel,du).oneMinus())
        // The next lip starts at zero with zero slope just as this
        // one ends. The transition follows the actual lower cut.
        const weight=smoothstep(bevel,.3,lower)
        // When the lower block projects, its top faces the sky just
        // below the joint. The recess behind it turns the other way.
        // Keep both inside the same interval as the underside above.
        const top=smoothstep(-.29,-.17,du).mul(smoothstep(-.14,-.04,du).oneMinus())
        const groove=smoothstep(-.09,.02,du).mul(smoothstep(.04,bevel,du).oneMinus())
        const rim=smoothstep(.05,.65,step.negate()).mul(groove.mul(.14).sub(top.mul(.13)))
        turn.assign(strength.mul(edge).add(rim).mul(weight).mul(amount).mul(1.1))
      })
      return turn
    })()
  }
  return {bend,end,stats:{near,far,end,bytes:grid?.data.byteLength??0},dispose:()=>map?.dispose()}
}
