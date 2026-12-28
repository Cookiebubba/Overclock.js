import {Box3} from "../../node_modules/three/build/three.webgpu.js"
import {packPlant,unpackPlant,plantBuffers} from './plant-shape.js'
import {coniferSpray} from './conifer-spray.js'
import {sprayGrid} from './spray-anchors.js'
import {imprintLevels,sprayImprint} from './spray-imprint.js'

// Only the atlas layout and the spray settings affect this work.
// It can start before the host trees are loaded or shaped.
export function sprayPlans(source,{atlases,needle,width,pitch,leaderClearance}){
  if(!Array.isArray(atlases)||!Array.from(atlases).every(a=>Array.isArray(a?.assets)&&a.assets.length))
    throw RangeError('Invalid spray atlases')
  const layout=source.models.map(({asset})=>atlases.find(p=>p.assets.includes(asset)))
  const plans=[...new Set(layout.filter(Boolean))]
  const recipe={needle,width,pitch,leaderClearance,atlases:plans.map(plan=>{
    sprayGrid(plan)
    if(plan.joinLeaders!==undefined&&(!Array.isArray(plan.joinLeaders)||
      !Array.from(plan.joinLeaders).every(asset=>plan.assets.includes(asset))))
      throw RangeError('Invalid leader assets')
    const {tiles,pendant,spines,imprint,relief=1,keepLeaders}=plan
    if(keepLeaders!==undefined&&(typeof keepLeaders!=='boolean'||
      keepLeaders&&!plan.joinLeaders?.some(asset=>plan.quads?.[asset])))
      throw RangeError('Keeping leaders requires joined sheets and middle quads')
    if(spines!==undefined&&(!Array.isArray(spines)||!Array.from(spines).every(s=>tiles.some(row=>row.includes(s)))))
      throw RangeError('Invalid spray spines')
    if(!Number.isFinite(relief)||relief<0||relief>4)throw RangeError('Invalid spray relief')
    return {tiles,pendant,imprint,spines,keepLeaders}
  })}
  return {layout,plans,recipe}
}

export function growSprays(recipe){
  const styles=new Map(),models=[],radii=[],axes=new Map()
  const traced=new Set(recipe.atlases.flatMap(plan=>plan.imprint?plan.spines??[]:[]))
  for(const {tiles} of recipe.atlases)for(const style of tiles.flat())if(!styles.has(style)){
    const forms=[]
    for(const length of [.15,.335,.67]){
      const {shape,detail}=coniferSpray(style,length,recipe)
      const box=new Box3()
      const levels=[0,1,2,3,4].map(i=>{
        const spine=i===1&&length===.67&&traced.has(style)?[]:undefined
        const geometry=shape(i,{spine})
        if(spine)axes.set(style,spine)
        box.union(geometry.boundingBox)
        return geometry
      })
      forms.push(models.length)
      radii.push(Math.hypot(...['x','y','z'].map(k=>Math.max(Math.abs(box.min[k]),Math.abs(box.max[k])))))
      models.push({id:style+'-'+length,levels,detail,tinted:true})
    }
    styles.set(style,forms)
  }
  const maps=recipe.atlases.map(plan=>plan.imprint===undefined?null:
    imprintLevels(plan,style=>models[styles.get(style)[2]].levels[1],axes))
  for(const model of models)model.levels=model.levels.map(packPlant)
  return {key:JSON.stringify(recipe),styles,models,radii,maps}
}

export function sprayBuffers({models,maps}){
  const buffers=plantBuffers(models)
  for(const levels of maps)if(levels)for(const {pigment,normal} of levels)
    buffers.push(pigment.buffer,normal.buffer)
  return buffers
}

export function sprayLibrary({recipe,plans},material,data){
  data??=growSprays(recipe)
  if(data.key!==JSON.stringify(recipe))throw Error('Spray library does not match the recipe')
  const {styles,radii}=data
  const models=data.models.map(m=>({...m,levels:m.levels.map(g=>[{geometry:unpackPlant(g),material}])}))
  const maps=new Map()
  for(const [i,plan] of plans.entries())if(data.maps[i])
    maps.set(plan,{...sprayImprint(data.maps[i]),relief:plan.relief??1})
  return {models,styles,radii,maps}
}
