import {DataTexture,RedFormat,RGFormat,NearestFilter} from "../../node_modules/three/build/three.webgpu.js"
import {wgslFn,mix,sampler,texture} from "../../node_modules/three/build/three.tsl.js"

const read=wgslFn(`
fn readSediment(page: texture_2d<f32>, linearClamp: sampler, uv: vec2f) -> vec2f {
  return textureSampleLevel(page,linearClamp,uv,0.0).rg;
}`)

// One texel every two height intervals, including both ends. Slots
// follow the height atlas. Reuse its linear sampler and morph factor.
export function sedimentAtlas(renderer,tile,cols,atlas,snowDust=false){
  if(tile%2)throw RangeError('Sediment pages require even tile dimensions')
  const side=tile/2+1,width=side*cols
  const channels=snowDust?2:1
  const map=new DataTexture(null,width,width,snowDust?RGFormat:RedFormat)
  map.name='Terrain sediment'
  // Ask Three for the texture alone. The WGSL function above
  // supplies the filtered sampler from the height atlas.
  map.magFilter=map.minFilter=NearestFilter
  map.generateMipmaps=false
  map.source.dataReady=false
  map.needsUpdate=true
  try{renderer.initTexture(map)}finally{map.source.dataReady=true}
  const {backend}=renderer,gpu=backend.get(map).texture
  const blank=new Uint8Array(side*side*channels),filled=new Uint8Array(cols*cols)
  // Unwritten GPU texels start at zero. Clear a reused slot exactly
  // once when passing from a deposit to ordinary ground.
  function write(slot,bytes){
    if(!bytes&&!filled[slot])return
    const origin=[slot%cols*side,Math.floor(slot/cols)*side]
    backend.device.queue.writeTexture({texture:gpu,origin},bytes??blank,{bytesPerRow:side*channels},[side,side])
    filled[slot]=bytes?1:0
  }
  function sample(pagesUV,k){
    const page=texture(map),linearClamp=sampler(atlas)
    const uv=pagesUV(side,.5)
    const at=uv=>read({page,linearClamp,uv})
    return mix(at(uv.xy),at(uv.zw),k)
  }
  return {write,sample,bytes:width*width*channels,dispose:()=>map.dispose()}
}
