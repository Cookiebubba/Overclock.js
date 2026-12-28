// Authoritative damage. Only the recipe and ordered local messages go in.
// No dependency on a clock, physics thread, renderer or debris budget.
import {number,vector,whole} from '../physics/turns.js'
import {packWords,unpackWords} from '../media.js'
import {recipe,randomStream} from './materials.js'
import {cookCells} from './cells.js'

function contains(c,p){
  for(let j=0;j<3;j++)if(p[j]<c.lo[j]-1e-6||p[j]>c.hi[j]+1e-6)return false
  for(const {points:[a,b,d]} of c.faces){
    const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],u=d[0]-a[0],v=d[1]-a[1],w=d[2]-a[2]
    const i=y*w-z*v,j=z*u-x*w,k=x*v-y*u
    if((p[0]-a[0])*i+(p[1]-a[1])*j+(p[2]-a[2])*k>1e-6*Math.sqrt(i*i+j*j+k*k))return false
  }
  return true
}

// Find the components still attached to at least one foundation, jamb,
// lintel or backing face. Flood fill once even if a whole course went.
function unsupported(cells,support){
  const held=new Uint8Array(cells.length),queue=[]
  for(const c of cells)if(!c.free&&c.sides.some(s=>support.includes(s))){
    held[c.id]=1;queue.push(c)
  }
  for(let i=0;i<queue.length;i++)for(const id of queue[i].links){
    if(!held[id]&&!cells[id].free){held[id]=1;queue.push(cells[id])}
  }
  const fall=[]
  for(const c of cells)if(!c.free&&!held[c.id]){c.free=true;fall.push(c)}
  return fall
}

export function createStructure(options){
  const plan=recipe(options),{material:m,size}=plan
  let cells=cookCells(plan),support=m.support,origin=null
  const picked=p=>cells.find(c=>!c.free&&contains(c,p))
  function apply({type='hit',at,energy,side}){
    const broken=[],cracked=[]
    let recut=false
    if(type==='hit'){
      const point=vector(at,'at'),joules=number(energy,'energy',0)
      const miss={broken,cracked,recut,fall:[]}
      if(!joules||point.some((v,j)=>Math.abs(v)>size[j]/2+.005))return miss
      // A Box3D contact can be slightly proud of the skin.
      const p=point.map((v,j)=>Math.min(size[j]/2,Math.max(-size[j]/2,v)))
      let first=picked(p)
      if(!first)return miss
      const force=joules/m.strength+(first.damage??0)
      if(force<1){first.damage=force;return miss}
      if(m.pattern==='radial'&&!origin){
        cells=cookCells(plan,p)
        origin=p;recut=true;first=picked(p)
      }
      const rand=randomStream(plan.seed^first.id)
      const radius=m.reach*Math.min(2.5,Math.sqrt(force-1))
      // Propagate through intact neighbours only. A gap stops the crack.
      // Along grain it runs much further than across the fibres.
      const seen=new Uint8Array(cells.length),queue=[first]
      seen[first.id]=1
      for(let i=0;i<queue.length;i++){
        const c=queue[i],x=c.at[0]-p[0],y=c.at[1]-p[1],z=c.at[2]-p[2]
        const cost=m.pattern==='grain'?x*x*.32+y*y*6+z*z:x*x+y*y+z*z
        if(c!==first&&cost>radius*radius*(.65+.7*rand())){
          cracked.push(c)
          continue
        }
        c.free=true;broken.push(c)
        for(const id of c.links)if(!seen[id]&&!cells[id].free){
          seen[id]=1;queue.push(cells[id])
        }
      }
    }else if(type==='cut'||type==='release'){
      if(!['base','top','left','right','front','back'].includes(side))throw RangeError('Unknown side '+side)
      if(type==='cut'){
        for(const c of cells)if(!c.free&&c.sides.includes(side)){c.free=true;broken.push(c)}
      }else support=support.filter(s=>s!==side)
    }else if(type!=='settle')throw RangeError('Unknown damage message '+type)
    return {broken,cracked,recut,fall:unsupported(cells,support)}
  }
  // Same checkpoint interface as the room's particles and media. The
  // history can be very long, but its result is bounded by the cell cap.
  const key=()=>[1,plan.seed,...size,m.kind,m.pattern,m.pitch,m.limit,m.strength,m.reach,
    m.solidDensity,m.crumb,m.crush,m.dust,...m.support]
  function getState(){
    const bits=new Uint16Array(Math.ceil(cells.length/16)),weak=[]
    for(const c of cells){
      if(c.free)bits[c.id>>4]|=1<<(c.id&15)
      else if(c.damage)weak.push([c.id,c.damage])
    }
    const state={wall:key(),support,origin,missing:[...packWords(bits)],weak}
    return new TextEncoder().encode(JSON.stringify(state)).buffer
  }
  function setState(buffer){
    const s=JSON.parse(new TextDecoder().decode(buffer))
    if(JSON.stringify(s.wall)!==JSON.stringify(key())||
       !Array.isArray(s.support)||!s.support.every(side=>m.support.includes(side))||
       (s.origin!==null&&m.pattern!=='radial'))throw RangeError('State is for another wall')
    const point=s.origin===null?null:vector(s.origin,'glass origin')
    const recut=JSON.stringify(point)!==JSON.stringify(origin)
    const next=recut?cookCells(plan,point):cells
    const bits=unpackWords(s.missing,new Uint16Array(Math.ceil(next.length/16)))
    const weak=new Map()
    for(const [id,damage] of s.weak)weak.set(whole(id,'cell',0,next.length-1),number(damage,'damage',0,1))
    cells=next;origin=point;support=s.support
    for(const c of cells){
      if(bits[c.id>>4]&(1<<(c.id&15)))c.free=true
      else delete c.free
      if(weak.has(c.id))c.damage=weak.get(c.id)
      else delete c.damage
    }
    return {recut}
  }
  return {plan,get cells(){return cells},apply,getState,setState}
}
