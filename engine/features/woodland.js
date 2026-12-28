import {plantParts} from '../src/plant-model.js'
import {leafMaterial} from '../src/render/leaf.js'
import {surfaceGather} from '../src/render/surface-gather.js'

// One static model per level, with independent textures. Mark leaf sheets
// with alphaTest. For trees, supply fractional coverage, crown margin in
// metres and the trunk material name if it doesn't contain "_bark".
export async function woodlandModel({id,files,height,coverage,margin,mask,detail={},stem,branch},load,
  {leaves=true,leafFilter=[.62,.72,.42],screenWeight=1,indirect=false,filter='load',tint=true}={}){
  if(!files?.length)throw Error('Expected woodland detail levels for '+id)
  const tree=coverage!=null
  const levels=await Promise.all(files.map(async (file,level)=>{
    const g=await load(file)
    const parts=plantParts(g.scene)
    for(const part of parts){
      const m=part.material
      if(!m.map||!m.normalMap)throw Error('Incomplete woodland material '+m.name)
      if(m.alphaTest>0){
        if(tree)part.crown={coverage,margin}
        part.material=leaves?leafMaterial(m,{filter:leafFilter,indirect}):m.clone()
        // Use the base map alone where live lighting supplies the shade.
        if(!tint)part.material.vertexColors=false
        if(mask)part.material.alphaTest=mask.alpha[level]
        if(screenWeight!==1||filter==='linear')surfaceGather(part.material,screenWeight,{filter})
      }else if(stem?m.name===stem:/_bark(?:_|$)/.test(m.name))part.stem=true
      else if(branch?m.name===branch:/_branch(?:_|$)/.test(m.name))part.branch=true
    }
    if(parts.filter(p=>p.material.alphaTest>0).length!==1||tree&&!parts.some(p=>p.stem))
      throw Error('Incomplete woodland model '+id)
    return parts
  }))
  if(mask)detail={...detail,thresholds:mask.thresholds,shadowThresholds:mask.shadowThresholds}
  return {id,levels,detail,height,tree}
}
