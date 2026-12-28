import {packMap} from '../render/cutout.js'
export {packAlpha} from '../render/cutout.js'

// Older exports need just the names of the two maps. The standalone
// offline converter supplies the texture index directly for new exports.
function legacyMaps(text){
  const maps=new Map()
  let current
  for(const line of text.split(/\r?\n/)){
    const [key,...values]=line.trim().split(/\s+/)
    if(key.toLowerCase()==='newmtl'){
      current={}
      maps.set(values.join(' '),current)
    }else if(current&&key.toLowerCase()==='map_d')current.mapD=values.at(-1)
    else if(current&&key.toLowerCase()==='map_kd')current.mapKd=values.at(-1)
  }
  return maps
}

// Recover a legacy association only from a declared map_d. The converter
// may have resized it or changed the extension. Never guess at a neighbour
// in the glTF texture list or fetch a path out of the supplied package.
const stem=name=>name.replaceAll('\\','/').split('/').pop().replace(/\.[^.]+$/,'').toLowerCase()
export function opacityBindings(doc,legacy){
  const bindings=[],misses=[]
  if(doc.asset?.generator!=='engine scene-fetch (OBJ)')return {bindings,misses}
  const entries=legacy?legacyMaps(legacy):null
  for(const [material,m] of doc.materials.entries()){
    const file=entries?.get(m.name)?.mapD
    if(!file&&!Object.hasOwn(m.extras??{},'objOpacity'))continue
    const colour=m.pbrMetallicRoughness?.baseColorTexture?.index
    let mask=m.extras?.objOpacity
    if(mask===undefined&&file){
      const targets=[]
      for(const [i,t] of (doc.textures??[]).entries()){
        const uri=doc.images?.[t.source]?.uri
        if(uri&&stem(decodeURIComponent(uri))===stem(file))targets.push(i)
      }
      if(targets.length===1)mask=targets[0]
    }
    if(!Number.isInteger(mask)||!doc.textures?.[mask]){
      misses.push(m.name)
      continue
    }
    // Same colour and dissolve map: its original alpha is already bound.
    const same=mask===colour&&(!file||!!entries.get(m.name)?.mapKd)
    if(!same)bindings.push({material,mask})
  }
  return {bindings,misses}
}

export async function objOpacity(gltf,readLegacy,pack=packMap){
  const {parser,scene}=gltf,doc=parser.json
  const report={bound:0,images:0,misses:[]}
  if(doc.asset?.generator!=='engine scene-fetch (OBJ)')return report
  const legacy=!doc.asset.extras?.objOpacity&&readLegacy?await readLegacy():null
  if(legacy===false)report.unavailable='Missing source opacity declarations'
  const {bindings,misses}=opacityBindings(doc,legacy)
  report.misses=misses
  if(!bindings.length)return report
  const materials=new Set()
  scene.traverse(o=>{
    if(o.isMesh)for(const m of [o.material].flat())materials.add(m)
  })
  const pending=new Map(await Promise.all([...new Set(bindings.map(b=>b.mask))].map(async i=>[i,await parser.getDependency('texture',i)])))
  const images=new Map()
  for(const {material,mask} of bindings){
    const tex=pending.get(mask)
    const definition=doc.materials[material]
    if(!tex){report.misses.push(definition.name);continue}
    let bound=false
    for(const m of materials){
      if(parser.associations.get(m)?.materials!==material)continue
      // A legacy file with no map_Kd used the greyscale image as colour.
      const colour=definition.pbrMetallicRoughness?.baseColorTexture?.index===mask?null:m.map
      const key=(colour?.uuid??'white')+'/'+mask
      if(!images.has(key))images.set(key,await pack(colour,tex))
      m.map=images.get(key)
      m.needsUpdate=true
      bound=true
    }
    if(bound)report.bound++
    else report.misses.push(definition.name)
  }
  report.images=images.size
  return report
}
