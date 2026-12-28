import {packPlant,unpackPlant} from './plant-shape.js'
import {blanketFlower} from './blanket-flower.js'
import {yarrow,harebell} from './wildflowers.js'
import {willow} from './willow.js'
import {huckleberry} from './huckleberry.js'
import {bunchberry} from './bunchberry.js'
import {shortFescue} from './short-fescue.js'
import {sedgeSpike} from './sedge-spike.js'
import {mossCampion} from './moss-campion.js'
import {mountainHeath} from './mountain-heath.js'
import {mountainAvens} from './mountain-avens.js'
import {featherMoss} from './feather-moss.js'
import {ladyFern} from './lady-fern.js'
import {lingonberry} from './lingonberry.js'
import {grassEar,grassPanicle} from './grass-seed.js'

const shapes={blanket:blanketFlower,yarrow,harebell,grassEar,grassPanicle,lingonberry,bunchberry,ladyFern,huckleberry,willow,featherMoss,mountainAvens,mountainHeath,mossCampion,sedgeSpike,shortFescue}

function herbShape({asset,form,forms,traits},library={}){
  const make=Object.hasOwn(library,asset)?library[asset]:Object.hasOwn(shapes,asset)&&shapes[asset]
  if(typeof make!=='function')throw Error('Missing herb shape '+asset)
  return traits?make(form,forms,traits):make(form,forms)
}

// The number of meshes follows the screen size thresholds. The
// camera and the light can switch at different projected sizes.
function levelCount(detail){
  const {thresholds,shadowThresholds}=detail??{}
  const n=thresholds?.length??3
  if(thresholds!==undefined&&!Array.isArray(thresholds)||
    shadowThresholds!==undefined&&(!Array.isArray(shadowThresholds)||shadowThresholds.length!==n))
    throw RangeError('Incompatible herb detail thresholds')
  return n+(detail?.closeRadius===undefined?1:2)
}

// The worker needs only names, form indices and shape traits. Density, terrain,
// material settings and live textures stay with the caller.
export function growHerbs(recipe){
  const models=recipe.map(row=>{
    const {shape,height,detail}=herbShape(row)
    const levels=Array.from({length:levelCount(detail)},(_,i)=>packPlant(shape(i)))
    return {height,detail,levels}
  })
  return {key:JSON.stringify(recipe),models}
}

// Optional caller-supplied plant library. Shapes are built once in
// metres. Use indexed positions, normals and linear pigment colours.
export function herbModels(source,material,library={},prepared){
  if(prepared&&(Object.keys(library).length||prepared.key!==JSON.stringify(source.models)||
    prepared.models?.length!==source.models.length||!source.models.every((_,i)=>{
      const m=prepared.models[i]
      return m?.levels?.length===levelCount(m?.detail)
    })))
    throw Error('Prepared herb shapes do not match the plant library')
  return source.models.map((row,index)=>{
    const {asset,id,form}=row
    const ready=prepared?.models[index]
    const {shape,height,detail:settings}=ready??herbShape(row,library)
    const surface=typeof material==='function'?material(id):material
    const levels=Array.from({length:levelCount(settings)},(_,i)=>{
      const geometry=ready?unpackPlant(ready.levels[i]):shape(i)
      if((surface?.map||surface?.normalMap)&&!geometry.attributes.uv)
        throw Error('Missing herb texture coordinates for '+asset)
      const {position,sheetLight}=geometry.attributes
      if(surface?.userData?.sheetLight&&(!sheetLight||sheetLight.itemSize!==2||sheetLight.count!==position.count))
        throw Error('Missing herb transmission weights for '+asset)
      return [{geometry,material:surface}]
    })
    const detail={thresholds:[384,118,42],minShadowPixels:11,...settings}
    detail.shadowThresholds??=detail.thresholds.length===3?[219,62,21]:detail.thresholds
    return {id:id+'-'+form,height,levels,detail,tinted:true}
  })
}
