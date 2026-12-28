import {Quaternion,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {shadowCasters} from './shadow-casters.js'
import {observerOf,seeFurther,stillHold,stillThere} from './receiver-volume.js'
import {shadowLead,shadowResting} from './shadow-scroll.js'
import {partsOf} from './three-adapter.js'

// What moves is drawn over a kept sun map in every frame (shadow-cache.js).
// Where a meadow stands in the wind that is most of what the map costs, and
// nearly all of it is for nothing: tips go a few centimetres a second, and it
// takes them several frames to cross a texel. So a map in which nothing moves
// but what sways stays as it is until the quickest tip may have come a texel
// further. It is drawn as things will be in the middle of that time. Then no
// tip is ever more than half a texel from its place, and on the average of
// those frames none is anywhere else.
//
// Whatever sways says how far its quickest tip has come:
//
//   object.userData.sways   {gone, eased, edition}: metres until now, and a
//                           number that is another one when the things
//                           themselves are. eased: what share of its height a
//                           thing may have sunk or grown by until now, because
//                           the eye goes away from it or comes nearer (wind.js,
//                           landscape/cover.js).
//                           null: nothing in this group moves
//   sways.chosen()          for what those that are there have been chosen, if
//                           an eye does not find all of them wherever it looks
//   sways.serves(chosen, camera)
//                           whether that has by now all that this map needs
//
// and is drawn as it will be `leadOf(camera, sways)` frames from now. What says
// nothing may be anywhere in the next frame, as a character. As long as there
// is one, the map is drawn in every frame, and so is one whose texels are too
// fine for the wind.
//
// texels: how far a tip may come before the map is drawn anew. eased: what share
// of its height a thing may shrink by before that. Wind bends all of a meadow at
// once, and an eye finds what moves together. But plants that shrink do so one
// by one while others take their place, and only while the eye itself moves, so
// everything in the picture does. most: for how many frames the map stays at the
// most. news: the same once something that sways
// has come or gone, or a part of what stands still that has changed was drawn
// anew. tile: the same if only the eye has gone on since that part was drawn
// (shadow-ledger.js). Casters are chosen for what the eye sees
// (receiver-volume.js), so a map that stays holds those for all that it may see
// until then: `ahead` times as far as it goes and turns now. turn: radians by
// which that may be more, or the wider view costs more than waiting saves.
// lead: for how many frames at the most it is drawn ahead, for what goes to and
// fro does not go on for longer in the same way.
export const REST={texels:1,eased:.3,most:48,news:6,tile:24,ahead:1.25,turn:.4,lead:4}

// What moves of all that casts a shadow in a scene: {sways: a set, others:
// whether there is anything else, key: another one if some have come or gone,
// place: another one if some are carried elsewhere}. render: that whose lights
// ask. Without it, what the last one has found.
const found=new WeakMap(),weights=Array.from({length:16},(_,i)=>Math.sqrt(i+2))
export function moversOf(renderer,scene,moving,render=null){
  const {frame}=renderer.info,last=found.get(scene)
  if(last&&last.frame===frame&&last.render===render&&last.moving===moving)return last
  const parts=partsOf(renderer,scene),taken=o=>parts.some(p=>p.tells?.takes.has(o))
  taken.many=parts.reduce((n,p)=>n+(p.tells?.takes.size??0),0)
  const made={frame,render,moving,sways:new Set(),others:false,key:0,place:0},add=s=>{if(s.gone===undefined)made.others=true;else made.sways.add(s)}
  found.set(scene,made)
  for(const {tells} of parts){
    const its=tells?.movers()
    // Somebody who draws here and does not say what.
    if(!its||its.others){made.others=true;return made}
    for(const s of its.sways)add(s)
    made.key+=its.key??0
  }
  // (What is in the list for the sake of what hangs below it is looked through.)
  const look=o=>{
    const {sways}=o.userData
    if(sways!==undefined){if(sways){add(sways);made.key+=o.id;o.matrixWorld.elements.forEach((x,i)=>made.place+=weights[i]*x)}}
    else if(!o.isLight&&o.castShadow&&moving(o))made.others=true
    else for(const c of o.children)if(!made.others)look(c)
  }
  for(const o of shadowCasters(scene,moving,render,taken,render==null).moving)if(!made.others)look(o)
  for(const s of made.sways)made.key+=s.edition??0
  return made
}

// How far the quickest tip of these comes in a frame, and what share of its
// height one of them shrinks by: in the last one, or in most of the last few if
// that is more. Neither has an end until it is known.
const paces=new WeakMap(),unknown=[Infinity,Infinity]
function paceOf(sways,frame){
  const now=[sways.gone,sways.eased??0],one=paces.get(sways)
  if(!one){paces.set(sways,{now,frame,mean:[0,0],last:null});return unknown}
  if(one.frame!==frame){
    one.last=now.map((v,i)=>Math.abs(v-one.now[i])/Math.max(1,frame-one.frame))
    one.mean=one.mean.map((v,i)=>v?v+.25*(one.last[i]-v):one.last[i])
    one.now=now;one.frame=frame
  }
  return one.last?one.last.map((v,i)=>Math.max(v,one.mean[i])):unknown
}

// How far an eye goes and turns in a frame, in metres and radians, with what
// its lens opens. A quicker one counts at once and is forgotten slowly, for no
// hand is steady.
const eyes=new WeakMap(),place=new Vector3(),turned=new Quaternion()
export function eyePace(eye,frame){
  const {elements}=eye.projectionMatrix,lens=[elements[0],elements[5]].map(x=>Math.atan(1/Math.abs(x)))
  place.setFromMatrixPosition(eye.matrixWorld);turned.setFromRotationMatrix(eye.matrixWorld)
  let one=eyes.get(eye)
  if(!one)eyes.set(eye,one={frame,place:place.clone(),turned:turned.clone(),lens,way:0,turn:0})
  else if(one.frame!==frame){
    const frames=Math.max(1,frame-one.frame),slowly=(now,then)=>{const x=Math.max(now/frames,then*.8);return x<1e-6?0:x}
    one.way=slowly(one.place.distanceTo(place),one.way)
    one.turn=slowly(one.turned.angleTo(turned)+Math.max(...lens.map((x,i)=>Math.abs(x-one.lens[i]))),one.turn)
    one.place.copy(place);one.turned.copy(turned);one.lens=lens;one.frame=frame
  }
  return one
}

export class ShadowRest{
  // page: the kept map (shadow-cache.js).
  constructor(page){
    this.page=page
    this.on=true
    this.clock={frame:-1,pictures:0}
    // What was drawn over the map as it is now, or null, and why not. When
    // that was done the last time, for whatever reason.
    this.over=this.asked=this.planned=this.scene=this.drawn=null
    this.lost='new'
    // Frames it was left as it was, for how many it was drawn the last time,
    // and how often for which reason.
    this.rested=0
    this.lasts=1
    this.why={}
  }
  // Not over a map that is put back in every frame anyway.
  get able(){return this.on&&this.page.retain&&!this.page.threshold}
  // The number of this picture. (That of Three goes on between two of them, with
  // every frame of the browser.) All maps of a sun count together.
  now(renderer){
    const {clock}=this.page.root.rest,frame=renderer.info?.frame
    if(frame===undefined)return
    if(clock.frame!==frame){clock.frame=frame;clock.pictures++}
    return clock.pictures
  }
  // Some of what sways has come or gone, or may have, or the map's copy has
  // been drawn anew in a part (shadow-rolling.js). It is seen once the map has
  // been as it is for so many frames. Where nothing moves nothing is saved by
  // waiting.
  soon(most=REST.news,why='news'){
    const {over}=this
    if(!over)return
    if(!over.were.size)this.end(why)
    else if(most<over.most){over.most=most;over.why=why}
  }
  // Something has taken away what moves, or it is not what it was.
  end(why){
    if(this.over)this.lost=why
    this.over=this.asked=null
  }
  // Is there nothing to draw over the map in this frame but what is there?
  // render: as in moversOf.
  holds(renderer,render=null){
    const frame=this.now(renderer),{asked,over}=this
    if(asked&&asked.frame===frame&&asked.render===render)return !asked.why
    const why=!this.able||frame===undefined?'off':over?this.due(renderer,render,frame):this.lost,{camera}=this.page.shadow
    this.asked={frame,render,why}
    if(why)return false
    shadowResting.set(camera,renderer.info.frame)
    stillThere(camera)
    return true
  }
  // Why it has to be drawn, or null.
  due(renderer,render,frame){
    const {page,scene,over}=this,{sways,others,key,place}=moversOf(renderer,scene,page.moving,render),{camera}=page.shadow
    if(others||sways.size!==over.were.size||place!==over.place)return 'movers'
    let come=0,eased=0
    for(const s of sways){
      const were=over.were.get(s)
      if(!were)return 'movers'
      paceOf(s,frame)
      come=Math.max(come,Math.abs(s.gone-were.gone));eased=Math.max(eased,Math.abs((s.eased??0)-were.eased))
      if(s.serves&&!s.serves(were.chosen,camera))return 'view'
    }
    if(come>over.texel*REST.texels)return 'wind'
    if(eased>REST.eased)return 'eased'
    if(key!==over.key)this.soon()
    if((come||eased||over.most<REST.most)&&frame-over.frame>=over.most)return over.why
    if(!over.volume)return null
    eyePace(observerOf(camera)??camera,frame)
    // (A wider map leaves out what this one shows.)
    page.root.shadow.updateMatrices(page.root.light)
    return stillHold(camera,over.volume)?null:'eye'
  }
  // For how many frames it will do if it is drawn in this one. If that is more
  // than one, whoever chooses casters for it finds a wider view. (They may do so
  // before the map is drawn, so there is one plan a frame.) lead: how far it is
  // drawn ahead. Something else may well end it before, as in a fast turn, so the
  // one is no longer than twice what the last one was, and the other as if it
  // were to last as long again.
  plan(renderer,render=null){
    const frame=this.now(renderer),{page,planned,scene}=this
    if(frame!==undefined&&planned?.frame===frame)return planned
    const {camera:c,mapSize:m}=page.shadow,texel=Math.max((c.right-c.left)/m.x,(c.top-c.bottom)/m.y)/c.zoom
    const {sways,others,key}=this.able&&frame!==undefined&&scene?moversOf(renderer,scene,page.moving,render):{others:true}
    const lasted=this.drawn===null?1:Math.max(1,frame-this.drawn)
    let quick=0,ease=0,frames=1,span=null
    if(!others){
      // (Until it is known how fast they are, they may be anywhere.)
      for(const s of sways){const [a,b]=paceOf(s,frame);quick=Math.max(quick,a);ease=Math.max(ease,b)}
      frames=Math.min(REST.most,2*lasted,1+Math.floor(texel*REST.texels/quick),1+Math.floor(REST.eased/ease))
      const eye=frames>1&&sways.size?observerOf(c):null
      if(eye){
        const {way,turn}=eyePace(eye,frame)
        if(turn)frames=Math.min(frames,1+Math.floor(REST.turn/(turn*REST.ahead)))
        const k=(frames-1)*REST.ahead
        if(k&&(way||turn))span={way:way*k,turn:turn*k}
      }
    }
    seeFurther(c,span)
    return this.planned={frame,texel,sways,key,frames,lead:Math.min(REST.lead,(Math.min(frames,lasted)-1)/2),lasting:!others&&quick<Infinity}
  }
  // Draw what moves over the map. receivers(): what of it was chosen for.
  draw(renderer,scene,render,run,receivers){
    this.scene=scene
    const {camera}=this.page.shadow,{frame,texel,sways,key,...planned}=this.plan(renderer,render),why=this.asked?.why??this.lost
    // Somebody may have come since then.
    const now=planned.lasting?moversOf(renderer,scene,this.page.moving,render):null
    const lasting=!!now&&!now.others&&now.sways.size===sways.size,lead=lasting?planned.lead:0
    this.why[why]=(this.why[why]??0)+1
    // (What stands still just now has nothing ahead of it.)
    if(lead)shadowLead.set(camera,s=>paces.get(s)?.last?.[0]?lead:0)
    try{run()}finally{shadowLead.delete(camera)}
    this.lasts=lasting?planned.frames:1
    this.lost='each'
    this.asked=null
    this.drawn=frame??null
    this.over=lasting?{frame,most:REST.most,why:'wind',texel,key,place:now.place,volume:sways.size?receivers()??null:null,
      were:new Map([...sways].map(s=>[s,{gone:s.gone,eased:s.eased??0,chosen:s.chosen?.()}]))}:null
  }
  stats(){return {rested:this.rested,lasts:this.lasts,drawn:{...this.why}}}
}
