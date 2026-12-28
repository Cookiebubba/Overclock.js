// A thing that moves is convex pieces to Box3D: a mesh does not do. This makes
// them out of one. A chair becomes its seat, its legs and its back, so it
// stands on its feet, one can sit another on it, and a ball rolls through
// between the legs (tools/engine/physics-carve/carve.c).
//
// The module has a memory of its own, so what has been carved before, or on
// one machine only, leaves no trace in the world. The same mesh gives the same
// pieces on every machine.
import {coarser,withoutLeaves,withoutTwigs} from './coarse.js'
import {about,vector} from './turns.js'

export const carveModule=new URL('./carve.wasm',import.meta.url)
let loading=null,module=null,instance=null

// To be waited for once, before the first call.
export function carveReady(){
  return loading??=load().then(m=>{module=m},e=>{loading=null;throw e})
}
async function load(){
  const files=carveModule.protocol==='file:'&&globalThis.process?.getBuiltinModule?.('node:fs')
  if(files)return WebAssembly.compile(files.readFileSync(carveModule))
  const answer=await fetch(carveModule)
  if(!answer.ok)throw Error(`No module at ${carveModule}: ${answer.status}`)
  return WebAssembly.compile(await answer.arrayBuffer())
}

// Parts of its longest side. One hull around everything is enough as long as
// it stands off no further than ENOUGH anywhere; else there are up to MOST
// pieces, fewer when CLOSE is kept with less. The grid that measures it has 56
// cells along that side, so closer than that makes no sense.
const MOST=16,ENOUGH=.04,CLOSE=.025
// In metres: what is small stands off by up to LEAST in its hollows (it lies on
// its outside, which is as it is drawn), and FINEST is as close as one can ask
// for. What is thinner than THIN is made that thick.
const LEAST=.01,FINEST=.002,THIN=.001
// A piece has no more corners than that: what two pieces cost that touch goes
// by both of their edges. And of a mesh that is carved, so much may be off
// before, for fewer triangles to look at.
const CORNERS=32,BEFORE=.15

// Of a shape for something that moves, with whatever is a mesh in it as convex
// pieces. matter(name) gives the number of a material, names[number] back,
// table[number] what it is (matter.js), own: what the thing is made of,
// density: what the thing says it weighs, in kg/m3.
//
// {type:'mesh',points,triangles,matter,sides,stretch,most,close}: points in
// the shape's own measure, times stretch in metres. matter: one, or a list
// with one for every triangle. sides:'front' says that the surface is only
// seen from outside, so what is behind it is solid even if it has no bottom;
// otherwise a surface that is not closed is a thin wall. most: no more pieces
// than that. close: how many metres one may stand off at most, if as many do.
export function solid(shape,world,own=undefined,density=undefined){
  if(shape.type==='pieces'){
    if(!shape.pieces?.some(p=>p.type==='mesh'||p.type==='pieces'))return shape
    return {...shape,pieces:shape.pieces.map(p=>solid(p,world,shape.matter??own,shape.density??density))}
  }
  if(shape.type!=='mesh')return shape
  // One that was made beforehand (ready.js) is what is drawn of it.
  if(shape.ready){
    const {ready,matters,...rest}=shape,{points,matter=shape.matter}=world.drawn(shape)
    return solid({...rest,points,matter},world,own,density)
  }
  const {type,points,triangles,matter=own,matters,sides='auto',stretch=1,most=MOST,close,coarse,cards,twigs,grid,...rest}=shape
  const k=typeof stretch==='number'?[stretch,stretch,stretch]:vector(stretch,'stretch')
  if(!(points?.length>=9)||points.length%3)throw RangeError('points must be a list of x, y, z')
  if(!k.every(v=>Math.abs(v)>1e-6&&Math.abs(v)<1e6))throw RangeError(`stretch must be how many times as large it is, not ${stretch}`)
  if(!(Number.isInteger(most)&&most>=1&&most<=128))throw RangeError(`most must be how many pieces it may be, from 1 to 128, not ${most}`)
  if(close!==undefined&&!(close>0))throw RangeError(`close must be a number of metres above 0, not ${close}`)
  if(!['front','both','auto'].includes(sides))throw RangeError(`Unknown sides "${sides}". Known: front, both, auto`)
  // Two that are nearly as large are carved once, at a size between them.
  const all=about(Math.max(...k.map(Math.abs)),2),even=k.every(v=>Math.abs(v)*1.6>Math.max(...k.map(Math.abs))),size=k.map(v=>even?all:about(Math.abs(v),2)),left=k.map((v,i)=>+(v/size[i]).toPrecision(6))
  const named=matters?.map(name=>world.matter(name)),list=typeof matter==='object'&&matter?Uint8Array.from(matter,m=>typeof m==='string'?world.matter(m):named?named[m]:m):null,one=list?0:world.matter(typeof matter==='string'?matter:undefined)
  const made=pieces({points,triangles:triangles??null,list,one,size,filled:sides==='front',most,close,cards:!!cards,twigs:twigs??0},world,rest.density??density)
  const {density:_,...others}=rest,stretched=left.some(v=>v!==1)
  const hulls=made.map(p=>({type:'hull',points:p.points,density:p.density,...list&&{matter:world.names[p.matter]},...stretched&&{stretch:left}}))
  return hulls.length===1?{...others,...typeof matter==='string'&&{matter},...hulls[0]}:{...others,...typeof matter==='string'&&{matter},type:'pieces',pieces:hulls}
}

// What was carved is kept: a hundred chairs are one.
const KEPT=1024,known=new Map()
function pieces(m,world,density){
  const used=m.list?[...new Set(m.list)].sort((a,b)=>a-b):[m.one],table=used.map(i=>[i,density??world.table[i].density,density===undefined?world.table[i].wall:0])
  const key=[print(m.points),m.triangles?print(m.triangles):'',m.list?print(m.list):'',m.size,m.filled,m.most,m.close,m.cards,m.twigs,table].join(' '),before=known.get(key)
  if(before)return before
  const made=carve(m,table)
  if(!made.length)throw RangeError('Nothing of this mesh can be felt: it has no surface, or is thinner than a thread, or all leaves')
  if(known.size>=KEPT)known.delete(known.keys().next().value)
  known.set(key,made)
  return made
}

function carve({points,triangles,list,one,size,filled,most,close,cards,twigs},table){
  const count=points.length/3,large=new Float32Array(points.length),n=triangles?triangles.length/3:count/3
  if(!Number.isInteger(n)||n<1)throw RangeError('triangles must be a list of three corners each')
  if(list&&list.length!==n)throw RangeError(`matter has ${list.length} entries for ${n} triangles`)
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<large.length;i++){const v=points[i]*size[i%3];if(v-v!==0)throw RangeError('A corner is no number');large[i]=v}
  const corners=triangles?Int32Array.from(triangles):Int32Array.from({length:count},(_,i)=>i)
  for(const i of corners){if(i<0||i>=count)throw RangeError(`A triangle has corner ${i} and there are ${count}`);for(let j=0;j<3;j++){const v=large[i*3+j];if(v<low[j])low[j]=v;if(v>high[j])high[j]=v}}
  const long=Math.max(...high.map((v,i)=>v-low[i])),near=close?Math.max(FINEST,close):Math.max(LEAST,long*CLOSE),enough=close?near:Math.max(LEAST,long*ENOUGH)
  // What nobody runs into is no part of it, as while it stood.
  const whole=cards?withoutLeaves(large,corners,list):{triangles:corners,matter:list},felt=whole&&twigs?withoutTwigs(large,whole.triangles,whole.matter,twigs):whole
  if(!felt)return []
  const less=coarser(large,felt.triangles,felt.matter,near*BEFORE)??{points:large,...felt}
  // Once more in a new module when it fails, as in coarse.js.
  for(let left=1;;left--)try{
    const {exports:x}=instance??=new WebAssembly.Instance(module),bytes=()=>x.memory.buffer
    const p=x.begin(less.points.byteLength),t=x.room(less.triangles.byteLength),m=less.matter?x.room(less.matter.byteLength):0
    new Float32Array(bytes()).set(less.points,p/4);new Int32Array(bytes()).set(less.triangles,t/4);if(m)new Uint8Array(bytes()).set(less.matter,m)
    // Without a list all is material 0 there.
    const rows=new Float32Array(bytes(),x.table(),512);for(const [i,density,wall] of table){rows[(less.matter?i:0)*2]=density;rows[(less.matter?i:0)*2+1]=wall}
    const got=x.carve(p,less.points.length/3,t,less.triangles.length/3,m,filled?1:0,enough,most,near,THIN,CORNERS),out=[]
    for(let i=0;i<got;i++){
      const c=x.corners(i),at=x.where(i),volume=x.volume(i)
      if(volume>0)out.push({points:new Float32Array(bytes(),at,c*3).slice(),density:Math.max(x.weight(i)/volume,.01),matter:less.matter?x.matter(i):one})
    }
    return out
  }catch(e){
    if(!(e instanceof WebAssembly.RuntimeError))throw e
    instance=null
    if(!left)throw RangeError('This mesh is too much to be cut into pieces: take a coarser one')
  }finally{
    // Memory never gets smaller again.
    if(instance?.exports.memory.buffer.byteLength>8e6)instance=null
  }
}

// 64 bits that say what is in a list, each list looked through once.
const prints=new WeakMap()
function print(list){
  let p=prints.get(list)
  if(p)return p
  const bytes=ArrayBuffer.isView(list)?list:Float64Array.from(list),whole=bytes.byteOffset%4===0&&bytes.byteLength%4===0?bytes:new Uint8Array(bytes.byteLength+3&~3)
  if(whole!==bytes)whole.set(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength))
  const u=new Uint32Array(whole.buffer,whole.byteOffset,whole.byteLength>>2)
  let a=0x9e3779b9^bytes.byteLength,b=0x85ebca6b
  for(let i=0;i<u.length;i++){a=Math.imul(a^u[i],0x5bd1e995);a^=a>>>15;b=Math.imul(b+(u[i]^a)|0,0xc2b2ae35);b^=b>>>13}
  p=(a>>>0).toString(36)+'.'+(b>>>0).toString(36)
  prints.set(list,p)
  return p
}
