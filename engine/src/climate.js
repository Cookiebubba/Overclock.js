// Weather is map state. Presets only supply rendering capabilities. Keep
// artist-facing controls stable when changing the cost of those capabilities.
const clear={rain:false,rainImpacts:false,rainRipples:false,snowfall:false,frost:false,
  wetness:false,puddles:false,weathering:false,fog:false,heightFog:false,groundMist:false,channelMist:false,
  volumetrics:false,froxelFog:false,lightShafts:false,clouds:false,volumetricClouds:false,cloudBanks:false,
  storm:false,wind:false,leaves:false,spray:false,lightning:false,twilight:false,lensGlare:false}
const overcast={...clear,clouds:true,volumetricClouds:true,cloudBanks:true,wind:true,
  fog:true,heightFog:true,volumetrics:true,froxelFog:true,weathering:true,leaves:true}
const rain={...overcast,rain:true,rainImpacts:true,rainRipples:true,wetness:true,puddles:true,lightShafts:true,
  groundMist:true,channelMist:true,twilight:true,spray:true,lensGlare:true}
export const weatherStates={
  clear,off:clear,overcast,rain,fog:{...overcast,groundMist:true,channelMist:true},storm:{...rain,storm:true,lightning:true},
  snow:{...overcast,snowfall:true,frost:true,groundMist:true,lightShafts:true},
  night:{...clear,twilight:true,fog:true,heightFog:true,volumetrics:true,froxelFog:true,wind:true,leaves:true}
}
export const weatherKeys=Object.keys(clear)
export const preserveOnPreset=[...weatherKeys,'reserveHighLayout','skyContinuity','mapModules','moduleBudgetMs','actors','viewmodel','effects','water','roadRain','slopeWater','propLights','lanterns','sun','sky','dressing']

export function weatherFor(name){
  if(!Object.hasOwn(weatherStates,name))throw RangeError('Unknown weather '+name)
  return {...weatherStates[name]}
}
export function climateControls(s,name){
  let current=name
  Object.defineProperties(s,{
    weather:{get:()=>current,set:value=>{Object.assign(s,weatherFor(value));current=value}},
    timeOfDay:{get:()=>s.twilight?'night':'day',set:value=>{
      if(!['night','day'].includes(value))throw RangeError('Expected day or night')
      s.twilight=value==='night'
    }}
  })
  return s
}

export function sceneOptions(params,switches){
  const options={preset:params.get('quality')||params.get('q')||'high',weather:params.get('weather')||'rain'}
  if(params.has('timeOfDay'))options.timeOfDay=params.get('timeOfDay')
  for(const name of switches)if(params.has(name))options[name]=!['0','false','off','no'].includes(params.get(name).toLowerCase())
  if(params.has('snow'))options.snowfall=options.frost=true
  return options
}
export function flash(time){
  const t=time%12.7
  return Math.exp(-Math.abs(t-3.42)*30)*2.4+Math.exp(-Math.abs(t-3.73)*10)*1.5
}

// Extinction per metre at the valley floor, scale height in metres,
// overcast amount and extra cloud mass. Shared by sky and distant surfaces.
const dry={density:.00068,height:305,cover:0,mass:0}
const none={density:0,height:345,cover:0,mass:0}
const weatherAir={
  clear:dry,off:none,
  overcast:{density:.0019,height:245,cover:.32,mass:.033},
  rain:{density:.00332,height:243,cover:.265,mass:.03},
  fog:{density:.0056,height:242,cover:.76,mass:.1},
  snow:{density:.0031,height:254,cover:.49,mass:.031},
  storm:{density:.005,height:295,cover:.55,mass:.088},
  night:{density:.0019,height:235,cover:.08,mass:0}
}
export function airProfile(s){
  if(!s.skyContinuity||s.weather==='off')return none
  if(!s.fog)return dry
  return weatherAir[s.weather]??dry
}
