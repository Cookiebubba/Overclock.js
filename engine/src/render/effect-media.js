import {AlwaysDepth,AdditiveBlending,BlendMode,CustomBlending,OneFactor,OneMinusSrcAlphaFactor} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,float,mrt,output,positionView,screenUV,texture,vec4} from "../../node_modules/three/build/three.tsl.js"
import {fragmentLayout} from './three-adapter.js'

// Leave the world in its existing target. This target accumulates only
// effects, as premultiplied radiance and the fraction of background covered.
// An additive spark contributes light but never takes coverage.
export function effectMedia(target,media,packed){
  target.texture.name='output'
  const blend=new BlendMode(CustomBlending)
  blend.blendSrc=OneFactor
  blend.blendDst=OneMinusSrcAlphaFactor
  function flight(colour,material){
    const add=material.blending===AdditiveBlending
    const a=material.transparent?(add?colour.a:colour.a.clamp()):float(1)
    const light=material.premultipliedAlpha?colour.rgb:colour.rgb.mul(a)
    // The back of a projection box can be behind the actual receiver.
    // Stop at the first solid surface in those shaders. Ordinary draws
    // already passed the exact hardware depth test.
    let range=positionView.length()
    if(!material.depthTest||material.depthFunc===AlwaysDepth){
      const z=texture(packed,screenUV).z
      const fraction=z.div(positionView.z.negate().max(.0001)).clamp()
      range=range.mul(z.greaterThan(0).select(fraction,1))
    }
    const air=media.atRange(range).toVar()
    const transmitted=light.mul(air.a)
    return add?vec4(transmitted,0):vec4(transmitted.add(air.rgb.mul(a)),a)
  }
  const result=mrt({output:Fn(({material})=>flight(output,material))()}).setBlendMode('output',blend)
  return fragmentLayout(result,(value,material)=>{
    const colour=value.isMRTNode?value.get('output'):value
    if(!colour||colour.isOutputStructNode)return value
    return mrt({output:Fn(()=>flight(colour,material))()})
  },target)
}
