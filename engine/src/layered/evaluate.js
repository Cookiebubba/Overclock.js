// A stack of layers (stack.js) as shader nodes. One set of rules for all who
// ask: the vertices, which want to know how high the surface is, and the
// pixels, which want its colour, its shine and which way it faces as well.
//
// Everything is worked out as a height and the way it rises, so the light, the
// shape, the shadow and the border between two materials come from the same
// mixed surface. Rising is a vector in the space the surface lies in, along
// the surface: which way it faces is the shape's own way less that vector.
import {Vector2,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Break,If,Loop,float,vec2,vec3,vec4,mix,int,texture,texture3D,uniform,uniformArray,smoothstep} from "../../node_modules/three/build/three.tsl.js"
import {tilePattern} from '../render/layer-sample.js'
import {CHANNELS} from './maps.js'
import {pieceNodes} from './pieces.js'
import {ASKEW,noiseVolume,stampVolume} from './volumes.js'
import {repeats,sizeOf as sizeOfPicture} from './pictures.js'
import {WALLS} from './patches.js'
import {BOTH,VIEWS,dipOf,frays} from './stack.js'
import {over,pick,worked} from './words.js'

// Blocks that repeat lie askew to everything (volumes.js). foot: how much of the
// whole block a pixel is wide, as the power of two it is: of a pixel that is known,
// and a size only adds to it. The next pixel is to find its texels close to where
// this one did, so what is read is as coarse as that takes, and no coarser.
const inBlock=(p,foot,{map}=noiseVolume())=>texture3D(map,p).level(foot.add(Math.log2(map.image.width/2)).max(0))
// Of a size in metres, along each axis: one over the least of them, and that as a
// power of two.
const finest=size=>worked(size,'finest',v=>1/Math.max(1e-9,Math.min(...v.toArray()))),finestLog=size=>worked(size,'finest log',v=>-Math.log2(Math.max(1e-9,Math.min(...v.toArray()))))
// One over the range of a mask.
const perRange=range=>worked(range,'range',v=>1/(Math.abs(v.y-v.x)<1e-9?1e-9:v.y-v.x))
const ROWS=ASKEW.map(r=>vec3(...r)),askew=v=>{const a=vec3(v).toVar();return vec3(...ROWS.map(r=>a.dot(r)))},straight=v=>{const a=vec3(v).toVar();return ROWS[0].mul(a.x).add(ROWS[1].mul(a.y)).add(ROWS[2].mul(a.z))}

// ---- numbers a game can turn while it runs
const node=v=>{
  if(typeof v==='number')return uniform(v)
  if(!Array.isArray(v))throw Error(`A number is wanted here, or a list of two or three: ${v}. What changes while a game runs is set by the params of the material.`)
  return uniform(v.length===2?new Vector2(...v):new Vector3(...v))
}
const nameOf=n=>'detail'+(n?n+1:'')
// What a number for all of a surface is called: a coat has a thickness of its own.
const knobOf=c=>c==='thickness'?'solid':c
function knobsOf(l,surface){
  const out={},keep=(key,v)=>{if(v!=null)out[key]=node(v)}
  const size=l.size==='uv'?[1,1]:l.size??surface?.size??[1,1]
  keep('size',[size[0],size[1]??size[0]])
  keep('relief',l.relief*(surface?.relief??1))
  for(const k of ['thickness','smooth','fillet','grain','scatter','level','cover','raise','border','stain','reach','tall','amount','clear','damp','rough','turn','plain','soften','by','flat','over'])if(l[k]!==0||!['plain','soften','flat','over'].includes(k))keep(k,l[k])
  keep('tint',l.tint);if(l.up)keep('up',l.up);if(l.curl)keep('curl',l.curl);if(l.way)keep('way',l.way)
  if(Array.isArray(l.colour))keep('colour',l.colour)
  if(l.vary){keep('varySize',l.vary.size);keep('varyColour',l.vary.colour);keep('varyRough',l.vary.rough);keep('varyTint',l.vary.tint)}
  l.detail?.forEach((d,n)=>{for(const [key,v] of Object.entries({Size:d.size,Strength:d.strength,Grain:d.grain,Relief:d.relief,Dark:d.dark,Light:d.light}))keep(nameOf(n)+key,v)})
  if(l.glint){keep('glint',l.glint.amount);keep('glintSize',l.glint.size)}
  if(l.flow){keep('flow',l.flow.speed);keep('flowFar',l.flow.far??size[0]*.35);if(Array.isArray(l.flow.way))keep('flowWay',l.flow.way)}
  if(surface){
    // Heights below which none, a sixteenth, two .. of the surface lies, and
    // how much of the height each coarser level hides. For a relief of 1.
    const per=1/(surface.relief||1)
    out.below=uniformArray(surface.below.map(v=>v*per),'float')
    out.lost=uniformArray(Array.from({length:14},(_,i)=>surface.lost[Math.min(i,surface.lost.length-1)]*per),'float')
    out.span=node((surface.range[1]-surface.range[0])*per)
    // What a surface is all over, without a picture of it.
    for(const [c,v] of Object.entries(surface.has))if(v!=='map'&&c!=='flow')keep(knobOf(c),v.length===1?v[0]:v)
    if(l.through!=null)keep('through',l.through)
    if(surface.has.thickness==='map')keep('solid',(l.solid??1)*(surface.gain?.thickness??1));else if(l.solid!=null)keep('solid',l.solid)
    if(l.glow!=null||surface.gain?.glow)keep('strength',(l.glow??1)*(surface.gain?.glow??1))
    // The same all over: its colour is a number to turn like any other.
    if(surface.index<0){keep('colour',surface.colour);keep('roughness',surface.roughness);keep('shade',surface.ao)}
  }
  return out
}
// A noise, a set of pieces or a whole mask made of them that is told exactly
// alike, in whatever layer, is one and the same: it is asked once and turned with
// the same knobs, so paint and what it lies on go on fitting each other. same: the
// ones there are, by `alike` and by `toldOf`: all that is said of a mask, if there
// is anything in it that is worth keeping, and nothing that goes by the layer.
const toldOf=m=>{const t=JSON.stringify(m);return /"kind":"(noise|flakes|cracks|spots|map)"/.test(t)&&!/"kind":"(height|hollow|below)"/.test(t)?t:null}
const alike=m=>m.kind==='map'?'picture'+JSON.stringify([m.file,m.size,m.at,m.turn,m.project]):(m.kind==='noise'?'noise':'pieces')+JSON.stringify([m.size,m.seed,m.rough])
function maskKnobs(m,out,path,same){
  if(!m)return
  const told=toldOf(m)
  if(!told)return knobsWithin(m,out,path,same)
  if(!same.has(told)){const its={};knobsWithin(m,its,'',same);same.set(told,its)}
  for(const [k,v] of Object.entries(same.get(told)))out[path+k]=v
}
function knobsWithin(m,out,path,same){
  if(m.kind==='value')out[path+'value']=node(m.value)
  if('from' in m)out[path+'range']=node([m.from,m.to])
  if(m.rough!=null){
    const its=same.get(alike(m))??same.set(alike(m),{size:node(m.size),seed:node(m.seed),rough:node(m.rough)}).get(alike(m))
    for(const k of ['size','seed','rough'])out[path+k]=its[k]
  }
  if(m.kind==='map'){
    const its=same.get(alike(m))??same.set(alike(m),{size:node(m.size),at:node(m.at),turn:node(m.turn)}).get(alike(m))
    for(const k of ['size','at','turn'])out[path+k]=its[k]
  }
  if(m.kind==='below')out[path+'seed']=node(m.seed)
  if(m.way)out[path+'way']=node(m.way)
  for(const k of ['radius','share','reach','width'])if(m[k]!=null)out[path+k]=node(m[k])
  m.weights?.forEach((w,i)=>{out[path+i+'.weight']=node(w)})
  m.of?.forEach((x,i)=>maskKnobs(x,out,path+i+'.',same))
}

// From 0 to 1, beginning at `from`. per: one over how far that takes.
const rise=(from,v,per)=>{const t=v.sub(from).mul(per).clamp(0,1).toVar();return {v:t.mul(t).mul(t.mul(-2).add(3)).toVar(),d:t.mul(t.oneMinus()).mul(6).mul(per)}}
const sum=list=>list.reduce((a,b)=>a.add(b))
// How thick something soft is towards its edge: round, as snow and moss are.
const lip=c=>c.mul(c.oneMinus().add(1)).sqrt()
// The same, and how fast that rises there, though no faster than five times.
const lipped=c=>{const a=c.mul(c.oneMinus().add(1)).toVar(),per=a.max(1e-12).inverseSqrt().toVar();return {l:a.mul(per).toVar(),dl:c.oneMinus().mul(per.min(5))}}

// What a surface can have besides colour, shape and height, as the evaluator
// hands it on. A material has only those that some layer of it has.
export const EXTRAS=['metal','opacity','glow','through','clearcoat','clearcoatRoughness','sheen','sheenRoughness','brushed','specular','film','filmThickness','thickness']
const plain=c=>c==='brushed'?vec3(0):CHANNELS[c].size===3?vec3(...CHANNELS[c].base):float(CHANNELS[c].base[0])

// stack: from stackOf. set: from loadSurfaces. masks: textures by file name.
// on: the ground it stands on, {height(xz),relief(place,spacing)} (footing.js).
// rangeOf(file,channel): the least and the most in every piece of a mask's
// picture, as a texture (pictures.js), or nothing.
// steepestOf(file,channel): the largest step between two of its texels there.
export function evaluator(stack,set,{masks={},on=null,rangeOf=null,steepestOf=null}={}){
  const {surfaces}=set,{layers}=stack,wheres=JSON.stringify(layers.map(l=>[l.where,l.detail?.map(d=>d.where)])),noise=noiseVolume(),pieces=/"(flakes|cracks|spots)"/.test(wheres)?pieceNodes():null,same=new Map()
  const colour=texture(set.colour),shape=texture(set.shape),height=texture(set.height),uneven=texture(set.uneven),more=set.extra.map(t=>texture(t)),shifts=set.shift?texture(set.shift):null,wide=set.size[0],far=set.uneven.image.width
  const knobs=layers.map(l=>{const k=knobsOf(l,surfaces[l.surface]);maskKnobs(l.where,k,'where.',same);l.detail?.forEach((d,n)=>maskKnobs(d.where,k,nameOf(n)+'.where.',same));return k})
  // Layers that lay the same pictures the same way, as paint and what has come off
  // it do, share the numbers that say how they lie, and look them up once.
  const alikes=layers.map(l=>l.surface&&!l.flow&&l.repeat!=='hide'?JSON.stringify([l.surface,l.project,l.size,l.turn,l.soften]):null),first=alikes.map((t,i)=>t?alikes.indexOf(t):i)
  first.forEach((j,i)=>{if(j!==i)for(const key of ['size','turn','soften'])if(knobs[j][key])knobs[i][key]=knobs[j][key]})
  const index=layers.map(l=>l.surface?int(Math.max(0,surfaces[l.surface].index)):null),rare=more.map((_,t)=>layers.map(l=>l.surface?int(Math.max(0,surfaces[l.surface].extra[t]??0)):null))
  // Surfaces that have no picture at all.
  const bare=layers.map(l=>!!l.surface&&surfaces[l.surface].index<0)
  // Whose surface goes to all three sides, and not only up. That is for what
  // makes up a thing, and not for what lies on something else.
  const bent=layers.map(l=>(l.rule==='base'||l.rule==='replace')&&surfaces[l.surface]?.shift>=0?int(surfaces[l.surface].shift):null)
  const extras=EXTRAS.filter(c=>layers.some((l,i)=>knobs[i][knobOf(c)]||surfaces[l.surface]?.has[c])&&(c!=='thickness'||layers.some((l,i)=>knobs[i].through||surfaces[l.surface]?.has.through))),glints=layers.some(l=>l.glint)
  // Seconds, for what flows.
  const clock=uniform(0),flows=layers.some(l=>l.flow)
  const params={},banks=layers.flatMap((l,i)=>l.rule==='bank'?[i]:[]),above=banks.length>0||wheres.includes('"foot"')
  if(above&&!on)throw Error('A bank or a foot mask needs to know the ground: {on:its name, layers}')
  if(banks.length>3)throw Error('No more than three banks in one material')
  // One that takes on the shape of what it runs out onto: vertices find out how
  // that rises as well, and it is told where a second and a third would have been.
  const leads=banks.length===1&&layers[banks[0]].over>0
  layers.forEach((l,i)=>{for(const [k,v] of Object.entries(knobs[i]))params[l.name+'.'+k]=v})
  // How many metres one repeat of a layer's picture is.
  const repeat=(i,at)=>layers[i].size==='uv'?at.perUV:knobs[i].size.x
  // And how many of its texels are a metre, as the power of two that is.
  const texelsIn=(i,at)=>layers[i].size==='uv'?float(wide).div(at.perUV).log2():worked(knobs[i].size,'texels',v=>Math.log2(wide/Math.max(1e-9,v.x)))
  // How large a pixel is, or the distance between two vertices: foot, along its
  // longer side, and area, as the side of a square as large as it. The same as
  // powers of two, and one over the first.
  const sized=(at,foot,area=foot)=>{const footLog=float(foot).log2().toVar();return {...at,foot,area,perFoot:float(1).div(foot).toVar(),footLog,areaLog:area===foot?footLog:area.log2().toVar()}}

  // What flows one way everywhere simply goes on. Any other flow would pull its
  // picture apart in time, so it goes along in two copies, each from half a way
  // behind its place to half a way ahead of it. Half way one is seen alone, and
  // where it goes back the other is: only shortly there are both, or cracks and
  // stones would have ghosts all the time. They do not all go back at the same
  // time everywhere, nor to the same place in the picture. Where nothing flows a
  // third one stays: or it would seem to boil. its: where that is looked up,
  // unit: metres of one repeat, spin: a way as the picture is turned.
  function flowing(i,at,its,R,D,unit,spin){
    const l=layers[i],k=knobs[i]
    let way=k.flowWay
    const per=unit===k.size?over(unit):vec2(1).div(unit).toVar()
    if(Array.isArray(l.flow.way))return [{go:spin(way).mul(per).mul(k.flow.mul(clock)).negate().toVar()}]
    if(l.flow.way==='down'){const d=at.normal.mul(at.normal.dot(at.up)).sub(at.up).toVar();way=vec2(d.dot(R),d.dot(D))}
    else if(l.flow.way==='map'){
      const {texture:t,from}=set.slots.flow,v=more[t].sample(its.st).depth(rare[t][i]).level(its.lod.max(Math.log2(wide)-6))['xyzw'.slice(from,from+2)].mul(2).sub(1).toVar()
      way=vec2(v.x,v.y.negate())
    }
    const block=per.x.mul(1/(1.5*noise.cells)).toVar(),go=spin(way).mul(per).mul(k.flowFar).toVar(),turns=clock.mul(k.flow).mul(over(k.flowFar)).add(inBlock(askew(at.place.mul(block)),at.footLog.add(block.log2())).x).toVar()
    const flows=smoothstep(.02,.12,way.length()).toVar()
    return [{go:vec2(0),much:flows.oneMinus()},...[0,.5].map(late=>{const n=turns.add(late).toVar(),t=n.fract().toVar();return {go:go.mul(float(.5).sub(t)).add(n.floor().mul(vec2(.37,.71)).fract()).toVar(),much:smoothstep(.5-BOTH,.5+BOTH,t.mul(2).sub(1).abs().oneMinus()).mul(flows).toVar()}})]
  }
  // Where on its surface a layer is looked up: one place, or one for each
  // side of a box, or three copies of each that blend so nothing repeats.
  function places(i,at){
    const l=layers[i],k=knobs[i],out=[],per=l.size==='uv'?float(1):at.perUV
    const put=(s,t,R,D,weight)=>{
      const turn=l.turn!==0,c=turn?k.turn.cos().toVar():null,z=turn?k.turn.sin().toVar():null
      const st=vec2(s,t),its={weight,whole:weight??float(1),first:true,right:R,down:D}
      const spin=v=>turn?vec2(v.x.mul(c).add(v.y.mul(z)),v.y.mul(c).sub(v.x.mul(z))):v
      its.st=spin(st).mul(over(k.size)).toVar()
      if(turn){its.right=R.mul(c).add(D.mul(z)).toVar();its.down=D.mul(c).sub(R.mul(z)).toVar()}
      if(at.dx){
        const slide=(d,du)=>l.project==='uv'?du.mul(per):vec2(d.dot(R),d.dot(D))
        its.gx=spin(slide(at.dx,at.ux)).mul(over(k.size)).toVar();its.gy=spin(slide(at.dy,at.uy)).mul(over(k.size)).toVar()
        its.lod=its.gx.dot(its.gx).max(its.gy.dot(its.gy)).max(1e-14).log2().mul(.5).add(Math.log2(wide)).toVar()
      }else its.lod=at.areaLog.add(texelsIn(i,at)).max(0).toVar()
      // The same for its relief, where the finest of that is left out.
      if(k.soften){
        const e=k.soften.div(repeat(i,at)).toVar();its.soft=its.lod.max(e.mul(wide).log2()).toVar()
        if(at.dx){const near=its.soft.greaterThan(its.lod).toVar();its.sx=pick(near,vec2(e,0),its.gx).toVar();its.sy=pick(near,vec2(0,e),its.gy).toVar()}
      }
      const copies=!l.flow?[its]:flowing(i,at,its,R,D,l.size==='uv'?vec2(at.perUV):k.size,spin).map(({go,much})=>{const w=weight&&much?weight.mul(much).toVar():much??weight;return {...its,st:its.st.add(go).toVar(),weight:w,whole:w??float(1)}})
      for(const c of copies)if(l.repeat==='hide'){
        const {weights,offsets}=tilePattern(c.st,.8,{sharp:true}),w=weights.toVar()
        offsets.forEach((o,n)=>out.push({...c,first:!n,st:c.st.add(o).toVar(),weight:c.weight?c.weight.mul(w.element(n)):w.element(n)}))
      }else out.push(c)
    }
    const {place,normal}=at
    if(l.project==='uv')put(at.uv.x.mul(per),at.uv.y.mul(per),at.right,at.down,null)
    else if(l.project==='ground')put(place.x,place.z,vec3(1,0,0),vec3(0,0,1),null)
    else{
      // The side it is turned to most, and the next. That is seen as well where the
      // thing is turned by more than about 24 degrees: each costs as much as the
      // first, so not before one can see it. All three would be seen in a small cone
      // about a corner: there what the least of them has is taken from all, so it is
      // nothing by the time another one takes its turn.
      const two=once(at,normal,'box',()=>{
        const most=normal.abs().sub(.35).max(0).toVar(),a=most.mul(most).mul(most).toVar(),s=normal.add(1e-9).sign().toVar(),y=a.y.greaterThanEqual(a.x).and(a.y.greaterThanEqual(a.z)).toVar(),x=y.not().and(a.x.greaterThanEqual(a.z)).toVar(),least=a.x.min(a.y).min(a.z).add(a.x.add(a.y).add(a.z).mul(.004)).toVar()
        const y2=y.not().and(a.y.greaterThanEqual(pick(x,a.z,a.x))).toVar(),x2=x.not().and(y2.not()).and(y.not().or(a.x.greaterThanEqual(a.z))).toVar(),of=(x,y)=>pick(y,a.y,pick(x,a.x,a.z)).sub(least).max(0).toVar(),A=of(x,y),B=of(x2,y2),w=B.div(A.add(B).max(1e-6)).toVar()
        return [[x,y,w.oneMinus().toVar()],[x2,y2,w]].map(([x,y,weight])=>({R:pick(y,vec3(1,0,0),pick(x,vec3(0,0,s.x.negate()),vec3(s.z,0,0))),D:pick(y,vec3(0,0,s.y),vec3(0,-1,0)),weight}))
      })
      for(const {R,D,weight} of two)put(place.dot(R),place.dot(D),R,D,weight)
    }
    return out
  }
  const look=(map,i,p,blur=null)=>{
    const t=map.sample(p.st).depth((rare[more.indexOf(map)]??index)[i]),soft=p.soft&&(map===shape||map===height),lod=soft?p.soft:p.lod
    return blur?t.level(lod.max(blur)):p.gx?soft?t.grad(p.sx,p.sy):t.grad(p.gx,p.gy):t.level(lod)
  }
  // A value from all of its places. Where nothing of one shows, none is read.
  function read(map,i,its,blur=null,turn=v=>v){
    if(bare[i])return map===colour?vec4(knobs[i].colour,knobs[i].shade):turn===lean?vec4(0,0,0,.5):vec4(.5,.5,knobs[i].roughness,.5)
    if(its.length===1)return turn(look(map,i,its[0],blur),its[0])
    const all=vec4(0).toVar()
    for(const p of its)If(p.weight.greaterThan(.002),()=>{all.addAssign(turn(look(map,i,p,blur),p).mul(p.weight))})
    return all
  }
  // How high a layer's own surface is. Of copies that blend the higher
  // counts for more, or two stones would melt into a ghost of both.
  function ownHeight(i,its,blur=null){
    const k=knobs[i],told=v=>{if(!blur)its.own=v;return v.mul(k.relief).toVar()}
    if(bare[i])return float(0)
    if(!blur&&its.own)return its.own.mul(k.relief).toVar()
    if(its.length===1)return told(look(height,i,its[0],blur).r.toVar())
    const h=its.map(p=>{
      const v=float(0).toVar()
      // What stands higher counts for more, so here the least bit may matter.
      If(p.weight.greaterThan(0),()=>{v.assign(look(height,i,p,blur).r)})
      return v
    })
    if(layers[i].repeat==='hide'){
      const strong=h.map((v,n)=>its[n].weight.mul(v.mul(over(k.span)).mul(9).exp2()).toVar()),all=sum(strong).max(1e-6).toVar()
      if(!blur)strong.forEach((s,n)=>{its[n].weight=s.div(all).toVar()})
      return told(sum(strong.map((s,n)=>s.mul(h[n]))).div(all).toVar())
    }
    return told(sum(h.map((v,n)=>v.mul(its[n].weight))).toVar())
  }
  // Where the places of a surface go: metres along its right, its down, and out.
  const move=(i,p,st=p.st,blur=null)=>shifts.sample(st).depth(bent[i]).level((blur?p.lod.max(blur):p.lod).sub(1).max(0)).xyz
  function goes(i,its,blur){
    const all=vec3(0).toVar(),out=float(0).toVar()
    for(const p of its){
      const add=()=>{const v=move(i,p,p.st,blur).mul(p.weight??float(1)).toVar();all.addAssign(p.right.mul(v.x).add(p.down.mul(v.y)));out.addAssign(v.z)}
      if(p.weight)If(p.weight.greaterThan(.002),add);else add()
    }
    return {aside:all.mul(knobs[i].relief).toVar(),out:out.mul(knobs[i].relief).toVar()}
  }
  // Which way it faces then, which can be back towards the thing.
  function swungAt(at,i,its){
    const n=vec3(0).toVar(),k=knobs[i]
    for(const p of its){
      const add=()=>{
        const e=p.lod.exp2().max(2).div(wide).toVar(),d=(way,size)=>move(i,p,p.st.add(way)).sub(move(i,p,p.st.sub(way))).mul(k.relief).div(e.mul(2).mul(size)).toVar(),a=d(vec2(e,0),k.size.x),b=d(vec2(0,e),k.size.y)
        const R=p.right.mul(a.x.add(1)).add(p.down.mul(a.y)).add(at.normal.mul(a.z)),D=p.right.mul(b.x).add(p.down.mul(b.y.add(1))).add(at.normal.mul(b.z)),c=R.cross(D).toVar()
        n.addAssign(c.mul(p.right.cross(p.down).dot(at.normal).sign()).normalize().mul(p.weight??float(1)))
      }
      if(p.weight)If(p.weight.greaterThan(.002),add);else add()
    }
    return n.normalize().toVar()
  }
  // How far its height strays that is too fine to be seen from here.
  function hidden(i,at){
    if(bare[i])return float(0)
    const k=knobs[i],l=at.areaLog.add(texelsIn(i,at)).clamp(0,12.99).toVar(),f=l.toInt()
    return mix(k.lost.element(f),k.lost.element(f.add(1)),l.fract()).mul(k.relief)
  }
  // The slope the shape map holds, laid into the space of the surface.
  const flatSlope=s=>{const e=s.xy.mul(2).sub(1).toVar();return e.mul(e.dot(e).oneMinus().max(.02).inverseSqrt()).toVar()}
  const lean=(s,p)=>{const g=flatSlope(s);return vec4(p.right.mul(g.x).add(p.down.mul(g.y)),s.w)}
  // What rises by one from a pixel to the next, across and down, does so that way
  // and by so much a metre.
  const uphill=at=>once(at,at.dx,'uphill'+(at.normal===at.even?' even':''),()=>{const a=at.dy.cross(at.normal).toVar(),b=at.normal.cross(at.dx).toVar(),d=at.dx.dot(a).toVar(),per=d.sign().div(d.abs().max(1e-14)).toVar();return [a.mul(per).toVar(),b.mul(per).toVar()]})
  // Which way a value rises that is only known from pixel to pixel.
  function upward(at,v){
    const [a,b]=uphill(at),g=a.mul(v.dFdx()).add(b.mul(v.dFdy())).toVar()
    // It cannot change by more than half of all there is within a pixel.
    return g.div(g.length().mul(at.foot).mul(2).max(1)).toVar()
  }

  // The same for what the corners of a triangle say, by how it changes to the
  // next pixel each way (by). most: more than that it cannot change in a metre.
  function rising(at,by,most){
    const [a,b]=uphill(at),g=a.mul(by[0]).add(b.mul(by[1])).toVar()
    return g.div(g.length().div(most).max(1)).toVar()
  }

  // Much of what a pixel asks changes so little within the few millimetres it
  // looks along (trace) that it is asked once, where it begins, and is taken to
  // go on evenly from there. slid: how far from there the place is by now.
  const knownOf=(at,k,what)=>{for(let f=at.facts;f;f=f.over){const v=f.get(k)?.get(what);if(v)return v}}
  const once=(at,k,what,make)=>{
    if(!at.facts)return make()
    const known=knownOf(at,k,what);if(known)return known
    const mine=at.facts.get(k)??at.facts.set(k,new Map()).get(k)
    return mine.set(what,make()).get(what)
  }
  // For what is asked inside of a branch: it knows all that is known already, and
  // what it finds out itself nobody else is told, who may not have been there.
  const alongside=at=>({...at,facts:Object.assign(new Map(),{over:at.facts})})
  // Where all that began, for what is asked only at the end of it.
  const begun=at=>at.still&&at.slid?{...at,...at.still}:at
  const goneOn=(at,v,d)=>at.slid&&d?v.add(d.dot(at.slid)).toVar():v
  // A picture may change from one place to the next, and is quickly read, so it is
  // asked afresh wherever the line has got to.
  const news=new WeakMap(),afresh=(at,what,make)=>{const mine=news.get(at.slid)??news.set(at.slid,new Map()).get(at.slid);return mine.get(what)??mine.set(what,make()).get(what)}
  // The same for a noise or pieces that several layers go by. What is thick asks
  // on the evened shape, and that is another place.
  const onEvened=at=>at.even&&at.normal===at.even?' even':'',shared=(at,m,make)=>once(at,same,alike(m)+onEvened(at),make)

  // Where a layer is, 0 to 1. s: the same before it is cut off at 0 and 1, for
  // a clean edge, and per: how much s changes from one pixel to the next. d: how
  // it changes along the surface, for pixels. l, dl: the same for something soft,
  // whose edge is round. lost: how far a plain value strays, as its standard
  // deviation, by what is finer than what is asked about, and full: the square of
  // how far it strays in all. away, way: how many metres it is to its edge along
  // the surface, less than 0 outside, and the way in. jumps: the pieces it is made
  // of, and how much each counts. For pixels as well: cover: how much of the pixel
  // lies where there is any of it, however thin, and whole(): where there is all of
  // it. partly: 1 where it goes from nothing to all of it within a pixel, so that v
  // too is such a share and not how thick it is. vague: 1 where what makes its edge
  // is finer than a pixel, so that only its share still means anything.
  const zero=vec3(0),sizeOf=v=>v.x.mul(v.y).mul(v.z).pow(1/3),coverOf=m=>m.cover??pick(m.v.greaterThan(0),float(1),float(0)),wholeOf=m=>m.whole?.()??pick(m.v.greaterThanEqual(1),float(1),float(0)),tangent=(at,v)=>v.sub(at.normal.mul(at.normal.dot(v)))
  // Any two ways along the surface, square to each other.
  const waysAlong=at=>{
    if(at.right)return [at.right,at.down]
    const a=pick(at.normal.y.abs().lessThan(.9),vec3(0,1,0),vec3(1,0,0)).cross(at.normal).normalize().toVar()
    return [a,at.normal.cross(a).toVar()]
  }
  // The piece a place is in, its sides a little bent. f: how much of it is seen
  // from as far as this.
  const pieceOf=(own,k,path,m)=>shared(own,m,()=>{
    const at=begun(own),size=k[path+'size'],seed=k[path+'seed'],q=askew(at.place.mul(over(size))).add(vec3(seed.mul(5.84),seed.mul(1.52),seed.mul(3.28))).toVar(),foot=at.foot.mul(finest(size)),level=at.footLog.add(finestLog(size)).toVar()
    const turn=(per,more)=>inBlock(q.mul(1/(per*noise.cells)).add(more),level.sub(Math.log2(per*noise.cells))).yzw,bent=q.add(turn(.8,0).add(turn(.15,.4).mul(.16)).mul(k[path+'rough'].mul(.04)))
    // bends: how many times as near as it says a side can be, for all but a few
    // places: what bends them pulls the shape apart here and pushes it together there.
    return {...pieces.piece(bent),size,f:smoothstep(.3,1,foot).oneMinus().toVar(),bends:worked(k[path+'rough'],'bends',v=>1+1.5*Math.abs(v))}
  })
  // A picture laid over the thing from above, from the front or the side, or by
  // the mesh's own texture places: what it says, for all its channels at once, and
  // how that rises along two ways of it. Between two of its texels it is straight,
  // so its slope is taken over one at least, or one would see them. Outside of a
  // picture that does not repeat there is nothing.
  const pictureOf=(m,k,own,path)=>shared(own,m,()=>{
    const at=begun(own),map=masks[m.file]
    if(!map)throw Error(`No mask "${m.file}" was given. Known: ${Object.keys(masks).join(', ')||'none'}`)
    const uv=m.project==='uv',dims=vec2(...sizeOfPicture(map)),unit=(uv?k[path+'size'].mul(at.perUV):k[path+'size']).toVar(),perUnit=uv?vec2(1).div(unit).toVar():over(k[path+'size']),[a,b,s,t]=VIEWS[m.project]??[],along=(c,s)=>vec3(...['x','y','z'].map(v=>v===c?s:0)),[R,D]=uv?at.across??[at.right,at.down]:[along(a,s),along(b,t)]
    const c=k[path+'turn'].cos().toVar(),z=k[path+'turn'].sin().toVar(),p=(uv?at.uv.sub(k[path+'at']):vec2(at.place[a],at.place[b]).sub(k[path+'at']).mul(vec2(s,t))).toVar(),st=vec2(p.x.mul(c).add(p.y.mul(z)),p.y.mul(c).sub(p.x.mul(z))).mul(over(k[path+'size'])).add(.5).toVar()
    const foot=perUnit.mul(at.area).toVar(),fine=foot.x.mul(dims.x).max(foot.y.mul(dims.y)).max(1).log2(),lod=map.generateMipmaps||map.mipmaps?.length>1?fine.toVar():float(0),e=foot.max(vec2(1).div(dims)).toVar()
    const read=(p,l=lod)=>{const v=texture(map,p).level(l);return repeats(map)?v:v.mul(pick(p.x.sub(.5).abs().max(p.y.sub(.5).abs()).lessThanEqual(.5),1,0))}
    const right=R.mul(c).add(D.mul(z)).toVar(),down=D.mul(c).sub(R.mul(z)).toVar(),look=p=>{const per=vec2(.5).div(e.mul(unit)).toVar(),rise=(way,per)=>read(p.add(way)).sub(read(p.sub(way))).mul(per).toVar();return {st:p,v:read(p).toVar(),x:rise(vec2(e.x,0),per.x),y:rise(vec2(0,e.y),per.y)}}
    return {...look(st),look,read,perUnit,dims,fine,right,down,past:slid=>st.add(vec2(slid.dot(right),slid.dot(down)).mul(perUnit)).toVar()}
  })
  // Where many of its texels lie in a pixel, their mean says little about how much
  // of that is above a line. The least and the most there do: so much of it is the
  // one as makes that mean, and the rest is the other.
  const mixedOf=(m,p)=>{
    const held=rangeOf?.(m.file,m.channel)
    if(!held)return null
    const c='xyzw'[m.channel],much=smoothstep(0,1.5,p.fine).toVar(),low=p.v[c].toVar(),high=p.v[c].toVar()
    If(much.greaterThan(0),()=>{const v=texture(held,p.st).level(p.fine.sub(.5)).toVar();low.assign(v.x.min(low));high.assign(v.y.max(high))})
    return {much,low,high,share:p.v[c].sub(low).div(high.sub(low).max(1e-6)).clamp(0,1).toVar()}
  }
  // For vertices, what a mask holds that they do not see. Every kind says for a
  // length how far from a straight line it can be in the middle of that (dev), and
  // between which two values it stays there (low, high).
  //
  // Of a picture that is half of all there is in that piece of it, and where a
  // piece is but a texel or two, how much it bends there.
  const hidesOf=(m,p)=>{
    const c='xyzw'[m.channel],held=rangeOf?.(m.file,m.channel)
    if(!held)return null
    return length=>{
      const half=p.perUnit.mul(length).mul(.5).toVar(),texels=half.x.mul(p.dims.x).max(half.y.mul(p.dims.y)).toVar(),[w,h]=sizeOfPicture(held),level=texels.max(1).log2().ceil().toVar(),step=level.exp2().div(vec2(w,h)).mul(.5).toVar()
      const all=vec2(1e30,-1e30).toVar(),bend=float(0).toVar()
      If(texels.lessThan(1),()=>{
        const mid=p.read(p.st,float(0))[c].toVar();all.assign(vec2(mid))
        for(const way of [vec2(half.x,0),vec2(0,half.y)]){const a=p.read(p.st.add(way),float(0))[c].toVar(),b=p.read(p.st.sub(way),float(0))[c].toVar();bend.assign(bend.max(a.add(b).mul(.5).sub(mid).abs()));all.assign(vec2(all.x.min(a).min(b),all.y.max(a).max(b)))}
      }).Else(()=>{
        for(const [i,j] of [[-1,-1],[1,-1],[-1,1],[1,1]]){const v=texture(held,p.st.add(step.mul(vec2(i,j)))).level(level).toVar();all.assign(vec2(all.x.min(v.x),all.y.max(v.y)))}
        // Where the end of it is near, there is nothing beyond.
        if(!repeats(masks[m.file]))If(p.st.sub(.5).abs().add(step).greaterThan(.5).any(),()=>{all.assign(vec2(all.x.min(0),all.y.max(0)))})
        bend.assign(all.y.sub(all.x).mul(.5))
      })
      return {dev:bend,low:all.x,high:all.y}
    }
  }
  // Of noise: so it was measured, for all but a few places of it. per: one over
  // the smallest of its bumps.
  const noiseHides=(v,per,share)=>length=>{
    const r=length.mul(per).toVar(),off=r=>r.mul(r).mul(.65).add(r.mul(.03)).min(.5),far=r=>r.mul(1.4).min(1),both=f=>f(r).add(f(r.mul(3.71)).mul(share.abs())),reach=both(far).toVar()
    return {dev:both(off),low:v.sub(reach),high:v.add(reach)}
  }
  // Of how many metres it is to something. from(length): that number, if it takes
  // more to know it so far around.
  const farHides=(v,from=()=>v,bends=1)=>length=>{const half=length.mul(.5).mul(bends).toVar(),a=from(length);return {dev:half,low:a.sub(half),high:a.add(half)}}
  // Several added up. by: how much each counts, or all alike.
  const hiding=(list,by=()=>null)=>{
    const some=list.map((m,i)=>m.hides&&[m.hides,by(m,i),m]).filter(Boolean),still=list.map((m,i)=>!m.hides&&(by(m,i)?m.v.mul(by(m,i)):m.v)).filter(Boolean)
    if(!some.length)return null
    return length=>{
      const all=some.map(([f,w])=>{const {dev,low,high}=f(length);return w?{dev:dev.mul(w.abs()),low:low.mul(w).min(high.mul(w)),high:low.mul(w).max(high.mul(w))}:{dev,low,high}}),add=key=>sum([...all.map(a=>a[key]),...(key==='dev'?[]:still)])
      return {dev:add('dev'),low:add('low'),high:add('high')}
    }
  }
  // And once it goes from 0 to 1 between two values: what lies beyond them on
  // both ends is all the same.
  const hidesWithin=(hides,range)=>hides&&(length=>{
    const {dev,low,high}=hides(length),per=perRange(range),a=low.sub(range.x).mul(per).clamp(0,1).toVar(),b=high.sub(range.x).mul(per).clamp(0,1).toVar()
    return {dev:dev.mul(per.abs()).min(a.sub(b).abs().mul(.5)),low:a.min(b),high:a.max(b)}
  })
  function maskOf(m,k,at,now,path='where.'){
    if(!m)return null
    const told=at.facts&&toldOf(m)
    if(!told)return workOut(m,k,at,now,path,told)
    // Once for each place along the line, and with all that is known of it if
    // anybody asks for less.
    const here=at.slid??same,name=told+onEvened(at),less=(at.dx?'':' flat')+(at.late?at.far?' late':' near':'')+(at.bare?' bare':'')
    const known=less&&(knownOf(at,here,name)??((at.late||at.bare)&&knownOf(at,here,name+' late')))
    return known||once(at,here,name+less,()=>{
      const out=workOut(m,k,at,now,path,told)
      for(const f of ['s','l','per','d','dl','ds'])if(out[f])out[f]=out[f].toVar()
      return out
    })
  }
  // told: what others can know it by, or nothing.
  function workOut(m,k,at,now,path,told){
    const mine=(what,make)=>told?once(at,same,what+told+onEvened(at),make):once(at,k,path+what,make)
    if(m.kind==='value')return {v:k[path+'value'],s:k[path+'value'],d:null,l:k[path+'value'],dl:null,per:float(0)}
    if(m.kind==='all'||m.kind==='any'){
      const all=m.kind==='all'
      // Of a tint only how much there is of it counts. What is quickly known comes
      // first, and where that says there is none, the rest is not asked.
      if(all&&at.late&&path==='where.'){
        const familiar=x=>!!toldOf(x)&&!!knownOf(at,at.slid??same,toldOf(x)+onEvened(at)),dear=x=>familiar(x)?0:x.kind==='below'?9:Math.max(['flakes','cracks','spots'].includes(x.kind)?1:0,...(x.of??[]).map(dear))
        const [first,rest]=[false,true].map(late=>m.of.map((x,i)=>({x,i,cost:dear(x)})).filter(o=>o.cost>0===late).sort((a,b)=>a.cost-b.cost)),ask=({x,i},at)=>maskOf(x,k,at,now,path+i+'.').v
        if(first.length&&rest.length){
          const v=first.map(o=>ask(o,at)).reduce((a,b)=>a.mul(b)).toVar()
          for(const o of rest)If(v.greaterThan(.002),()=>{v.mulAssign(ask(o,alongside(at)))})
          return {v}
        }
      }
      const list=m.of.map((x,i)=>maskOf(x,k,at,now,path+i+'.'))
      // What lies within the edge of another mask is within that mask: a share
      // of a pixel is not to be counted twice.
      if(all&&at.dx)m.of.forEach((x,i)=>{if(list[i].cover&&m.of.some((r,j)=>j!==i&&r.kind==='rim'&&Math.min(r.from,r.to)>=0&&JSON.stringify(r.of[0])===JSON.stringify(x)))list[i]={...list[i],cover:float(1)}})
      const hides=hiding(list),out=list.reduce((a,b)=>{
        const first=all?a.s.lessThan(b.s):a.s.greaterThan(b.s),either=(x,y)=>pick(first,x,y)
        const slope=(v,d)=>!a[d]&&!b[d]?null:all?(a[d]??zero).mul(b[v]).add((b[d]??zero).mul(a[v])):either(a[d]??zero,b[d]??zero)
        const far=float(all?1e3:-1e3),nearer=a.way&&b.way?(all?a.away.lessThan(b.away):a.away.greaterThan(b.away)):null
        return {v:(all?a.v.mul(b.v):a.v.max(b.v)).toVar(),l:(all?a.l.mul(b.l):a.l.max(b.l)).toVar(),s:either(a.s,b.s),per:either(a.per,b.per),d:slope('v','d'),dl:slope('l','dl'),ranged:a.ranged&&b.ranged,
          torn:a.torn||b.torn,vague:a.vague&&b.vague?a.vague.max(b.vague):a.vague??b.vague,...(a.partly||b.partly?{partly:a.partly&&b.partly?a.partly.max(b.partly):a.partly??b.partly,cover:(all?coverOf(a).mul(coverOf(b)):coverOf(a).max(coverOf(b))).toVar(),whole:()=>all?wholeOf(a).mul(wholeOf(b)):wholeOf(a).max(wholeOf(b))}:{}),...(nearer?{away:pick(nearer,a.away,b.away).toVar(),way:pick(nearer,a.way,b.way).toVar(),about:a.about&&b.about&&((length,wide)=>{const [p,q]=[a,b].map(m=>m.about(length,wide)),to=(x,y)=>all?x.min(y):x.max(y);return {low:to(p.low,q.low),high:to(p.high,q.high)}})}:a.way?{away:a.away,way:a.way,about:a.about}:b.way?{away:b.away,way:b.way,about:b.about}:{})}
      })
      // Together they are no more than the one, and no less than the other.
      return {...out,hides:hides&&(length=>({dev:hides(length).dev.min(.5),low:float(0),high:float(1)}))}
    }
    const round=(s,ds)=>{const {l,dl}=lipped(s.clamp(0,1).toVar());return {l,dl:ds&&ds.mul(pick(s.greaterThan(0),dl,float(0)))}}
    if(m.kind==='not'){
      const a=maskOf(m.of[0],k,at,now,path+'0.'),s=a.s.oneMinus().toVar(),ds=a.ds&&a.ds.negate()
      return {v:a.v.oneMinus(),s,ds,per:a.per,d:a.d&&a.d.negate(),ranged:a.ranged,torn:a.torn,vague:a.vague,hides:a.hides&&(length=>{const {dev,low,high}=a.hides(length);return {dev,low:high.oneMinus(),high:low.oneMinus()}}),...(a.partly?{partly:a.partly,cover:wholeOf(a).oneMinus().toVar(),whole:()=>a.cover.oneMinus()}:{}),...(a.way?{away:a.away.negate(),way:a.way.negate(),about:a.about&&((length,wide)=>{const {low,high}=a.about(length,wide);return {low:high.negate(),high:low.negate()}})}:{}),...(a.ranged&&(ds||!at.dx)?round(s,ds):{l:a.l.oneMinus(),dl:a.dl&&a.dl.negate()})}
    }
    let v,d=null,lost=null,full=null,jumps=[],line=null,spot=null,alone=null,hides=null,mixed=null,about=null
    if(m.kind==='blend'){
      const list=m.of.map((x,i)=>({...at.afar&&frays(m,i)?{v:float(.5)}:maskOf(x,k,at,now,path+i+'.'),w:k[path+i+'.weight']})),all=f=>{const l=list.map(f).filter(Boolean);return l.length?sum(l):null}
      v=all(t=>t.v.mul(t.w)).toVar();d=all(t=>t.d&&t.d.mul(t.w));lost=all(t=>t.lost&&t.lost.mul(t.w).pow2());lost&&=lost.sqrt().toVar();full=all(t=>t.full&&t.full.mul(t.w.mul(t.w)));jumps=list.flatMap(t=>(t.jumps??[]).map(j=>({...j,w:j.w.mul(t.w)})));hides=hiding(list,t=>t.w)
    }else if(m.kind==='noise'){
      const known=shared(at,m,()=>{
        const size=k[path+'size'],seed=k[path+'seed'],block=worked(size,'block',v=>v.toArray().map(v=>1/Math.max(1e-9,v*noise.cells))),q=askew(begun(at).place.mul(block)).add(vec3(seed.mul(.37),seed.mul(.71),seed.mul(.13))).toVar()
        const share=k[path+'rough'],per=at.foot.mul(finest(size)).toVar(),level=at.footLog.add(finestLog(size)).toVar()
        const a=inBlock(q,level.sub(Math.log2(noise.cells))).toVar(),b=inBlock(q.mul(3.71).add(.31),level.add(Math.log2(3.71/noise.cells))).toVar(),fa=smoothstep(.25,.7,per).oneMinus().toVar(),fb=smoothstep(.067,.19,per).oneMinus().toVar()
        return {v:a.x.sub(.5).mul(fa).add(b.x.sub(.5).mul(share).mul(fb)).add(.5).toVar(),d:tangent(at,straight(a.yzw.mul(fa).add(b.yzw.mul(share.mul(fb).mul(3.71)))).mul(block)).toVar(),lost:fa.mul(fa).oneMinus().add(share.mul(share).mul(fb.mul(fb).oneMinus())).max(0).sqrt().mul(.289).toVar(),full:share.mul(share).add(1).mul(.289*.289)}
      })
      v=goneOn(at,known.v,known.d);({d,lost,full}=known);if(!at.dx)hides=noiseHides(v,finest(k[path+'size']),k[path+'rough'])
    }else if(m.kind==='flakes'){
      // The same all over a piece. Where the next begins is asked further down,
      // when it is known which of them matter.
      const p=pieceOf(at,k,path,m)
      if('from' in m){v=p.mine.w;jumps=[{p,w:float(1)}];alone=p}
      else{v=p.mine.w.sub(.5).mul(p.f).add(.5).toVar();lost=p.f.mul(p.f).oneMinus().max(0).sqrt().mul(.289);full=float(.289*.289);jumps=[{p,w:p.f}]}
      d=zero
    }else if(m.kind==='cracks'){
      const p=pieceOf(at,k,path,m),side=mine('side',()=>pieces.side(p,at.normal)),there=at.slid?side.away.add(side.way.dot(at.slid)).toVar():side.away
      v=there.abs().toVar();d=(at.slid?side.way.mul(there.sign()):side.way).toVar();line=p;if(!at.dx)hides=farHides(v,undefined,p.bends)
    }
    else if(m.kind==='spots'){
      // Where the surface cuts through a ball about the middle of a piece.
      const p=pieceOf(at,k,path,m),so={radius:k[path+'radius'],share:k[path+'share']},far=m.reach>0?k[path+'reach']:null,known=mine('spot',()=>pieces.ball(p,at.normal,{...so,reach:far}))
      v=goneOn(at,known.away,known.way);d=known.way;spot={p,R:known.R}
      // The next one can be in another piece.
      const next=length=>mine('spot for '+length.id,()=>pieces.ball(p,at.normal,{...so,reach:length.mul(.5).mul(p.bends).add(far??0).toVar(),unseen:true}))
      if('from' in m){if(!at.dx)hides=about=farHides(v,length=>next(length).away,p.bends)}
      else{
        const per=float(1).div(known.R.max(1e-6)).toVar();v=v.mul(per).max(0);d=d.mul(per)
        if(!at.dx)hides=length=>{const b=next(length),per=float(1).div(b.R.max(1e-6)),[low,high]=[-.5,.5].map(s=>b.away.add(length.mul(p.bends).mul(s)).mul(per).clamp(0,1).toVar());return {dev:high.sub(low).mul(.5),low,high}}
      }
    }
    else if(m.kind==='rim'){
      const a=maskOf(m.of[0],k,at.late?{...at,far:true}:at,now,path+'0.')
      v=a.away??pick(a.s.greaterThan(0),1,-1);d=a.way??zero
      if(!at.dx&&a.away)hides=a.about?length=>({dev:length.mul(.5),...a.about(length,worked(k[path+'range'],'widest',v=>Math.max(Math.abs(v.x),Math.abs(v.y))))}):farHides(v)
    }
    else if(m.kind==='below'){
      v=once(at,k,path+'below',()=>downFrom(m,k,at,now,path))
      // Over more than a streak is wide there can be one or none, where there is
      // anything it could have come from. Within one it changes slowly.
      if(!at.dx&&!at.bare)hides=length=>{
        const from=maskOf(m.of[0],k,at,now,path+'0.').hides,r=length.mul(worked(k[path+'width'],'per',v=>1/Math.max(1e-9,v))).toVar(),some=r.greaterThan(1).and(from?from(length.add(k[path+'reach'].mul(2)).toVar()).dev.greaterThan(0):true).toVar(),slow=pick(v.greaterThan(0).and(v.lessThan(1)),r.min(1),0).toVar()
        return {dev:pick(some,.5,slow.mul(slow).mul(.5)),low:pick(some,0,v.sub(slow).max(0)),high:pick(some,1,v.add(slow).min(1))}
      }
    }
    else if(m.kind==='up'){
      v=(at.even??at.normal).dot(at.up);if(at.bend){d=tangent(at,at.bend);v=goneOn(at,v,d)}
      if(!at.dx&&at.bent)hides=length=>{const r=length.mul(at.bent).mul(.5).min(2).toVar();return {dev:r.mul(r.min(1)).mul(.5),low:v.sub(r),high:v.add(r)}}
    }
    else if(m.kind==='facing')v=at.normal.dot(k[path+'way'])
    else if(m.kind==='height'){v=now.height;if(at.dx)d=now.slope()}
    else if(m.kind==='hollow')v=now.hollow()
    else if(m.kind==='altitude'){v=at.place.y;d=tangent(at,vec3(0,1,0));if(!at.dx)hides=farHides(v)}
    else if(m.kind==='foot'){v=at.above.x;d=tangent(at,vec3(0,1,0));if(!at.dx)hides=farHides(v)}
    else if(m.kind==='paint'){const c='xyzw'[m.channel];v=at.paint[c];if(at.paints){d=at.paints[c];v=goneOn(at,v,d)}if(!at.dx&&at.painted)hides=length=>{const r=at.painted[c].mul(length).mul(.5).toVar();return {dev:r,low:v.sub(r),high:v.add(r)}}}
    else if(m.kind==='edge'||m.kind==='crease'){const c=m.kind==='edge'?'x':'y';v=at.edges[c];if(at.edging){d=at.edging[c];v=goneOn(at,v,d)}if(!at.dx)hides=farHides(v)}
    else if(m.kind==='map'){
      const first=pictureOf(m,k,at,path),key=alike(m)+onEvened(at),c='xyzw'[m.channel],p=at.here?{...first,...afresh(at,key,()=>first.look(first.past(at.slid)))}:first
      d=tangent(at,p.right.mul(p.x[c]).add(p.down.mul(p.y[c]))).toVar();v=at.slid&&!at.here?afresh(at,key,()=>first.read(first.past(at.slid)).toVar())[c]:p.v[c]
      if(!at.dx)hides=hidesOf(m,p);else if(k[path+'range']&&(at.here||!at.slid))mixed=mixedOf(m,p)
    }
    if(at.dx)d=(d??(at.late?zero:upward(at,v))).toVar()
    // How steep it is there, and one over that.
    const steepness=d&&d.dot(d).toVar(),perSteep=d&&steepness.max(1e-18).inverseSqrt().toVar()
    const range=k[path+'range'],step=d?steepness.mul(perSteep).mul(at.foot).toVar():float(0)
    if(!range)return {v:v.toVar(),s:v,d,l:v,dl:d,lost,full,jumps,per:step,hides}
    // Where the finest of it is lost, its share of the ground stays right: the
    // rise gets as wide as gives it the deviation of both together (2.24 of them
    // are half of such a rise; what is left of a value that fades has lost the
    // more of its deviation the less is left). And it never changes over less than
    // a pixel, or its edge would be a stair.
    const halfWide=worked(range,'half wide',v=>Math.abs(v.y-v.x)/2),dir=worked(range,'way',v=>v.y<v.x?-1:1),mid=worked(range,'middle',v=>(v.x+v.y)/2)
    // For a place that is not a pixel that is the same all along the line of sight.
    const {all,from,per}=(at.dx?(k,what,make)=>make():(k,what,make)=>once(at,k,what,make))(k,path+'rise',()=>{
      if(!at.dx&&!lost)return {all:halfWide,from:range.x,per:perRange(range)}
      const wide=at.dx?halfWide.max(step.mul(.75)):halfWide,all=(lost?wide.mul(wide).add(lost.mul(lost).mul(5)).sqrt():wide).toVar()
      return {all,from:mid.sub(all.mul(dir)).toVar(),per:dir.mul(.5).div(all.max(1e-9)).toVar()}
    })
    if(at.bare){const s=v.sub(from).mul(per).toVar(),v_=s.clamp(0,1);return {v:v_,s,d:null,l:v_,dl:null,per:float(0)}}
    // Where a piece ends that makes the difference, all of it ends at once. Its
    // edge is where it begins for vertices as well, however far off one is.
    // near: only what a pixel shows of it counts, and not how far off it is.
    const near=at.late&&!at.far,sides=jumps.map((j,n)=>{
      const w=j.w.mul(per).toVar(),{side,first}=mine((near?'near edge':'edge')+n,()=>{const o=v.sub(range.x).toVar();return {first:o.mul(dir).toVar(),side:pieces.side(j.p,at.normal,number=>o.mul(o.add(number.sub(j.p.mine.w).mul(j.w))).lessThanEqual(0),{worth:o.abs().lessThanEqual(j.w.abs()),limit:near?at.foot.mul(2):null})}})
      const there=(at.slid?side.away.add(side.way.dot(at.slid)):side.away).toVar(),step=side.next.sub(j.p.mine.w).toVar()
      if(at.slid)v=v.add(pick(there.lessThan(0),step,0).mul(j.w)).toVar()
      return {there,step:step.mul(w).mul(pick(there.lessThan(0),-1,1)),way:side.way.mul(pick(first.greaterThan(0),1,-1))}
    })
    const t=rise(from,v,per),s=v.sub(from).mul(per).toVar(),ds=d&&d.mul(per),much=t.v,beyond=v.sub(range.x).mul(dir).toVar(),inside=beyond.greaterThan(0).toVar()
    let away=null,way=null
    if(d){away=beyond.mul(perSteep).clamp(-1e3,1e3).toVar();way=d.mul(perSteep.mul(dir)).toVar()}
    for(const e of sides){
      const near=e.there.abs().toVar(),first=near.lessThan(away.abs()).toVar()
      away=pick(first,pick(inside,near,near.negate()),away).toVar();way=pick(first,e.way,way).toVar()
      if(at.dx){const c=s.add(e.step).clamp(0,1).toVar();much.assign(mix(c.mul(c).mul(c.mul(-2).add(3)),much,near.mul(at.perFoot).add(.5).clamp(.5,1)))}
    }
    // Of pieces finer than a pixel so many are in as there are numbers that are.
    if(alone&&at.dx)much.assign(mix(pick(dir.greaterThan(0),mid.oneMinus(),mid).clamp(0,1),much,alone.f))
    // A crack or a spot finer than a pixel is spread over all of it and covers
    // more ground that way: it counts the less. What is spread is a line, or a
    // disc, of which no less than nothing can be left in its middle. And where the
    // pieces are finer than a pixel too it is the same all over: so long are the
    // sides of all pieces that a plane cuts, so large all balls.
    if(line&&at.dx){
      const c=mid.abs().toVar(),u=c.mul(per.abs()).add(.5).min(1).toVar(),less=pick(all.lessThan(c),float(1),c.div(all.mul(2).mul(u.mul(u).mul(u)).mul(u.mul(-.5).add(1))))
      much.assign(mix(c.mul(worked(line.size,'line',v=>5/Math.cbrt(v.x*v.y*v.z))).clamp(0,1),much.mul(less),line.f))
    }
    if(spot&&at.dx){
      const own=halfWide,r=spot.R.sub(mid).max(0).toVar(),spread=h=>r.min(h).add(h).mul(h).mul(.1),less=r.mul(r).add(spread(own)).div(r.mul(r).add(spread(all)).max(1e-12)).min(1)
      const most=k[path+'radius'].sub(mid).max(0).toVar(),least=k[path+'radius'].mul(.55).sub(mid).max(0).toVar(),balls=most.mul(most).mul(most.mul(most)).sub(least.mul(least).mul(least.mul(least))).mul(over(k[path+'radius'])).mul(worked(spot.p.size,'ball',v=>4.18879/1.8/(v.x*v.y*v.z))).mul(k[path+'share']).clamp(0,1)
      much.assign(mix(balls,much.mul(less),spot.p.f))
    }
    if(mixed){
      const {much:by,low,high,share}=mixed,of=v=>rise(range.x,v,perRange(range)).v
      mixed.some=of(high).sub(of(low)).abs().mul(by).toVar();much.assign(mix(much,mix(of(low),of(high),share),by))
    }
    // Where the next piece begins, all of it can change. What number one has that
    // is too far off for the table nobody knows.
    if(!at.dx){
      const rest=hides,within=hidesWithin(length=>{
        const {dev,low,high}=rest?.(length)??{dev:float(0),low:v,high:v},most=low.toVar(),top=high.toVar()
        jumps.forEach((j,n)=>{const own=j.p.mine.w,free=mine('unseen'+n,()=>pieces.unseen(j.p)).lessThan(length.mul(.5).mul(j.p.bends)).toVar(),[a,b]=[own.mul(j.w).negate(),own.oneMinus().mul(j.w)];most.addAssign(pick(free,a.min(b),0));top.addAssign(pick(free,a.max(b),0))})
        return {dev:sides.length?top.sub(most).mul(.5):dev,low:most,high:top}
      },range)
      hides=!sides.length?rest&&hidesWithin(rest,range):length=>{const {dev,low,high}=within(length),next=sides.reduce((some,e,n)=>some.or(e.there.abs().lessThan(length.mul(.5).mul(jumps[n].p.bends))),away.abs().lessThan(length.mul(.5))).toVar();return {dev:pick(next,.5,dev),low:pick(next,0,low),high:pick(next,1,high)}}
      // Between which two values it stays how many metres its edge is, for what
      // begins up to `wide` metres from that. How fast it changes right there says
      // where it is only near it.
      if(away&&hides)about??=(length,wide)=>{
        const half=length.mul(.5).toVar(),some=half.greaterThan(wide).and(hides(length.add(wide.mul(2)).toVar()).dev.greaterThan(0)).toVar()
        return {low:pick(some,away.min(0),away).sub(half),high:pick(some,away.max(0),away).add(half)}
      }
    }
    let vague=null,partly=null,cover=null,whole=null
    if(at.dx){
      if(lost)vague=lost.mul(lost).div(full.max(1e-9)).mul(4)
      partly=halfWide.mul(per.abs()).mul(2).oneMinus()
      const small=spot?{p:spot.p,wide:worked(k[path+'radius'],'wide',v=>1/Math.max(1e-9,v*1.6))}:line&&{p:line,wide:worked(range,'wide',v=>.5/Math.max(1e-9,v.x,v.y))}
      if(small){vague=small.p.f.oneMinus().max(smoothstep(.5,1.5,at.foot.mul(small.wide)));partly=partly.max(vague)}
      if(alone){vague=alone.f.oneMinus();partly=partly.max(vague)}
      vague&&=vague.clamp(0,1).toVar();partly=partly.clamp(0,1).toVar()
      if(sides.length||small)cover=much,whole=()=>much
      else{
        const blur=(lost?step.mul(step).mul(.75*.75).add(lost.mul(lost).mul(5)).sqrt():step.mul(.75)).max(1e-7).mul(dir).toVar(),perBlur=float(.5).div(blur).toVar(),share=e=>rise(e.sub(blur),v,perBlur).v
        cover=share(range.x);whole=()=>share(range.y)
      }
      if(mixed){
        const {much:by,low,high,share,some}=mixed,over=e=>v=>pick(v.sub(e).mul(dir).greaterThan(0),float(1),float(0)),are=e=>mix(over(e)(low),over(e)(high),share),was=whole
        partly=partly.max(some).toVar();cover=mix(cover,are(range.x),by).toVar();whole=()=>mix(was(),are(range.y),by)
      }
    }
    return {v:much,s,ds,d:d&&d.mul(t.d),...round(s,ds),ranged:true,torn:sides.length>0,vague,partly,cover,whole,away,way,about,per:step.mul(per.abs()),hides}
  }
  // What runs down from where a mask is: how much of it is still there. The way
  // up the thing is followed as far as it can have come, in every streak another
  // length, and between two looks the edge lies where the mask says.
  function downFrom(m,k,at,now,path){
    const reach=k[path+'reach'],N=at.normal,U=at.up.sub(N.mul(at.up.dot(N))).toVar(),steep=U.length().toVar(),along=U.mul(float(1).div(steep.max(1e-4))).toVar(),y=at.place.dot(along).toVar()
    const block=(size,times)=>worked(size,'block',v=>1/Math.max(1e-9,v*times*noise.cells)),wide=k[path+'width'],foot=at.footLog.add(worked(wide,'block log',v=>-Math.log2(Math.max(1e-9,v*noise.cells)))).toVar()
    const q=askew(at.place.sub(along.mul(y)).mul(block(wide,1)).add(along.mul(y.mul(block(reach,3))))).add(k[path+'seed'].mul(vec3(.37,.71,.13))).toVar()
    const n=inBlock(q,foot).x.toVar(),fine=inBlock(q.mul(3.1).add(.4),foot.add(Math.log2(3.1))).x.toVar(),much=smoothstep(.3,.95,n.mul(.65).add(fine.mul(.35))).toVar(),far=reach.mul(much).mul(steep.mul(1.4).min(1)).max(1e-4).toVar()
    const inside=(p,known=null)=>maskOf(m.of[0],k,{...at,dx:null,dy:null,bare:true,afar:at.afar||!known,...known??{facts:null,slid:null,still:null,place:p}},now,path+'0.').s
    const last=inside(at.place,{}).toVar(),out=pick(last.greaterThan(0),float(1),float(0)).toVar(),LOOKS=6
    If(out.lessThan(.5).and(far.greaterThan(at.foot)),()=>{
      Loop(LOOKS,({i})=>{
        const d=far.mul(i.toFloat().add(1).mul(1/LOOKS)).toVar(),s=inside(at.place.add(along.mul(d))).toVar()
        If(s.greaterThan(0),()=>{out.assign(d.sub(far.mul(1/LOOKS).mul(s.div(s.sub(last).max(1e-6)).min(1))).div(far).oneMinus());Break()})
        last.assign(s)
      })
      out.mulAssign(much.mul(1.6).min(1))
    })
    return out
  }
  // The level that covers a share of the ground, and how fast it rises: from
  // `margin` below all of it to as much above.
  function levelOf(share,{below,relief},margin){
    const s=share.clamp(0,1).mul(18).sub(1).toVar(),i=s.floor().clamp(0,15).toInt().toVar(),a=below.element(i).mul(relief).toVar(),b=below.element(i.add(1)).mul(relief).toVar()
    const h=pick(s.lessThan(0),a.add(s.mul(margin)),pick(s.greaterThan(16),b.add(s.sub(16).mul(margin)),mix(a,b,s.sub(i.toFloat()).clamp(0,1)))).toVar()
    return {h,per:pick(s.lessThan(0).or(s.greaterThan(16)),margin,b.sub(a)).mul(18)}
  }
  const thick=l=>l.rule==='coat'&&l.smooth>0&&l.thickness>=.003,SKIN=.004,LEAST=.35,ROUNDED=.3,FEW=.003,DIPS=4,CLIMBS=.0027 // metres that water climbs
  // The same place on the thing evened out: a rough stone's own ways out lead in
  // all directions. What is thick stands on that shape, so its masks are asked
  // there, and change along it.
  const evenly=at=>at.even?{...at,place:at.place.add(at.aside).add(at.even.mul(at.sunk)).toVar(),normal:at.even}:at
  const onEven=at=>({...evenly(at),across:at.across??(at.right&&[at.right,at.down]),right:null,down:null,...(at.dx?{dx:at.ex,dy:at.ey}:{})})
  // What has gathered between a thing and the ground: a parabola from the thing,
  // where it is twice as steep as it is on the whole, to the ground, where it is
  // level with that. It lies out from the thing on the level, so an overhang is
  // filled as well as a wall, and it stands on the ground that is there, so it
  // goes along with a slope. Under the ground it goes on as loose stuff lies,
  // until the ground's own relief ends it.
  //
  // All of it stands on the evened shape, so it is as smooth as snow and soil are
  // however rough the thing. It ends where the thing itself comes out of it, and
  // that is not always at the height it was meant to: a hollow is filled further
  // up, and a bulge stands in front of it. So the curve goes on into the thing.
  //
  // u goes from 0, where it comes to lie, to 1, where it would leave the evened
  // shape. The place that this is worked out for lies as high on the thing as the
  // curve is there, all along where the two can meet, or one of them would be
  // drawn out between them. Further down it runs ahead, to be at 0 on the ground.
  //
  // None of it comes from what faces down: which way is out cannot be told there,
  // and what gets moved out from below a stone hangs before it in shreds.
  const TALUS=1.7,standing=at=>{const c=at.normal.dot(at.up).toVar(),flat=c.max(0);return flat.mul(flat).oneMinus().mul(c.smoothstep(-.9,-.6)).max(1e-4)}
  const outward=at=>{const v=at.normal.sub(at.up.mul(at.normal.dot(at.up))).toVar();return v.div(v.length().max(1e-4)).toVar()}
  const INTO=1.6,AHEAD=.25,WHOLE=Math.sqrt(1+AHEAD*AHEAD)-AHEAD // how far up it goes on, as a share of its height, and how soon it runs ahead
  function curve(at,y,k,m){
    const stand=standing(at).toVar(),much=(m?m.v:float(1)).mul(stand).max(1e-4).toVar(),reach=k.reach.mul(much).toVar(),tall=k.tall.mul(much).toVar(),u=y.div(tall).clamp(0,INTO).add(AHEAD*AHEAD).sqrt().sub(AHEAD).mul(1/WHOLE).toVar()
    return {stand,much,reach,tall,u,h:u.oneMinus().mul(reach).add(y.negate().clamp(0,tall).mul(TALUS)).toVar()}
  }
  // How much has gathered somewhere is known only as roughly as a bank is wide.
  // It lies out from the thing as far, and whatever is finer than that would be
  // drawn out into folds from the top to the bottom of it.
  const gathered=(at,k,more)=>sized({...onEven(at),facts:null,...more},at.foot.max(k.reach.mul(.5)))
  const largest=key=>banks.map(i=>knobs[i][key]).reduce((a,b)=>a.max(b))
  // How finely what it lies on is still seen in the shape of a bank: as in the mean
  // of half as far as it goes. More finely, and it hangs torn over the edges of holes.
  // And how finely in the light on one that runs out over that, where it is thin.
  const blurOf=(k,spacing)=>spacing.max(k.reach.mul(.5)),fineOf=(k,spacing)=>spacing.max(k.reach.mul(.07)).toVar()
  const THIN=.2 // of its height: from there down it is lit as what is below it
  // How far above the ground a place is, and for each bank how much higher the
  // ground is where that comes to lie. Asking the ground is much work, so the
  // vertices do that and tell the pixels.
  function aboveAt(given){
    const at=sized({...evenly(given),facts:null},given.spacing),{place,spacing}=at,y=place.y.sub(on.height(place.xz)).toVar(),more=[0,1,2].map(n=>leads||n<banks.length?float(0).toVar():float(0))
    If(y.lessThan((banks.length?largest('tall').mul(INTO).max(.3):float(.3)).add(.15)),()=>{
      const broad=(banks.length?spacing.max(largest('reach').mul(.5)):spacing).toVar(),from=p=>{const level=on.height(p.xz);return level.add(on.relief(vec3(p.x,level,p.z),broad)).toVar()},ground=from(place)
      y.assign(place.y.sub(ground))
      banks.forEach((b,n)=>{
        const k=knobs[b]
        // (Its own way to the evened shape: `at` is there already.)
        const m=maskOf(layers[b].where,k,gathered(given,k,{above:vec4(y,0,0,0)}),{height:float(0),slope:()=>zero,hollow:()=>float(.5)}),{tall,h,u}=curve(at,y,k,m)
        If(y.lessThan(tall.mul(INTO)),()=>{
          const to=place.add(outward(at).mul(h)).toVar()
          if(!leads){more[n].assign(from(to).sub(ground));return}
          // What it runs out onto may have the same waves as it has itself, in the same
          // places. They are taken away here, or they would be there twice.
          const level=on.height(to.xz),fine=fineOf(k,spacing),off=fine.mul(.5).toVar(),sum=vec3(0).toVar()
          const bare=(p,blur)=>on.relief(p,blur).sub(ownHeight(b,places(b,sized({...at,place:p,normal:at.up,facts:null},blur))).mul(k.over)).toVar()
          const high=bare(vec3(to.x,level,to.z).toVar(),blurOf(k,spacing))
          more[0].assign(level.add(high).sub(ground))
          // Where it is thin it is lit as what is right below it, more finely than its
          // shape goes along with that: so no border is seen where one ends in the other.
          Loop(3,({i})=>{
            const turn=i.toFloat().mul(Math.PI*2/3).toVar(),way=vec2(turn.cos(),turn.sin()).toVar(),v=bare(vec3(to.x.add(way.x.mul(off)),level,to.z.add(way.y.mul(off))).toVar(),fine)
            sum.addAssign(vec3(v,way.mul(v)))
          })
          const thin=high.add(u.mul(u).mul(tall)).sub(sum.x.mul(1/3)).div(tall.mul(THIN)).clamp(0,1).smoothstep(0,1).oneMinus().mul(k.over)
          const slope=sum.yz.mul(float(2/3).div(off)).clamp(-1,1).mul(thin).toVar();more[1].assign(slope.x);more[2].assign(slope.y)
        })
      })
    })
    return vec4(y,...more)
  }
  // How much finer the thing has to be cut where it carries a bank: that is
  // longer than the part of the thing it comes from, the more so the further down,
  // one way and not the other, so by the root of it. It goes by the bare ground,
  // whose relief is a few centimetres. around: metres about the place that it has
  // to hold for, and then it may be too much, but not too little.
  const drawn=banks.length?(place,around=null)=>{
    const y=place.y.sub(on.height(place.xz)).toVar(),[lowest,highest]=around?[y.sub(around.mul(2)),y.add(around.mul(2))]:[y,y]
    const longer=k=>k.reach.div(k.tall.max(1e-4)).div(lowest.div(k.tall.max(1e-4)).clamp(0,INTO).add(AHEAD*AHEAD).sqrt().mul(2*WHOLE)).add(.5).max(1).sqrt()
    return banks.map(i=>pick(lowest.lessThan(knobs[i].tall.mul(INTO).add(.05)).and(highest.greaterThan(-.06)),longer(knobs[i]),float(1))).reduce((a,b)=>a.max(b))
  }:null
  // How many times as close vertices may have to lie than on the bare thing,
  // because something is pressed into it with steep walls: what is a step across
  // is a long way down, and a wall between two rows of vertices would show as a row
  // of teeth. Pictures say how steep they get anywhere around a place. wide: for a
  // whole piece of the thing, which has to hold for every place in it.
  const marks=layers.flatMap((l,i)=>{
    const list=[],find=(m,path,gain)=>{
      const k=knobs[i],range=k[path+'range'],here=()=>range?gain().mul(worked(range,'steepest',v=>1.5/Math.max(1e-6,Math.abs(v.y-v.x)))):gain()
      if(m.kind==='map'){if(VIEWS[m.project]&&masks[m.file]&&steepestOf?.(m.file,m.channel))list.push({m,path,k,gain:here,all:gain})}
      else if(m.kind==='blend')m.of.forEach((x,n)=>find(x,path+n+'.',()=>here().mul(k[path+n+'.weight'].abs())))
      else if(['all','any','not'].includes(m.kind))m.of.forEach((x,n)=>find(x,path+n+'.',gain))
    }
    if(l.rule==='press'&&l.where)find(l.where,'where.',()=>knobs[i].by.abs())
    return list
  }),walls=marks.length?(place,around,spacing,wide=false)=>{
    const all=float(0).toVar()
    for(const {m,path,k,gain} of marks){
      const map=masks[m.file],held=steepestOf(m.file,m.channel),size=k[path+'size'],dims=vec2(...sizeOfPicture(map)),texels=vec2(...sizeOfPicture(held)),[a,b,s,t]=VIEWS[m.project]
      const c=k[path+'turn'].cos().toVar(),z=k[path+'turn'].sin().toVar(),p=vec2(place[a],place[b]).sub(k[path+'at']).mul(vec2(s,t)).toVar(),st=vec2(p.x.mul(c).add(p.y.mul(z)),p.y.mul(c).sub(p.x.mul(z))).mul(over(size)).add(.5).toVar()
      const half=over(size).mul(around).toVar();if(wide)half.addAssign(vec2(1.5).div(texels))
      const level=half.x.mul(texels.x).max(half.y.mul(texels.y)).mul(2).max(1).log2().ceil().toVar(),step=level.exp2().div(texels).mul(.5).toVar(),most=vec2(0).toVar()
      for(const [i,j] of [[-1,-1],[1,-1],[-1,1],[1,1]])most.assign(most.max(texture(held,st.add(step.mul(vec2(i,j)))).level(level).xy))
      // Never by more than all of it from one vertex to the next.
      all.addAssign(most.mul(dims).mul(over(size)).length().min(float(1).div(spacing)).mul(gain()))
    }
    return all.mul(all).add(1).sqrt().min(WALLS)
  }:null
  function bankOf(own,k,m,n){
    // Along the line of sight the bank is taken as level as it is at the first
    // place, and its own relief is looked up where the line has got to.
    const at=evenly({...own,...own.still}),N=at.normal,y=at.above.x,{much,reach,tall,u,h}=curve(at,y,k,m),out=outward(at),most=tall.mul(INTO).toVar(),beyond=y.sub(most).max(0)
    const go=out.mul(h).add(at.up.mul(at.above['yzw'[n]].sub(y.clamp(0,most)).add(u.mul(u).mul(tall)))).toVar()
    // Where there is hardly any it keeps to the thing itself, or it would go on
    // filling hollows where it should not be at all.
    const hit=own.hit,first=(own.still??own).place,free=own.even?smoothstep(0,.2,much).toVar():null,place=(free?mix(first,at.place,free):at.place).add(go).toVar()
    // It faces up, the more to the side the higher it climbs, and as the ground
    // does that it lies on.
    const steep=u.mul(tall).mul(2).div(reach.add(tall.mul(N.dot(at.up).div(N.dot(out).max(.05)))).max(reach.mul(.2))),tilt=on.tilt?.(place.xz)
    const way=at.up.add(out.mul(pick(y.greaterThan(0),steep,float(1/TALUS)))).toVar()
    if(tilt)way.subAssign(vec3(tilt.x,0,tilt.y))
    // And from side to side, where the mask changes.
    if(m?.d){const g=m.d.mul(tall.mul(u).mul(u.negate().add(2)).div(m.v.max(.05))).toVar();way.subAssign(g.sub(out.mul(g.dot(out))).sub(at.up.mul(g.dot(at.up))))}
    way.assign(way.normalize())
    return {free,h:(hit?hit.sub(first).dot(N).sub(hit.sub(place).dot(way)):free?go.dot(N).add(own.sunk.mul(free)):go.dot(N)).toVar(),per:hit?float(1):way.dot(N),aside(relief){const v=go.add(way.mul(relief)).toVar();return v.sub(N.mul(v.dot(N))).toVar()},y,tall,much,beyond,place:hit??place,normal:way,
      // Where it goes under the ground a little of its steep end may show. In the
      // light that takes part in the ground's own way, or it would be a line.
      face:at.dx?mix(way.sub(out.mul(way.dot(out))),way,smoothstep(0,.04,y.negate()).max(pick(y.greaterThan(0),1,0))).sub(leads?vec3(at.above.z,0,at.above.w):vec3(0)).normalize().toVar():null}
  }

  // Go up through the layers. Afterwards every one of them knows how much
  // of it is seen (w), how far the slope is its own (t) and what bends it.
  // upto: only what lies below that layer. blur: seen from further away, a
  // number for each layer. all: also what only changes how it looks. lying: where
  // the pictures of the layers lie at this very place, as far as that is known.
  function climb(at,{upto=layers.length,blur=null,all=false,lying=new Map()}={}){
    const parts=[],seen=!!at.dx&&!blur
    // lean: how much of the way out is the evened thing's. slid: how much of the
    // way aside to its evened place.
    // below: whether one has got in below a lifted sheet: nothing of what lies on
    // that is there.
    let H=null,lostBelow=null,lean=null,slid=null,aside=null,below=null,pushed=null,water=null
    for(let i=0;i<upto;i++){
      const l=layers[i],k=knobs[i],b=blur?.(i)??null,soft=thick(l),only=l.rule==='soak'||l.rule==='tone'
      if(only&&!all)continue
      // Something thick lies on what it covers as that looks at the size of its
      // own thickness, and its masks go by that as well.
      const broad=soft?n=>worked(k.thickness,'broad',v=>Math.log2(v+.002)).add(texelsIn(n,at)).max(0):null,under=soft?climb(at,{upto:i,blur:broad,lying}):null,slope=()=>slopeAt(under.parts,broad),low=soft?at.dx?slope():once(at,k,'low',slope):null
      const now={height:under?under.height:H,slope:()=>low??slopeAt(parts,blur),hollow:()=>read(shape,0,parts[0].its,soft?broad(0):b).w}
      // What only colours a thing or wets it does nothing to its height, so it is
      // asked later, where there is any of it to see.
      const late=only&&seen
      const m=i&&!late?maskOf(l.where,k,l.rule==='bank'?gathered(at,k):at.even&&soft?onEven(at):at,now):null,bank=l.rule==='bank'?bankOf(at,k,m,banks.indexOf(i)):null
      // What is thick has its own picture on itself, and not on the thing below
      // or behind. Vertices only know about where that is.
      const on=bank?{place:bank.place,normal:bank.normal}:soft&&at.even?{place:at.hit??at.place.add(at.even.mul(at.sunk.add(k.thickness))).add(at.aside).toVar(),normal:at.even}:null
      if(on&&at.dx)Object.assign(on,{dx:at.tx,dy:at.ty})
      const its=!l.surface?null:on||!alikes[i]?places(i,on?{...at,...on}:at):lying.get(first[i])??lying.set(first[i],places(i,at)).get(first[i]),part={i,its,on}
      part.m=m;part.below=below
      if(only){if(late)part.late=()=>maskOf(l.where,k,{...alongside(at),late:true},now);parts.push(part);continue}
      // How far its mask can put it off a straight line that a vertex sees, metres.
      const hidden_=by=>{if(m?.hides)part.hides=length=>m.hides(length).dev.mul(by)}
      if(l.rule==='press'){
        const v=m?m.v:float(1),flat=k.flat&&v.abs().min(1).mul(k.flat).toVar(),most=l.only&&(parts.find(p=>layers[p.i].name===l.only).over??float(0)).mul(.85)
        const all=k.way?k.by.mul(at.normal.dot(k.way).negate()).toVar():k.by,by=(most?v.mul(all).max(most.negate()):v.mul(all)).toVar()
        if(seen&&m?.d){const bend=tangent(at,m.d).mul(flat?all.sub(H.mul(k.flat).mul(v.sign())):all);part.bend=(most?bend.mul(pick(v.mul(all).lessThan(most.negate()),0,1)):bend).toVar()}
        part.by=by;part.flat=flat;part.axis=lean&&at.even?mix(at.normal,at.even,lean):null
        H=(flat?H.mul(flat.oneMinus()):H).add(by).toVar();if(flat)lostBelow=lostBelow.mul(flat.oneMinus()).toVar()
        hidden_(flat?k.by.abs().add(k.flat.mul(H.abs())):k.by.abs())
        if(k.way){const to=k.way.mul(v.mul(k.by).negate());pushed=pushed?pushed.add(to):to}
        parts.push(part);continue
      }
      let own=its?ownHeight(i,its,b):float(0)
      const lost=seen&&its?hidden(i,at).toVar():float(0),gone=bent[i]?goes(i,its,b):null
      if(gone)own=own.add(gone.out).toVar()
      part.own=own
      if(!i){H=own;lostBelow=lost;part.w=part.t=float(1);if(gone)aside=gone.aside;parts.push(part);continue}
      const before=H
      // How much of a pixel lies above what is below: sharp where every grain
      // is seen, and as wide as what is not seen any more strays.
      const shows=(over,loud=1,least=false)=>{
        const wide=lost.mul(loud).pow2().add(lostBelow.pow2()).sqrt().mul(2.24).add(over.fwidth().min(at.foot.mul(8)).mul(.7)).add(k.grain).max(1e-5).toVar()
        return smoothstep(wide.negate(),wide,least?over.add(wide):over).toVar()
      }
      if(l.rule==='replace'){
        hidden_(k.span.mul(k.relief).add(k.raise.abs()))
        const share=m?m.v:float(1),reach=k.span.mul(k.relief).mul(.7).add(k.border),d=own.add(k.raise).sub(before).add(share.mul(2).sub(1).mul(reach)).toVar()
        const {v:t,d:dt}=rise(k.border.negate(),d,worked(k.border,'both',v=>.5/Math.max(1e-9,v)))
        part.t=t;part.w=!seen?t:m?.partly?mix(shows(d),m.cover,m.partly).toVar():shows(d)
        H=mix(before,own.add(k.raise),t).toVar();lean&&=lean.mul(t.oneMinus());slid&&=slid.mul(t.oneMinus());pushed&&=pushed.mul(t.oneMinus());aside&&=aside.mul(t.oneMinus());if(gone)aside=(aside?aside.add(gone.aside.mul(t)):gone.aside.mul(t)).toVar()
        if(seen&&m?.d)part.bend=m.d.mul(2).mul(reach).mul(dt).mul(own.add(k.raise).sub(before))
      }else{
        let to,fillet,bend=null,off=null,per=null
        if(l.rule==='coat'){
          hidden_(k.thickness)
          const T=k.thickness.mul(m?soft?m.l:m.v:1).toVar(),perThick=worked(k.thickness,'per',v=>1/Math.max(1e-6,v)),slant=m&&(soft?m.dl:m.d)
          if(seen&&slant)bend=slant.mul(k.thickness)
          if(m){off=m.s;per=m.per}
          // Which way what is below faces, the thing itself evened out.
          const facing=soft?(at.even?at.even.sub(low.sub(at.even.mul(low.dot(at.even)))):at.normal.sub(low)).toVar():null
          if(soft)part.way=facing
          if(l.up){
            const per_=perRange(k.up),level=(facing?facing.normalize():at.even??at.normal).dot(at.up),u=(at.bend&&at.slid?level.add(at.bend.dot(at.slid)):level).sub(k.up.x).mul(per_).toVar(),{l:much,dl}=lipped(u.clamp(0,1).toVar())
            if(seen||at.bend){
              // The evened shape says itself how it turns: between the corners of
              // a triangle it only seems to turn evenly.
              const on=soft&&at.even?onEven(at):at,turns=at.bend&&tangent(on,at.bend).mul(per_),way=(!seen?turns:turns?upward(on,u.sub(at.even.dot(at.up).mul(per_))).add(turns):upward(on,u)).toVar(),step=way.length().mul(at.foot).toVar()
              per=off?pick(u.lessThan(off),step,per):step
              if(seen)bend=(bend?bend.mul(much):vec3(0)).add(way.mul(T).mul(pick(u.greaterThan(0),dl,float(0))))
            }
            off=off?off.min(u):u
            T.mulAssign(much)
          }
          if(off&&per&&!seen){part.s=off;part.per=per}
          // How many metres it is to where it begins, as far as that can be told
          // from here.
          if(seen&&l.damp&&off)part.far=off.negate().max(0).mul(at.foot).div(per.max(1e-6)).toVar()
          // What falls into water melts, as far as there is enough of that.
          if(l.weather&&water)T.assign(T.sub(water.mul(3)).max(0))
          // What has fallen thinly has no dips of its own that are deeper than itself.
          const share=T.mul(l.weather?worked([k.thickness,k.relief],'dips',(v,relief)=>1/Math.max(FEW,v,relief*dipOf(surfaces[l.surface])*DIPS)):perThick).toVar()
          to=before.add(T)
          // A dusting does not hide what it lies on: flakes with gaps between
          // them, here more and there less.
          if(seen&&l.weather){
            part.few=float(1).toVar()
            If(k.thickness.lessThan(.012),()=>{
              // Little stays on what is steep, and it has to lie somewhere: how high
              // that is counts for where its flakes are.
              const here=at.hit??at.place.add(at.normal.mul(before)),heap=(wide,more)=>inBlock(askew(here.mul(1/(wide*noise.cells))).add(more),at.footLog.sub(Math.log2(wide*noise.cells))).x.toVar()
              const lies=(facing??at.normal).normalize().dot(at.up).smoothstep(.35,.85),near=smoothstep(.4*.0011,1.5*.0011,at.foot).oneMinus()
              const cover=T.mul(-1/.0015).mul(lies).mul(heap(.07,.8).sub(.5).mul(1.6).mul(smoothstep(.3*.07,.07,at.foot).oneMinus()).add(1).max(.05)).exp().oneMinus().toVar()
              const flake=heap(.0011,.3).mul(.45).add(heap(.0034,.6).mul(.35)).add(heap(.012,.1).mul(.2)).smoothstep(.3,.7)
              part.few.assign(mix(cover,cover.sub(flake).mul(5).add(.5).clamp(0,1),near))
            })
          }
          // From a few millimetres on it goes by the evened thing. What sticks out
          // of that keeps some of it on top all the same: where it ends is for its
          // mask to say, and there it is as thick as it should be.
          if(under){
            const soft=T.mul(-1/SKIN).exp().oneMinus().mul(k.smooth).toVar(),even=(at.even?under.height.add(at.sunk):under.height).sub(before).toVar()
            const over=even.mul(soft).add(T.mul(1-LEAST)).toVar(),round=T.mul(ROUNDED).max(1e-5).toVar(),q=over.div(round).mul(.5).add(.5).clamp(0,1).toVar()
            to=before.add(T.mul(LEAST)).add(over.mul(q)).add(round.mul(q).mul(q.oneMinus()))
            part.soft=soft.mul(q).toVar();part.stands=soft
            if(bend)bend=bend.mul(mix(float(LEAST),even.mul(k.smooth.sub(soft)).mul(1/SKIN).add(1),q).add(own.mul(perThick)).clamp(-2,4)).toVar()
          }
          to=to.add(own.mul(share)).toVar()
          if(bend&&!under)bend=bend.mul(own.mul(perThick).add(1).clamp(-2,3)).toVar()
          fillet=k.fillet.mul(share);part.share=share;part.tear=bend
          // Its torn edges have come up, here more and there less.
          if(k.curl&&m?.way&&!soft){
            const perCurl=worked(k.curl,'per',v=>1/Math.max(1e-9,v.y)),{v,d}=once(at,k,'curls',()=>{
              const wide=2.5*noise.cells,block=worked(k.curl,'block',v=>1/Math.max(1e-9,v.y*wide)),n=inBlock(askew(at.place.mul(block)).add(.7),at.footLog.add(worked(k.curl,'block log',v=>-Math.log2(Math.max(1e-9,v.y*wide))))).toVar()
              return {v:n.x,d:tangent(at,straight(n.yzw)).mul(block).toVar()}
            })
            // It holds at a sharp edge of the thing itself: two sides that had both
            // come up there would stand open where they meet.
            const rim=(at.edging?.x?goneOn(at,at.edges.x,at.edging.x):at.edges?.x??float(1e3)).mul(perCurl).clamp(0,1).toVar()
            const much=smoothstep(.8,1.2,goneOn(at,v,d).add(k.curl.z.mul(.6))).toVar(),x=m.away.mul(perCurl).clamp(0,1).oneMinus().toVar(),lift=k.curl.x.mul(much).mul(rim).toVar(),up=lift.mul(x).mul(x).mul(pick(T.greaterThan(1e-6),1,0)).toVar()
            to=to.add(up).toVar();part.curl={lift,up,away:m.away}
            if(seen){
              const rise=m.way.mul(lift.mul(x).mul(-2)),held=at.edging?.x&&at.edging.x.mul(pick(rim.fract().greaterThan(0),k.curl.x.mul(much).mul(x).mul(x),0))
              bend=(bend??zero).add((held?rise.add(held):rise).mul(perCurl)).toVar()
            }
            // One can look in below it, on what it has come off: where the line of
            // sight goes in past its edge, and lower than that is. That is so all
            // along the line or nowhere, so it is asked where that begins. What is
            // seen of the triangles close to the edge and well below it is the step
            // they make there, and one comes to that from outside.
            if(at.view&&at.hit){
              const high=at.hit.sub(at.place).dot(at.normal).toVar(),in_=once(at,k,'under',()=>{
                const go=m.way.dot(at.view).toVar(),edge=before.add(lift).add(k.thickness.mul(.5)).toVar(),down=at.view.dot(at.normal).abs()
                return {away:m.away,way:m.way,lift,is:lift.greaterThan(k.thickness).and(go.greaterThan(1e-3).and(high.add(down.mul(m.away).div(go.max(1e-3))).lessThan(edge)).or(m.away.abs().lessThan(at.grain.max(k.thickness.mul(.5))).and(high.lessThan(edge.sub(at.grain))))).toVar()}
              })
              part.in=in_;part.under=in_.is
              part.open=part.under.and(up.greaterThan(k.thickness.mul(.5))).and(high.lessThan(before.add(up))).toVar()
            }
          }
          // From where it begins to where all of a pixel lies on it.
          if(seen&&off)part.edge=smoothstep(0,per.mul(1.5).clamp(1e-4,1),off).toVar()
          // Nothing has fallen: nothing of its own shape is there either.
          if(l.weather)to.assign(pick(T.greaterThan(1e-5),to,before.sub(1)))
          // Where there is none of it, how far away it is stands for the depth.
          if(off)to.assign(pick(T.greaterThan(1e-6),to,before.add(off.min(0).mul(k.thickness)).sub(1e-4)))
          const none=part.open&&below?part.open.or(below):part.open??below
          if(none)to.assign(pick(none,before.sub(k.fillet.add(1e-4)),to))
        }else if(bank){
          to=bank.h.add(own.mul(bank.per)).sub(bank.beyond.mul(2)).toVar();fillet=k.fillet;part.share=float(1);part.bank=bank
        }else{
          const share=m?m.v:float(1)
          hidden_(knobs[0].span?knobs[0].span.mul(knobs[0].relief):float(.02))
          if(l.level!=null)to=mix(before.min(k.level).sub(.05),k.level.add(own),share).toVar()
          else{
            const {h,per}=levelOf(k.cover.mul(share),knobs[0],k.fillet?k.fillet.mul(2).add(.004):float(.004))
            to=h.add(own).toVar()
            if(seen&&m?.d)bend=m.d.mul(per.mul(k.cover))
          }
          fillet=l.rule==='pool'?float(0):k.fillet;part.share=float(1)
        }
        const fixed=fillet===k.fillet,span=fixed?worked(fillet,'span',v=>Math.max(1e-5,v)):fillet.max(1e-5).toVar(),perSpan=fixed?worked(fillet,'per span',v=>1/Math.max(1e-5,v)):float(1).div(span).toVar()
        // Near its border it is loose: grains lie about, and gaps between them.
        part.loose=float(1)
        if(its&&l.scatter>0){
          const far=v=>Math.max(1e-5,v)*5+.002,reach=span.mul(5).add(.002),perReach=fixed?worked(fillet,'per reach',v=>1/far(v)):float(1).div(reach),level=(fixed?worked(fillet,'reach',v=>Math.log2(far(v))):reach.log2()).add(texelsIn(i,at)).max(0),near=to.sub(before).abs().mul(perReach).oneMinus().clamp(0,1).mul(k.scatter).toVar()
          part.loose=near.add(1).toVar()
          If(near.greaterThan(0),()=>{to.addAssign(own.sub(ownHeight(i,its,level)).mul(near).mul(part.share))})
        }
        const t=to.sub(before).mul(perSpan).mul(.5).add(.5).clamp(0,1).toVar()
        H=mix(before,to,t).add(span.mul(t).mul(t.oneMinus())).toVar()
        part.t=t;part.over=H.sub(before).max(0).toVar();part.gap=before.sub(to)
        if(l.rule==='pool')water=water?water.add(part.over).toVar():part.over
        if(seen&&bank&&l.damp)part.far=part.gap.max(0).mul(TALUS).toVar()
        // How much of it stands on the evened shape and not on the thing.
        const towards=(v,to,much)=>(v?mix(v,to,much):to.mul(much)).toVar()
        if(bank){if(at.even){lean=towards(lean,float(1),t);slid=towards(slid,bank.free,t)}if(!at.dx)aside=towards(aside,bank.aside(own),t)}
        else if(l.rule!=='coat'){lean&&=lean.mul(t.oneMinus());slid&&=slid.mul(t.oneMinus());aside&&=aside.mul(t.oneMinus())}
        else if(part.soft&&at.even){lean=towards(lean,float(1),part.stands.mul(t));slid=towards(slid,part.soft.div(part.stands.max(1e-6)),part.stands.mul(t))}
        // Something thin that covers only a share of the pixel is there as thick as ever.
        const thin=seen&&l.rule==='coat'&&m?.partly&&!thick(l),more=thin&&k.thickness.mul(mix(m.v,float(1),m.partly).sub(m.v))
        part.w=!seen?t:l.rule==='pool'?smoothstep(0,.0004,part.over).toVar():shows(more?to.sub(before).add(span.mul(.35)).add(more):to.sub(before).add(span.mul(.35)),part.loose,!!part.edge&&!thick(l))
        // The side of something thick is all of it, however near its border. What is
        // thin and torn off ends in a line.
        if(seen&&l.rule==='coat'&&m?.torn&&!soft){
          const line=smoothstep(at.foot.mul(-.6),at.foot.mul(.6),m.away).mul(pick(m.v.greaterThan(0),1,0))
          part.w=(m.vague?mix(line,m.cover,m.vague):line).toVar()
        }
        else if(thin)part.w=part.w.mul(l.up&&part.edge?part.edge.min(m.cover):m.cover).toVar()
        else if(part.edge)part.w=part.w.mul(thick(l)?part.edge.max(smoothstep(1,2.5,part.over.div(at.grain??at.foot))):part.edge).toVar()
        if(part.few)part.w=part.w.mul(part.few).toVar()
        if(part.open||below)part.w=pick((part.open&&below?part.open.or(below):part.open??below),0,part.w).toVar()
        if(part.open)below=below?below.or(part.open).toVar():part.open
        part.bend=bend
      }
      if(seen)lostBelow=mix(lostBelow,lost,part.t).toVar()
      parts.push(part)
    }
    if(at.aside&&slid)aside=(aside?aside.add(at.aside.mul(slid)):at.aside.mul(slid)).toVar()
    return {height:H,parts,lean,aside,pushed}
  }
  // The slope of everything a climb went over. What its masks do does not
  // count: the borders of what lies below are narrower than what is thick, and
  // that would tear at each of them.
  function slopeAt(parts,blur){
    let G=vec3(0)
    for(const p of parts){
      if(p.flat)G=G.mul(p.flat.oneMinus())
      if(!p.its)continue
      const own=read(shape,p.i,p.its,blur?.(p.i)??null,lean).xyz.mul(knobs[p.i].relief)
      G=p.i?mix(G,own,p.t):own
    }
    return G.toVar()
  }

  // How high the surface is. at: {place,normal,uv,right,down,perUV,paint,
  // up,spacing}; where a thick coat asks for it also even, sunk and aside:
  // which way the thing would face were it evened out, and how far that lies
  // above it and beside; bend and bent: how that way turns towards up along it,
  // and how much it turns at most, for each metre;
  // where a mask asks for it edges: metres to the next sharp edge that sticks
  // out, and to one that points in. To be called inside a Fn. Pixels are told
  // how far above the ground they are, vertices find out (aboveAt).
  //
  // Returns the height, what aboveAt said, how much of it rises from the evened
  // thing and not from the thing itself, how far it lies aside of that, if it does (where all of
  // a sheet is pushed one way that is in there and not in the height: at its rims
  // two sides meet, and both have to go the same way), and, for
  // two points that far apart, by how much the surface between them can be off a
  // straight line. Of a layer that hardly shows there, nothing counts.
  function heightAt(given){
    const at=sized({...given,facts:new Map()},given.spacing)
    if(above)at.above=aboveAt(at)
    const {height:all,parts,lean,aside:beside,pushed}=climb(at),aside=pushed?(beside?beside.add(pushed):pushed).toVar():beside,H=pushed?all.sub(pushed.dot(at.normal)).toVar():all
    return {height:H,above:at.above,lean,aside,all,uneven(length){
      const most=float(0).toVar(),left=float(1).toVar(),lengthLog=length.log2().toVar()
      // The evened shape is round where the thing itself is flat.
      if(lean&&at.bent)most.assign(length.mul(length).mul(at.bent).mul(.125).mul(lean))
      // The bend of what leans against a thing, and the edge of a coat.
      for(const p of parts){
        const k=knobs[p.i]
        if(p.hides)most.assign(most.max(p.hides(length)))
        if(p.bank){
          // Its bend, where the thing comes out of it, and where it goes into the
          // ground. A length is as long as it is on the bank (drawn).
          const {y,tall,much}=p.bank,r=length.div(k.reach.add(k.tall.mul(.5))).min(1).toVar(),near=r.mul(tall).toVar()
          const kink=pick(p.gap.abs().lessThan(length),length.mul(.25),pick(y.abs().lessThan(near),length.mul(.12),0))
          // Round a corner it goes the further out the longer it is.
          const round=at.bent?length.mul(length).mul(at.bent).mul(at.bent.mul(k.reach).add(1)).mul(.125):float(0)
          // Where the light on it goes by what is below it there have to be corners to
          // tell that; and what it runs out onto may be level as the top of something.
          const lump=leads?at.above.zw.length().div(fineOf(k,at.spacing)).min(length.reciprocal().mul(2)).add(float(.1).div(blurOf(k,at.spacing))).mul(length).mul(length).mul(.25):float(0)
          most.assign(most.max(pick(y.greaterThan(near.negate()).and(y.lessThan(tall.mul(INTO).add(near))),kink.max(r.mul(r).mul(tall).mul(.25)).max(round).max(lump),0).mul(much.mul(10).min(1))))
        }
        // Its edge is as round as `lip`: half as high as that where it begins in
        // the middle of the length, and else what an arc is above its chord.
        if(p.curl){
          // A lifted edge is a step, and behind it an arc.
          const {lift,up,away}=p.curl,r=length.mul(worked(k.curl,'per',v=>1/Math.max(1e-9,v.y))).min(1)
          most.assign(most.max(pick(away.abs().lessThan(length.mul(.75)),k.thickness.add(lift).mul(.5),pick(away.greaterThan(0).and(up.greaterThan(0)),lift.mul(r).mul(r).mul(.25),0))))
        }else if(p.per){
          const half=p.per.mul(length.div(at.spacing)).mul(.6).toVar(),up=s=>lip(s.clamp(0,1)),off=pick(p.s.abs().lessThan(half),up(half).mul(.5),up(p.s).sub(up(p.s.sub(half)).add(up(p.s.add(half))).mul(.5)))
          most.assign(most.max(off.mul(k.thickness)))
        }
      }
      for(const p of parts.slice().reverse()){
        if(!p.t)continue
        const k=knobs[p.i],share=p.t.mul(left).smoothstep(.02,.3).toVar()
        left.mulAssign((layers[p.i].rule==='coat'?p.t.mul(p.soft??0):p.t).oneMinus())
        if(!p.its||bare[p.i])continue
        const level=lengthLog.add(texelsIn(p.i,at)).add(Math.log2(far/wide)).max(0),look=q=>uneven.sample(q.st).depth(index[p.i]).level(level).r
        If(share.greaterThan(0),()=>{
          const u=p.its.length===1?look(p.its[0]):p.its.reduce((s,q)=>s.add(q.weight.greaterThan(.002).select(look(q),0).mul(q.weight)),float(0))
          most.assign(most.max(u.mul(k.relief).mul(share)))
        })
      }
      return most
    }}
  }

  // Steep relief has no picture of its own: the scan was taken from above,
  // and stretched over a side it looks like fur. So a side takes its colour
  // from above only in broad strokes, and the grain from the same picture laid
  // against it, along the surface and up its height.
  // pressed: how that rises which has been pressed into it, and by how much it is.
  const STROKE=.014 // metres
  // per_: one over the metres of one repeat.
  function sides(at,i,{size,per_,relief,pressed},its,high,c,r,g,bump){
    const N=at.normal,own=pressed?high.add(pressed.by).toVar():high
    If((pressed?g.add(pressed.rise):g).length().greaterThan(.4),()=>{
      // How steep it is a few texels around.
      const G=vec3(0).toVar(),all=float(0).toVar()
      for(const q of its)if(q.first)If(q.whole.greaterThan(.15),()=>{G.addAssign(lean(shape.sample(q.st).depth(index[i]).level(q.lod.max(0).add(2)),q).xyz.mul(q.whole));all.addAssign(q.whole)})
      const per=float(1).div(all.max(1e-3)).toVar()
      G.mulAssign(per.mul(relief));if(pressed)G.addAssign(pressed.rise)
      const steep=G.length().toVar(),on=smoothstep(.5,1.2,steep).toVar()
      If(on.greaterThan(.01),()=>{
        const long=steep.mul(steep).add(1).sqrt().toVar(),dx=G.dot(at.dx).toVar(),dy=G.dot(at.dy).toVar(),grain=per_.x.mul(.018*wide).log2().toVar()
        const soft=vec4(0).toVar(),slope=vec3(0).toVar(),rough=float(0).toVar(),tone=vec3(0).toVar(),turn=vec3(0).toVar()
        for(const q of its)if(q.first)If(q.whole.greaterThan(.15),()=>{
          // As far along the side as up it, or the strokes would be hairs: up
          // the side a little of the picture goes a long way.
          const w=q.whole,up=vec2(G.dot(q.right),G.dot(q.down)).toVar(),go=up.mul(up.dot(up).max(1e-8).inverseSqrt()).toVar(),by=vec2(go.y.negate(),go.x).toVar()
          const far=v=>q.gx.mul(size).dot(v).abs().max(q.gy.mul(size).dot(v).abs()),X=by.mul(far(by).max(STROKE)).mul(per_).toVar(),Y=go.mul(far(go).max(float(STROKE).div(long))).mul(per_).toVar(),s=shape.sample(q.st).depth(index[i]).grad(X,Y).toVar()
          soft.addAssign(colour.sample(q.st).depth(index[i]).grad(X,Y).mul(w));slope.addAssign(lean(s,q).xyz.mul(w));rough.addAssign(s.z.mul(w))
          const a=G.dot(q.down).pow2().toVar(),b=G.dot(q.right).pow2().toVar(),both=a.add(b).max(1e-6).toVar(),rest=w.toVar()
          // Two views from the side: along the picture's right, along its down.
          for(const [share,st,gx,gy,R,D] of [
            [a,vec2(q.st.x,own.mul(per_.y)),vec2(q.gx.x,dx.mul(per_.y)),vec2(q.gy.x,dy.mul(per_.y)),q.right,N],
            [b,vec2(own.mul(per_.x),q.st.y),vec2(dx.mul(per_.x),q.gx.y),vec2(dy.mul(per_.x),q.gy.y),N,q.down]]){
            const part=share.div(both).sub(.12).mul(1/.76).clamp(0,1).mul(w).toVar()
            If(part.greaterThan(.01),()=>{
              const X=gx.toVar(),Y=gy.toVar(),p=st.toVar(),broad=X.dot(X).max(Y.dot(Y)).max(1e-14).log2().mul(.5).add(Math.log2(wide)+2).max(grain).toVar()
              const see=(map,l)=>{const t=map.sample(p).depth(index[i]);return l?t.level(l):t.grad(X,Y)}
              tone.addAssign(see(colour).rgb.div(see(colour,broad).rgb.max(.01)).clamp(.35,2.6).mul(part));rest.subAssign(part)
              const e=flatSlope(see(shape)).sub(flatSlope(see(shape,broad))).mul(part).toVar()
              turn.addAssign(R.mul(e.x).add(D.mul(e.y)))
            })
          }
          tone.addAssign(rest)
        })
        c.assign(mix(c,vec4(soft.rgb.mul(tone).mul(per).mul(per),soft.a.mul(per)),on));g.assign(mix(g,slope.mul(per).mul(relief),on));r.assign(mix(r,rough.mul(per),on))
        bump.assign(turn.mul(per).mul(relief.min(1)).mul(on).mul(.8))
      })
    })
  }
  // What is finer than its pictures, for looking from close, from every side it
  // is seen from. e: how it rises, r: how rough that leaves it from further away.
  function closer(at,p,l,k,c,e,r,now){
    l.detail.forEach((d,n)=>{
      const name=nameOf(n),much=d.where?maskOf(d.where,k,at,now,name+'.where.').v:null
      if(d.grain)grains(at,p,d,k,name,much,c,e,r);else finer(at,p,l,d,k,name,much,c,e)
    })
  }
  // Each kind in several sizes at once, and each size as far as it can be seen.
  // From further away it is as light or dark all over as all of it together.
  const SIZES={soft:[[1,1,0],[2.63,.42,.37],[6.7,.17,.71]],grains:[[1,1,0],[2.63,.5,.37]],pits:[[1,1,0],[1.9,.7,.37]]}
  function grains(at,p,d,k,name,much,c,e,r){
    const {place,normal}=p.on??at,grain=k[name+'Grain'],kind=stampVolume(d.kind),q=askew(place.mul(worked(grain,'block'+kind.cells,v=>1/Math.max(1e-9,v*kind.cells)))).toVar(),per=at.foot.mul(over(grain)).toVar(),level=at.footLog.add(worked(grain,'block log'+kind.cells,v=>-Math.log2(Math.max(1e-9,v*kind.cells)))).toVar(),rises=vec3(0).toVar(),v=float(0).toVar(),lost=float(0).toVar(),high=worked([k[name+'Relief'],grain],'steep',(v,size)=>v/Math.max(1e-9,size*kind.cells))
    let far=null
    for(const [f,w,o] of SIZES[d.kind]){
      const near=smoothstep(.2,.6,per.mul(f)).oneMinus(),seen=(much?near.mul(much):near).toVar()
      far??=(much?much.sub(seen):seen.oneMinus()).toVar()
      lost.addAssign((much?much.mul(much):float(1)).sub(seen.mul(seen)).mul(w*w*f*f))
      If(seen.greaterThan(.002),()=>{const n=inBlock(q.mul(f).add(o),level.add(Math.log2(f)),kind).toVar();rises.addAssign(n.yzw.mul(seen.mul(w*f)));v.addAssign(n.x.sub(.5).mul(seen.mul(2*w)))})
    }
    rises.assign(straight(rises))
    e.addAssign(rises.sub(normal.mul(rises.dot(normal))).mul(high))
    // What is too fine to be seen scatters light all the same.
    r.assign(r.mul(r).mul(r.mul(r)).add(lost.mul(high).mul(high).mul(kind.steep)).min(1).sqrt().sqrt())
    c.rgb.mulAssign(mix(vec3(1),pick(v.lessThan(0),k[name+'Dark'],k[name+'Light']),v.abs()).add(k[name+'Light'].sub(1).mul(kind.light).add(k[name+'Dark'].sub(1).mul(kind.dark)).mul(far)).max(0))
  }
  function finer(at,p,l,d,k,name,much,c,e){
    const i=int(surfaces[d.surface].index),mean=surfaces[d.surface].colour,tone=float(1).toVar()
    const add=(q,scale,share)=>{
      const gx=q.gx.mul(scale).toVar(),gy=q.gy.mul(scale).toVar(),fine=gx.dot(gx).max(gy.dot(gy)).mul(wide*wide/1024).oneMinus().clamp(0,1).mul(much?k[name+'Strength'].mul(much):k[name+'Strength']).mul(share).toVar(),loud=d.colour
      If(fine.greaterThan(.01),()=>{
        const st=q.st.mul(scale).toVar(),s=shape.sample(st).depth(i).grad(gx,gy).toVar()
        e.addAssign(lean(s,q).xyz.mul(fine))
        if(loud)tone.addAssign(colour.sample(st).depth(i).grad(gx,gy).rgb.dot(vec3(1/3)).div(Math.max(.02,(mean[0]+mean[1]+mean[2])/3)).sub(1).mul(fine.mul(loud)))
      })
    }
    // How large a picture of the mesh's own is changes from place to place. A
    // size that went with that would draw this one out into hairs, so it goes
    // in steps of two, and from one to the next within a short way.
    const step=l.size==='uv'?at.perUV.div(k[name+'Size']).max(1e-3).log2().toVar():null,low=step&&step.floor().exp2().toVar(),t=step&&smoothstep(.4,.6,step.fract()).toVar()
    for(const q of p.its)if(q.first){
      const all=()=>{if(step){add(q,low,q.whole.mul(t.oneMinus()));add(q,low.mul(2),q.whole.mul(t))}else add(q,worked([k.size,k[name+'Size']],'finer',(all,size)=>[all.x/Math.max(1e-9,size),all.y/Math.max(1e-9,size)]),q.whole)}
      if(q.weight)If(q.whole.greaterThan(.02),all);else all()
    }
    c.rgb.mulAssign(tone.max(0))
  }

  // Triangles are a little off everywhere, and most where the relief is
  // steep. What is missing is looked for along the line of sight: where does it
  // meet the layers themselves? So borders and pictures lie where they belong
  // to the pixel, however large the triangles are.
  // guess: only once, by how far off it is at the triangle.
  function trace(at,{view,lift,reach,grain,guess}){
    const {normal,place,uv,area}=at,still={place,above:at.above,...uv?{uv}:{}},flat={...at,dx:null,dy:null,spacing:area,still},tall=grain.mul(.4).toVar()
    const s=float(0).toVar(),f=float(0).toVar(),first=float(0).toVar(),from=float(0).toVar(),down=float(0).toVar(),along=vec3(0).toVar()
    // a: the other end, b: the one before. most: how far to go at most. On a
    // steep side the triangle is off by much and the pixel sees little of the
    // ground, so how far it is off says that too.
    const a=float(0).toVar(),fa=float(0).toVar(),b=float(0).toVar(),fb=float(0).toVar(),most=float(0).toVar(),within=v=>v.clamp(most.negate(),most)
    // A thick layer rises from the evened shape.
    const {height:start,lean,parts}=climb({...flat,view,hit:place.add(lift).toVar()}),under=parts.map(p=>p.under).filter(Boolean),axis=lean?mix(normal,at.even,lean).normalize().toVar():normal
    from.assign(lift.dot(axis));down.assign(view.dot(axis));along.assign(view.sub(axis.mul(down)));f.assign(start.sub(from))
    If(f.abs().greaterThan(tall),()=>{
      first.assign(f.abs());fa.assign(f);fb.assign(f);most.assign(reach.max(grain.mul(12)).max(f.abs().mul(1.5)))
      // In below a lifted sheet it goes all the way to the ground.
      if(under.length)most.assign(pick(under.reduce((a,b)=>a.or(b)),most.max(f.abs().div(down.abs().max(.1)).mul(1.2)),most))
      s.assign(within(f.negate().div(down.abs().add(along.length()).max(.2))))
      if(!guess)Loop(6,({i})=>{
        const slid=along.mul(s).toVar(),its={...flat,view,slid,place:place.add(slid).toVar(),hit:place.add(lift).add(view.mul(s)).toVar()}
        if(at.above)its.above=at.above.add(vec4(slid.y,0,0,0)).toVar()
        if(uv)its.uv=uv.add(vec2(slid.dot(at.right),slid.dot(at.down)).div(at.perUV)).toVar()
        f.assign(climb(its).height.sub(from).sub(down.mul(s)))
        // Keep the two that have the crossing between them. An end that stays
        // counts for half, or the other would only creep towards it.
        If(f.mul(fb).lessThan(0).or(f.mul(fa).greaterThan(0)),()=>{a.assign(b);fa.assign(fb)}).Else(()=>{fa.mulAssign(.5)})
        If(f.abs().lessThan(tall).or(i.equal(5)).or(i.equal(2).and(f.mul(fa).greaterThan(0))),()=>{Break()})
        b.assign(s);fb.assign(f)
        const d=fa.sub(f).toVar();s.assign(within(s.sub(f.mul(a.sub(s)).div(pick(d.abs().lessThan(1e-7),float(1e-7),d)))))
      })
      // Between the two is a wall: it belongs to what stands behind it. And if it
      // was met nowhere as far as one may go, it only goes as much of the way as
      // that has brought it nearer. Along a side seen at a flat angle that is none,
      // and pixels that went would stand among others that did not.
      if(!guess)If(f.abs().greaterThan(tall),()=>{
        If(f.mul(fa).lessThan(0),()=>{s.assign(pick(f.lessThan(0),a,s))}).Else(()=>{s.mulAssign(f.abs().div(first).oneMinus().clamp(0,1))})
      })
    })
    return {slide:along.mul(s).toVar(),hit:place.add(lift).add(view.mul(s)).toVar(),still,on:s}
  }

  // All there is to see at a pixel. at: the same without `spacing`, and how
  // place and uv change from pixel to pixel (dx, dy, ux, uy), and the surface
  // itself (tx, ty). lift: from the place to the triangle. view: the way the eye
  // looks there, reach: how far off that can be, grain: how large the pixel is on
  // the triangle; without these two the triangle is taken to be right. on: how much
  // further than the triangle it is, that way.
  const soaked=c=>c.mul(mix(vec3(.42),vec3(.72),c.clamp(0,1)))
  function surfaceAt({view,reach,grain,guess=false,...given}){
    let further=float(0)
    const at=sized({...given,grain,facts:new Map()},given.dx.dot(given.dx).max(given.dy.dot(given.dy)).max(1e-14).sqrt().toVar(),given.dx.cross(given.dy).length().max(1e-14).sqrt().toVar())
    // How far an edge is and what is painted there go on along the surface as
    // they do on the triangle.
    if(at.edgesBy)at.edging=Object.fromEntries(['x','y'].filter((c,n)=>wheres.includes(n?'"crease"':'"edge"')||!n&&layers.some(l=>l.curl)).map(c=>[c,rising(at,at.edgesBy.map(v=>v[c]),1)]))
    if(at.paintBy)at.paints=Object.fromEntries([...new Set([...wheres.matchAll(/"kind":"paint","channel":(\d)|"channel":(\d)[^{}]*"kind":"paint"/g)].map(m=>'xyzw'[m[1]??m[2]]))].map(c=>[c,rising(at,at.paintBy.map(v=>v[c]),1e3)]))
    if(reach){
      const {slide,hit,still,on}=trace(at,{view,lift:at.lift,reach,grain,guess});further=on
      Object.assign(at,{view,hit,still,slid:slide,here:true,place:at.place.add(slide).toVar()});if(at.above)at.above=at.above.add(vec4(slide.y,0,0,0)).toVar()
      if(at.uv)at.uv=at.uv.add(vec2(slide.dot(at.right),slide.dot(at.down)).div(at.perUV)).toVar()
    }else if(at.lift)at.hit=at.place.add(at.lift).toVar()
    const {height:H,parts,lean:most}=climb(at,{all:true})
    // How far the flat triangle of the thing is turned away from the way it is
    // said to face there: light at a flat angle would show where triangles meet.
    const flatly=(a,b,n)=>{const g=a.cross(b).toVar();return g.mul(g.dot(n).sign().mul(g.dot(g).max(1e-28).inverseSqrt()))},plane=flatly(at.dx,at.dy,at.normal).toVar()
    const turned=(most&&at.ex?mix(plane,flatly(at.ex,at.ey,at.even),most).sub(mix(at.normal,at.even,most).normalize()):plane.sub(at.normal)).length().toVar()
    // What has gathered at its foot is a shape of its own, whose triangles are long
    // and thin: beside one that is turned one way lies one turned the other.
    if(at.tx)for(const {bank,t} of parts)if(bank)turned.assign(mix(turned,flatly(at.tx,at.ty,bank.face).sub(bank.face).length().mul(2),t))
    // How much of a layer is left once those above have had their part.
    let shows=float(1),bends=float(1)
    for(let i=parts.length-1;i>=0;i--){
      const p=parts[i]
      if(p.late)p.need=shows.greaterThan(.004)
      if(!p.w)continue
      p.need=p.w.mul(shows).max(p.t.mul(bends)).greaterThan(.004).toVar()
      // One looks through water, onto what lies in it.
      const hides=layers[i].rule==='pool'?p.w.mul(p.over.mul(worked(knobs[i].clear,'dark',v=>-1.24/Math.max(.001,v))).exp().mul(.72).oneMinus()):p.w
      if(i){shows=shows.mul(hides.oneMinus()).toVar();bends=bends.mul(layers[i].rule==='coat'?p.t.mul(p.soft??0).oneMinus():p.t.oneMinus()).toVar()}
    }
    // F: which way it faces, not one long yet. B: what bends that afterwards.
    // E: how what is finer than any picture rises, and how high it is: that goes
    // on last, for something thin fills it and leaves the rest.
    const fine=layers.some(l=>l.detail),E=fine&&vec4(0).toVar()
    const C=vec4(0,0,0,1).toVar(),F=at.normal.toVar(),B=vec3(0).toVar(),R=float(1).toVar(),hollow=float(.5).toVar(),wet=float(0).toVar(),glint=vec2(0,.001).toVar()
    const X=Object.fromEntries(extras.map(c=>[c,plain(c).toVar()]))
    // Colour, slope, roughness and hollows as the pictures of a layer have them.
    // Slope and roughness come in one go: roughness is read once more only where
    // several places have to be weighed.
    const pictured=(p,c,g,r,deepness)=>{
      c.assign(read(colour,p.i,p.its))
      if(bare[p.i])r.assign(knobs[p.i].roughness)
      else if(p.its.length===1){
        const s=look(shape,p.i,p.its[0]).toVar(),e=lean(s,p.its[0])
        g.assign(e.xyz);r.assign(s.z);deepness.assign(s.w)
      }else{
        const G4=vec4(0).toVar(),R2=float(0).toVar()
        for(const q of p.its)If(q.weight.greaterThan(.002),()=>{const s=look(shape,p.i,q).toVar();G4.addAssign(lean(s,q).mul(q.weight));R2.addAssign(s.z.mul(q.weight))})
        g.assign(G4.xyz);r.assign(R2);deepness.assign(G4.w)
      }
    }
    // Where layers lie the same way that is done once, if any of them is seen.
    const read1=new Map(),once1=p=>{
      const mates=parts.filter(q=>q.its&&q.its===p.its)
      if(mates.length<2)return null
      if(!read1.has(p.its)){
        const v=[vec4(0,0,0,1).toVar(),vec3(0).toVar(),float(1).toVar(),float(.5).toVar()];read1.set(p.its,v)
        If(mates.map(q=>q.need).reduce((a,b)=>a.or(b)),()=>pictured(p,...v))
      }
      return read1.get(p.its)
    }
    // How much of a pixel shows a layer, as far as it has got.
    const flatter=p=>p.flatter??=float(1).div(p.bend.dot(p.bend).add(1)).toVar()
    const seenOf=(name,upto)=>parts.slice(0,upto).reduce((v,p)=>layers[p.i].name===name?p.w??float(1):v&&p.w?v.mul(p.w.oneMinus()):v,null)
    for(const p of parts){
      const l=layers[p.i],k=knobs[p.i]
      if(l.rule==='soak'||l.rule==='tone'){
        const w=float(0).toVar(),on=l.only&&seenOf(l.only,p.i).toVar()
        If(on?p.need.and(on.greaterThan(.002)):p.need,()=>{const m=p.late();w.assign(m?m.v.mul(k.amount):k.amount);if(on)w.mulAssign(on)})
        if(p.below)w.assign(pick(p.below,0,w))
        if(l.rule==='soak'){wet.assign(wet.max(w));continue}
        if(l.colour){
          const to=k.colour.mul(k.tint).toVar()
          const each=worked([k.colour,k.tint],'each',(a,b)=>{const c=a.toArray().map((v,j)=>v*b.toArray()[j]),mean=(c[0]+c[1]+c[2])/3;return c.map(v=>Math.min(4,Math.max(.25,mean/Math.max(1e-3,v))))})
          C.rgb.assign(mix(C.rgb,to,each.mul(w.oneMinus().max(1e-4).log()).exp().oneMinus()))
        }else C.rgb.assign(mix(C.rgb,C.rgb.mul(k.tint),w))
        R.addAssign(k.rough.mul(w))
        continue
      }
      if(l.rule==='press'){
        if(p.flat){F.assign(mix(F,p.axis??at.normal,p.flat));B.mulAssign(p.flat.oneMinus());if(E)E.mulAssign(p.flat.mul(.6).oneMinus())}
        if(p.bend)F.subAssign(p.bend)
        continue
      }
      if(l.rule==='pool'){
        // Light goes down through it and up again, and loses its red first.
        const through=vec3(1.7,.62,.75).mul(p.over.mul(worked(k.clear,'through',v=>-2/Math.max(.001,v)))).exp(),damp=smoothstep(0,k.damp.max(1e-4),p.gap).oneMinus()
        wet.assign(wet.max(damp).mul(p.w.oneMinus()))
        // What lies under water is as dark as what is wet.
        C.assign(vec4(mix(C.rgb,mix(k.colour,soaked(C.rgb),through),p.w),mix(C.a,float(1),p.w)))
        // Where something stands out of it, it climbs that a little way. Such a rim
        // mirrors another part of the sky. How far the shore is, how high it stands
        // here and how steep the ground is say; from further off than one can see it,
        // it is as faint as it is narrow.
        const down=F.sub(at.normal.mul(F.dot(at.normal))).toVar(),steep=down.length().max(.05).toVar(),perSteep=float(1).div(steep).toVar(),climbs=p.over.mul(perSteep).mul(-1/CLIMBS).exp().mul(at.perFoot.mul(CLIMBS).min(1)).mul(steep.min(.9))
        F.assign(mix(F,at.normal.add(down.mul(perSteep.mul(climbs))),p.t));if(E)E.mulAssign(p.t.oneMinus());B.mulAssign(p.w.oneMinus());R.assign(mix(R,float(.04),p.w));glint.x.mulAssign(p.w.oneMinus())
        for(const c of extras)X[c].assign(mix(X[c],['metal','opacity','specular','thickness'].includes(c)?float(c==='metal'?0:1):CHANNELS[c].size===3?vec3(0):float(0),p.w))
        continue
      }
      const c=vec4(0,0,0,1).toVar(),g=vec3(0).toVar(),b=vec3(0).toVar(),e=l.detail&&vec3(0).toVar(),r=float(1).toVar(),deepness=float(.5).toVar(),surface=surfaces[l.surface]
      const x=Object.fromEntries(extras.map(e=>[e,(k[knobOf(e)]&&e!=='brushed'&&surface.has[e]!=='map'?CHANNELS[e].size===3?vec3(k[e]):float(k[knobOf(e)]):plain(e)).toVar()]))
      const known=once1(p),sample=()=>{
        if(known)[c,g,r,deepness].forEach((v,n)=>v.assign(known[n]));else pictured(p,c,g,r,deepness)
        g.mulAssign(k.relief)
        const on=parts.slice(p.i+1).filter(q=>q.by&&Math.abs(layers[q.i].by)>=.004).map(q=>[q.by,q.bend??zero])
        if(l.rule==='coat'&&l.thickness>=.004&&p.bend)on.push([p.over,p.bend.mul(p.t)])
        const pressed=on.length?{by:sum(on.map(q=>q[0])),rise:sum(on.map(q=>q[1]))}:null
        if(!bare[p.i]&&(l.sides===true||l.sides==='auto'&&(pressed||surface.walls*Math.max(1,l.relief)>.003)))sides(p.on?{...at,...p.on}:at,p.i,{...l.size==='uv'?{size:vec2(at.perUV),per_:vec2(float(1).div(at.perUV)).toVar()}:{size:k.size,per_:over(k.size)},relief:k.relief,pressed},p.its,p.own,c,r,g,b)
        // What is found out here nobody else is told: they may not have been here.
        if(l.detail)closer(alongside(at),p,l,k,c,e,r,{height:H,slope:()=>zero,hollow:()=>deepness})
        if(k.plain)c.rgb.assign(mix(c.rgb,vec3(...surface.colour),k.plain))
        c.rgb.mulAssign(k.tint)
        if(l.vary){
          const q=askew(at.place.mul(worked(k.varySize,'block',v=>1/Math.max(1e-9,v*noise.cells)))).toVar(),foot=at.footLog.add(worked(k.varySize,'block log',v=>-Math.log2(Math.max(1e-9,v*noise.cells)))).toVar(),n=inBlock(q.add(.5),foot).x.toVar(),m=inBlock(q.mul(4.3).add(.2),foot.add(Math.log2(4.3))).x.toVar(),v=n.mul(.65).add(m.mul(.35)).sub(.5).mul(2).toVar()
          c.rgb.mulAssign(v.mul(k.varyColour).add(1));r.addAssign(v.mul(k.varyRough))
          if(k.varyTint)c.rgb.mulAssign(mix(vec3(1),k.varyTint,smoothstep(.45,.95,m.mul(.4).add(n.oneMinus().mul(.6)))))
        }
        r.addAssign(k.rough)
        if(bent[p.i])b.assign(at.normal.sub(swungAt(at,p.i,p.its)))
        // The other maps this surface has, a texture at a time.
        const mine=extras.filter(e=>surface.has[e]==='map')
        for(const t of new Set(mine.map(e=>set.slots[e].texture))){
          const v=read(more[t],p.i,p.its).toVar()
          for(const e of mine)if(set.slots[e].texture===t){
            const {from,size}=set.slots[e],n=v['xyzw'.slice(from,from+size)]
            if(e==='brushed'){const d=n.xy.mul(2).sub(1),q=p.its[0];x.brushed.assign(q.right.mul(d.x).sub(q.down.mul(d.y)).mul(n.z))}
            else x[e].assign(k[knobOf(e)]?n.mul(k[knobOf(e)]):n)
          }
        }
        if(k.strength&&x.glow)x.glow.mulAssign(k.strength)
        if(k.brushed)x.brushed.assign(sum(p.its.map(q=>q.right.mul(k.brushed.x).sub(q.down.mul(k.brushed.y)).mul(k.brushed.z).mul(q.weight??float(1)))))
      }
      if(parts.length>1)If(p.need,sample);else sample()
      if(!p.i){
        C.assign(c);F.assign(at.normal.sub(tangent(at,g)));if(e)E.assign(vec4(tangent(at,e),highest(l,k)));B.assign(b);R.assign(r);hollow.assign(deepness);if(l.glint)glint.assign(vec2(k.glint,k.glintSize))
        for(const e of extras)X[e].assign(x[e])
        continue
      }
      if(l.stain){
        // What lies in the ground takes on some of its colour near it, most
        // where it is low.
        const near=smoothstep(0,k.reach,p.gap).oneMinus().mul(k.stain).mul(smoothstep(.2,.65,hollow).mul(.6).add(.4)).toVar()
        C.rgb.assign(mix(C.rgb,C.rgb.mul(.35).add(c.rgb.mul(.65)),near));R.assign(mix(R,r,near.mul(.7)))
      }
      if(p.share)g.mulAssign(p.share.mul(p.loose))
      const raised=p.way&&at.even
      if(E){
        const mine=e?vec4(raised?e.sub(at.even.mul(e.dot(at.even))):p.bank?e:tangent(at,e),highest(l,k)):vec4(0)
        if(l.rule==='coat'){
          // On its steep rim its own is seen drawn out: less of it counts.
          E.mulAssign(p.t.mul(p.over.mul(-2).div(E.w.max(1e-6)).exp().oneMinus()).oneMinus())
          E.assign(vec4(E.xyz.add(mine.xyz.mul(p.bend?p.t.mul(flatter(p)):p.t)),E.w.max(mine.w.mul(p.t))))
        }else E.assign(mix(E,mine,p.t))
      }
      if(l.rule==='coat'){
        if(p.way)F.assign(mix(F,p.way,p.t.mul(p.soft)))
        // On its steep rim its own relief is seen drawn out: less of it counts.
        const own=(raised?g.sub(at.even.mul(g.dot(at.even))):tangent(at,g)).mul(p.t)
        F.subAssign(p.bend?own.mul(flatter(p)):own)
        // Light comes in there from the side alone, by the gap one looks through,
        // and the less the further in it is.
        if(p.open)If(p.open,()=>{
          const {away,way,lift}=p.in,deep=(at.slid?away.add(at.slid.dot(way)):away).max(0),much=lift.div(lift.add(deep.mul(1.5))).toVar()
          C.a.mulAssign(much.mul(.6));F.assign(mix(at.normal.mul(.3).sub(way),F,much.mul(.6)))
        })
      }else if(p.bank){
        // Its own relief stands on it, and not on the thing behind.
        const way=p.bank.face,flat=g.sub(way.mul(g.dot(way))).toVar()
        F.assign(mix(F,way.sub(flat.mul(float(1).div(flat.length().mul(.5).max(1)))),p.t))
      }else F.assign(mix(F,at.normal.sub(tangent(at,g)),p.t))
      if(p.bend){const bend=raised?p.bend:tangent(at,p.bend);F.subAssign(l.rule==='replace'?bend:bend.mul(p.open?pick(p.open,0,p.t):p.t))}
      // Where something thin ends one sees how it broke: that is never smooth.
      if(p.tear&&l.rule==='coat'&&l.thickness<.003)r.assign(r.max(p.tear.length().smoothstep(.1,.5).mul(.8)))
      if(p.far){
        const wide=1.5*noise.cells,uneven=inBlock(askew(at.place.mul(worked(k.damp,'block',v=>1/Math.max(1e-9,v*wide)))).add(.6),at.footLog.add(worked(k.damp,'block log',v=>-Math.log2(Math.max(1e-9,v*wide))))).x
        wet.assign(wet.max(smoothstep(k.damp.mul(.2),k.damp,p.far.mul(uneven.mul(1.6).add(.4))).oneMinus()))
      }
      // What lies on something wet need not be wet itself.
      wet.mulAssign(p.w.oneMinus())
      // Something thin lies over the finest grain and does not fill it.
      C.assign(mix(C,c,p.w));B.assign(l.rule==='coat'?B.mul(p.w.mul(p.soft??0).oneMinus()).add(b.mul(p.w)):mix(B,b,p.w));R.assign(mix(R,r,p.w));hollow.assign(mix(hollow,deepness,p.w))
      for(const e of extras)X[e].assign(mix(X[e],x[e],p.w))
      if(glints)glint.assign(l.glint?vec2(mix(glint.x,k.glint,p.w),k.glintSize):vec2(glint.x.mul(p.w.oneMinus()),glint.y))
    }
    // Wet: darker where water can get in, smoother, and most in the hollows.
    if(layers.some(l=>l.rule==='soak'||l.rule==='pool'||l.damp))If(wet.greaterThan(.003),()=>{
      const w=wet.mul(smoothstep(.15,.6,hollow).mul(.4).add(.6)).clamp(0,1).toVar()
      C.rgb.assign(mix(C.rgb,soaked(C.rgb),w))
      R.assign(mix(R,R.mul(.3).add(.08),w))
    })
    if(E)F.subAssign(E.xyz)
    return {colour:vec4(C.rgb.max(0),C.a),facing:F,bump:B,rough:R.clamp(.03,1),height:H,hollow,on:further,turned,glint:glints?glint:null,extras:X}
  }
  // How high the finest of a layer is, metres.
  const highest=(l,k)=>l.detail.map((d,n)=>{const name=nameOf(n),s=surfaces[d.surface];return d.grain?k[name+'Relief']:k[name+'Size'].div(s.size[0]).mul(k[name+'Strength']).mul(s.range[1]-s.range[0])}).reduce((a,b)=>a.max(b))
  // The nearest edge of a coat that ends in a step or in a round rim, for
  // vertices to lie on: metres to it along the surface, less than 0 outside, the
  // way in, and whether it is a step (1 or 0). Only where its mask can be asked
  // before anything else is known.
  const alone=m=>!['height','hollow','foot','paint','below'].includes(m.kind)&&(m.of??[]).every(alone),rims=layers.flatMap((l,i)=>l.rule==='coat'&&l.where&&!l.up&&(l.curl||thick(l))&&alone(l.where)?[i]:[])
  const rimAt=rims.length?given=>{
    const at=sized({...given,facts:new Map()},given.spacing),away=float(1e3).toVar(),way=vec3(0).toVar(),steep=float(0).toVar()
    for(const i of rims){
      const m=maskOf(layers[i].where,knobs[i],at.even&&thick(layers[i])?onEven(at):at,null)
      if(m.way)If(m.away.abs().lessThan(away.abs()),()=>{away.assign(m.away);way.assign(m.way);steep.assign(thick(layers[i])?0:1)})
    }
    return {away,way,steep}
  }:null
  // How high all of it can stand at most, metres, by its numbers as they are now.
  const most=uniform(0),tallest=()=>layers.reduce((top,l,i)=>{
    const v=key=>knobs[i][key]?.value??0,s=surfaces[l.surface],high=s?s.range[1]/(s.relief||1)*v('relief'):0
    if(!i)return high
    if(l.rule==='replace')return Math.max(top,high+v('raise'))
    if(l.rule==='press')return top+Math.abs(v('by'))
    if(l.rule==='coat')return top+v('thickness')+high+(l.curl?v('curl').x:0)+v('fillet')
    if(l.rule==='bank')return Math.max(top,v('reach'),v('tall'))+high
    if(l.rule==='fill'||l.rule==='pool')return Math.max(top,(l.level!=null?v('level'):knobs[0].below.array[Math.min(16,Math.ceil(Math.max(0,v('cover'))*18))]*knobs[0].relief.value)+high)+v('fillet')
    return top
  },0)
  // drape: over how many metres what is thick evens out the thing it lies on, 0
  // for not at all. needs: what a pixel has to be told beyond its place.
  const drape=Math.max(0,...layers.map(l=>thick(l)||l.rule==='bank'?l.drape??0:0))
  // The blocks of noise and grains it reads.
  const blocks=[...new Set([noise.map,...layers.flatMap(l=>l.detail??[]).filter(d=>d.grain).map(d=>stampVolume(d.kind).map)])]
  return {heightAt,surfaceAt,rimAt,drawn,walls,params,knobs,extras,drape,clock,flows,most,tallest,blocks,needs:{pushed:layers.some(l=>l.rule==='press'&&l.way),open:layers.some(l=>l.curl),above:above?1+(leads?3:banks.length):0,bent:bent.some(Boolean),uv:layers.some(l=>l.project==='uv')||wheres.includes('"project":"uv"'),paint:wheres.includes('"paint"'),edges:/"(edge|crease)"/.test(wheres)||layers.some(l=>l.curl),even:drape>0,bend:drape>0&&(wheres.includes('"up"')||layers.some(l=>l.up)),glint:glints}}
}
