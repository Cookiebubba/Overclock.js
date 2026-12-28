// The looks of the two effects, in particleLook's words, for a stone a
// hand wide (radius 0.1 m) that lands at 5 m/s: the emitter's scale grows
// their speed and the room they start in for larger and faster things.
//   drops  thrown up and outwards in a crown, falling back within a second
//   mist   what hangs over the place a moment longer
export const SPRAY={
  drops:{speed:[1.1,3.4],spread:.6,radius:.09,life:[.35,.9],gravity:9.81,drag:.35,size:[.011,.005],stretch:.025,
    colour:[[.86,.9,.94],[.8,.86,.92]],alpha:[.8,.3],fade:[.02,.3],collide:'die',lit:1},
  mist:{speed:[.2,.7],spread:.9,radius:.08,life:[.4,1],gravity:1.5,drag:3,turbulence:.4,size:[.03,.12],
    colour:[.9,.93,.96],alpha:[.07,0],fade:[.1,.6],lit:1},
}

// How many particles and how large an emitter a splash makes (plain
// numbers). radius: metres of what fell in; speed: m/s it landed at. The
// energy to throw liquid grows with the area struck and the speed, the
// height the crown reaches with the speed alone.
export function sprayOf({radius=.1,speed=5},{most=400}={}){
  const area=(Math.max(radius,0)/.1)**2,fast=Math.max(speed,0)/5
  // Slower than half a metre a second nothing leaves the surface.
  const thrown=Math.max(0,Math.min(1,(speed-.5)/1.5))
  const drops=Math.round(Math.min(most,48*area*fast)*thrown)
  return {drops,mist:Math.round(Math.min(most/8,5*Math.sqrt(area)*fast)*thrown),
    // Speeds follow the landing speed, the room they start in the size.
    scale:Math.max(.25,Math.min(4,Math.sqrt(fast*Math.sqrt(area))))}
}

// system: a particleSystem whose effects include the two names. ripples: a
// liquidRipples to hand every splash on to (rings and foam). ids: the first
// emitter id used; two are taken a splash and reused after `ring` splashes,
// so give a range no other emitter of the system uses.
// Returns {splash(e), count}: e = {x, y, z, radius, speed, time}, y the
// height of the surface there.
export function liquidSpray(system,{drops='drops',mist='mist',ripples=null,ids=1<<20,ring=4096,most=400}={}){
  for(const name of [drops,mist])if(name&&!system.effects.includes(name))throw RangeError(`liquidSpray: the particle system has no effect ${name}`)
  let count=0
  return {
    get count(){return count},
    splash(e){
      if(ripples)ripples.splash(e)
      const made=sprayOf(e,{most}),id=ids+(count++%ring)*2
      const time=e.time??system.time,position=[e.x,(e.y??0)+.02,e.z]
      if(drops&&made.drops)system.spawn({id,time,effect:drops,position,direction:[0,1,0],count:made.drops,scale:made.scale})
      if(mist&&made.mist)system.spawn({id:id+1,time,effect:mist,position,direction:[0,1,0],count:made.mist,scale:made.scale})
      return made
    }}
}

// Continuous spray where a suspended stream lands. Bigger air bubbles
// break up in a low crown. A small fraction drifts farther as mist.
export const PLUNGE={
  spume:{speed:[1.1,4.8],spread:.58,radius:.29,life:[.34,.95],gravity:9.81,drag:.75,
    size:[.014,.003],stretch:.011,colour:[1.22,1.35,1.42],alpha:[.84,.27],fade:[.025,.22],lit:1},
  mistCloud:{speed:[.45,1.9],spread:.54,radius:.31,life:[.7,1.8],gravity:.07,drag:1.25,
    turbulence:.94,swirl:1.42,size:[.13,.72],colour:[1.18,1.28,1.37],alpha:[.022,0],fade:[.11,.63],lit:1}
}

function ramp(t){
  t=Math.max(0,Math.min(1,t))
  return t*t*(3-2*t)
}
// Group nearby lanes at the bottom of a fall. Keep one pair of emitters
// per half metre, with a shared budget of particles per second. mistShare
// is the maximum fraction spent on mist at a strong landing.
export function waterfallSpray(bands,{ids=1,rate=9400,mistShare=.32}={}){
  if(!Number.isInteger(ids)||ids<0||!Number.isFinite(rate)||rate<0||!Number.isFinite(mistShare)||mistShare<0||mistShare>1)
    throw RangeError('Invalid waterfall spray settings')
  const sites=[]
  let total=0
  for(const {dx,dz,cell,samples} of bands){
    const group=Math.max(1,Math.floor(.5/cell))
    for(let i=0;i<samples.length;i+=group){
      const lanes=samples.slice(i,i+group)
      let x=0,z=0,y=0,drop=0,flux=0
      for(const p of lanes){
        const v=p.flux*cell
        flux+=v;drop+=v*(p.top-p.bottom)
        x+=v*(p.x+dx*p.distance);z+=v*(p.z+dz*p.distance);y+=v*p.bottom
      }
      if(!(flux>0&&drop>0))continue
      // Low steps still throw small drops. A sustained fine plume also
      // needs enough energy per metre of ledge. Use discharge times head,
      // independent of how many cells cover the width of this site.
      const head=drop/flux,power=drop/(lanes.length*cell)
      const haze=mistShare*ramp((head-.8)/3)*ramp((power-.18)/1.45)
      const scale=Math.min(1.45,.36+.28*Math.sqrt(head))
      const amount=flux*scale*1650
      const position=[x/flux,y/flux+.13*scale,z/flux]
      const direction=[dx*.39,1,dz*.39]
      sites.push({position,direction,scale,amount,haze})
      total+=amount
    }
  }
  const events=[]
  for(const {position,direction,scale,amount,haze} of sites){
    const share=Math.floor(amount*Math.min(1,rate/total))
    const mist=Math.floor(share*haze)
    // A dry or mist-free emitter must not re-seed the next landing.
    if(share>mist)events.push({id:ids,effect:'spume',position,direction,scale,rate:share-mist})
    if(mist)events.push({id:ids+1,effect:'mistCloud',position,direction,scale,rate:mist})
    ids+=2
  }
  return events
}
