import {GRID} from './space-wgsl.js'
import {BEAT,flashesBetween} from './lightning.js'
import {colder,dull,rainfall,snowIn,stormsBetween,stormsOn,wetness,windNear} from './wind.js'
import {footOf,landHeight} from './bolt.js'
import {extrasAt,warmth} from './weather-state.js'
import {wetGround} from './ground.js'

// What a game may ask about the weather: rain, wind, clouds, lightning and
// what comes next. All of it follows from the shared weather, the shared time
// and the land, and nothing from graphics. So a server gives the answers that
// the machine of every player gives, see host.js.
const TILE=GRID.tile
const nearest=v=>v-TILE*Math.round(v/TILE),home=v=>v-TILE*Math.floor(v/TILE)
const closest=(v,e)=>e+nearest(v-e)
// The ways in which the wind looks for higher land.
const ROUND=[[1,0],[.707,.707],[0,1],[-.707,.707],[-1,0],[-.707,-.707],[0,-1],[.707,-.707]]

//   core     what cloudCrew in core.js returns
//   weather  the shared state, see weather-state.js
//   land     the heights of the game's land, or null
// Places are in the world. Heights count from the datum.
export function weatherAnswers({core,weather,land=null,datum=0}){
  const height=landHeight(land,datum),beats=new Map()
  let time=0,hour=null,hourly=0,now=null,air=0,known=0
  // How the day goes on with the shared time, taken over longer and longer
  // stretches. Whoever asks for what was hours ago needs it.
  let daily=0,paces=0,gone=0,went=0,due=0
  // The moment that all questions count from. "jump" says that the time did
  // not just go on. Returns the weather of that moment.
  function moment(t,h=null,jump=false){
    if(jump)beats.clear()
    if(h!=null&&hour!=null&&t!==time){
      // A day that somebody sets by hand does not go on like that.
      const day=h-hour-24*Math.round((h-hour)/24),pace=jump?0:day/(t-time)
      hourly=Math.abs(pace)<1?pace:0
      if(jump||t<time||Math.abs(hourly-daily)>.5*Math.abs(daily)+1e-4)gone=went=due=0
      if(!jump&&t>time&&Math.abs(pace)<1){
        gone+=t-time;went+=day
        if(gone>=due){due=2*gone;if(Math.abs(went/gone-daily)>.02*Math.abs(daily)+1e-7){daily=went/gone;paces++}}
      }
    }
    time=t;hour=h
    return now=weather.at(t,h)
  }
  const hourAt=t=>hour==null?null:hour+(t-time)*hourly
  const later=ahead=>ahead?weather.at(time+ahead,hourAt(time+ahead)):now
  const square=(x,z,w)=>[home(x-w.drift[0]),home(z-w.drift[1])]
  // The towers of all storms when a beat of their lightning begins. The
  // latest few that somebody asked for are kept.
  function storms(t){
    if(known!==weather.changes){known=weather.changes;beats.clear()}
    const all=beats.get(t)??core.cells(weather.at(t,hourAt(t)),t)
    beats.delete(t);beats.set(t,all)
    if(beats.size>12)beats.delete(beats.keys().next().value)
    return all
  }
  // What storms do at a place on the square. Between two beats they change
  // evenly, so it does not matter at which moments a machine asks.
  function stormy([x,z],t){
    const i=Math.floor(t/BEAT)
    return stormsBetween(storms(i*BEAT),storms((i+1)*BEAT),t/BEAT-i,x,z)
  }
  // All that the weather has at a place on the square, and how much of each
  // of its parts there is.
  function local(p,w=now,t=time){
    const shares=w.varied.includes(true)?core.shares(w,t,...p):null,storm=stormy(p,t),all=extrasAt(w,shares,storm.rain)
    // The air that comes down with a storm's rain is colder. "around" is how
    // warm it is where that has not come.
    return {...all,temperature:all.temperature-7*storm.cold,around:all.temperature,shares}
  }
  // How hard it rains at a place and how much of that is snow. It rains
  // from cloud that is deep enough, see "land" in space.js. Without a height
  // it is the rain on the ground.
  function falls(x,z,y=null){
    const p=square(x,z,now),{rain,drop,temperature}=local(p)
    const hard=rain>.002?rain*Math.max(0,Math.min(1,(core.rains(...p,y??undefined)-drop)/(drop*1.6))):0
    return {rain:wetness(hard),snow:hard>0?snowIn(colder(temperature,y??(land?height(x,z):0))):0}
  }
  // The wind near the land, see wind.js. Without a height it is the one on
  // the ground.
  function wind(x,z,y=null,ahead=0){
    const t=time+ahead,h=hourAt(t),w=later(ahead),p=square(x,z,w)
    // How much the place stands out from the land within a few kilometres.
    let open=0,up=y??10
    if(land){
      const own=height(x,z)
      let sum=0
      for(const [a,b] of ROUND)sum+=height(x+a*1500,z+b*1500)+height(x-b*3500,z+a*3500)
      open=Math.max(-1,Math.min(1,(own-sum/(2*ROUND.length))/250))
      up=y==null?10:y-own
    }
    return windNear({carries:w.wind,storms:stormy(p,t),x:p[0],z:p[1],time:t+air,seed:weather.seed,up,heat:h==null?.75:warmth(h),open,fierce:w.gusts})
  }
  // How much of each kind of weather there is, how hard it rains under its
  // deep clouds and how much of that is snow, how warm it is, how dull the air
  // is, and the wind that carries it all.
  function forecast(x,z,ahead=0,y=null){
    const w=later(ahead),own=local(square(x,z,w),w,time+ahead),{rain,shares:s}=own,shares={}
    const warm=colder(own.temperature,y??(land?height(x,z):0)),snow=snowIn(warm)
    w.names.forEach((k,i)=>{const v=(s?.[i]??1)*w.evens[i];if(v>.005&&k!=='mist')shares[k]=(shares[k]??0)+v})
    const [kind=null]=Object.entries(shares).sort((a,b)=>b[1]-a[1])[0]??[]
    return {kind,shares,rain:wetness(rain),rainfall:rainfall(rain),snow,temperature:warm,murk:dull(own,snow),wind:[...w.wind]}
  }
  // What rain and snow have left on the ground.
  const ground=wetGround({height,changed:()=>weather.changes+' '+paces,
    at(t){const h=hour==null?null:hour+(t-time)*daily,w=weather.at(t,h);return {w,t,hour:h,cells:core.cells(w,t)}},
    here({w,t,hour,cells},x,z){
      const p=square(x,z,w),storm=stormsOn(cells,...p),all=extrasAt(w,w.varied.includes(true)?core.shares(w,t,...p):null,storm.rain)
      return {rain:all.rain,temperature:all.temperature-7*storm.cold,murk:all.murk,hour,wind:.6*Math.sqrt(w.wind[0]**2+w.wind[1]**2)+Math.sqrt(storm.x**2+storm.z**2)}
    }})
  // The copy of a flash that is closest to a place, where it is in the
  // world, and what it strikes.
  function strike(f,[x,z]){
    const [dx,dz]=weather.drift(f.time),at={...f,x:closest(f.x+dx,x),z:closest(f.z+dz,z)}
    const foot=f.ground?footOf(at,height):null
    // Over high ground it begins higher up in the cloud.
    if(foot)at.y=Math.max(at.y,foot[1]+200)
    return {...at,at:[at.x,at.y,at.z],foot}
  }
  return {moment,storms,local,height,wind,forecast,strike,falls,
    wet:(x,z,ahead=0)=>ground(x,z,time+ahead),
    // Under a sky that stands still the gusts go on: with the shared time.
    blow(t){air=t-time},
    // Metres inside a cloud (negative outside), softness and water. How far
    // away the next one is, nobody knows beyond some five hundred metres.
    cloud(x,y,z){
      const p=square(x,z,now),{inside,soft,water}=core.at(p[0],y,p[1])
      return inside>-500?{inside,soft,water}:{inside:-500,soft:0,water:0}
    },
    // The lightning of a stretch of shared time that is no farther than
    // "reach" from a place.
    flashes:(from,to,place=[0,0],reach=40000)=>flashesBetween(storms,weather.seed,from,to).map(f=>strike(f,place)).filter(f=>Math.hypot(f.x-place[0],f.z-place[1])<=reach)}
}

// The functions that a game finds on its world, and on the weather of its
// server.
//   asks   gives the answers from above, or null while there are none
//   here   gives the shared time and the place {x,z} of the player, if any
//   point  makes a point of the kind that the game works with
export function weatherDesk({weather,asks,here,datum=0,point=p=>p}){
  const xz=p=>Array.isArray(p)?p:[p.x,p.z],up=p=>p.y==null?null:p.y-datum
  const next=at=>Math.max(at??here().time,weather.getState().steps.at(-1).at)
  const spot=v=>v&&point({x:v[0],y:v[1]+datum,z:v[2]})
  return {
    // Turn into another weather over so many seconds of the shared time. It
    // comes with its wind, or from:'everywhere' at once.
    setWeather(to,{over=600,at,from}={}){
      if(to&&typeof to==='object'&&Object.keys(to).every(k=>k==='coverage'||k==='offset')){
        const now=weather.current
        if(to.coverage==null)return
        to={...(typeof now==='string'?{kind:now}:now),cover:Math.min(2,to.coverage/.34)}
      }
      weather.set(to,{at:next(at),over,from,now:here().time})
    },
    // Turn some of the world's dials, like {storms:2,lightning:.5}, whatever
    // the weather is now and will be.
    setClimate(dials,{over=120,at}={}){weather.setClimate(dials,{at:next(at),over,now:here().time})},
    // Weather over one part of the world: a storm for a battle, clear air
    // over a town. "at" is a place, "radius" where it is half of what there
    // is. It comes over so many seconds, lasts, goes again, and travels with
    // the wind unless it "stays". Returns a number, to lift it early.
    placeWeather(kind,{at,from,...rest}={}){
      const {time,...where}=here()
      return weather.place(kind,{at:xz(at??where.at??{x:0,z:0}),from:from??time,now:time,...rest})
    },
    liftWeather:(id,{over=300,at}={})=>weather.lift(id,{at:at??here().time,over}),
    // The weather over a place, also ahead of time, and the systems that
    // travel over a changing world, for a game's own map of the weather.
    // "temperature" is in degrees Celsius, on the ground unless p has a y, and
    // "snow" the share of what falls there that is snow.
    weatherAt(p,{ahead=0}={}){return asks()?.forecast(...xz(p),ahead,up(p))??null},
    weatherSystems:({ahead=0}={})=>weather.systems(here().time+ahead),
    // The wind near the land, with the gusts of storms: x and z of the
    // moment in metres a second, "speed" its mean, "gust" the strongest that
    // comes by. A place with no y is on the ground.
    windAt(p,{ahead=0}={}){
      const w=asks()?.wind(...xz(p),up(p),ahead)
      return w?{x:w.x,z:w.z,speed:w.speed,gust:w.gust}:null
    },
    // How hard it rains or snows, 0 to 1 as it feels. A place with a y above
    // the cloud stays dry.
    rainAt(p){return asks()?.falls(...xz(p),up(p)).rain??0},
    // What rain and snow of the last hours have left on open ground: "water"
    // in millimetres that stands or clings there, up to 2, "snow" in
    // centimetres that lies on it, and "wet" from 0 to 1 as it looks.
    wetAt(p,{ahead=0}={}){
      const v=asks()?.wet(...xz(p),ahead)
      return v?{wet:Math.min(1,v.water/.3),...v}:{wet:0,water:0,snow:0}
    },
    // Metres inside a cloud, softness and water.
    cloudAt(p){return asks()?.cloud(p.x,p.y-datum,p.z)??{inside:-500,soft:0,water:0}},
    // Lightning that began after one shared time up to another, for thunder,
    // no farther than "reach" metres from a place. "strike" is the place on
    // the land that a flash hits, or null.
    lightning(from,to,{at,reach}={}){
      const place=at??here().at
      return (asks()?.flashes(from,to,place?xz(place):[0,0],reach??(place?40000:Infinity))??[])
        .map(({time,at,foot,ground,power})=>({time,ground,power,point:spot(at),strike:spot(foot)}))
    }
  }
}
