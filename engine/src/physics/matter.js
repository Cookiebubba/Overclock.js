// What things are made of, as far as physics goes. Plain data: a game adds
// its own or changes these, and an editor can show and save them.
//
// density   kilograms in a cubic metre
// friction  of the material on itself. Two different ones: the root of both
//           multiplied, so rubber (1.2) on stone (.65) holds with .88.
// bounce    of the speed it hits something hard with, how much it leaves with
// soak      how much of any bounce it swallows, its own or another's: a rubber
//           ball does not come back from sand
// roll      what a ball or a capsule loses while rolling on it, as a part of
//           its radius. The larger of the two counts.
// wall      how thick the walls of a model are that is made of it, in metres: a
//           car is no block of steel, a bottle none of glass. 0: it is solid.
//           Only for what a mesh weighs, not for a box or a ball told in numbers.
import {number} from './turns.js'

export const MATTER={
  plain:{density:1000,friction:.6,bounce:.1,soak:0,roll:.01,wall:0},
  stone:{density:2650,friction:.65,bounce:.3,soak:0,roll:.01,wall:0},
  concrete:{density:2400,friction:.65,bounce:.2,soak:0,roll:.01,wall:0},
  brick:{density:1900,friction:.65,bounce:.2,soak:0,roll:.01,wall:0},
  marble:{density:2700,friction:.4,bounce:.4,soak:0,roll:.005,wall:0},
  wood:{density:600,friction:.45,bounce:.35,soak:0,roll:.01,wall:0},
  metal:{density:7850,friction:.45,bounce:.4,soak:0,roll:.004,wall:.002},
  gold:{density:19300,friction:.45,bounce:.2,soak:0,roll:.006,wall:0},
  glass:{density:2500,friction:.45,bounce:.65,soak:0,roll:.004,wall:.003},
  ice:{density:917,friction:.05,bounce:.3,soak:0,roll:.004,wall:0},
  rubber:{density:1100,friction:1.2,bounce:.78,soak:0,roll:.015,wall:.012},
  plastic:{density:950,friction:.35,bounce:.5,soak:0,roll:.01,wall:.003},
  bone:{density:1800,friction:.4,bounce:.3,soak:0,roll:.02,wall:0},
  flesh:{density:1010,friction:.6,bounce:.1,soak:.6,roll:.05,wall:0},
  cloth:{density:300,friction:.55,bounce:0,soak:.8,roll:.08,wall:.005},
  foam:{density:30,friction:.6,bounce:.3,soak:.3,roll:.05,wall:0},
  cork:{density:240,friction:.6,bounce:.5,soak:0,roll:.02,wall:0},
  grass:{density:1300,friction:.55,bounce:.1,soak:.5,roll:.07,wall:0},
  soil:{density:1500,friction:.7,bounce:.05,soak:.75,roll:.06,wall:0},
  gravel:{density:1700,friction:.7,bounce:.05,soak:.7,roll:.12,wall:0},
  sand:{density:1600,friction:.6,bounce:0,soak:.95,roll:.35,wall:0},
  mud:{density:1700,friction:.35,bounce:0,soak:1,roll:.4,wall:0},
  snow:{density:250,friction:.25,bounce:0,soak:1,roll:.25,wall:0}
}

const FIELDS=Object.keys(MATTER.plain)

// What people call meshes and materials that are made of these.
const CALLED={
  stone:'rock granite boulder cliff slate limestone sandstone basalt cobble cobblestone pebble flint',
  concrete:'cement asphalt tarmac road pavement sidewalk plaster stucco mortar',
  brick:'tile clay ceramic pottery',
  wood:'wooden timber plank log bark oak pine spruce fir birch beech walnut maple trunk branch crate barrel parquet',
  metal:'steel iron brass copper bronze aluminium aluminum chrome tin rust rusty',
  gold:'golden',glass:'window bottle',ice:'icicle glacier',rubber:'tire tyre',plastic:'vinyl',bone:'skull',flesh:'skin',
  cloth:'fabric leather carpet curtain linen cotton wool rug pillow cushion rope',
  grass:'lawn meadow moss turf',soil:'dirt earth ground',gravel:'scree shingle',sand:'beach dune',mud:'swamp',snow:'snowy'
}
const words=new Map(Object.entries(CALLED).flatMap(([name,list])=>list.split(' ').map(w=>[w,name])))

// The words of a name, those in the plural also in the singular.
const wordsOf=name=>name.split(/[^A-Za-z]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean).map(w=>w.toLowerCase()).flatMap(w=>w.endsWith('s')?[w,w.slice(0,-1)]:[w])
// The material a name speaks of, or null: "Oak_Wood_02" is wood, "office" is
// not ice. known: a Map or Set of the materials of the world.
export function matterCalled(name,known=new Set(Object.keys(MATTER))){
  if(!name)return null
  const each=wordsOf(name)
  for(const w of each)if(w!=='plain'&&known.has(w))return w
  for(const w of each)if(words.has(w)&&known.has(words.get(w)))return words.get(w)
  return null
}

// What a name says about whether anybody runs into it: 0 for leaves, water and
// air, 2 for what is made of something, null when it says neither. 1 when it
// says both: a pavement strewn with leaves is a pavement, the leaves of an oak
// are leaves, and only their shape tells (withoutLeaves() in coarse.js).
// cut: the material is cut out of flat cards. Then grass is no ground, and
// what is called leaves is leaves.
const SOFT=new Set('leaf leaves foliage needle twig frond sky skybox skydome skysphere cloud fog smoke flame'.split(' '))
const CARDS=new Set('grass flower plant fern ivy vine weed bush hedge shrub reed clover crop hair fur feather decal'.split(' '))
export function feltCalled(name,cut,known){
  const each=name?wordsOf(name):[],hard=matterCalled(name,known)
  if(each.some(w=>SOFT.has(w)||cut&&CARDS.has(w)))return hard&&!cut?1:0
  return hard?2:each.includes('water')?0:null
}

// The name that is given as `matter`, or nothing when it is a list with one for
// every triangle. A material cannot be made up on the way: that would be taken
// for no material at all.
export function nameOf(matter){
  if(matter==null||typeof matter==='string')return matter??undefined
  if(Array.isArray(matter)||ArrayBuffer.isView(matter))return undefined
  throw RangeError(`matter is the name of a material, not ${JSON.stringify(matter)}. What is different about one thing is said beside it, {matter:'wood',friction:.1}, and a material of the game's own in the settings of the world, matter:{oak:{like:'wood',density:750}}`)
}

// The table for a world: these, and what the game adds or changes. `like`
// takes everything not said from another: {oak:{like:'wood',density:750}}.
export function matterTable(own={}){
  const table=new Map(Object.entries(MATTER))
  for(const [name,given] of Object.entries(own)){
    const {like=table.has(name)?name:'plain',...rest}=given,from=table.get(like)
    if(!from)throw RangeError(`"${name}" is to be like "${like}", which is no material. Known: ${[...table.keys()].join(', ')}`)
    for(const [key,value] of Object.entries(rest)){
      if(!FIELDS.includes(key))throw RangeError(`Material "${name}": "${key}" is nothing physics knows. Known: ${FIELDS.join(', ')}`)
      number(value,`Material "${name}": ${key}`,0)
    }
    table.set(name,{...from,...rest})
  }
  if(table.size>255)throw RangeError('No more than 255 materials')
  return table
}
