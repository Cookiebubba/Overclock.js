// From the attributes of one or more geometries to what the card reads. Runs
// in a worker, in a page or in Node: it needs neither Three nor a device.
import {packSource,readVirtual} from './mesh.js'
import {tableLayout,packRows,reader,withPlace} from './table.js'

// Bump when this file, table.js or mesh.js change what a mesh becomes.
export const MADE=10

// geometries: {name: attribute (table.js)} each. parts: {geometry (its
// number), index (array or null), start, count, fill, look (what its picture
// shows, looks.js) or picture (which texture coordinates it goes by, where
// one could be had)}. skin: {inverses,
// bind}, sixteen floats a bone and for the mesh, or null. morph: {relative,
// positions, normals (attributes, one a target, or null)}, or null, for a
// single geometry. sway: how its
// material moves it, {height, response, motion} for the wind of the engine,
// {slack} where only that distance is known, or null. ease, last, single and
// flat as in packSource. Returns {words, table, layout}. If the colours of loose pieces
// are in pictures that it could have but does not, it makes nothing yet and
// says in `layout.loose` which parts it wants them for.
export function makeVirtual(core,source){
  const {write,rest,loose}=begin(source)
  return loose?unmade(loose):finish(core(write),rest)
}
// More triangles than WHOLE take one worker seconds to minutes, and gigabytes. In
// pieces many can work on them: each of `pieces` goes through a core by itself,
// wherever that is, and `rest` with what came of them, in the same order,
// becomes what makeVirtual returns.
export const WHOLE=2**17,PIECE=2**16
export const isLarge=({parts})=>parts.reduce((n,p)=>n+p.count,0)/3>WHOLE
export function divideVirtual(core,source,most=PIECE){
  const {write,rest,loose}=begin(source)
  return loose?unmade(loose):{pieces:core.divide(write,most),rest}
}
export const joinVirtual=(core,{cooked,rest})=>finish(core.join(cooked),rest)
const unmade=loose=>({words:new Uint32Array(0),table:new Uint32Array(0),layout:{loose}})
function finish(words,{layout,attributes,moving,lists}){
  const mesh=readVirtual(words)
  if(!mesh.sphere.every(Number.isFinite))throw RangeError('It reaches too far to be measured')
  return {words,table:packRows(layout,attributes,mesh,moving,lists),layout}
}
// A corner that is not among the vertices.
const MISSING=2**32-1

// write: the source for the core, into the room that it gives (mesh.js).
function begin({geometries,parts,skin=null,morph=null,sway=null,ease=0,last=0,single=0,flat=false}){
  const all=joined(geometries),lists=morph?morphLists(morph,all.attributes):null,layout=tableLayout(geometries,lists)
  let indices=new Uint32Array(parts.reduce((n,p)=>n+p.count,0)),part=new Uint32Array(indices.length/3)
  let at=0
  parts.forEach(({geometry,index,start,count},p)=>{
    const base=all.bases[geometry],n=geometries[geometry].position.count
    for(let i=0;i<count;i++){const v=index?index[start+i]:start+i;indices[at+i]=v<n?v+base:MISSING}
    part.fill(p,at/3,(at+count)/3)
    at+=count
  })
  // (Where a vertex has no number, the core gets a zero. Of a triangle that has
  // no place there is nothing left by then.)
  const {attributes:a}=all,floats=(name,n)=>a[name]&&a[name].size>=n?numbersOf(floatsOf(a[name],n)):null
  ;({indices,part}=once(indices,part,a,!!lists))
  if(!part.length)throw RangeError('None of its triangles has a place')
  const loose=picked(parts,indices,part,floats('position',3),a)
  if(loose.length)return {loose}
  const mesh={positions:floats('position',3),normals:floats('normal',3),uvs:floats('uv',2),colors:floats('color',3),indices,parts:part,
    fill:Float32Array.from(parts,p=>p.fill??1),shows:shownOn(parts,indices,part,floats('position',3),a),ease,last,single,flat,rest:restOf(a,!!sway),poses:lists?twoFaces(floats('position',3),lists):null}
  if(skin&&a.skinIndex&&a.skinWeight)mesh.poses=twoPoses(a,skin,mesh.poses)
  if(!mesh.poses&&sway)mesh.poses=sway.height?blown(mesh.positions,sway):waved(mesh.positions,indices,sway.slack)
  if(mesh.poses)mesh.poses=numbersOf(mesh.poses)
  return {rest:{layout,attributes:a,moving:!!sway,lists},write(room){
    const packed=packSource(mesh,room)
    // The core has all of it now. A large one takes a while, and until that is
    // over nothing here would be collected.
    const given=new Set(Object.values(a).map(x=>x.array.buffer))
    for(const b of new Set(Object.values(mesh).filter(ArrayBuffer.isView).map(x=>x.buffer)))if(!given.has(b))b.transfer?.(0)
    return packed
  }}
}

// What morph targets do to each vertex, as one list that has only what they
// move: of vertex i the entries first[i] to first[i+1], each {target, by how
// much its place and its normal change with all of that target}. swell: how
// far each target takes a vertex at most. most: how far all of them together
// can take one. scale: the largest number among the places.
const MOST_TARGETS=1023
function morphLists({relative,positions,normals},{position,normal}){
  const n=position.count,count=(positions??normals).length,place=reader(position),side=normal&&normals?reader(normal):null
  let size=0
  for(let i=0;i<n;i++)for(let k=0;k<3;k++){const x=Math.abs(place(i,k));if(x>size&&x<Infinity)size=x}
  const tiny=Math.max(size,1e-20)*2**-22,d=new Float64Array(6)
  const each=f=>{
    for(let t=0;t<count;t++){
      const p=positions?.[t]?reader(positions[t]):null,q=side&&normals[t]?reader(normals[t]):null
      for(let i=0;i<n;i++){
        for(let k=0;k<3;k++){
          d[k]=p?p(i,k)-(relative?0:place(i,k)):0
          d[k+3]=q?q(i,k)-(relative?0:side(i,k)):0
        }
        if(Math.abs(d[0])>tiny||Math.abs(d[1])>tiny||Math.abs(d[2])>tiny||Math.abs(d[3])>2e-4||Math.abs(d[4])>2e-4||Math.abs(d[5])>2e-4)f(i,t)
      }
    }
  }
  const first=new Uint32Array(n+1)
  each(i=>first[i+1]++)
  for(let i=0;i<n;i++){
    if(first[i+1]>MOST_TARGETS)throw RangeError('More than '+MOST_TARGETS+' morph targets move one vertex')
    first[i+1]+=first[i]
  }
  const at=first.slice(),target=new Uint32Array(first[n]),out={count,first,target,place:new Float32Array(first[n]*3),normal:new Float32Array(first[n]*3),swell:new Array(count).fill(0),most:0,scale:1e-20}
  const far=new Float64Array(n)
  each((i,t)=>{
    const e=at[i]++,l=Math.hypot(d[0],d[1],d[2])
    target[e]=t
    for(let k=0;k<3;k++){out.place[e*3+k]=d[k];out.normal[e*3+k]=d[k+3];out.scale=Math.max(out.scale,Math.abs(d[k]))}
    out.swell[t]=Math.max(out.swell[t],l)
    out.most=Math.max(out.most,far[i]+=l)
  })
  return out
}
// The shape twice with every target there by half, some of them the other
// way round. A vertex goes as far as the one that moves it most would take
// it: a mouth keeps what it takes to open, and eyes to close.
function twoFaces(positions,{first,target,place}){
  const n=positions.length/3,out=new Float32Array(n*6),sum=[0,0,0]
  for(let i=0;i<n;i++)for(let pose=0;pose<2;pose++){
    let all=0,most=0
    sum.fill(0)
    for(let e=first[i];e<first[i+1];e++){
      const s=Math.sin(target[e]*12.9898+pose*4.1)*43758.5453,sign=s-Math.floor(s)<.5?-1:1,x=place[e*3],y=place[e*3+1],z=place[e*3+2],l=x*x+y*y+z*z
      sum[0]+=x*sign;sum[1]+=y*sign;sum[2]+=z*sign
      all+=l;most=Math.max(most,l)
    }
    const k=all?Math.sqrt(most/all):0
    for(let a=0;a<3;a++)out[i*6+pose*3+a]=positions[i*3+a]+sum[a]*k
  }
  return out
}

// The same numbers, with a zero for each that is none.
function numbersOf(list){
  let sum=0
  for(let i=0;i<list.length;i++)sum+=list[i]*0
  return sum===0?list:Float32Array.from(list,x=>x-x===0?x:0)
}
function once(indices,part,attributes,morphs){
  const n=part.length,places=floatsOf(attributes.position,3),bits=new Uint32Array(1),float=new Float32Array(bits.buffer),lists=Object.values(attributes)
  const mark=new Uint32Array(places.length/3),nowhere=i=>{const s=places[i*3]+places[i*3+1]+places[i*3+2];return s-s!==0}
  let torn=indices.includes(MISSING)
  for(let i=0;i<mark.length;i++){
    let h=0x811c9dc5
    torn||=nowhere(i)
    for(let k=0;k<3;k++){float[0]=places[i*3+k]+0;h=Math.imul(h^bits[0],0x9e3779b1);h^=h>>>15}
    mark[i]=h
  }
  const alike=(i,j)=>i===j||!morphs&&lists.every(({array,size,step,offset})=>{
    for(let k=0;k<size;k++)if(array[i*step+offset+k]!==array[j*step+offset+k])return false
    return true
  })
  const size=2**Math.ceil(Math.log2(n*2+1)),table=new Int32Array(size)
  let kept=0
  for(let t=0;t<n;t++){
    if(torn&&(nowhere(indices[t*3])||nowhere(indices[t*3+1])||nowhere(indices[t*3+2])))continue
    const [a,b,c]=[mark[indices[t*3]],mark[indices[t*3+1]],mark[indices[t*3+2]]]
    // Begin at the same corner whichever one the face was written from.
    const from=a<b&&a<c?0:b<c?1:2,m=from===0?[a,b,c]:from===1?[b,c,a]:[c,a,b]
    let slot=(Math.imul(Math.imul(m[0]^m[1]<<7^m[1]>>>25,0x9e3779b1)^m[2],0x85ebca6b)>>>0)%size,twice=false
    for(;table[slot];slot=(slot+1)%size){
      const other=table[slot]-1,o=other/3|0,g=other%3
      if(part[o]===part[t]&&[0,1,2].every(k=>alike(indices[o*3+(g+k)%3],indices[t*3+(from+k)%3]))){twice=true;break}
    }
    if(twice)continue
    // What is kept moves up over what was dropped, so the table names it there.
    if(kept<t){for(let k=0;k<3;k++)indices[kept*3+k]=indices[t*3+k];part[kept]=part[t]}
    table[slot]=kept*3+from+1
    kept++
  }
  return kept===n?{indices,part}:{indices:indices.slice(0,kept*3),part:part.slice(0,kept)}
}

// The parts with loose pieces that show different places of their picture. For
// these the cook has to know what is there. It is the same for all others.
const LOOSE=64,ASIDE=1/128
function picked(parts,indices,part,positions,attributes){
  const get=parts.map(p=>!p.look&&attributes[p.picture]?reader(attributes[p.picture]):null)
  if(!get.some(Boolean))return []
  const place=placesOf(positions),n=place.length,root=Uint32Array.from({length:n},(_,i)=>i),count=new Uint32Array(n),of=new Uint32Array(n),u=new Float64Array(n),v=new Float64Array(n)
  const find=x=>{while(root[x]!==x)x=root[x]=root[root[x]];return x}
  for(let i=0;i<indices.length;i+=3){
    const a=find(place[indices[i]])
    root[find(place[indices[i+1]])]=a
    root[find(place[indices[i+2]])]=a
  }
  for(let i=0;i<indices.length;i++){
    const r=find(place[indices[i]]),p=part[i/3|0],at=get[p]
    count[r]++
    of[r]=p
    if(at){u[r]+=at(indices[i],0);v[r]+=at(indices[i],1)}
  }
  const first=new Map(),out=new Set()
  for(let r=0;r<n;r++){
    if(!count[r]||count[r]>LOOSE*3||!get[of[r]])continue
    const x=u[r]/count[r],y=v[r]/count[r],one=first.get(of[r])
    if(!one)first.set(of[r],[x,y])
    else if(Math.abs(x-one[0])>ASIDE||Math.abs(y-one[1])>ASIDE)out.add(of[r])
  }
  return [...out].sort((a,b)=>a-b)
}
// What the pictures show around each vertex: the roots of its light and how
// much of the surface is there, a byte each. Null where none was given.
function shownOn(parts,indices,part,positions,attributes){
  const get=parts.map(p=>p.look&&attributes[p.look.set]?reader(attributes[p.look.set]):null)
  if(!get.some(Boolean))return null
  // Where nothing is known: grey, or what the vertices say.
  const n=positions.length/3,plain=attributes.color?1:.49,sum=new Float64Array(n*5),light=Float64Array.from({length:256},(_,i)=>(i/255)**2),at=new Float64Array(6)
  const into=(x,wrap)=>wrap===1?Math.min(Math.max(x,0),.99999):wrap===2?Math.min(1-Math.abs(1-(x-2*Math.floor(x/2))),.99999):x-Math.floor(x)
  for(let t=0;t<part.length;t++){
    const a=indices[t*3],b=indices[t*3+1],c=indices[t*3+2],p=parts[part[t]],place=get[part[t]]
    let red=0,green=0,blue=0,there=0
    if(place){
      const {size,data,wrap,turn}=p.look
      for(let k=0;k<3;k++){
        const i=k===0?a:k===1?b:c,u=place(i,0),v=place(i,1)
        at[k*2]=turn[0]*u+turn[1]*v+turn[2];at[k*2+1]=turn[3]*u+turn[4]*v+turn[5]
      }
      const x1=at[2]-at[0],y1=at[3]-at[1],x2=at[4]-at[0],y2=at[5]-at[1],rows=Math.min(8,Math.max(1,Math.ceil(Math.sqrt(Math.abs(x1*y2-x2*y1)/2)*size*1.5)))
      let taken=0
      // The middles of the small triangles that as many rows of them make.
      for(let j=0;j<rows;j++)for(let i=0;i<rows-j;i++)for(let up=1;up<3;up++){
        if(up===2&&i+j>=rows-1)continue
        const s=(i+up/3)/rows,q=(j+up/3)/rows,x=into(at[0]+x1*s+x2*q,wrap[0]),y=into(at[1]+y1*s+y2*q,wrap[1]),o=((y*size|0)*size+(x*size|0))*4,w=data[o+3]/255
        red+=light[data[o]]*w;green+=light[data[o+1]]*w;blue+=light[data[o+2]]*w
        there+=w;taken++
      }
      red/=taken;green/=taken;blue/=taken;there/=taken
    }else red=green=blue=plain*(there=p.fill??1)
    const X=positions[b*3]-positions[a*3],Y=positions[b*3+1]-positions[a*3+1],Z=positions[b*3+2]-positions[a*3+2],U=positions[c*3]-positions[a*3],V=positions[c*3+1]-positions[a*3+1],W=positions[c*3+2]-positions[a*3+2]
    const area=Math.hypot(Y*W-Z*V,Z*U-X*W,X*V-Y*U)+1e-30
    for(let k=0;k<3;k++){
      const e=(k===0?a:k===1?b:c)*5
      sum[e]+=red*area;sum[e+1]+=green*area;sum[e+2]+=blue*area;sum[e+3]+=there*area;sum[e+4]+=area
    }
  }
  const out=new Uint32Array(n),byte=x=>Math.round(Math.min(1,Math.max(0,x))*255)
  for(let i=0;i<n;i++){
    const e=i*5,there=sum[e+3]
    if(!sum[e+4])continue
    out[i]=(there?byte(Math.sqrt(sum[e]/there))|byte(Math.sqrt(sum[e+1]/there))<<8|byte(Math.sqrt(sum[e+2]/there))<<16:0)|byte(there/sum[e+4])<<24
  }
  return out
}
// One number for all vertices at one place.
function placesOf(positions){
  const n=positions.length/3,bits=new Uint32Array(Float32Array.from(positions,x=>x+0).buffer),size=2**Math.ceil(Math.log2(n*2+2)),table=new Int32Array(size),out=new Uint32Array(n)
  for(let i=0;i<n;i++){
    const a=bits[i*3],b=bits[i*3+1],c=bits[i*3+2]
    let h=Math.imul(a^(b<<7|b>>>25),0x9e3779b1)
    h=Math.imul(h^h>>>15^c,0x85ebca6b)
    h=Math.imul(h^h>>>13,0xc2b2ae35)
    let slot=(h^h>>>16)&size-1
    for(;table[slot];slot=slot+1&size-1){const j=table[slot]-1;if(bits[j*3]===a&&bits[j*3+1]===b&&bits[j*3+2]===c)break}
    out[i]=table[slot]?table[slot]-1:(table[slot]=i+1)-1
  }
  return out
}

// One number for all that is painted on a vertex besides what the cook knows
// itself: a second set of texture coordinates has its own seams, and the
// tangents of a mirrored chart turn round along its edge.
function restOf(attributes,moving){
  const names=Object.keys(attributes).filter(name=>!/^(position|normal)$/.test(name)&&!withPlace(name,moving)&&!(name==='uv'&&attributes.uv.size===2)&&!(name==='color'&&attributes.color.size===3))
  if(!names.length)return null
  const {count}=attributes.position,out=new Uint32Array(count),f=new Float32Array(1),bits=new Uint32Array(f.buffer)
  for(const name of names){
    const {size}=attributes[name],get=reader(attributes[name])
    for(let i=0;i<count;i++)for(let k=0;k<size;k++){
      f[0]=get(i,k)+0
      const h=Math.imul(out[i]^bits[0],0x9e3779b1)
      out[i]=h<<13|h>>>19
    }
  }
  return out
}

function floatsOf(a,n){
  if(a.array instanceof Float32Array&&a.step===n&&!a.offset)return a.array.length===a.count*n?a.array:a.array.subarray(0,a.count*n)
  const out=new Float32Array(a.count*n),get=reader(a)
  for(let i=0;i<a.count;i++)for(let k=0;k<n;k++)out[i*n+k]=get(i,k)
  return out
}

// Several geometries as one, their attributes one after the other.
function joined(geometries){
  if(geometries.length===1)return {attributes:geometries[0],bases:[0]}
  const names=new Map(),bases=[],attributes={}
  let count=0
  for(const g of geometries){
    bases.push(count)
    count+=g.position.count
    for(const [name,a] of Object.entries(g))names.set(name,Math.max(a.size,names.get(name)??0))
  }
  for(const [name,size] of names){
    const each=geometries.map(g=>g[name]),first=each.find(Boolean),kind=first.array.constructor
    const same=each.every(a=>!a||a.array.constructor===kind&&a.normalized===first.normalized&&a.half===first.half)
    // What one of them lacks is white if it is a colour, zero if not.
    const white=/^color/.test(name)?!same||kind===Float32Array||!first.normalized?1:2**(8*kind.BYTES_PER_ELEMENT-(/^Int/.test(kind.name)?1:0))-1:0
    const array=new (same?kind:Float32Array)(count*size)
    geometries.forEach((g,j)=>{
      const a=g[name],n=g.position.count,base=bases[j]*size
      if(!a){if(white)array.fill(first.half?0x3c00:white,base,base+n*size);return}
      const get=same?(i,k)=>a.array[i*a.step+a.offset+k]:reader(a)
      for(let i=0;i<n;i++)for(let k=0;k<a.size;k++)array[base+i*size+k]=get(i,k)
    })
    attributes[name]={array,size,step:size,offset:0,count,normalized:same&&first.normalized,half:same&&first.half}
  }
  return {attributes,bases}
}

// Every bone turned a little, each its own way, twice: where that takes the
// vertices says where a skin has to be able to bend.
// shapes: where the vertices are before their bones take them, twice, if that
// is not where they are at rest.
function twoPoses({position,skinIndex,skinWeight},{inverses,bind},shapes=null){
  const out=new Float32Array(position.count*6),place=reader(position),bone=reader(skinIndex),weight=reader(skinWeight),back=invert(bind)
  const turned=[]
  for(let b=0;b<inverses.length/16;b++){
    const at=invert(inverses.subarray(b*16,b*16+16)).subarray(12,15)
    turned.push([0,1].map(k=>{
      let x=Math.sin(b*12.9898+k*4.1),y=Math.sin(b*78.233+k*2.7),z=Math.sin(b*37.719+k*9.2)
      const l=Math.hypot(x,y,z)||1,c=Math.cos(.6),s=Math.sin(.6),t=1-c
      x/=l;y/=l;z/=l
      const r=[t*x*x+c,t*x*y+s*z,t*x*z-s*y,0,t*x*y-s*z,t*y*y+c,t*y*z+s*x,0,t*x*z+s*y,t*y*z-s*x,t*z*z+c,0,0,0,0,1]
      for(let a=0;a<3;a++)r[12+a]=at[a]-r[a]*at[0]-r[4+a]*at[1]-r[8+a]*at[2]
      return r
    }))
  }
  const p=[0,0,0],q=[0,0,0]
  for(let i=0;i<position.count;i++){
    let total=0
    for(let k=0;k<4;k++)total+=weight(i,k)
    for(let pose=0;pose<2;pose++){
      const at=i*6+pose*3
      if(shapes)apply(bind,shapes[at],shapes[at+1],shapes[at+2],p)
      else apply(bind,place(i,0),place(i,1),place(i,2),p)
      let x=0,y=0,z=0
      for(let k=0;k<4;k++){
        const w=weight(i,k)/(total||1)
        if(!(w>0))continue
        apply(turned[bone(i,k)]?.[pose]??turned[0][pose],p[0],p[1],p[2],q)
        x+=q[0]*w;y+=q[1]*w;z+=q[2]*w
      }
      apply(back,x,y,z,q)
      out.set(q,i*6+pose*3)
    }
  }
  return out
}

// A strong gust from two sides (render/wind.js). A stalk that is straight at
// rest keeps what it takes to bend.
const GUST=.33
function blown(positions,{height,response,motion}){
  const out=new Float32Array(positions.length*2)
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1],z=positions[i+2],h=Math.min(1,Math.max(0,y/height))
    const drag=Math.min(.4,.94*motion/Math.max(Math.hypot(x,y,z),1e-5),h*(1.5-.5*h)*GUST*response),c=Math.sqrt(1-drag*drag),k=drag*drag/(1+c)
    out.set([x*(1-k)+y*drag,y*c-x*drag,z,x,y*c-z*drag,z*(1-k)+y*drag],i*2)
  }
  return out
}
// How a material moves its vertices is not known, only how far. Then what is
// there for the shape has to follow long waves, and what is flat, like a flag
// or a sheet of water at rest, is there for the motion: whoever made it chose
// rows close enough for the waves they had in mind. Those are taken to be
// eight edges long.
function waved(positions,indices,slack){
  const n=positions.length/3,normal=new Float32Array(positions.length),faces=new Uint16Array(n),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  // Where a surface is split, along a seam or a hard edge, both sides move
  // as one: vertices at one place count together.
  const one=placesOf(positions)
  let edges=0
  for(let t=0;t<indices.length;t+=3){
    const [a,b,c]=[0,1,2].map(k=>positions.subarray(indices[t+k]*3,indices[t+k]*3+3))
    const u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],v=[c[0]-a[0],c[1]-a[1],c[2]-a[2]],m=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],l=Math.hypot(...m)
    // The two shorter sides: the third lies across a square of the grid.
    const sides=[Math.hypot(...u),Math.hypot(...v),Math.hypot(b[0]-c[0],b[1]-c[1],b[2]-c[2])]
    edges+=(sides[0]+sides[1]+sides[2]-Math.max(...sides))/2
    if(l>0)for(let k=0;k<3;k++){const i=one[indices[t+k]];faces[i]++;for(let e=0;e<3;e++)normal[i*3+e]+=m[e]/l}
  }
  for(let i=0;i<positions.length;i++){lo[i%3]=Math.min(lo[i%3],positions[i]);hi[i%3]=Math.max(hi[i%3],positions[i])}
  const near=8*edges/(indices.length/3||1),far=Math.max(near,Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2])/4)
  const out=new Float32Array(positions.length*2),ways=[[.8,.36,.48],[-.6,.48,.64],[0,-.8,.6]]
  for(let i=0;i<n;i++){
    const p=positions.subarray(i*3,i*3+3),j=one[i],bent=1-Math.hypot(normal[j*3],normal[j*3+1],normal[j*3+2])/Math.max(faces[j],1),flat=Math.max(0,1-bent/.004)
    ways.forEach((w,k)=>{
      const along=(w[0]*p[0]+w[1]*p[1]+w[2]*p[2])*2*Math.PI
      out[i*6+k]=p[k]+slack/2*flat*Math.sin(along/(near||1)+2*k)
      out[i*6+3+k]=p[k]+slack/2*Math.sin(along/(far||1)+2*k)
    })
  }
  return out
}
function apply(m,x,y,z,out){for(let a=0;a<3;a++)out[a]=m[a]*x+m[4+a]*y+m[8+a]*z+m[12+a]}
// Of a matrix that moves, turns and scales, sixteen floats by column.
function invert(m){
  const [a,b,c,,d,e,f,,g,h,i,,x,y,z]=m,A=e*i-f*h,B=f*g-d*i,C=d*h-e*g,k=1/(a*A+b*B+c*C)
  const n=[A*k,(c*h-b*i)*k,(b*f-c*e)*k,0,B*k,(a*i-c*g)*k,(c*d-a*f)*k,0,C*k,(b*g-a*h)*k,(a*e-b*d)*k,0,0,0,0,1]
  for(let j=0;j<3;j++)n[12+j]=-(n[j]*x+n[4+j]*y+n[8+j]*z)
  return Float64Array.from(n)
}
