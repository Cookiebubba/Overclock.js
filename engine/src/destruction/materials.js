// Game tuning, in metres, seconds and joules. Keep the same plain record
// for the solid, the painter and what collects the chips on the ground.
import {MATTER} from '../physics/matter.js'
import {number,whole,vector} from '../physics/turns.js'

const solid=(kind,pattern,strength,pitch,reach,dust,splinters,skin,inside)=>({
  ...MATTER[kind],kind,pattern,strength,pitch,reach,dust,splinters,skin,inside,
  support:pattern==='radial'?['left','right','top','base']:['base'],
  limit:512,life:10,crumb:.048,crush:kind==='wood'?6:3,loose:'gravel'
})

export const BREAKABLE={
  brick:solid('brick','courses',85,.24,.31,1,8,0xb26347,0xd08c64),
  wood:solid('wood','grain',55,.095,.46,.32,34,0x996240,0xe7bb82),
  glass:solid('glass','radial',6,.21,.55,.04,26,0xafdae0,0xc4fff5),
  concrete:solid('concrete','aggregate',160,.21,.38,1.5,12,0xa2a19a,0x716c65),
  stone:solid('stone','aggregate',220,.32,.37,.8,8,0x777774,0xb1a99b)
}

export function recipe({material='brick',size=[3,2,.14],seed=1}={}){
  const given=typeof material==='string'?{kind:material}:material
  if(!Object.hasOwn(BREAKABLE,given.kind))throw RangeError('Unknown breakable material '+given.kind)
  const m={...BREAKABLE[given.kind],...given}
  // A ground recipe can also carry the bulk density of the loose pile.
  m.solidDensity=number(m.solidDensity??m.density,'solidDensity',.001,1e6)
  if(!['courses','grain','radial','aggregate'].includes(m.pattern))throw RangeError('Unknown crack pattern '+m.pattern)
  for(const key of ['pitch','density','strength','life','reach','dust','crumb','crush','friction','bounce']){
    m[key]=number(m[key],key,['pitch','density','strength'].includes(key)?.001:0,1e6)
  }
  whole(m.splinters,'splinters',0,1024)
  whole(m.limit,'limit',m.pattern==='radial'?4:1,4096)
  if(!Array.isArray(m.support)||!m.support.every(s=>['left','right','top','base','front','back'].includes(s)))
    throw RangeError('support must be a list of faces')
  m.support=[...m.support]
  const dimensions=vector(size,'size',1000)
  if(dimensions.some(s=>s<.002))throw RangeError('Expected a size of at least 2 mm')
  return {material:m,size:dimensions,seed:whole(seed,'seed')}
}

export {randomStream} from '../procedural.js'
