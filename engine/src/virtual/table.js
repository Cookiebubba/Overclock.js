// The attributes of a mesh as one table of words, a row a vertex, that a
// vertex shader reads by number. Every attribute a material may ask for is
// in it, under its own name; the well-known ones are packed.
//
// A card reads four words as fast as one, so a row is made of lines of
// four and nothing lies across two of them. The place takes two words, 21
// bits a side of the box around the mesh: a few micrometres on a tree. With
// the normal and a colour or a texture position it is read in one go. What a
// game brings besides stays in 32 bits a number where there is room for it,
// and is packed into sixteen where that saves a line.
import {ROW_WORDS} from './mesh.js'
import {fromHalf,plainAttribute,reader} from '../mesh-numbers.js'
export {fromHalf,plainAttribute,reader}

export const LINE=4

const clampByte=(x,m)=>Math.max(0,Math.min(m,Math.round(x)))
// Two 16-bit numbers: a direction folded onto a square.
export function foldDirection(x,y,z){
  const s=Math.abs(x)+Math.abs(y)+Math.abs(z)
  if(!(s>0))return [0,0]
  let a=x/s,b=y/s
  if(z<0)[a,b]=[(1-Math.abs(b))*(a>=0?1:-1),(1-Math.abs(a))*(b>=0?1:-1)]
  return [a,b]
}
const STEPS=2**21-1
// Of a colour: ten bits of the root of each of its three numbers, which holds
// dark pigments as well as light ones, and how often they are doubled, for
// what is brighter than white.
const BRIGHT=64
export function packColour(r,g,b){
  const most=Math.max(r,g,b),twice=most>16?3:most>4?2:most>1?1:0,step=1023/2**twice
  return (twice<<30|clampByte(Math.sqrt(r)*step,1023)|clampByte(Math.sqrt(g)*step,1023)<<10|clampByte(Math.sqrt(b)*step,1023)<<20)>>>0
}
// Sixteen bits a number, in steps of a power of two, over all that some
// attributes hold: whole numbers and simple fractions stay what they are.
// Null where the steps would be coarser than half a texel of a large texture
// or a quarter of a millimetre, and not everything lies on one.
const COARSEST=2**-12
function gridOf(list){
  let lo=Infinity,hi=-Infinity
  const all=f=>{for(const a of list){const get=reader(a);for(let i=0;i<a.count;i++)for(let k=0;k<a.size;k++)if(f(get(i,k))===false)return false}return true}
  if(!all(x=>{lo=Math.min(lo,x);hi=Math.max(hi,x);return Number.isFinite(x)})||!(hi>=lo))return null
  let step=2**Math.ceil(Math.log2(Math.max(hi-lo,2**-60)/65535)),from=Math.floor(lo/step)*step
  if((hi-from)/step>65535){step*=2;from=Math.floor(lo/step)*step}
  return step<=COARSEST||all(x=>Number.isInteger((x-from)/step))?{from,step}:null
}
const half16=x=>clampByte((x*.5+.5)*65535,65535)
const signed16=x=>Math.round(Math.max(-1,Math.min(1,x))*32767)&0xffff

// All buffers in something, to hand them over to another thread instead of
// copying them.
export const buffersOf=(v,out=new Set())=>{
  if(ArrayBuffer.isView(v))out.add(v.buffer)
  else if(v&&typeof v==='object')for(const x of Object.values(v))buffersOf(x,out)
  return out
}

// How an attribute is stored: {code, words}. A colour takes a word, and its
// alpha another. Small normalized integers stay as they are.
export function codec(name,a){
  const {array,size,count,normalized}=a
  if(name==='normal'&&size===3)return {code:'direction',words:1,size:3}
  if(name==='tangent'&&size===4)return {code:'tangent',words:1,size:4}
  if(/^color(_\d+)?$/.test(name)&&(size===3||size===4&&!(normalized&&array.BYTES_PER_ELEMENT===1))){
    const get=reader(a)
    let light=true
    for(let i=0;i<count&&light;i++)for(let k=0;k<3;k++){const v=get(i,k);if(!(v>=0&&v<=BRIGHT)){light=false;break}}
    if(light)return {code:'pigment',words:size-2,size}
  }
  // Bone numbers. Not to be mixed, see nodes.js.
  if(name==='skinIndex'&&size===4){
    const get=reader(a)
    let most=0
    for(let i=0;i<count;i++)for(let k=0;k<4;k++)most=Math.max(most,get(i,k))
    return most<256?{code:'bytes',words:1,size:4}:{code:'shorts',words:2,size:4}
  }
  if(name==='skinWeight'&&size===4)return {code:'unsigned',words:1,size:4}
  if(normalized&&array.BYTES_PER_ELEMENT===1)return {code:array instanceof Int8Array?'signed':'unsigned',words:1,size}
  if(size>4)throw Error('Attribute '+name+' has '+size+' numbers a vertex')
  // What stays between 0 and 1, like most texture positions, can do with
  // sixteen bits: a sixteenth of a texel in the largest textures.
  let unit=size===2
  if(unit){const get=reader(a);for(let i=0;i<count&&unit;i++)for(let k=0;k<2;k++){const v=get(i,k);if(!(v>=0&&v<=1)){unit=false;break}}}
  return {code:'float',words:size,size,unit}
}

// One layout for all geometries drawn by one material: the union of their
// attributes. An attribute two of them store differently is kept as floats.
// geometries: {name: attribute} each. extra: how many lines a table has
// before the one with its box, for the fields that need to know where their
// steps begin and how long they are, two a line (`grid`: which of them).
// morph: what morph targets do to the vertices (make.js), or null. Then one
// more field says how many of them move a vertex and where their list is.
export const MORPH=':morph'
export function tableLayout(geometries,morph=null){
  const found={}
  for(const g of geometries)for(const [name,a] of Object.entries(g)){
    if(name==='position')continue
    const c=codec(name,a),was=found[name]
    if(!was)found[name]=c
    else if(was.size!==c.size)throw Error('Attribute '+name+' has two sizes')
    else if(was.code!==c.code)found[name]={code:'float',words:c.size,size:c.size}
    else was.unit&&=c.unit
  }
  if(morph)found[MORPH]={code:'morph',words:1,size:1}
  // Sixteen bits a number where that saves a line, and then only as many
  // fields of them as it takes.
  const narrow={}
  for(const [name,{code,size,unit}] of Object.entries(found)){
    if(code!=='float'||size<2)continue
    if(unit)narrow[name]={code:'unit',words:1,size}
    // What one of them lacks is zero.
    else if(gridOf([...geometries.map(g=>g[name]).filter(Boolean),...geometries.every(g=>g[name])?[]:[{array:[0],size:1,step:1,offset:0,count:1}]]))narrow[name]={code:'grid',words:size+1>>1,size}
  }
  let best=arranged({...found,...narrow})
  for(const name of Object.keys(narrow).sort((a,b)=>(narrow[a].code==='unit')-(narrow[b].code==='unit')||found[b].size-found[a].size||(a<b?-1:1))){
    const {[name]:_,...rest}=narrow,wider=arranged({...found,...rest})
    if(wider.stride>best.stride)continue
    best=wider;delete narrow[name]
  }
  const {fields,stride}=best,grids=Object.keys(fields).filter(k=>/^(grid|morph)$/.test(fields[k].code)).sort()
  grids.forEach((name,i)=>{fields[name].grid=i})
  return {fields,stride,extra:grids.length+1>>1,key:stride+Object.keys(fields).sort().map(k=>k+':'+fields[k].code+fields[k].size+'@'+fields[k].offset).join()+(morph?'^'+Math.ceil(morph.count/12):''),
    ...morph?{morph:{count:morph.count,swell:morph.swell,most:morph.most}}:{}}
}
// Each field behind the others in the first line that has room for all of it:
// the normal and the colour beside the place, then the longest.
function arranged(found){
  const rank=name=>name==='normal'?0:name===MORPH||name==='color'&&found[name].words===1?1:2,used=[2],fields={}
  for(const name of Object.keys(found).sort((a,b)=>rank(a)-rank(b)||found[b].words-found[a].words||(a<b?-1:1))){
    const {code,words,size}=found[name]
    let line=used.findIndex(n=>n+words<=LINE)
    if(line<0)line=used.push(0)-1
    fields[name]={code,words,size,offset:line*LINE+used[line]}
    used[line]+=words
  }
  return {fields,stride:used.length*LINE}
}

// Does an attribute say where a vertex goes? Then a made one takes it from
// the source vertex whose place it has: its bones, and if its material moves
// it whatever the game has given its vertices to be moved by. The normal
// comes with the normal; all else is painted on and comes with the paint.
export const withPlace=(name,moving)=>/^skin(Index|Weight)$/.test(name)||!!moving&&!/^(normal|tangent|uv\d*|color(_\d+)?)$/.test(name)

// The rows of one cooked mesh: the source's vertices, then the made ones,
// which take their place from the cook and everything else from one of three
// source vertices (mesh.js, withPlace). Before them a line with a corner of
// the box they lie in and the size of a step, and before that one the same
// for fields that are packed over their own range, the first of them last.
// Behind the rows what each target does to each vertex it moves, a line each.
export function packRows({fields,stride,extra=0},attributes,cooked,moving=false,morph=null){
  const {position}=attributes,given=position.count,rows=given+cooked.rows.length/ROW_WORDS
  if(given!==cooked.given)throw Error('The cooked mesh is of another geometry')
  const begin=(extra+1)*LINE,words=new Uint32Array(begin+rows*stride+(morph?morph.target.length*LINE:0)),floats=new Float32Array(words.buffer),place=reader(position)
  const from=[new Uint32Array(rows-given),new Uint32Array(rows-given),new Uint32Array(rows-given)]
  for(let i=given;i<rows;i++)for(let k=0;k<3;k++)from[k][i-given]=cooked.rows[(i-given)*ROW_WORDS+3+k]
  const spot=(i,k)=>i<given?place(i,k):cooked.rowFloats[(i-given)*ROW_WORDS+k]
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  // (Some may be nowhere: make.js leaves out what hangs on them.)
  for(let i=0;i<rows;i++)for(let k=0;k<3;k++){const x=spot(i,k);if(x-x===0){lo[k]=Math.min(lo[k],x);hi[k]=Math.max(hi[k],x)}}
  const box=extra*LINE
  floats.set([...lo,Math.max(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2],1e-20)/STEPS],box)
  const step=floats[box+3],near=(x,k)=>clampByte((x-floats[box+k])/step,STEPS)
  for(let i=0,at=begin;i<rows;i++,at+=stride){
    const x=near(spot(i,0),0),y=near(spot(i,1),1),z=near(spot(i,2),2)
    words[at]=(x|(y&2047)<<21)>>>0
    words[at+1]=(y>>>11|z<<10)>>>0
  }
  for(const [name,{code,offset,words:n,size,grid}] of Object.entries(fields)){
    const a=attributes[name],get=a&&reader(a),scale=code==='grid'?gridOf([a]):null
    if(scale)floats.set([scale.from,scale.step],(extra-1-(grid>>1))*LINE+(grid&1)*2)
    if(code==='morph'){
      const {first,target,place:p,normal:q,scale:s}=morph,lists=1+rows*stride/LINE,pair=(a,b)=>(signed16(a)|signed16(b)<<16)>>>0
      if(lists+target.length>=1<<22)throw RangeError('Too many vertices for its morph targets')
      floats[(extra-1-(grid>>1))*LINE+(grid&1)*2+1]=s
      // A made row goes where the vertex goes whose bones it has.
      for(let i=0;i<rows;i++){
        const v=i<given?i:from[0][i-given]
        words[begin+i*stride+offset]=(lists+first[v]<<10|first[v+1]-first[v])>>>0
      }
      for(let e=0,at=begin+rows*stride,k=0;e<target.length;e++,at+=LINE,k+=3){
        words[at]=target[e]
        words[at+1]=pair(p[k]/s,p[k+1]/s);words[at+2]=pair(p[k+2]/s,q[k]/2);words[at+3]=pair(q[k+1]/2,q[k+2]/2)
      }
      continue
    }
    // A geometry without a colour is white, without another attribute zero.
    const source=from[name==='normal'?2:withPlace(name,moving)?0:1]
    for(let i=0;i<rows;i++){
      const at=begin+i*stride+offset,v=i<given?i:source[i-given]
      if(!a){if(code==='pigment'){words[at]=packColour(1,1,1);if(size>3)floats[at+1]=1}else if(/^color/.test(name))for(let k=0;k<n;k++)floats[at+k]=1;continue}
      if(code==='direction'||code==='tangent'){
        const [x,y]=foldDirection(get(v,0),get(v,1),get(v,2))
        words[at]=code==='direction'?(half16(x)|half16(y)<<16)>>>0:(half16(x)|clampByte((y*.5+.5)*32767,32767)<<16|(get(v,3)<0?0x80000000:0))>>>0
      }else if(code==='pigment'){words[at]=packColour(get(v,0),get(v,1),get(v,2));if(size>3)floats[at+1]=get(v,3)}
      else if(code==='grid')for(let k=0;k<size;k++)words[at+(k>>1)]|=clampByte((get(v,k)-scale.from)/scale.step,65535)<<16*(k&1)
      else if(code==='bytes')words[at]=(get(v,0)|get(v,1)<<8|get(v,2)<<16|get(v,3)<<24)>>>0
      else if(code==='shorts'){words[at]=(get(v,0)|get(v,1)<<16)>>>0;words[at+1]=(get(v,2)|get(v,3)<<16)>>>0}
      else if(name==='skinWeight'){
        // To bytes that add up to one again.
        const w=[0,1,2,3].map(k=>{const x=get(v,k);return x>0?x:0}),sum=w[0]+w[1]+w[2]+w[3]||1,b=w.map(x=>Math.round(x/sum*255))
        b[b.indexOf(Math.max(...b))]+=255-b[0]-b[1]-b[2]-b[3]
        words[at]=(b[0]|b[1]<<8|b[2]<<16|b[3]<<24)>>>0
      }else if(code==='unit')words[at]=(clampByte(get(v,0)*65535,65535)|clampByte(get(v,1)*65535,65535)<<16)>>>0
      else if(code==='float')for(let k=0;k<n;k++)floats[at+k]=get(v,k)
      else{
        let w=0
        for(let k=0;k<size;k++){const x=get(v,k);w|=(code==='signed'?Math.round(Math.max(-1,x)*127)&255:clampByte(x*255,255))<<8*k}
        words[at]=w>>>0
      }
    }
  }
  return words
}

// Where row `i` of a table is.
export function placeOf(table,{stride,extra=0},i,out=[0,0,0]){
  const at=(extra+1)*LINE+i*stride,f=new Float32Array(table.buffer,table.byteOffset+extra*LINE*4,LINE),a=table[at],b=table[at+1]
  out[0]=f[0]+(a&STEPS)*f[3];out[1]=f[1]+(a>>>21|(b&1023)<<11)*f[3];out[2]=f[2]+(b>>>10&STEPS)*f[3]
  return out
}
