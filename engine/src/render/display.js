import {RenderTarget,RenderPipeline,HalfFloatType,Vector2,NoToneMapping,AgXToneMapping,ACESFilmicToneMapping,NeutralToneMapping} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,float,vec3,vec4,texture,toneMappingExposure} from "../../node_modules/three/build/three.tsl.js"
import {shadeBalance} from './shade-balance.js'
import {localExposure} from './local-exposure.js'

const curves={agx:AgXToneMapping,aces:ACESFilmicToneMapping,neutral:NeutralToneMapping,luminance:NoToneMapping}
const range=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b

export function displaySettings(request){
  if(request==null)return null
  const settings=typeof request==='string'?{curve:request}:request
  const {curve,grey=.2,contrast=1.21,colour=.94,knee=.74}=settings
  if(typeof curve!=='string'||!Object.hasOwn(curves,curve))throw RangeError('Unknown display curve '+curve)
  if(curve!=='luminance'){
    if(Object.keys(settings).some(k=>k!=='curve'))throw RangeError('Only luminance takes curve settings')
    return {curve}
  }
  if(!range(grey,.01,.9)||!range(contrast,.1,4)||!range(colour,0,1)||!range(knee,0,.99))
    throw RangeError('Invalid luminance curve')
  const tone={curve,grey,contrast,colour,knee}
  for(const key of ['shadowRecovery','highlightRecovery','shadeBalance']){
    if(settings[key]===undefined)continue
    if(!range(settings[key],0,1))throw RangeError('Invalid display setting '+key)
    if(settings[key]>0)tone[key]=settings[key]
  }
  const {highlightStart}=settings
  if(highlightStart!==undefined){
    if(!range(highlightStart,0,16))throw RangeError('Invalid highlight start')
    if(tone.highlightRecovery&&highlightStart>0)tone.highlightStart=highlightStart
  }
  const {highlightReference}=settings
  if(highlightReference!==undefined){
    if(!Number.isFinite(highlightReference)||highlightReference<=0)throw RangeError('Invalid highlight reference')
    if(tone.highlightStart&&tone.highlightRecovery<1)tone.highlightReference=highlightReference
  }
  return tone
}

// Expose once after history. The scene and its reflection, lighting and
// temporal inputs all stay linear. Pivot contrast around 18% grey. Scale
// the colour difference by the same ratio as the luminance, rolling off
// smoothly as the highest channel approaches the limit of the display.
export function mapLuminance(source,{grey,contrast,colour,knee},local,balance){
  return Fn(()=>{
    const rgb=source.rgb.max(0).toVar()
    const y=rgb.dot(vec3(.2126,.7152,.0722)).toVar()
    const exposed=y.mul(toneMappingExposure).div(.18).max(0)
    const x=(local?exposed.mul(local.gain(y)):exposed).pow(contrast).toVar()
    const light=x.div(x.add((1-grey)/grey)).toVar()
    const balanced=balance?balance.apply(rgb,y):rgb
    const chroma=balanced.sub(y).mul(light.div(y.max(1e-8))).mul(colour).toVar()
    const room=light.oneMinus().max(1e-6)
    const ratio=chroma.r.max(chroma.g).max(chroma.b).div(room).toVar()
    const extra=ratio.sub(knee).max(0)
    const roll=float(1-knee).div(extra.add(1-knee))
    const scale=ratio.min(knee).add(extra.mul(roll)).div(ratio.max(1e-6))
    return vec4(light.add(chroma.mul(scale)).clamp(),source.a)
  })()
}

// FXAA normally presents directly. When it needs a local meter give it
// a finished linear surface like the temporal history and spatial sum.
export function meteredOutput(renderer,post,display){
  const size=new Vector2()
  const linear=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false})
  const pass=new RenderPipeline(renderer)
  post.outputColorTransform=false
  pass.outputNode=display.apply(texture(linear.texture))
  return {
    render(){
      const target=renderer.getRenderTarget()
      renderer.getDrawingBufferSize(size)
      linear.setSize(Math.max(1,size.x),Math.max(1,size.y))
      try{
        renderer.setRenderTarget(linear)
        post.render()
      }finally{renderer.setRenderTarget(target)}
      display.local.update(linear.texture)
      pass.render()
    },
    dispose(){pass.dispose();linear.dispose()}
  }
}

export function displayCurve(renderer,settings){
  const previous=renderer.toneMapping
  const active=settings?.curve
  if(active)renderer.toneMapping=curves[active]
  const installed=renderer.toneMapping
  const label=()=>Object.keys(curves).find(k=>k!=='luminance'&&curves[k]===renderer.toneMapping)??'custom'
  const local=active==='luminance'?localExposure(renderer,settings):null
  const balance=active==='luminance'&&settings.shadeBalance?shadeBalance(settings.shadeBalance):null
  return {local,balance,apply:active==='luminance'?colour=>mapLuminance(colour,settings,local,balance):colour=>colour,
    name:()=>active==='luminance'?active:label(),
    restore(){local?.dispose();if(renderer.toneMapping===installed)renderer.toneMapping=previous}}
}
