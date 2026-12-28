import {atmosphereTables} from '../lighting/scattering.js'
import {DENSE,GRID} from './space-wgsl.js'
import {cloudSpace,roundsOf} from './space.js'
import {airResources,airView} from './air.js'
import {cloudCrew} from './core.js'
import {cloudView,hasteOf} from './view.js'
import {FAR,SHADE,cloudShade} from './shade.js'
import {cloudDome} from './dome.js'
import {REGION,cloudRegion,fromLand} from './region.js'
import {ridgeShadow} from './ridges.js'
import {LEAP,cloudSchedule} from './schedule.js'
import {flashAt} from './lightning.js'
import {flashLight} from './flash-light.js'
import {CELL,colder,dull,melts,snowIn} from './wind.js'
import {PIECES,channel,landHeight} from './bolt.js'
import {weatherAnswers} from './answers.js'
import {placeAloft} from './sheet-wgsl.js'
import {HEIGHTS,SKY_VALUES,dampAt,horizon,keptSkyLight,lampOf,landLight,levelOf,skyValues} from './light.js'

// The clouds of one world on one graphics device. Everything here follows
// from the shared weather, the shared time and this machine's eye. It
// knows nothing of the renderer that shows the result.
const TILE=GRID.tile
const nearest=v=>v-TILE*Math.round(v/TILE)
const home=v=>v-TILE*Math.floor(v/TILE)
// Seconds of weather between two sets of the clouds around the eye, and of
// all the others. How many bytes of a far set go over in one frame, and how
// far from the eye a flash still lights the picture.
const EVERY=[.25,3],SLICE=262144,FLASHES=120000
// A flash is known so many seconds before it begins, and that long before
// that the light in its storm begins to be worked out.
const AHEAD=.2
// The same weather, but for the little that a few seconds change.
const same=(a,b)=>!!b&&a.length===b.length&&a.every((p,i)=>p.length===b[i].length&&p.every((v,k)=>Math.abs(v-b[i][k])<=.01*Math.max(1,Math.abs(v))))
const numbers=({parts,extras,systems})=>[...parts,extras,...systems?[systems.strokes,systems.start]:[]]
// What is the same everywhere of ice and small cells, see "since" in light.js.
const even=({high,veil,mid,fall})=>({high,veil,mid,fall})

// The picture is "scale" of the screen's width and height. In each frame
// one pixel of every square of "every" by "every" is drawn anew. "drops" is
// how many fall around the eye in the hardest rain. "film" draws every pixel
// anew, for recordings and for weather that runs much faster than life, and
// its light and shadow go round so many times ("laps") as often. In a sunset
// of ten seconds the light of the others goes in steps.
export const QUALITY={
  film:{fine:10,steps:270,growth:.0026,taps:5,air:16,scale:1,every:1,drops:60000,laps:8},
  ultra:{fine:10,steps:270,growth:.0026,taps:5,air:6,scale:1,every:2,drops:60000,laps:1},
  high:{fine:13,steps:220,growth:.0036,taps:5,air:6,scale:.75,every:3,drops:44000,laps:1},
  medium:{fine:18,steps:150,growth:.0055,taps:4,air:5,scale:.6,every:3,drops:22000,laps:1},
  low:{fine:24,steps:110,growth:.008,taps:3,air:4,scale:.5,every:3,drops:9000,laps:1}
}

// A level by its name, or numbers to take in place of those of "high".
function tuned(quality){
  const level=typeof quality==='string'?Object.hasOwn(QUALITY,quality)&&QUALITY[quality]:{...QUALITY.high,...quality}
  if(!level)throw RangeError('Cloud quality is '+Object.keys(QUALITY).join(', ')+', not '+quality)
  return {...level}
}

// Everything exists at once and can be connected. The shaders are built
// meanwhile: no frame before "ready".
export function cloudSystem(device,{air={},tables=atmosphereTables(air),sunlight=5,weather,quality='high',extinction=DENSE,datum=0,land:ground=null,lightning='on',bytes=null,worker=true}={}){
  const tune=tuned(quality)
  if(!['on','soft','off'].includes(lightning))throw RangeError('Lightning is on, soft or off')
  const resources=airResources(device,tables)
  const ridges=ground?ridgeShadow(device,ground):null
  const space=cloudSpace(device,ridges?.texture),airs=airView(device,resources)
  const [view,shade,dome,region]=[cloudView,cloudShade,cloudDome,cloudRegion].map(make=>make(device,{space,air:airs,datum}))
  const flashes=lightning==='off'?null:flashLight(device,space)
  let core=null,answers=null,built=false,gone=false
  const crew=cloudCrew({bytes,worker}).then(v=>{
    if(gone)return v.dispose()
    core=v;answers=weatherAnswers({core,weather,land:ground,datum})
    if(ground)core.setLand(ground,datum)
  })
  const ready=Promise.all([crew,...[ridges,space,airs,view,shade,dome,region,flashes].map(v=>v?.ready)]).then(()=>{built=true})
  // Whoever waits for it hears of a failure. Nobody else should.
  ready.catch(()=>{})
  const values=new Float32Array(SKY_VALUES),airValues=new Float32Array(16)
  let placed0=[0,0,0],lit='',first=true,lastTime=0,haste=0,swift=false,bright=0,gathers=0,painted=0,mean=1,through=1,lap=0,dirty=true,known=0,sudden=false,calm=0,stood=null
  let eye=[0,0,0],drift=[0,0],keyed=[0,0,0],present=null,murk=0,shadeWorld=null,shadeRows=null,shadeDue=0,farDue=0,settling=0,skyKey='',light=null,lofty=null,land=null,placed={x:0,z:0,base:0}
  let pace=[0,0,0],begun=[0,0,0],taken=begun,around=null,valley={at:[1e9,0],y:20},floor=0,shutDue=0,sunAt=null,swung=0,shadeMore=0,wideMore=0
  const flash=new Array(9).fill(0),stats={bubbles:0,far:0,coreMs:0,farMs:0,base:0,deep:0,top:0}
  const across=space.parts.map(Math.sqrt),plans=[cloudSchedule({across:across[0],span:GRID.near}),
    cloudSchedule({across:across[1],span:GRID.middle,soonest:1.2,latest:8}),
    cloudSchedule({across:across[2],span:TILE,soonest:3,latest:15,perMetre:.00015,alike:true})],due=[[],[],[]],filled=[0,0,0]
  // The light comes round part by part in a scattered order.
  const scattered=n=>Array.from({length:n},(_,i)=>(i*(n>16?27:7)+3)%n),lampOrders=space.lamps.map(scattered)
  // "from" is the light in which a round began, "seen" the one in which the
  // last whole one did, so nothing there shows an older light. "more" counts
  // rounds still to go.
  const turns=Object.fromEntries(['lamp0','lamp1','lamp2','region'].map(k=>[k,{due:0,next:0,from:[0,0,0],seen:[0,0,0],more:0}]))
  const bend=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
  const cells=Array.from({length:REGION.cells},(_,i)=>i),clearLight=keptSkyLight(tables),clearAt=keptSkyLight(tables,.02,.5)
  // The clouds come in two sets: what is around the eye in full, for the
  // two finer levels, and the whole square as it looks from afar. "shown" is
  // the time of the ones in use, "asked" when and where the next were wanted.
  const heights=[[],[]],shown=[0,0],asked=[{time:-Infinity,at:[0,0]},{time:-Infinity,numbers:null}]
  // Nothing hangs lower than "under" around the eye.
  let coming=null,under=0
  function note(k,r,all){
    // The volumes still hold older clouds for a few seconds. Look for
    // them over the whole height that any of these sets reached.
    const list=heights[k],oldest=k?plans[2].oldest:Math.min(plans[0].oldest,plans[1].oldest)
    if(all)list.length=0
    list.push({time:r.time,low:r.count?r.low:1e9,deep:r.count?r.deep:1e9,top:r.count?r.top:0})
    while(list.length>1&&list[1].time<=oldest)list.shift()
    let low=1e9,deep=1e9,top=0
    for(const h of heights.flat()){low=Math.min(low,h.low);deep=Math.min(deep,h.deep);top=Math.max(top,h.top)}
    under=heights[0].reduce((v,h)=>Math.min(v,h.deep),1e9)
    shown[k]=r.time
    stats[k?'far':'bubbles']=r.count;stats[k?'farMs':'coreMs']=r.ms
    stats.base=low>8e8?0:low;stats.deep=low>8e8?0:deep;stats.top=top
  }
  // Hands a finished set of clouds to the graphics card.
  function placeNear(r,all=false){
    if(!r)return
    space.setNear(r);note(0,r,all)
    // The share of open sky far away.
    mean=.04+.96*r.open;through=r.through
  }
  function placeFar(bytes,all=false){
    if(!coming||!space.pour(bytes))return
    space.maps.set(coming,all)
    note(1,coming,all);coming=null
  }
  // Lightning. Where and when is shared, how it looks is this machine's.
  const height=landHeight(ground,datum),smooth=(a,b,v)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t)}
  let strike=null,flashWork=0,wants=new Map()
  // The share of a channel's light that reaches the eye past the clouds,
  // for both ends of each piece. A few questions along the way answer it.
  // A short stretch in a gap of the base would look like a scratch, so the
  // trunk only shows in long ones, and a branch as far as it can be
  // followed.
  function shows(pieces,roots,eye){
    const past=p=>{
      const way=p.map((v,i)=>v-eye[i]),low=stats.base-150,high=stats.top+130
      let a=0,b=1,left=1
      if(Math.abs(way[1])>1){const s=[(low-eye[1])/way[1],(high-eye[1])/way[1]];a=Math.max(0,Math.min(...s));b=Math.min(1,Math.max(...s))}
      else if(eye[1]<low||eye[1]>high)return 1
      for(let i=0;i<=12&&a<b&&left>.01;i++){
        const s=a+(b-a)*i/12,[x,y,z]=eye.map((v,k)=>v+way[k]*s)
        left*=1-smooth(-60,110,core.at(home(x-drift[0]),y,home(z-drift[1]),false).inside)
      }
      return left
    }
    const out=new Float32Array(PIECES.all*2),step=8,end=(i,k)=>[...pieces.subarray(i*8+k*3,i*8+k*3+3)]
    const run=(from,to,change)=>{
      const v=[past(end(from,0))]
      for(let i=from+step;i<=to;i+=step)v.push(past(end(i-1,1)))
      const u=change(v)
      for(let i=from*2;i<to*2;i++){const s=(i-from*2+1>>1)/step,k=Math.min(u.length-2,Math.floor(s));out[i]=u[k]+(u[k+1]-u[k])*(s-k)}
    }
    run(0,PIECES.trunk,v=>{
      // It comes out of the cloud, wherever that has its edge.
      v[0]=0;v[1]*=.5
      const n=v.length,least=v.map((_,i)=>Math.min(v[i-1]??0,v[i],v[i+1]??1))
      return v.map((s,i)=>i<n-1?Math.max(least[i-1]??0,least[i],least[i+1]):Math.max(least[i-1],s))
    })
    for(const {from,to,at} of roots){let most=out[at*2];run(from,to,v=>v.map(s=>most=Math.min(most,s)))}
    // Cloud takes light away by shares, and the channel is so bright that
    // the first of them hardly show.
    return out.map(s=>s>0?Math.exp(8*(s-1)):0)
  }
  // Only the storms whose lightning can be seen from here.
  const seen=new WeakMap()
  function close(all){
    if(!seen.has(all)){
      const some=[]
      for(let k=0;k<all.length;k+=CELL)if(Math.hypot(nearest(all[k]-eye[0]),nearest(all[k+1]-eye[2]))<FLASHES)some.push(...all.slice(k,k+CELL))
      seen.set(all,some)
    }
    return seen.get(all)
  }
  const flashOf=time=>flashAt(t=>close(answers.storms(t)),weather.seed,time,{soft:lightning==='soft',eye:[eye[0],eye[2]],ahead:AHEAD})
  // The flash of this frame. It is known a moment before it begins, so its
  // way through the clouds is there when it does. What it lights up is worked
  // out in the moment before that, or at once if there was none.
  function flicker(time,world,passed,jump){
    flash.fill(0);flashWork=0
    if(!flashes)return
    if(jump)flashes.forget()
    // Where two flicker in turns, the first is finished before the second
    // begins.
    const f=flashOf(time),late=f&&flashes.slot(f.h)<0,next=late?f:flashOf(time+AHEAD)
    if(next&&flashes.slot(next.h)<0&&flashes.busy!==next.h&&(late||flashes.busy===null))
      flashes.begin(next.h,{...next,at:[next.x,answers.strike(next,[world[0],world[2]]).y,next.z]},f?.h??null)
    if(flashes.busy!==null)flashWork=late?1:Math.min(1,passed/(.75*AHEAD))
    if(!f)return strike=null
    if(strike?.h!==f.h||jump){
      strike=answers.strike(f,[world[0],world[2]])
      if(strike.foot){
        const roots=[]
        strike.pieces=channel(strike,strike.foot,undefined,roots);strike.seen=shows(strike.pieces,roots,world)
      }
    }
    strike.glow=f.glow;strike.limbs=f.limbs
    flash.splice(0,9,f.x,strike.y,f.z,2+flashes.slot(f.h,flashWork===1),f.ground?1:0,...f.span,f.size)
  }
  // One frame. eye in world metres with y above the datum, solar the true
  // direction to the sun, key the light that shines (sun or moon).
  // "work" is for a sky that is drawn only now and then, see still.js: the
  // pieces of this frame, instead of what the schedule finds due.
  function frame({eye:world,solar,key,lunar=null,dark=null,time=0,hour=null,cut=false,gaze=null,work=null}){
    // Weather that somebody changes at once is there at once, also while its
    // time stands still. Who turns a dial does that in every frame, and
    // sees it a few times a second.
    if(!work){
      sudden=weather.sudden(lastTime,time,weather.changes!==known)||sudden
      known=weather.changes;calm++
      // So is a sun that leaps, as after a night's sleep. One that runs is
      // followed.
      const swing=sunAt?bend(solar,sunAt):0
      if(swing>.05&&swung<.01)sudden=true
      sunAt=[...solar];swung=swing
    }
    // An eye that is suddenly somewhere else finds everything there at once
    // as well, or its first seconds would have the light of the old place.
    const leapt=!!stood&&Math.hypot(...world.map((v,i)=>v-stood[i]))>LEAP
    const passed=Math.abs(time-lastTime),jump=!work&&(first||cut||leapt||passed>45||sudden&&calm>12),fresh=jump||!!work,now=answers.moment(time,hour,jump)
    if(jump){sudden=false;calm=0}
    lastTime=time;stood=[...world];present=now;drift=now.drift
    // A sky that stood still for long begins with empty volumes.
    if(space.wake())asked[1]={time:-Infinity,numbers:null}
    eye=[home(world[0]-drift[0]),world[1],home(world[2]-drift[1])]
    const own=answers.local([eye[0],eye[2]])
    murk=dull(own,snowIn(colder(own.temperature,world[1])))
    // Light and air of this frame. How far one sees from low down changes
    // with every metre up, so the steps are a tenth of the height there and
    // 50 m high above.
    const code=solar.map(v=>v.toFixed(4)).join()+(world[1]*.02+8*Math.log2(2+Math.max(0,world[1]))).toFixed(0)+!!lunar
    if(code!==skyKey||jump){skyKey=code;dirty=true}
    light=clearLight(solar[1],lunar,dark)
    lofty=clearLight(solar[1],lunar,dark,HEIGHTS[1])
    // Fill the clouds in small parts, near ones a few times a second and
    // far ones every few seconds, faster when the weather's own time runs
    // faster. The light around the eye comes round in four seconds, or sooner
    // while the sun moves.
    // Clouds that somebody gave little time to change need new parts sooner.
    const flat=[eye[0],eye[2]],quick=passed*now.rush
    // A camera that only jumps finds the clouds far away as they were.
    const anew=jump&&!(Math.abs(time-shown[1])<10&&same(numbers(now),asked[1].numbers))
    if(jump){
      const r=core.now(now,time,flat,anew)
      placeNear(r.near,true);asked[0]={time,at:flat}
      if(anew){space.setFar(coming={...r.far,even:even(now)});placeFar(Infinity,true);asked[1]={time,numbers:numbers(now)}}
    }else if(work){
      if(work.ask)wants=new Map([['near',false],['far',false]])
      for(const [k,out] of wants)if(!out&&core.ask(k,now,time,flat))wants.set(k,true)
      const near=wants.get('near')&&core.take('near'),next=wants.get('far')&&!coming&&core.take('far')
      if(near){placeNear(near,true);asked[0]={time,at:flat};wants.delete('near')}
      if(next)space.setFar(coming={...next,even:even(now)})
      if(coming){
        placeFar(SLICE,true)
        if(!coming){asked[1]={time,numbers:numbers(now),even:even(now)};wants.delete('far')}
      }
    }else{
      placeNear(core.take('near'))
      if(Math.abs(time-asked[0].time)>=EVERY[0]||Math.hypot(...flat.map((v,i)=>nearest(v-asked[0].at[i])))>600){
        if(core.ask('near',now,time,flat))asked[0]={time,at:flat}
      }
      placeFar(SLICE)
      const next=coming?null:core.take('far')
      if(next)space.setFar(coming={...next,even:asked[1].even})
      if(!coming&&Math.abs(time-asked[1].time)*now.rush>=EVERY[1]&&core.ask('far',now,time,flat))asked[1]={time,numbers:numbers(now),even:even(now)}
    }
    const gap=stats.bubbles?Math.max(0,stats.base-world[1],world[1]-stats.top):2000
    const step=[nearest(eye[0]-placed0[0]),eye[1]-placed0[1],nearest(eye[2]-placed0[2])],walked=Math.hypot(step[0],step[2])
    placed0=[...eye]
    // A part that changed sides has some 300 metres before anyone looks at
    // it on the near level, and four times as many on the middle one.
    const [n0,n1,n2]=space.parts
    if(work)due.forEach((list,i)=>{list.length=0;list.push(...work.parts?.[i]??[])})
    else{
      // Air rises the faster the higher its clouds are.
      const {rush}=now,ease=Math.max(1,Math.min(2.5,9000/Math.max(1,stats.top-stats.base)))
      plans[0].pick(due[0],{eye:flat,gap,set:shown[0],rush,ease,gaze,all:jump,share:Math.max(quick/.2,walked/150),most:Math.max(8,Math.ceil(n0*Math.max(quick/1.5,walked/2000)))})
      plans[1].pick(due[1],{eye:flat,gap,set:shown[0],rush,ease,gaze,all:jump,share:Math.max(quick/.6,walked/600),most:Math.max(3,Math.ceil(n1*Math.max(quick/2,walked/8000)))})
      plans[2].pick(due[2],{eye:flat,gap,set:shown[1],rush,ease,gaze,all:anew,share:quick/2,most:Math.max(3,Math.ceil(n2*Math.min(1/8,quick/6)))})
    }
    // Half a second a lap in a day of four minutes.
    const bent=bend(key,keyed),often=tune.laps,soon=quick*often,turned=lit===skyKey?0:often*Math.min(1/15,Math.max(1/90,bent/.015))
    // The light far away stays as well, unless it is another light.
    const relit=anew||jump&&bend(turns.lamp2.seen,key)>.03
    lit=skyKey;keyed=[...key]
    const take=(what,rate,total,order,all=jump)=>{
      if(work)return work[what]??[]
      const t=turns[what]
      if(all){Object.assign(t,{due:0,next:0,from:keyed,seen:keyed,more:0});return order}
      t.due=Math.min(1,t.due+rate)
      const n=Math.floor(t.due*total+1e-6),out=Array.from({length:n},(_,i)=>order[(t.next+i)%total])
      if(t.next+n>=total){t.seen=t.from;t.from=keyed;t.more=Math.max(0,t.more-1)}
      t.due-=n/total;t.next=(t.next+n)%total
      return out
    }
    // While the weather's clock stands still, in a paused game or for
    // somebody who sets up a picture, its time asks for nothing. The light
    // may turn all the same. It goes round until all that follows it has seen
    // the last of it, and some times more after a long way: light wanders
    // from cloud to cloud, a stretch in each round.
    const idle=!work&&!jump&&passed<.002,laps=Math.max(4,roundsOf(key[1],stats.top+130))
    const owed=what=>{
      const t=turns[what],lag=idle?bend(t.seen,key):0
      if(lag>.015)t.more=laps
      return t.more?1/30:lag>.0009?1/90:0
    }
    const owes=[0,1,2].map(i=>owed('lamp'+i)),late=idle&&owes.some(v=>v>0)
    if(late){shadeMore=2;wideMore=FAR.strips;turns.region.more=2;settling=Math.max(settling,2)}
    const lamps=[Math.max(soon/4,turned,walked/300),Math.max(soon/6,turned,walked/3000),Math.min(often/8,Math.max(soon/9,turned))].map((rate,i)=>take('lamp'+i,Math.max(rate,owes[i]),space.lamps[i],lampOrders[i],i>1?relit:jump))
    const {breeze}=now,aloft=placeAloft(now,world[0],world[2])
    flicker(time,world,passed,jump)
    // The moon is a faint sun of its own colour once it is what shines.
    const moonlit=!!lunar&&key[1]*solar[1]<0
    land=landLight(tables,light,{key,moonlit,moon:lunar,dark,through,open:mean})
    // One stray cloud may lie much lower than the rest of them.
    const base=stats.bubbles?Math.max(stats.base,own.base>8e8?0:own.base):own.mid>0?now.midHeight:own.high>0?now.highHeight:0
    floor+=(base-floor)*(fresh?1:Math.min(1,passed*.7))
    // What changed everywhere since the map of the weather was made.
    space.maps.step(passed)
    const since=even(now),{now:mapped}=space.maps
    for(const k in since)since[k]-=mapped.even[k]
    const [high,veil,mid,,rain]=mapped.most,most={ice:Math.max(0,high+since.high)+Math.max(0,veil+since.veil),mid:Math.max(0,mid+since.mid),rain}
    skyValues(values,{eye,key,moonlit,rise:time*.8%(65536/7),time:time%11033.3,base:stats.base-10,deep:stats.deep-10,top:stats.top+130,extinction,light,upper:lofty,land,weather:{...now,murk},melts:melts(own.around),damp:floor,since,most,
      march:[tune.fine,tune.steps,tune.growth,horizon(world[1],stats.top+130)],taps:tune.taps,aloft,breeze,flash,
      ridge:ridges?[world[0]-ridges.grid[0],world[2]-ridges.grid[1],ridges.grid[2],datum]:undefined})
    device.queue.writeBuffer(space.state,0,values)
    airValues.set([...solar,tables.dust, ...(lunar??[0,0,0]),tables.aureole, ...(dark??[0,0,0]),Math.min(12,Math.max(.0005,world[1]*.001)), ...(tables.ground??[.12,.12,.12]),sunlight])
    resources.write(airValues)

    const encoder=device.createCommandEncoder({label:'Clouds'})
    ridges?.update(encoder,key)
    space.maps.draw(encoder)
    space.fill(encoder,due)
    due.forEach((v,i)=>{filled[i]+=v.length})
    space.light(encoder,lamps,{height:key[1],top:stats.top+130,jump})
    if(flashWork)flashes.work(encoder,flashWork)
    const pass=encoder.beginComputePass({label:'Clouds'})
    if(dirty){airs.update(pass);dirty=false}
    // The shadow follows the eye in big steps and the clouds without end.
    const left=!work&&shadeWorld&&Math.hypot(world[0]-shadeWorld[0],world[2]-shadeWorld[2])>1400
    if(work?work.aim:jump||!shade.drawing){
      // While the light turns shadows go along with what is half way up in the clouds.
      shade.aim({centre:eye,key,base:stats.bubbles?stats.base+Math.max(0,Math.min(1600,.5*(stats.top-stats.base))):most.mid>0?now.midHeight:now.highHeight})
      placed={eye:[...eye],drift:[...drift],world:[...world],key:keyed}
    }
    // Clouds change slowly and the picture slides along with them. A new
    // one is due after 1.4 seconds of weather, half a degree of the light's
    // way or 600 metres of flight, whatever comes first.
    haste=hasteOf(passed*now.life,bent)
    const follow=idle&&(shadeMore>0||shade.drawing||bend(placed.key,key)>.0009)?1:0
    // A piece of eight strips takes the card hardly longer than one of one.
    const whole=(n,piece)=>Math.floor(n/piece+1e-6)*piece
    shadeDue=Math.min(8*often,shadeDue+Math.max(follow,SHADE.strips*Math.max(soon/1.4,walked/600,bent*often/.009)))
    const strips=work?work.strips??0:jump||left?SHADE.strips:whole(shadeDue,8)
    shadeDue-=Math.min(shadeDue,strips)
    const shadow=shade.draw(pass,strips)
    if(shadow&&!late)shadeMore=Math.max(0,shadeMore-1)
    // The land around comes round in nine seconds of weather, or while the
    // light turns by a degree, and the rest of the world in 22.
    const wider=idle&&wideMore>0?1:0
    wideMore-=wider
    farDue=jump?FAR.strips:Math.min(16*often,farDue+Math.max(wider,FAR.strips*Math.max(soon/9,bent*often/.02,walked/3000)))
    shutDue=relit?FAR.strips:Math.min(8*often,shutDue+Math.max(wider,FAR.strips*Math.max(soon/22,bent*often/.03)))
    const wide=work?[work.wide??0,work.wide??0]:[whole(farDue,FAR.band),whole(shutDue,FAR.band)]
    farDue=Math.max(0,farDue-wide[0]);shutDue=Math.max(0,shutDue-wide[1])
    shade.drawFar(pass,wide,{eye,key,low:valleyAt(world)})
    // Each new dome renews the light of the whole scene, which costs more
    // than the dome. In two seconds the clouds drift by one of its pixels,
    // and a flight needs one every 300 metres. After a stop there is one
    // more from the last place, and after a cut two while the light settles.
    if(jump)settling=3
    const apart=v=>Math.hypot(nearest(eye[0]-v[0]),eye[1]-v[1],nearest(eye[2]-v[2]))
    // A film of a fast day has a new light in every frame, see "swift".
    swift=often>1&&!work&&(bent>1e-4||passed*now.life>.5)
    const share=jump||swift?1:work?work.dome??0:Math.min(1/24,settling?1:Math.max(passed/2,Math.hypot(...step)/300,bent/.002,apart(taken)>20?1/90:0))
    // It is taken where the eye will be while it lights the scene. A new
    // light is blended in about 24 frames after its dome is complete.
    pace=fresh?[0,0,0]:pace.map((v,i)=>v+(step[i]-v)*.15)
    const later=swift?0:share>0?24+(1.5-dome.progress)/share:0,part=Math.min(1,800/Math.max(1,Math.hypot(...pace)*later))
    const ahead=pace.map(v=>v*later*part)
    ahead[1]=Math.max(Math.min(0,2-eye[1]),ahead[1])
    // Who stops or turns leaves one behind that was begun for another place.
    const sight=eye.map((v,i)=>v+ahead[i])
    if(jump||!dome.progress)begun=sight
    const before=jump?0:dome.progress,lapped=share>0&&dome.draw(pass,share,ahead)
    // How bright the sky was over its pieces, on average.
    bright=.2126*light.above[0]+.7152*light.above[1]+.0722*light.above[2]
    if(jump)gathers=0
    if(share>0)gathers+=bright*((lapped?1:dome.progress)-before)
    if(lapped){painted=gathers;gathers=0}
    if(lapped)taken=apart(begun)>apart(sight)?begun:sight
    if(lapped&&settling)settling--
    // The mean light over the land around, for all that is far away.
    const looks=take('region',Math.max(passed*often/1.5,turned,walked/4000,owed('region')),REGION.cells,cells)
    if(looks.length){
      const heights=[world[1],valleyAt(world),upper()],clear=heights.map(y=>clearAt(solar[1],lunar,dark,Math.min(12,Math.max(0,y*.001))).above)
      const [low,high]=[1,2].map(i=>({y:heights[i],gain:clear[i].map((v,c)=>v/Math.max(1e-9,clear[0][c]))}))
      region.draw(pass,{first:looks[0],count:looks.length,low,high})
    }
    pass.end()
    if(shadow){
      shade.publish(encoder,jump||left)
      shadeWorld=placed.world;shadeRows=placed
    }
    const moved=work?(shadow||work.fade!=null)&&shade.turn(encoder,work.fade??0):shade.turn(encoder)
    if(looks.length)region.copy(encoder)
    device.queue.submit([encoder.finish()])
    if(looks.length)region.read(v=>{around=v})
    if(lapped)lap++
    first=false
    return {shadow:moved,lapped,jump}
  }
  // The upper of the two heights at which the land around has its light.
  function upper(){return Math.max(eye[1],floor+1500)}
  // The height of the low land around, four of sixteen places are lower.
  function valleyAt(world){
    if(!ground)return 20
    if(Math.hypot(world[0]-valley.at[0],world[2]-valley.at[1])>500){
      const heights=cells.slice(0,16).map(i=>{const a=i*2.4,r=Math.sqrt((i+.5)/16)*5000;return height(world[0]+Math.cos(a)*r,world[2]+Math.sin(a)*r)})
      valley={at:[world[0],world[2]],y:Math.max(0,heights.sort((a,b)=>a-b)[4])+20}
    }
    return valley.y
  }
  // The heights in the world under which no cloud hangs, lumps included,
  // near the eye and anywhere. A place far over its land may have clouds
  // from farther away behind it when the light is low.
  const clear=()=>{
    const all=keyed[1]<.05?-1e9:(stats.base||stats.deep?stats.deep:1e9)-100+datum
    return [keyed[1]<.17?all:Math.max(all,under-100+datum),all]
  }
  // The shadow's rows for the world as it is now.
  function rows(out){
    const {world,drift:then}=shadeRows
    return shade.rows([world[0]+nearest(drift[0]-then[0]),world[1],world[2]+nearest(drift[1]-then[1])],keyed,{drift,top:stats.top+130,low:valleyAt(world),out})
  }
  return {ready,get built(){return built},get core(){return core},
    // All the pieces of a whole sky, for "work", and whether clouds that it
    // asked for are still on their way.
    get pieces(){return {parts:space.parts,lamps:space.lamps,strips:SHADE.strips,wide:FAR.strips,looks:REGION.cells,rounds:roundsOf(keyed[1],stats.top+130)}},
    get waiting(){return wants.size>0},
    space,air:airs,view,shade,dome,flashes,frame,rows,clear,weather,tune,
    setQuality(next){Object.assign(tune,tuned(next))},
    // Share of open sky and the light of the air under the rest, once
    // there has been a frame.
    get overhead(){return land&&{open:mean,glow:land.glow,murk:murk*dampAt(eye[1],floor)}},
    // Mean light on the six faces of a cube on low land and above the
    // lowest clouds, and the heights over the datum between which the one
    // turns into the other. Null before the first rays have come back.
    get around(){
      if(!around)return null
      const from=Math.max(valley.y,floor-150)
      return {low:fromLand(around.low,{ground:tables.ground??[.12,.12,.12],sunny:land.sun,open:mean}),high:around.high,from,to:Math.max(from+300,upper())}
    },
    // The flash of this frame, or null.
    get strike(){return strike},
    // How brightly the clouds are lit, to carry a picture from frame to frame.
    get lamp(){return light&&lampOf(light,land,sunlight)},
    get level(){return light?levelOf(this.lamp,sunlight):1},
    // How far the weather or the sun outruns real life, see view.js.
    get haste(){return haste},
    // Whether the light of the scene has to follow in the same frame.
    get swift(){return swift},
    // How bright the clear sky makes level land, now and in the last dome.
    get brightness(){return [bright,painted]},
    // How near the clouds are around a place in the world, see core.js.
    nearness:([x,y,z],out)=>core.nearness(home(x-drift[0]),y,home(z-drift[1]),out),
    within([x,y,z]){const {inside,water}=core.at(home(x-drift[0]),y,home(z-drift[1]));return inside>0&&water>.01},
    // How far the eye moved over the drifting clouds since "then".
    from:then=>[nearest(eye[0]-then[0]),eye[1]-then[1],nearest(eye[2]-then[2])],get eye(){return eye},get drift(){return drift},
    // What a game may ask, see answers.js. Null before the first frame.
    get answers(){return present&&answers},
    stats:()=>({...stats,...core?.stats(),filled,mean,through,murk,laps:lap,around:around&&{low:around.low[2],high:around.high[2],valley:valley.y,floor},bytes:space.bytes+airs.bytes+shade.bytes+dome.bytes+region.bytes+(ridges?.bytes??0)+(flashes?.bytes??0)+(view.size[0]?view.bytes:0)}),
    dispose(){gone=true;for(const v of [view,shade,dome,region,airs,resources,space,core,ridges,flashes])v?.dispose()}}
}
