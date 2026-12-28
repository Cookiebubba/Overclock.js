import * as T from "../node_modules/three/build/three.webgpu.js"
import {texture,vec2} from "../node_modules/three/build/three.tsl.js"
import {loadImageLayers} from '../src/render/image-layers.js'
import {slopeMap} from '../src/render/slope-map.js'

// Supply {surfaceName: {diffuse: url, normal: url}, ...}. Use maps[name]
// in materials and dispose the shared texture arrays after those materials.
export async function groundMaps(renderer,sources,{textures='packed',parallel=3,onLoad,load}={}){
  const names=Object.keys(sources)
  if(!names.length)throw Error('Expected at least one surface')
  const rows=names.map(id=>{
    const {diffuse,normal}=sources[id]
    if(!diffuse||!normal)throw Error('Incomplete surface '+id)
    return [diffuse,normal]
  })
  if(!['packed','plain'].includes(textures))throw RangeError('Use textures=packed or plain')
  const pack=kind=>textures==='packed'?kind:null
  const pair=await Promise.allSettled([
    loadImageLayers(renderer,rows.map(r=>r[0]),{name:'Ground colour',colorSpace:T.SRGBColorSpace,anisotropy:8,parallel,pack:pack('colour')},load),
    loadImageLayers(renderer,rows.map(r=>r[1]),{name:'Ground normals',anisotropy:8,parallel,pack:pack('slopes')},load)
  ])
  const failed=pair.find(p=>p.status==='rejected')
  if(failed){
    for(const p of pair)p.value?.dispose()
    throw failed.reason
  }
  const [diffuse,normal]=pair.map(p=>p.value)
  function dispose(){diffuse.dispose();normal.dispose()}
  try{
    onLoad?.(rows.flat())
    const maps=Object.fromEntries(names.map((id,i)=>[id,{
      diffuse:texture(diffuse,vec2(0)).depth(i),normal:slopeMap(normal,vec2(0)).depth(i)
    }]))
    return {maps,dispose}
  }catch(error){dispose();throw error}
}
