import {WebGPURenderer,ACESFilmicToneMapping,PCFShadowMap} from "../../node_modules/three/build/three.webgpu.js"
import {configureDetail} from './detail.js'
import {presentation} from './post.js'
import {combineUniformWrites,lineUp,shareGroups} from './three-adapter.js'
import {frameSubmits} from './submits.js'
import {quickDraws} from './quick-draws.js'
import {bareShadows} from './bare-shadows.js'
import {blindPixels} from './blind-pixels.js'
import {cardFeatures,spareFeatures} from './card-features.js'
import {leanShaders,staysExact} from './lean-shaders.js'
import {recordShaders,shaderLibrary} from './shader-library.js'
import {tellSunOnce} from './sun-direction.js'
import {limbs} from '../scene/limbs.js'
import {mixers} from '../scene/mixers.js'

// The volume and screen gather can need more sampled textures than the
// WebGPU default. Large fields also need the adapter's buffer limits.
export function worldLimits(limits){
  // At 8K each five-layer half-resolution history is 10,800 rows.
  // The end of a frame reads 20 pictures where there is water under clouds, 24
  // under a sky that stands still, and more with smoke and spells before it.
  const wanted={maxTextureDimension2D:16384,maxSampledTexturesPerShaderStage:32,maxSamplersPerShaderStage:20,
    maxStorageBuffersPerShaderStage:16,maxStorageBufferBindingSize:2**30,
    maxBufferSize:2**30,maxColorAttachmentBytesPerSample:64}
  const result={}
  for(const [key,n] of Object.entries(wanted))if(limits[key]!=null)result[key]=Math.min(limits[key],n)
  return result
}

// Three asks for no more than it knows of, so the device is made here.
const worldDevice=adapter=>adapter.requestDevice({requiredFeatures:cardFeatures(adapter.features),requiredLimits:worldLimits(adapter.limits)})

// settings.submitevery: the card gets a frame in pieces, one every that many
// milliseconds of the page's time (submits.js). 0: every pass by itself.
// settings.quickdraws: 'off' lets Three look at every draw as a new one
// (quick-draws.js).
// settings.shadowcolour: 'on' leaves the shadow maps the picture of colours that
// Three keeps beside them (bare-shadows.js).
// settings.blindpixels: 'off' keeps the pixel programs of draws that write no
// colour, whether they decide anything or not (blind-pixels.js).
// settings.bones: 'objects' leaves the bones that are made from now on, and the
// animations that move them, as Three has them. 'rows' has all of them one behind
// the other in memory (../scene/limbs.js, mixers.js), which looks the same to a game.
// settings.arithmetic: 'lean' brings shaders to less work before they are
// compiled (lean-shaders.js), 'plain' leaves them as they are written. Lean,
// but for Apple's cards: their compiler may do all of it itself.
// shaders: what this game is going to ask for, as fetchShaders() brings it, or
// a promise of that. It is made while everything else loads (shader-library.js),
// `abreast` at a time. 'record': write down what is asked for instead. Either
// is in renderer.shaders.
export async function worldRenderer({canvas,settings={},trackTimestamp=false,allowFallback=false,shaders=null,abreast}={}){
  const patience=Number(settings.submitevery??2)
  if(!(patience>=0))throw RangeError('Expected submitevery in milliseconds')
  if(!['lean','plain',undefined].includes(settings.arithmetic))throw RangeError('Use arithmetic=lean or plain')
  if(!['on','off',undefined].includes(settings.quickdraws))throw RangeError('Use quickdraws=on or off')
  if(!['on','off',undefined].includes(settings.shadowcolour))throw RangeError('Use shadowcolour=on or off')
  if(!['on','off',undefined].includes(settings.blindpixels))throw RangeError('Use blindpixels=on or off')
  if(!['rows','objects',undefined].includes(settings.bones))throw RangeError('Use bones=rows or objects')
  // (At once: whoever loads characters does not wait for the card.)
  limbs(settings.bones!=='objects')
  mixers(settings.bones!=='objects')
  const powerPreference=settings.power==='low'?'low-power':'high-performance'
  const adapter=await navigator.gpu?.requestAdapter({powerPreference})
  if(!adapter&&!allowFallback)throw Error('No WebGPU adapter')
  const own=adapter&&await worldDevice(adapter).catch(e=>{if(!allowFallback)throw e})
  const renderer=new WebGPURenderer({canvas,...presentation(settings.post),alpha:false,powerPreference,
    trackTimestamp,...own&&{device:own}})
  if(settings.detail!==undefined)configureDetail(renderer,settings.detail)
  await renderer.init()
  // From here on it is Three's, which gives it back with everything else.
  if(own){delete renderer.backend.parameters.device;renderer.spareFeatures=spareFeatures(adapter,own)}
  if(!renderer.backend.isWebGPUBackend&&!allowFallback){
    renderer.dispose()
    throw Error('No WebGPU backend')
  }
  const {device}=renderer.backend
  // Each piece of a surface decides by itself how fine it is drawn, and all
  // have to agree: those steps stay as they are.
  if(device?.createShaderModule&&(settings.arithmetic??(device.adapterInfo?.vendor==='apple'?'plain':'lean'))==='lean')
    renderer.leanShaders=leanShaders(device,{skip:staysExact})
  if(device?.createShaderModule&&shaders==='record')renderer.shaders=recordShaders(device,{lean:renderer.leanShaders})
  else if(device?.createShaderModule&&shaders){
    const library=renderer.shaders=shaderLibrary(device,{lean:!!renderer.leanShaders,abreast})
    Promise.resolve(shaders).then(file=>library.open(file)).catch(()=>{})
  }
  // Last, so that neither writes down or asks for what is left out.
  if(device?.createShaderModule&&settings.blindpixels!=='off')renderer.blindPixels=blindPixels(device)
  shareGroups(renderer)
  lineUp(renderer)
  tellSunOnce()
  combineUniformWrites(renderer.backend)
  if(patience)frameSubmits(renderer,{patience})
  if(settings.quickdraws!=='off')quickDraws(renderer)
  if(settings.shadowcolour!=='on')bareShadows(renderer,{whole:settings.blindpixels!=='off'})
  renderer.setPixelRatio(1)
  renderer.toneMapping=ACESFilmicToneMapping
  renderer.shadowMap.enabled=settings.shadows!=='off'
  renderer.shadowMap.type=PCFShadowMap
  return renderer
}
