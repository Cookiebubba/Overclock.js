// A full moon opposite the sun. Switch the single shadow-casting
// directional light only once the sun has set even at cloud height
// (8 km at most for the cloud layer's centre). Neither beam is lit
// at the switch. The upper atmosphere still scatters both.
export const moonrise=[Math.sin(3.3*Math.PI/180),Math.sin(6*Math.PI/180)]
export function moonSettings(input){
  if(input==null||input==='off')return null
  if(input==='on')input={}
  if(typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>k!=='irradiance'))
    throw RangeError('Use a full moon profile')
  const {irradiance=[.0016,.002,.0026]}=input
  if(!Array.isArray(irradiance)||irradiance.length!==3||
    ![...irradiance].every(x=>Number.isFinite(x)&&x>=0&&x<=1))
    throw RangeError('Invalid lunar irradiance')
  return {irradiance:[...irradiance]}
}

export function moonWeight(y){
  const u=Math.max(0,Math.min(1,(-y-moonrise[0])/(moonrise[1]-moonrise[0])))
  return u*u*(3-2*u)
}

// Use this direction with sunGrid or a project's own light placement.
// Keep the original solar direction for twilight and the stellar frame.
export function skyKey(toSun,moon,out){
  if(!toSun?.isVector3||toSun===out||!(toSun.lengthSq()>0&&Number.isFinite(toSun.lengthSq())))
    throw RangeError('Supply a separate direction to the sun')
  out.copy(toSun).normalize()
  if(moon&&moon!=='off'&&out.y<-moonrise[0])out.negate()
  return out
}

export function beam(air,moon,h,y,out){
  if(!moon||y>=-moonrise[0])return air.sun.sample(h,y,out)
  const rgb=air.sun.sample(h,-y,out),weight=moonWeight(y)
  for(let i=0;i<3;i++)rgb[i]*=moon.irradiance[i]*weight
  return rgb
}
