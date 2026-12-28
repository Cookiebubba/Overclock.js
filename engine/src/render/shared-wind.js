// One wind for a whole world: for blades and stalks, the small waves of its
// waters, mist and spray, and for its clouds when it has any.
//
//   const wind = sharedWind({velocity: [4, 1.5]})      m/s along x and z, near the ground
//   groundCover(..., {wind: {speed, strength, gusts, size, from: wind}})
//   const world = await createWorld({..., wind})
//   wind.at(time)   {velocity, speed, along, drift}
//
// A world with weather makes its wind follow it (clouds/weather-state.js):
// it blows where the clouds go, `share` as fast because the ground holds it
// back, and turns and freshens with them. It depends on nothing but the time
// that all players share, in seconds, so all of them see the same gust at
// the same place. Storms add the wind of their own (clouds/wind.js), as it is
// where the eye is: near one a gust is a matter of each player's own place.
//
// drift: how far the air has gone since that time began, in metres. Whatever
// travels with the wind (gusts, ripples, shreds of mist) is moved by it.
// Speed times time would throw all of it somewhere else as soon as the wind
// turns. pace: how much faster than life the shared time runs, as in a
// time-lapse of the sky. Near the ground gusts keep their own pace. Where
// somebody may change it while it runs, or stop it, it is an object: get()
// says how fast it runs now, 0 while it stands, and now is the page's own
// time. The gusts then go on from where they are.
// Seconds without a frame after which nobody expects a gust to go on.
const LEAP=45
const pair=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)

export function sharedWind({velocity=[3.2,1.4],share=.9,pace=1}={}){
  if(!pair(velocity))throw RangeError('A wind has a speed along x and one along z, in metres a second')
  if(!(share>=0&&share<=2))throw RangeError('The share of the wind near the ground goes from 0 to 2')
  const paced=typeof pace?.get==='function'
  if(!paced&&!(pace>0&&Number.isFinite(pace)))throw RangeError('The pace of the wind is above 0')
  let weather=null,storms=null,known=null,when=null,life=null,step=0,blown=[0,0],rate=paced?pace.get():pace,gone=null,onward=[0,0]
  // How far the wind alone has moved the air. All players find the same.
  const way=(own,time,life)=>own?rate?own.drift.map(x=>x*share/rate):own.velocity.map(x=>x*share*life):velocity.map(x=>x*life)
  function at(time){
    if(!Number.isFinite(time))throw RangeError('Invalid wind time')
    const now=paced?pace.now:time/pace,next=paced?pace.get():pace
    if(known&&when===time&&life===now&&rate===next&&step===weather?.changes)return known
    if(gone&&(next!==rate||!next&&step!==weather?.changes)){
      rate=next
      const then=way(weather?.wind(when),when,life);onward=gone.map((x,i)=>x-then[i])
    }
    const own=weather?.wind(time),extra=own&&storms?.()||[0,0],past=now-life
    const v=(own?own.velocity.map(x=>x*share):velocity).map((x,i)=>x+extra[i]),speed=Math.hypot(...v)
    // How far storms have moved the air can only be added up on the way. A
    // leap in time starts it again.
    blown=when===null||past<0||past>LEAP?[0,0]:blown.map((x,i)=>x+extra[i]*past)
    when=time;life=now;step=weather?.changes
    gone=way(own,time,now).map((x,i)=>x+onward[i])
    return known=Object.freeze({velocity:v,speed,along:speed>1e-6?v.map(x=>x/speed):[1,0],drift:gone.map((x,i)=>x+blown[i])})
  }
  return {at,
    // weather: a weatherState, or null to go back to the wind of its own.
    // near: a function that returns what storms add at the eye, [x,z] in
    // metres a second, or null.
    follow(next,near=null){weather=next?.wind?next:null;storms=near;known=gone=null;blown=[0,0]},
    get follows(){return weather},
    // The wind the clouds would have in it, high above the ground.
    get aloft(){return share?velocity.map(x=>x/share):[0,0]}}
}

// The weather that a world with this wind asks the clouds for. Fair weather
// starts with the wind of the game, one that is asked for by name brings its own
// (a storm blows), and a saved sky is as it was.
export const weatherIn=(asked,wind)=>asked&&wind&&!asked.picture&&(asked.kind??'fair')==='fair'&&
  asked.wind==null&&!asked.set&&!asked.weather?{...asked,wind:wind.aloft}:asked

// How far things bend at so many times the speed their strength was set for.
// Twigs and blades give way, so it grows less than the force of the wind.
export const bending=ratio=>Math.min(2.2,Math.max(0,ratio)**1.4)
