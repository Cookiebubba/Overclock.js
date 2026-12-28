import {moonSettings,moonWeight} from './moon.js'
import {starSettings} from './star-field.js'
import {earth} from './scattering.js'

// Scene-linear radiance per unit above-atmosphere illumination. The
// zenith colour is an art setting for the project's camera range.
export function nightSettings(input){
  if(input==null||input==='off')return null
  if(input==='on')input={}
  if(typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>k!=='zenith'&&k!=='stars'&&k!=='moon'))
    throw RangeError('Use night=on, off or a night sky profile')
  const {zenith=[.00016,.00027,.00046]}=input
  if(!Array.isArray(zenith)||zenith.length!==3||!Array.from(zenith).every(x=>Number.isFinite(x)&&x>=0&&x<=1))
    throw RangeError('Invalid night sky radiance')
  const stars=starSettings(input.stars)
  const moon=moonSettings(input.moon)
  return {zenith:[...zenith],...(stars?{stars}:{}),...(moon?{moon}:{})}
}

export const twilight=[Math.sin(Math.PI/180),Math.sin(Math.PI/30)]
export function nightWeight(y){
  const u=Math.max(0,Math.min(1,(-y-twilight[0])/(twilight[1]-twilight[0])))
  return u*u*(3-2*u)
}

// A thin emitting shell at 90 km and a diffuse background of unresolved
// stars. The van Rhijn factor increases the path through the shell near
// the horizon. Ground-level extinction comes from the same RGB table as
// the sun, without the solar disc clipping at the horizon.
// https://academic.oup.com/mnras/article/501/4/5443/6056493
export const shell=(earth.radius/(earth.radius+90))**2
export const airglow=.6
export function nightSky(air,settings){
  if(!settings)return null
  const top=air.sun.sample(0,1)
  const source=settings.zenith.map((v,i)=>v/top[i])
  function sky(up){
    const factor=(1-airglow)+airglow/Math.sqrt(1-shell*(1-up*up))
    return air.sun.read(Math.sqrt(up),0,[0,0,0]).map((x,i)=>x*source[i]*factor)
  }
  // Downward irradiance divided by pi. The ground, mist and clouds
  // need no extra texture or probe readback.
  const ambient=[0,0,0],steps=64
  for(let i=0;i<steps;i++){
    const u=(i+.5)/steps,light=sky(u)
    for(let c=0;c<3;c++)ambient[c]+=light[c]*2*u/steps
  }
  const {moon}=settings,light=[0,0,0]
  function addFill(rgb,y,scale=1,h=0){
    if(moon){
      const weight=moonWeight(y)
      if(weight){
        air.indirect.sample(h,-y,light)
        for(let c=0;c<3;c++)rgb[c]+=light[c]*moon.irradiance[c]*weight
      }
    }
    const f=nightWeight(y)*scale
    for(let i=0;i<3;i++)rgb[i]+=ambient[i]*f
    return rgb
  }
  return {settings,source,ambient,addFill,sky}
}
