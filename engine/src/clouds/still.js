import {STEP,BLOCK,gainOf,skyPainter} from './paint.js'
import {LEAP} from './schedule.js'
import {earth} from '../lighting/scattering.js'

// A sky that stands still. The clouds of one moment are built and lit once,
// drawn into one large picture all round and let go. From then on the sky
// costs no more than looking at that picture. It is drawn again when it no
// longer fits: the sun has moved on, the weather was changed, or the eye is
// somewhere else. That goes on beside the old picture in small pieces, a few
// in each frame, and the new one is faded in.
export const STILL={
  turn:[.0087,.0035],  // radians that the light may go on, by day and while it is low
  go:[.35,100,1100],   // how far the eye may go: a share of the way to the nearest cloud, and metres at least and at most
  inside:25,           // and how far inside a cloud
  fade:3,              // seconds from one picture to the next
  frames:[14,40],      // over so many frames goes each round of work, fewer the faster the eye goes
  again:30,            // frames from one picture that was drawn at once to the next
  rest:10              // seconds after which the volumes are let go
}
const HALF=Math.PI/2,NOTHING={shadow:false,lapped:false,jump:false}
const range=(n,i,k)=>{const a=Math.floor(i*n/k),b=Math.floor((i+1)*n/k);return Array.from({length:b-a},(_,j)=>a+j)}
const count=(n,i,k)=>Math.floor((i+1)*n/k)-Math.floor(i*n/k)

// How large the picture is. "sharp" is how many of its pixels a radian of
// the view needs. From below the clouds it ends a little under the horizon:
// land lies in front of the rest. "floor" is the lowest place across its
// height that looks past level ground, by a few pixels: whatever hangs
// before land farther down, such as rain, looks as it does there. "room" is how many pixels the
// picture may have at most, each of them takes some six bytes.
export function stillSize({sharp,height,base,most=8192,room=17e6}){
  const dip=Math.acos(earth.radius/(earth.radius+Math.max(0,height)*.001)),low=base&&height>base-100?-HALF:-dip-.055
  // Pixels as high as they are wide, in whole blocks.
  const share=(HALF-low)/(2*Math.PI),wide=Math.min(2*Math.PI*sharp,most,Math.sqrt(room/share))
  const width=Math.max(2048,Math.floor(wide/STEP+.5)*STEP)
  const height_=Math.ceil(share*width/BLOCK[1])*BLOCK[1]
  return {width:Math.min(width,most),height:height_,low,floor:low>-HALF?(.001-dip-low)/(HALF-low)+4/height_:.5/height_}
}

//   system  the clouds, see system.js
//   sharp   gives the pixels a radian that the screen has now
//   rays    for each pixel of the picture
export function stillSky(device,{system,sharp,rays=6,most=device.limits.maxTextureDimension2D}){
  const {space,tune}=system,painter=skyPainter(device,{space,air:system.air})
  let built=false
  const ready=painter.ready.then(()=>{built=true})
  ready.catch(()=>{})
  let front=null,back=null,shown=null,job=null,begun=null,over=STILL.fade,last=null,quiet=0,drawn=0,reach=0
  // How near the clouds are around the eye, and where that was worked out.
  let near=new Float32Array(24),stood=null,inside=false,speed=0
  // How far the sun went in the last frame, whether the sky has to change at
  // once, and for how many frames it has not.
  let swung=0,sudden=false,calm=Infinity
  const pace=()=>[tune.fine*.75,tune.growth*.7,Math.round(tune.steps*1.4),0]
  const apart=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]))
  // Whether the picture no longer fits what is asked for.
  function stale(then,now){
    return !then||then.revision!==now.revision||then.time!==now.time||
      apart(then.key,now.key)>STILL.turn[Math.abs(now.solar[1])<.14?1:0]||
      apart(then.eye,now.eye)>reach
  }
  // A cloud shows other sides of itself once the eye has gone half the way
  // to it. Until then its picture can be moved to where it stands.
  function look(eye){
    system.nearness(eye,near)
    stood=eye
    inside=system.within(eye)
    const most=near.reduce((a,b)=>Math.max(a,b))
    reach=inside?Math.min(STILL.inside,STILL.go[2]):Math.min(STILL.go[2],Math.max(STILL.go[1],STILL.go[0]*1000/Math.max(1e-6,most)))
    // It may come a little nearer before this is done again.
    for(let k=0;k<near.length;k++)near[k]*=1.15
  }
  function begin(input){
    const size=stillSize({sharp:sharp(),height:input.eye[1],base:system.stats().base,most})
    look(input.eye)
    back?.destroy()
    back=Object.assign(painter.canvas({...size,moves:true}),{eye:[...input.eye],inside})
    return painter.paint(back,{rays,pace:pace(),gain:gainOf(system.level)})
  }
  // The new picture is there. It comes in over the old one.
  function show(now,cut){
    if(cut||!front){front?.destroy();front=back;back=null;begun=null}
    else begun=now
    drawn++
  }
  function* renew(input,before){
    // There are some fourteen rounds, and the eye should not have gone much
    // farther before all of them are done.
    const [least,most]=STILL.frames,frames=Math.round(Math.max(least,Math.min(most,reach/28/Math.max(speed,1e-6))))
    // Other clouds, or none yet after a rest, need more light than those that
    // only see the sun go on.
    const anew=!space.awake||before.revision!==input.revision||before.time!==input.time
    let lapped=false
    const run=work=>{
      const done=system.frame({...input,cut:false,work})
      lapped||=done.lapped
      return {...NOTHING,shadow:done.shadow}
    }
    // The clouds, then their light, first how it comes from far away and
    // then in rounds, for each place needs that of those around it.
    yield run({ask:true})
    while(system.waiting)yield run({})
    const {parts,lamps,strips,wide,looks,rounds}=system.pieces
    for(let i=0;i<frames;i++)yield run({parts:parts.map(n=>range(n,i,frames))})
    const half=Math.ceil(frames/2),[laps,each]=anew?[5,Math.ceil(frames*.4)]:[2,frames]
    for(let r=1;r<rounds;r++)for(let i=0;i<half;i++)yield run({lamp2:range(lamps[2],i,half)})
    for(let r=0;r<laps;r++)for(let i=0;i<each;i++)yield run(Object.fromEntries(lamps.map((n,k)=>['lamp'+k,range(n,i,each)])))
    const paint=begin(input),few=Math.ceil(paint.pieces/(10*frames))
    while(!paint.work(few))yield NOTHING
    // What it throws on the land and the light it gives come with it.
    lapped=false
    for(let i=0;i<frames;i++)yield run({aim:!i,strips:count(strips,i,frames),wide:count(wide,i,frames),dome:lapped?0:1/(frames-2),region:range(looks,i,frames)})
  }
  // One frame. "now" are seconds of the machine's own clock, "revision"
  // counts the changes of the weather and "fade" says how slowly the next
  // picture comes in. "sudden" is true in the frame in which weather came
  // that is there at once. Everything else is as for system.frame.
  function step(input,now){
    if(quiet===Infinity||last&&(apart(last.key,input.key)>1e-7||job))quiet=now
    if(stood&&apart(stood,input.eye)>.1*Math.min(reach,STILL.go[1]*2))look(input.eye)
    // Who is suddenly somewhere else would look at the wrong sky for long. So
    // would all for whom the sun leaps, as after a night's sleep, or weather
    // is there at once. A dial that is turned does that in every frame, and
    // shows what it does once or twice a second. A sun that runs is followed.
    const gone=last?apart(last.eye,input.eye):0,swing=last?apart(last.solar,input.solar):0
    if(input.sudden||swing>.05&&swung<.01)sudden=true
    const elsewhere=input.cut||gone>LEAP,leap=elsewhere||sudden&&calm>STILL.again
    swung=swing;calm++
    speed+=((elsewhere?0:gone)-speed)*.1
    last=input
    if(leap)sudden=false
    if(!shown||leap&&stale(shown,input)){
      job=null;calm=0
      const done=system.frame({...input,cut:true}),paint=begin(input)
      while(!paint.work(16));
      shown=input
      show(now,true)
      quiet=now
      return done
    }
    if(!job&&begun==null&&!sudden&&stale(shown,input)){
      over=shown.revision!==input.revision?input.fade??STILL.fade:STILL.fade
      job=renew(input,shown);shown=input
    }
    if(job){
      const {done,value}=job.next()
      if(!done)return value
      job=null;show(now,false)
      return {...NOTHING,lapped:true}
    }
    if(begun!=null){
      const k=Math.min(1,(now-begun)/Math.max(.01,over)),done=system.frame({...shown,cut:false,work:{fade:k*k*(3-2*k)}})
      if(k===1){front.destroy();front=back;back=null;begun=null}
      return {...done,lapped:false}
    }
    // Nothing moves any more.
    if(space.awake&&now-quiet>STILL.rest)space.rest()
    return NOTHING
  }
  return {ready,painter,step,pace,get built(){return built},
    // How near the clouds are from here, see nearness in core.js, and
    // whether the eye is inside one. All around looks the same there and
    // nothing can shift past anything else.
    get near(){return near},get inside(){return inside},
    // The picture that shows, the next one, and how far that has come in.
    get front(){return front},get back(){return begun==null?null:back},
    mix(now){if(begun==null)return 0;const k=Math.min(1,(now-begun)/Math.max(.01,over));return k*k*(3-2*k)},
    get busy(){return !!job||begun!=null},
    // Builds the clouds of the picture that shows once more, all at once.
    wake(){if(!space.awake)system.frame({...shown,cut:true});quiet=Infinity},
    stats:()=>({drawn,size:front&&[front.width,front.height],low:front?.low,resting:!space.awake,busy:!!job||begun!=null}),
    get bytes(){return (front?.bytes??0)+(back?.bytes??0)},
    dispose(){front?.destroy();back?.destroy();painter.dispose()}}
}
