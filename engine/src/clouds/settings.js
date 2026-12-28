import {CLIMATE,DIALS,KINDS,LIMITS} from './kinds.js'

// Everything about the weather that can be set, in words and with its range,
// as plain data. An editor builds its sliders from it, and an agent reads
// what there is instead of guessing. The ranges are those that are checked
// when weather is set.
const KIND={
  clear:'almost nothing, a little ice far above',
  fair:'separate heaps with level bases and blue between them',
  streets:'rows of heaps along a fresh wind',
  towering:'tall heaps that still grow',
  storm:'towers under a spreading anvil, rain, dull air',
  broken:'a layer of rolls and lumps with gaps',
  overcast:'a closed grey layer',
  rain:'a deep, dark layer that rains',
  sea:'cloud that fills the valleys and leaves the peaks in the sun',
  mist:'ground mist around dawn that burns off in the morning',
  mackerel:'fields of small cells at middle height',
  feathers:'ice far above, drawn out into long fibres',
  veiled:'an even veil of ice with a ring around the sun',
  changing:'a whole world of weather that goes on by itself'
}
const DIAL={
  storms:['Storms','how often storms come'],
  stormSize:['Storm size','how wide and high they get'],
  stormVariety:['Storm variety','how much one differs from the next'],
  cascade:['Cascades','how many smaller towers step up to them'],
  lightning:['Lightning','how often they flash'],
  variety:['Cloud variety','how much all clouds gather and differ from place to place'],
  rain:['Rain','how hard it rains where it rains'],
  gusts:['Gusts','how hard storms blow over the land'],
  wind:['All winds','how fast everything travels, against the wind each weather has'],
  fronts:['Fronts','how often fronts and lows cross a changing world'],
  systemSize:['System size','how large the systems of a changing world are'],
  temperature:['Temperature','how warm a fair day is at the datum','°C']
}
// The sorts of storm that a game can place, as its "build".
const STORM={
  low:'a low one in cool air that hardly reaches the lid',
  tower:'a single tower that rains itself out',
  family:'new towers rise beside those that die',
  line:'a row of towers under one long roof',
  giant:'one huge tower with a long stair of others up to it'
}
const NUMBER={
  region:['how wide the areas are in which clouds gather','m'],
  contrast:['how much more grows in them than between them'],
  change:['how long it takes until they are others','s'],
  lean:['how far tall clouds lean with the wind'],
  heap:['how many separate heaps there are'],
  spacing:['how far apart they stand','m'],
  narrow:['width of the smallest heaps','m'],
  wide:['width of the largest heaps','m'],
  squat:['height of the small ones against their width'],
  tall:['height of the large ones against their width'],
  base:['height over the datum at which heaps and storms begin','m'],
  life:['how long a heap lasts','s'],
  rows:['heaps in streets along the wind, a layer in long rolls'],
  fray:['how torn the rims of heaps are'],
  layer:['how much of the sky a layer covers, closed from about 1.2 on'],
  cell:['how large its lumps are','m'],
  thick:['how thick it is','m'],
  floor:['height over the datum at which it begins','m'],
  smooth:['how smooth it is'],
  linger:['how long its lumps last','s'],
  load:['how much water it holds'],
  level:['how even its top lies under the warm air above'],
  storm:['how many storms there are'],
  girth:['how wide their towers usually get','m'],
  summit:['how high they usually reach','m'],
  spread:['how far their anvils spread'],
  varied:['how much one storm differs from the next'],
  cascade:['how many smaller towers step up to them'],
  flashes:['how often they flash'],
  gusts:['how hard they blow over the land'],
  variety:['how much clouds differ and gather from place to place'],
  daily:['how far the hour of the day is followed'],
  mid:['how much of the sky has small cells at middle height'],
  midHeight:['how high those are','m'],
  midThick:['how thick they are','m'],
  fall:['how many of them trail streaks of falling ice'],
  high:['feathers of ice far above'],
  veil:['an even veil of ice'],
  highHeight:['how high the ice is','m'],
  rain:['how hard it rains, 1 is a good shower'],
  drop:['only cloud deeper than this rains','m'],
  murk:['how dull the air near the land is','1/km'],
  land:['how much the mountains count'],
  cap:['smooth caps, plumes and lenses at the mountains'],
  wisps:['wisps on wet slopes'],
  cling:['how closely a layer follows the valley floors'],
  scud:['torn cloud that races along under dark bases'],
  dew:['mist on low ground before dawn'],
  temperature:['how warm it is at the datum by day','°C']
}

// {kinds:{fair:{tells,wind,numbers}},climate:{storms:{title,tells,min,max,
// usual,unit,fine}},numbers:{base:{tells,min,max,unit,fine}},cover:{…},
// wind:{…},storms:{giant:{tells}}}
// "fine" says that most of what one wants lies near the lower end.
export function weatherSettings(){
  const span=([min,max],unit='')=>({min,max,unit,fine:min>0?max/min>20:min===0&&max>=10})
  return {
    kinds:Object.fromEntries(Object.entries(KIND).map(([k,tells])=>{
      const {wind=[6,2],...numbers}=KINDS[k]??{}
      return [k,{tells,wind:[...wind],numbers}]
    })),
    climate:Object.fromEntries(Object.entries(DIAL).map(([k,[title,tells,unit]])=>[k,{title,tells,usual:CLIMATE[k],...span(DIALS[k],unit)}])),
    numbers:Object.fromEntries(Object.entries(NUMBER).map(([k,[tells,unit]])=>[k,{tells,...span(LIMITS[k],unit)}])),
    cover:{tells:'more or less of the same weather',usual:1,...span([0,2])},
    wind:{tells:'along X and Z, for clouds up to middle height',...span([-80,80],'m/s')},
    storms:Object.fromEntries(Object.entries(STORM).map(([k,tells])=>[k,{tells}]))
  }
}
