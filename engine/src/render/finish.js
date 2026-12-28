import {colourCopy,depthCopy} from '../water/scene-copy.js'
import {spatialFinish} from './spatial-finish.js'
import {temporalFinish} from './temporal-finish.js'
import {displayCurve,meteredOutput} from './display.js'
import {dithered} from './dither.js'
import {Vector2,RenderPipeline} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,Loop,pass,screenUV,mix,smoothstep,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {contactRadius,SceneContact,inlineContact,compareContact,sizeContact} from './contact.js'
import {guidedVolume} from './lighting.js'
import {glowFilter,resolveColour} from './post.js'
import {recordingPass} from './three-adapter.js'

function composite(background,source,bursts,layer){
  if(bursts)background=background.add(bursts.rgb.sub(source.rgb)).max(0)
  return layer?background.mul(layer.a.oneMinus()).add(layer.rgb):background
}

// Downsample after attenuation. A bilinear colour sample and one depth
// can put sky glow in front of smoke or hide a foreground lamp at an edge.
function mediaBloom(beauty,depth,media,overlay,bursts,within,clouds){
  return Fn(()=>{
    const size=vec2(beauty.size()).toVar()
    const at=screenUV.mul(size).sub(.5).toVar(),f=at.fract().toVar()
    const sum=vec3(0).toVar()
    Loop(4,({i})=>{
      const corner=vec2(i.mod(2),i.div(2)).toVar()
      const weight=mix(f.oneMinus(),f,corner)
      const uv=at.floor().add(corner).add(.5).div(size).toVar()
      const z=depth.sample(uv).level(0).r
      const light=beauty.sample(uv).level(0).rgb,far=clouds?clouds.glow(light,depth,uv):light
      const surface=within?within.dim(far,uv,z):far
      const background=media.over(surface,z,uv)
      const layer=overlay?.sample(uv).level(0).toVar()
      const combined=composite(background,light,bursts?.sample(uv).level(0),layer)
      sum.addAssign(combined.mul(weight.x.mul(weight.y)))
    })
    return vec4(sum,1)
  })()
}

// Light that the water before the lens swallows does not glow either.
function dimmed(beauty,depth,within,clouds){
  return Fn(()=>{
    const light=beauty.sample(screenUV).level(0).rgb
    return vec4(within.dim(clouds?clouds.glow(light,depth):light,screenUV,depth.sample(screenUV).level(0).r),1)
  })()
}

// One HDR source for history, contact, air and presentation. Scenes supply
// sky and fog in the world, optional air radiance and the near shadow tint.
// within: what the eye itself can be in, water for one (water/below.js),
// where the air is no air.
export function worldFinish({renderer,scene,camera,profile={},field,air,media,within,clouds,impacts,breakStrength=1,mode='high'}){
  if(!['high','raw'].includes(mode))throw RangeError('Unknown frame finish '+mode)
  const high=mode==='high',natural=high&&profile.grade==='natural'
  const accumulate=high&&profile.aa==='temporal'&&camera.isPerspectiveCamera
  const impact=impacts?.connect(renderer,scene,camera,accumulate,media)
  const overlay=impact?.overlay,bursts=impact?.light
  // Preserve an application renderer's own curve unless a grade is
  // requested. The post pass owns the change for its lifetime.
  const preset=natural?'agx':profile.grade==='evening'?'aces':null
  const display=displayCurve(renderer,high?profile.tone??{curve:preset}:null)
  let renders=0
  const post=new RenderPipeline(renderer)
  const scenePass=impact?.pass??pass(scene,camera,{samples:0})
  field?.bind(scenePass)
  const beauty=impact?.colour??scenePass.getTextureNode('output'),depth=scenePass.getTextureNode('depth')
  const volume=air?guidedVolume(camera,depth,air):null
  const vapour=volume?.node??vec4(0)
  function atmosphere(surface){
    // Clouds lie behind the mist and smoke near the camera.
    const behind=clouds?clouds.over(surface,depth,undefined,accumulate?{motion:scenePass.getTextureNode('velocity'),drawn:beauty,behind:colourCopy,depth:depthCopy}:null):surface
    const aired=behind.mul(vapour.a.oneMinus()).add(vapour.rgb)
    const background=media?media.over(aired,depth):aired
    // Bursts keep the ungraded frame for reading in game materials.
    // Add only the light already attenuated along each effect ray.
    const seen=composite(background,beauty,bursts,overlay)
    return within&&volume?within.over({surface,seen,beauty,depth,air:volume}):seen
  }
  const fraction=accumulate?profile.fraction??1:1
  // Rain close to the camera comes last, over a picture that holds still.
  // Fog and night skies change too slowly for the 256 steps of a screen.
  const fine=clouds&&high&&profile.tone?.curve==='luminance'?dithered:colour=>colour
  const shown=clouds?colour=>fine(display.apply(clouds.front(colour))):display.apply
  const temporal=accumulate?temporalFinish(renderer,scenePass,post,camera,fraction,impact,shown,display.local):null
  const spatial=high&&profile.aa==='spatial'?spatialFinish(renderer,scenePass,post,camera,profile.samples,shown,display.local):null
  const resolve=temporal??spatial
  const input=resolve?scenePass.renderTarget:null
  const meter=!resolve&&display.local?meteredOutput(renderer,post,{...display,apply:shown}):null
  const pixels=new Vector2()
  let integrated,contact,check,halo
  if(!high)post.outputNode=vec4(atmosphere(beauty.rgb),1)
  else{
    // Read contact from the same scene depth. Limit the darkening to
    // shadow and mid-tones so the lamp cores and sky retain their light.
    contact=new SceneContact(depth,camera,input)
    const contactKind=profile?.contact
    contact.reference=contactKind==='compare'||contactKind==='reference'
    if(!contactKind&&renderer.backend?.isWebGPUBackend)contact.thinOut(renderer)
    contact.radius.value=contactRadius
    contact.thickness.value=.536
    contact.scale.value=1.16
    const close=profile.closecontact
    const blend=close?contact.focus(close):null
    integrated=contactKind==='inline'||contactKind==='compare'?inlineContact(contact):null
    check=contactKind==='compare'?
      compareContact(renderer,contact.getTextureNode().r,integrated,input):null
    const touched=check?.node??integrated??contact.getTextureNode().r,occlusion=within?.contact?.(touched)??touched
    // Bloom is a lens effect. Filter the light that reaches the camera,
    // including local emission and extinction before the blur spreads it.
    const bright=media?mediaBloom(beauty,depth,media,overlay,bursts,within,clouds):
      within?dimmed(beauty,depth,within,clouds):clouds?vec4(clouds.glow(beauty.rgb,depth),1):beauty
    halo=glowFilter(bright,.18,.387,.941,profile).setResolutionScale(fraction*.5)
    const vignette=screenUV.sub(.5).length().mul(1.39).pow(2).mul(natural ? .09 : .411).oneMinus()
    const luminance=beauty.rgb.dot(vec3(.2126,.7152,.0722))
    const cast=mix(vec3(.938,1.051,1.156),vec3(1.026,1,.977),smoothstep(.023,.311,luminance))
    const floor=natural ? .66 : .41
    const shadow=mix(close?mix(1-close.strength,floor,blend):floor,1,occlusion)
    const clear=smoothstep(.165,.66,luminance)
    const sat=mix(vec3(luminance),beauty.rgb,.857)
    const falloff=mix(shadow,1,clear)
    // Depth limits the tint to nearby surfaces. Preserve the light carried
    // by shop windows and the warm, reflected streaks in the street.
    const near=smoothstep(5,42,scenePass.getViewZNode().negate()).oneMinus()
    const ember=smoothstep(.028,.212,beauty.r.sub(beauty.b))
    const cool=mix(vec3(.773,.863,.954),vec3(1),ember.max(clear))
    const frame=near.mul(breakStrength).mul(ember.max(clear).oneMinus())
    // The innermost shadow still receives blue light from the sky.
    // Let it recover texture without lifting the sunlit stone or sky.
    const bounce=smoothstep(.018,.128,luminance).oneMinus()
    const grade=mix(vec3(1),cool.mul(bounce.mul(.164).add(.646)),frame)
    // Natural keeps the scene's own balance between sun and shade.
    const surface=natural?beauty.rgb.mul(shadow):sat.mul(falloff).mul(cast).mul(grade)
    const color=atmosphere(surface).add(halo.rgb).mul(vignette)
    const mask=impact?(bursts??beauty).a:1
    if(resolve)post.outputNode=vec4(color,mask)
    else{
      const resolved=resolveColour(vec4(color,1),profile)
      post.outputNode=meter?resolved:shown(resolved)
    }
  }
  function begin(frame){
    const cut=resolve.begin(frame)
    if(cut)field?.invalidate()
    return cut
  }
  return {
    compare:check?.read,pass:scenePass,impacts,balance:display.balance,
    begin:resolve?begin:undefined,end:resolve?.end,
    resetHistory(why){resolve?.reset(why);field?.invalidate();clouds?.reset()},
    dispose(){
      resolve?.dispose()
      meter?.dispose()
      display.restore()
      post.dispose()
      scenePass.dispose()
      volume?.dispose()
      check?.dispose()
      contact?.dispose?.()
      halo?.dispose?.()
    },
    stats:()=>({mode,renders,closecontact:high?profile.closecontact??null:null,impacts:impacts?.stats(),contact:high?(profile.contact||'gtao'):null,grade:high,
      colourGrade:high?(natural?'natural':'evening'):null,
      curve:display.name(),tone:high?profile.tone??null:null,localExposure:display.local?.stats(),shadeBalance:display.balance?.stats(),
      bloom:high?(profile.steps?'steps':profile.paired?'paired':'standard'):null,aa:temporal?'temporal':spatial?'spatial':high?'fxaa':null,history:temporal?.stats()??null,
      spatial:spatial?.stats(),
      reflection:field?.stats?.()??null,media:!!media,clouds:clouds?.stats()??null,volume:!!volume,exposure:renderer.toneMappingExposure,
      renderFraction:fraction,sceneExtent:[scenePass.renderTarget.width,scenePass.renderTarget.height],
      extent:resolve?resolve.output.toArray():[scenePass.renderTarget.width,scenePass.renderTarget.height]}),
    render(frame){
      // Direct draws during pipeline preparation need the same camera
      // bracket as the world loop, including the reflection copy.
      const standalone=resolve&&!resolve.active
      try{
        if(standalone)begin(frame)
        if(integrated){
          const {width,height}=input??renderer.getDrawingBufferSize(pixels)
          sizeContact(contact,width,height)
          check?.resize()
        }
        volume?.resize(renderer,input)
        field?.begin(renderer,input)
        const output=resolve??meter??post
        output.render()
        field?.finish(renderer)
        if(!recordingPass(renderer))renders++
      }finally{if(standalone)resolve.end()}
    }
  }
}
