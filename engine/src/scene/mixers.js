// Animations of many bones, worked out in rows.
//
// Three asks every track of an animation by itself: where it is in its times, what it
// says there, how that mixes with what other animations say of the same bone, whether
// that is new, and has the bone take it. All of that is a dozen small objects for each
// track, every one of them somewhere else in main memory, and a character has a few
// hundred tracks.
//
// Bones stand in rows of numbers (limbs.js). So what an animation says of them can go
// there straight: tracks that share their times are at the same place in them, which is
// looked up once, and then their numbers are worked out one after another and written
// into the rows, by the arithmetic of Three. Bones, events, weights and times are after
// every update what Three would have made of them, to the last digit.
//
//   mixers(on)   from now on AnimationMixer.update() goes this way, or as it did
//
// Turns, places and sizes with keys that are joined by straight lines are worked out
// here. Steps and curves are asked as Three does it and mixed here. What writes to
// anything but a bone in a row (a morph, a colour, a number of a material, a group of
// objects, a bone as Three makes it) is left to Three altogether.
//
// The keys are read where the tracks have them, so whoever changes a key sees it at
// once, as before.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {rowOf,FRESH,TURNED} from './limbs.js'

const {update:usual,_activateAction:activate,_deactivateAction:deactivate,_bindAction:bind}=T.AnimationMixer.prototype
const {_update:own}=T.AnimationAction.prototype,{evaluate}=T.Interpolant.prototype,{_slerp:turned,_lerp:shifted}=T.PropertyMixer.prototype
// What a binding does that has a place, a turn or a size of an object.
const {BindingType,Versioning,SetterByBindingTypeAndVersioning:setters}=T.PropertyBinding.prototype
const writes=setters[BindingType.HasFromToArray][Versioning.MatrixWorldNeedsUpdate]

// Tracks of one file lie in one piece of memory. One window on that will do for all.
const windows=new WeakMap()
function windowOf(values){
  if(!(values instanceof Float32Array))return null
  let all=windows.get(values.buffer)
  if(!all)windows.set(values.buffer,all=new Float32Array(values.buffer,0,values.buffer.byteLength>>2))
  return all
}

// By mixer. Each of its bindings has a line in `said`, for as long as there is one: what
// Three keeps in the buffer of the binding, which is what the animations said the last
// time and the time before. (A game starts and stops them all the time. So all of this is
// kept then, and only the numbers go back and forth.)
//   slots    the line of a binding, or -1 if Three has to write it
//   writers  the bindings that write to that
//   act      the lines in use, and how many
//   parts    what each of the running actions says, in their order
//   rest     the bindings in use that Three writes
//   waiting  what of it has been asked for in this update and is not yet worked out
//   live     the numbers are here, and not where Three keeps them
const tables=new WeakMap()
function tableOf(mixer){
  let t=tables.get(mixer)
  if(!t)tables.set(mixer,t={live:false,never:false,edition:0,slots:new WeakMap(),writers:new WeakMap(),n:0,bound:[],rows:[],base:new Int32Array(0),kind:new Uint8Array(0),
    said:new Float64Array(0),weights:new Float64Array(0),adds:null,act:new Int32Array(0),used:0,parts:[],rest:[],waiting:[]})
  return t
}
const longer=(old,n)=>{const more=new old.constructor(n);more.set(old);return more}
function slotFor(t,mixer,b){
  const had=t.slots.get(b)
  if(had!==undefined)return had
  const {binding,valueSize,_mixBufferRegion:way}=b
  let k=-1
  if(!(binding instanceof T.PropertyBinding))t.never=true
  else{
    // Where two tracks write to the same (a place, and one number of it by itself, or a
    // turn and its angles) it matters which comes first. Three has to write both.
    const {resolvedProperty:value,targetObject:o}=binding,to=value?.isEuler===true&&o.isObject3D===true?o.quaternion:value
    const known=to&&t.writers.get(to)||[],others=known.filter(x=>mixer._bindings[x._cacheIndex]===x)
    if(others.length){
      for(const x of others)if(t.slots.get(x)>=0){t.slots.set(x,-1);t.edition++}
    }else{
      const row=binding.setValue===writes?rowOf(value):null
      if(row!==null&&(row.kind===3?valueSize===4&&way===turned:valueSize===3&&way===shifted)){
        // (The line of one that is gone, or a new one.)
        k=known.map(x=>t.slots.get(x)).find(k=>k>=0)??t.n++
        if(k>=t.weights.length){
          const n=Math.max(64,k*2)
          t.said=longer(t.said,n*8);t.weights=longer(t.weights,n);t.base=longer(t.base,n);t.kind=longer(t.kind,n);t.act=longer(t.act,n);t.adds=null
        }
        t.bound[k]=b;t.rows[k]=row.rows;t.base[k]=row.at;t.kind[k]=row.kind
      }
    }
    if(to)t.writers.set(to,[...others,b])
  }
  t.slots.set(b,k)
  return k
}
const addsOf=t=>t.adds??={sum:new Float64Array(t.weights.length*4),weights:new Float64Array(t.weights.length)}

// What an action has to say. groups: tracks that share their times, the turns first;
// odd: those that Three asks; others: those that it asks and writes; each: it says
// something of so many bones, and once of each (-1: not only by the tracks in groups).
const parts=new WeakMap()
function partOf(t,mixer,action){
  const known=parts.get(action)
  if(known!==undefined&&known.edition===t.edition)return known
  const {edition}=t,{_interpolants:its,_propertyBindings:bindings}=action,byTimes=new Map(),odd=[],others=[],once=new Set()
  for(let j=0;j<its.length;j++){
    const b=bindings[j],it=its[j],k=slotFor(t,mixer,b)
    if(k<0){others.push(j);continue}
    once.add(k)
    const turns=t.kind[k]===3,from=it.evaluate===evaluate&&it.constructor===(turns?T.QuaternionLinearInterpolant:T.LinearInterpolant)?windowOf(it.sampleValues):null
    if(from===null){odd.push({it,b,k,turns});continue}
    let g=byTimes.get(it.parameterPositions)
    if(!g)byTimes.set(it.parameterPositions,g={turns:[],rest:[]})
    g[turns?'turns':'rest'].push({k,from,start:it.sampleValues.byteOffset>>2})
  }
  const groups=[]
  let n=0
  for(const [times,{turns,rest}] of byTimes){
    const all=[...turns,...rest]
    n+=all.length
    groups.push({times,at:0,turns:turns.length,n:all.length,from:all.map(a=>a.from),start:Int32Array.from(all,a=>a.start),to:Int32Array.from(all,a=>a.k)})
  }
  const part={edition,groups,odd,others,some:n+odd.length>0,each:odd.length||n!==once.size?-1:n}
  parts.set(action,part)
  return part
}

// The numbers from where Three keeps them,
function fetch(t,mixer){
  const actions=mixer._actions
  let edition
  do{
    edition=t.edition
    t.parts.length=0
    for(let i=0;i<mixer._nActiveActions;i++)t.parts.push(partOf(t,mixer,actions[i]))
  }while(t.edition!==edition)
  if(t.never)return
  const {said,weights,act,slots,rest}=t
  let used=0
  rest.length=0
  for(let i=0;i<mixer._nActiveBindings;i++){
    const b=mixer._bindings[i],k=slots.get(b)
    if(k<0){rest.push(b);continue}
    act[used++]=k
    const {buffer,valueSize:s}=b,o=k*8
    said[o]=buffer[s];said[o+1]=buffer[s+1];said[o+2]=buffer[s+2]
    said[o+4]=buffer[2*s];said[o+5]=buffer[2*s+1];said[o+6]=buffer[2*s+2]
    if(s===4){said[o+3]=buffer[s+3];said[o+7]=buffer[2*s+3]}
    weights[k]=b.cumulativeWeight
    if(b.cumulativeWeightAdditive!==0){
      const {sum,weights}=addsOf(t)
      for(let i=0;i<s;i++)sum[k*4+i]=buffer[4*s+i]
      weights[k]=b.cumulativeWeightAdditive
    }
  }
  t.used=used
  t.live=true
}
// and all of them back. It goes on from there by itself.
function forget(mixer){
  const t=tables.get(mixer)
  if(t===undefined||!t.live)return
  mix(t,mixer._accuIndex)
  t.live=false
  const {said,weights,act,used,bound,adds}=t
  for(let i=0;i<used;i++){
    const k=act[i],b=bound[k],{buffer,valueSize:s}=b,o=k*8
    buffer[s]=said[o];buffer[s+1]=said[o+1];buffer[s+2]=said[o+2]
    buffer[2*s]=said[o+4];buffer[2*s+1]=said[o+5];buffer[2*s+2]=said[o+6]
    if(s===4){buffer[s+3]=said[o+3];buffer[2*s+3]=said[o+7]}
    b.cumulativeWeight=weights[k]
    weights[k]=0
    if(adds!==null&&adds.weights[k]!==0){
      for(let i=0;i<s;i++)buffer[4*s+i]=adds.sum[k*4+i]
      b.cumulativeWeightAdditive=adds.weights[k]
      adds.weights[k]=0
    }
  }
}

// Quaternion.slerpFlat, of what stands at `o` with x, y, z, w.
function turn(to,o,x1,y1,z1,w1,t){
  let x0=to[o],y0=to[o+1],z0=to[o+2],w0=to[o+3]
  if(w0===w1&&x0===x1&&y0===y1&&z0===z1)return
  let dot=x0*x1+y0*y1+z0*z1+w0*w1,s=1-t
  if(dot<0){x1=-x1;y1=-y1;z1=-z1;w1=-w1;dot=-dot}
  if(dot<.9995){
    const theta=Math.acos(dot),sin=Math.sin(theta)
    s=Math.sin(s*theta)/sin;t=Math.sin(t*theta)/sin
    to[o]=x0*s+x1*t;to[o+1]=y0*s+y1*t;to[o+2]=z0*s+z1*t;to[o+3]=w0*s+w1*t
  }else{
    x0=x0*s+x1*t;y0=y0*s+y1*t;z0=z0*s+z1*t;w0=w0*s+w1*t
    const f=1/Math.sqrt(x0*x0+y0*y0+z0*z0+w0*w0)
    to[o]=x0*f;to[o+1]=y0*f;to[o+2]=z0*f;to[o+3]=w0*f
  }
}
// The first of the times that is later.
function laterThan(g,time){
  const {times}=g,last=times.length
  let k=g.at
  if(!(k<=last&&(k===0||time>=times[k-1])&&(k===last||time<times[k]))){
    if(k<last&&time>=times[k]&&(k+1===last||time<times[k+1]))k++
    else{
      let low=0,high=last
      while(low<high){const mid=low+high>>>1;if(time<times[mid])high=mid;else low=mid+1}
      k=low
    }
    g.at=k
  }
  return k
}

// What one animation says at `time`, for all bones it knows something of, straight into
// `said`, and what is new of it into the rows.
function alone(t,{groups},time,accu){
  const {said,rows,base,kind}=t,here=accu*4,there=4-here
  for(let i=0;i<groups.length;i++){
    const g=groups[i],{times,turns,n,from,start,to}=g,last=times.length,k=laterThan(g,time)
    // Before the first and after the last key it says what stands there.
    const inside=k>0&&k<last,a=inside?k-1:k===0?0:last-1,f=inside?(time-times[a])/(times[k]-times[a]):0,e=1-f
    for(let j=0;j<turns;j++){
      const v=from[j],p=start[j]+a*4,at=to[j],o=at*8+here,b=at*8+there
      let x=v[p],y=v[p+1],z=v[p+2],w=v[p+3]
      if(inside){
        let x1=v[p+4],y1=v[p+5],z1=v[p+6],w1=v[p+7]
        if(w!==w1||x!==x1||y!==y1||z!==z1){
          let dot=x*x1+y*y1+z*z1+w*w1,s=e,t=f
          if(dot<0){x1=-x1;y1=-y1;z1=-z1;w1=-w1;dot=-dot}
          if(dot<.9995){
            const theta=Math.acos(dot),sin=Math.sin(theta)
            s=Math.sin(s*theta)/sin;t=Math.sin(t*theta)/sin
            x=x*s+x1*t;y=y*s+y1*t;z=z*s+z1*t;w=w*s+w1*t
          }else{
            x=x*s+x1*t;y=y*s+y1*t;z=z*s+z1*t;w=w*s+w1*t
            const l=1/Math.sqrt(x*x+y*y+z*z+w*w)
            x*=l;y*=l;z*=l;w*=l
          }
        }
      }
      said[o]=x;said[o+1]=y;said[o+2]=z;said[o+3]=w
      if(x===said[b]&&y===said[b+1]&&z===said[b+2]&&w===said[b+3])continue
      const d=rows[at],r=base[at]
      d[r+3]=x;d[r+4]=y;d[r+5]=z;d[r+6]=w;d[r+FRESH]=2;d[r+TURNED]=1
    }
    for(let j=turns;j<n;j++){
      const v=from[j],p=start[j]+a*3,at=to[j],o=at*8+here,b=at*8+there
      let x=v[p],y=v[p+1],z=v[p+2]
      if(inside){x=x*e+v[p+3]*f;y=y*e+v[p+4]*f;z=z*e+v[p+5]*f}
      said[o]=x;said[o+1]=y;said[o+2]=z
      if(x===said[b]&&y===said[b+1]&&z===said[b+2])continue
      const d=rows[at],r=base[at],m=r+kind[at]
      d[m]=x;d[m+1]=y;d[m+2]=z;d[r+FRESH]=2
    }
  }
}

// PropertyMixer.accumulate and accumulateAdditive.
const got=new Float64Array(4)
function takes(t,k,turns,weight,here,additive){
  const {weights,said}=t
  if(additive){
    const {sum,weights:added}=addsOf(t),o=k*4
    if(added[k]===0){sum[o]=sum[o+1]=sum[o+2]=0;sum[o+3]=turns?1:0}
    if(turns)onTop(sum,o,got[0],got[1],got[2],got[3],weight)
    else{sum[o]=sum[o]+got[0]*weight;sum[o+1]=sum[o+1]+got[1]*weight;sum[o+2]=sum[o+2]+got[2]*weight}
    added[k]+=weight
    return
  }
  const o=k*8+here,had=weights[k]
  if(had===0){
    said[o]=got[0];said[o+1]=got[1];said[o+2]=got[2]
    if(turns)said[o+3]=got[3]
    weights[k]=weight
    return
  }
  const sum=had+weight,part=weight/sum
  if(turns)turn(said,o,got[0],got[1],got[2],got[3],part)
  else{const s=1-part;said[o]=said[o]*s+got[0]*part;said[o+1]=said[o+1]*s+got[1]*part;said[o+2]=said[o+2]*s+got[2]*part}
  weights[k]=sum
}
// PropertyMixer._slerpAdditive: turned on by that as well, by so much of it.
function onTop(to,o,x1,y1,z1,w1,t){
  const x0=to[o],y0=to[o+1],z0=to[o+2],w0=to[o+3]
  turn(to,o,x0*w1+w0*x1+y0*z1-z0*y1,y0*w1+w0*y1+z0*x1-x0*z1,z0*w1+w0*z1+x0*y1-y0*x1,w0*w1-x0*x1-y0*y1-z0*z1,t)
}
// What the animations have to say that have been asked for the time and their weight.
function mix(t,accu){
  const {waiting}=t,here=accu*4
  for(let i=0;i<waiting.length;i++){
    const {part,time,weight,additive}=waiting[i]
    for(const g of part.groups){
      const {times,turns,n,from,start,to}=g,last=times.length,k=laterThan(g,time)
      const inside=k>0&&k<last,a=inside?k-1:k===0?0:last-1,f=inside?(time-times[a])/(times[k]-times[a]):0,e=1-f
      for(let j=0;j<n;j++){
        const v=from[j]
        if(j<turns){
          const p=start[j]+a*4
          got[0]=v[p];got[1]=v[p+1];got[2]=v[p+2];got[3]=v[p+3]
          if(inside)turn(got,0,v[p+4],v[p+5],v[p+6],v[p+7],f)
        }else{
          const p=start[j]+a*3
          got[0]=v[p];got[1]=v[p+1];got[2]=v[p+2]
          if(inside){got[0]=got[0]*e+v[p+3]*f;got[1]=got[1]*e+v[p+4]*f;got[2]=got[2]*e+v[p+5]*f}
        }
        takes(t,to[j],j<turns,weight,here,additive)
      }
    }
    for(const {it,b,k,turns} of part.odd){
      it.evaluate(time)
      for(let q=0;q<b.valueSize;q++)got[q]=b.buffer[q]
      takes(t,k,turns,weight,here,additive)
    }
  }
  waiting.length=0
}
// PropertyMixer.apply for all of them.
function apply(t,accu){
  const {act,used,said,weights,rows,base,kind,adds,bound}=t,here=accu*4,there=4-here
  for(let i=0;i<used;i++){
    const k=act[i],weight=weights[k],m=kind[k],turns=m===3,o=k*8+here,b=k*8+there
    weights[k]=0
    if(weight<1){
      // Of what the bone was before there were animations.
      const {buffer}=bound[k],part=1-weight
      if(turns)turn(said,o,buffer[12],buffer[13],buffer[14],buffer[15],part)
      else{const s=1-part;said[o]=said[o]*s+buffer[9]*part;said[o+1]=said[o+1]*s+buffer[10]*part;said[o+2]=said[o+2]*s+buffer[11]*part}
    }
    if(adds!==null&&adds.weights[k]!==0){
      const {sum}=adds,f=k*4
      if(adds.weights[k]>0){
        if(turns)onTop(said,o,sum[f],sum[f+1],sum[f+2],sum[f+3],1)
        else{said[o]=said[o]+sum[f];said[o+1]=said[o+1]+sum[f+1];said[o+2]=said[o+2]+sum[f+2]}
      }
      adds.weights[k]=0
    }
    if(said[o]===said[b]&&said[o+1]===said[b+1]&&said[o+2]===said[b+2]&&(!turns||said[o+3]===said[b+3]))continue
    const d=rows[k],r=base[k]
    d[r+m]=said[o];d[r+m+1]=said[o+1];d[r+m+2]=said[o+2]
    if(turns){d[r+6]=said[o+3];d[r+TURNED]=1}
    d[r+FRESH]=2
  }
}

// Those that are in the middle of it. (Whoever hears of an end may ask for another
// update of the same.)
const busy=new Set()
function update(deltaTime){
  if(busy.has(this)){forget(this);return usual.call(this,deltaTime)}
  busy.add(this)
  let done=false
  try{once(this,deltaTime);done=true}
  finally{busy.delete(this);if(!done)forget(this)}
  return this
}
function once(mixer,deltaTime){
  deltaTime*=mixer.timeScale
  const actions=mixer._actions,count=mixer._nActiveActions,time=mixer.time+=deltaTime,direction=Math.sign(deltaTime),accu=mixer._accuIndex^=1
  const t=tableOf(mixer),{waiting}=t
  if(!t.live&&!t.never)fetch(t,mixer)
  for(let i=0;i<count;i++){
    const action=actions[i]
    if(!t.live||action._update!==own){
      forget(mixer)
      action._update(time,deltaTime,direction,accu)
      continue
    }
    // AnimationAction._update
    if(!action.enabled){action._updateWeight(time);continue}
    const part=t.parts[i],start=action._startTime
    let step=deltaTime
    if(start!==null){
      const since=(time-start)*direction
      if(since<0||direction===0)step=0
      else{action._startTime=null;step=direction*since}
    }
    step*=action._updateTimeScale(time)
    // Whoever hears of a loop or an end may start and stop others.
    const at=action._updateTime(step),weight=action._updateWeight(time)
    if(!(weight>0))continue
    const additive=action.blendMode===T.AdditiveAnimationBlendMode
    if(t.live){
      if(part.some)waiting.push({part,time:at,weight,additive})
      if(!part.others.length)continue
    }
    const {_interpolants:its,_propertyBindings:bindings}=action,each=j=>{
      its[j].evaluate(at)
      if(additive)bindings[j].accumulateAdditive(weight);else bindings[j].accumulate(accu,weight)
    }
    if(t.live)part.others.forEach(each)
    else for(let j=0;j<its.length;j++)each(j)
  }
  if(!t.live){
    for(let i=0,n=mixer._nActiveBindings;i<n;i++)mixer._bindings[i].apply(accu)
    return
  }
  const only=waiting.length===1?waiting[0]:null
  if(only!==null&&!only.additive&&only.weight>=1&&only.part.each===t.used){waiting.length=0;alone(t,only.part,only.time,accu)}
  else{mix(t,accu);apply(t,accu)}
  for(const b of t.rest)b.apply(accu)
}

// Whoever starts or stops an animation finds all as Three keeps it.
let on=false
export function mixers(yes=true){
  if(yes===on)return
  on=yes
  const to=T.AnimationMixer.prototype
  to.update=yes?update:function(deltaTime){forget(this);return usual.call(this,deltaTime)}
  // (Many a game says play() in every frame.)
  to._activateAction=function(action){if(!this._isActiveAction(action))forget(this);return activate.call(this,action)}
  to._deactivateAction=function(action){if(this._isActiveAction(action))forget(this);return deactivate.call(this,action)}
  // (One that has been forgotten and is played again may get other bindings.)
  to._bindAction=function(action,like){parts.delete(action);return bind.call(this,action,like)}
}
// How many tracks of a mixer go this way at the moment.
export const mixedInRows=mixer=>{const t=tables.get(mixer);return t?.live?t.used:0}
