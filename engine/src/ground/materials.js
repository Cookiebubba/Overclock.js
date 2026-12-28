import {MATTER} from '../physics/matter.js'

// SI units. Density is bulk kg/m³ before pressing. Packing is the maximum
// fraction of loose volume lost to air gaps. Stickiness and crust resist
// shear, hardness sets the pressure scale in kPa. Repose is in degrees.
// Drift is mm/s at 10 m/s, fill a creep rate /s, melt mm/(s °C), freeze
// the fraction of wet pores that freezes per second and degree of frost.
// Colours are linear reflectances before wetting.
const defaults={
  grain:.00035,repose:33,stickiness:.03,packing:.14,hardness:42,crust:0,
  wetness:0,drift:.32,fill:.13,melt:0,freeze:.016,snow:false,
  colour:[.59,.415,.228],roughness:.86
}

function preset(like,values){
  const m={...MATTER[like],...defaults,...values}
  Object.freeze(m.colour)
  return Object.freeze(m)
}

export const groundMaterials=Object.freeze({
  drySand:preset('sand',{}),
  wetSand:preset('sand',{density:1870,wetness:.88,roughness:.68,repose:47,
    stickiness:.54,packing:.07,hardness:66,fill:.006,drift:.025}),
  powder:preset('snow',{snow:true,density:102,grain:.00085,repose:41,stickiness:.27,
    packing:.69,hardness:9,fill:.025,drift:1.7,melt:.024,freeze:.045,
    colour:[.91,.952,.985],roughness:.76}),
  packedSnow:preset('snow',{snow:true,density:430,grain:.0012,repose:57,stickiness:.62,
    packing:.19,hardness:72,crust:.52,fill:.003,drift:.07,melt:.009,freeze:.058,
    colour:[.77,.85,.92],roughness:.55}),
  ice:preset('ice',{snow:true,grain:.001,density:917,repose:78,stickiness:.96,packing:.018,
    hardness:1500,crust:1,fill:0,drift:0,melt:.006,freeze:.08,
    colour:[.4,.61,.72],roughness:.19}),
  slush:preset('snow',{snow:true,density:650,grain:.003,repose:23,stickiness:.23,
    packing:.26,hardness:16,wetness:.93,fill:.52,drift:0,melt:.016,freeze:.04,
    colour:[.61,.69,.74],roughness:.53}),
  mud:preset('mud',{grain:.00011,repose:35,stickiness:.61,packing:.21,hardness:18,
    wetness:.78,drift:0,fill:.12,colour:[.156,.082,.043],roughness:.54}),
  gravel:preset('gravel',{grain:.014,repose:39,stickiness:.02,packing:.08,
    hardness:104,drift:0,fill:.012,colour:[.32,.27,.23]}),
  ash:preset('soil',{grain:.00016,density:510,repose:32,stickiness:.1,packing:.48,
    hardness:13,drift:2.4,fill:.18,colour:[.173,.163,.154],roughness:.95})
})

export function range(value,name,lo,hi){
  if(!Number.isFinite(value)||value<lo||value>hi)throw RangeError('Invalid ground '+name)
  return value
}

// A game may keep fracture, appearance and physics properties in this same
// record. Select only the keys understood by matterTable for rigid bodies.
export function groundMaterial(input='drySand'){
  const {like=input.loose??'drySand',...overrides}=typeof input==='string'?{like:input}:input
  if(!Object.hasOwn(groundMaterials,like))throw RangeError('Unknown ground '+like)
  const m={...groundMaterials[like],...overrides}
  for(const k of ['stickiness','packing','crust','wetness','roughness','bounce','soak'])
    range(m[k],k,0,k==='packing'?.95:1)
  for(const k of ['drift','fill','melt','freeze','friction','roll','wall'])range(m[k],k,0,1000)
  range(m.grain,'grain',.000001,.2)
  range(m.repose,'repose',0,89)
  range(m.hardness,'hardness',.01,1000000)
  range(m.density,'density',1,50000)
  if(typeof m.snow!=='boolean'||!Array.isArray(m.colour)||m.colour.length!==3)throw RangeError('Invalid ground material')
  for(const c of m.colour)range(c,'colour',0,1)
  return {...m,colour:[...m.colour]}
}

export function groundMatter(material){
  const m=groundMaterial(material)
  return Object.fromEntries(Object.keys(MATTER.plain).map(k=>[k,m[k]]))
}
