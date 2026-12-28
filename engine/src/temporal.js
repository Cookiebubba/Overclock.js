import * as T from "../node_modules/three/build/three.webgpu.js"
import { reflections,reflectorOutput } from './reflections.js'
import { optics } from './optics.js'
import { spellPass } from './incantation.js'
import { gamePass } from './game-fx.js'
import { contactPass } from './contact.js'
import { diffusionPass } from './transmission.js'
import {uniform} from "../node_modules/three/build/three.tsl.js"
import {motionOutputs,frameHistory} from './render/history.js'
import {inLine,inTurn} from './render/three-adapter.js'
export {jitter,lensCut,resolutionBudget,resolveNode} from './render/history.js'

export {separateAttachments} from './render/three-adapter.js'

export function velocityPass(enabled,projection,reflect=false,gain){
  return motionOutputs(enabled,projection,reflect?{reflector:reflectorOutput()}:{},{gain})
}

// Keep the high preset's precompiled shaders and render targets across casts.
export const spellLayer=s=>!!(s.preset==='high'||s.preset==='ultra'||s.gpuParticles||
  s.ribbons||s.spellSmoke||s.projectedDecals||s.distortion)

export const contactLayer=s=>!!(s.preset==='high'||s.preset==='ultra'||s.ambientOcclusion||s.contactShadows||s.plumeDetail)

export function createPipeline(settings,fx,extensions={},measure=()=>{},lights,previous) {
  const useHistory=settings.temporalAA||settings.temporalUpscale
  const reflect=settings.screenReflections||settings.reflectionProbes||settings.worldReflections
  const activeFX=fx && spellLayer(settings)
  const external=fx?.game?.requested
  const local=contactLayer(settings)
  // A new MRT node id makes r180 rebuild opaque shaders. A medium map
  // preparing for high can reserve the reflector and velocity outputs.
  // Keep motion zero until the frame actually needs motion vectors.
  const medium=settings.preset==='medium'
  const reserve=medium&&settings.reuseAttachments&&settings.reserveHighLayout
  const borrow=!!(previous&&settings.reuseAttachments&&(
    (medium&&!reflect)||(reflect&&settings.motionVectors&&previous.reserved)))
  const wide=reflect||borrow||reserve
  const useMRT=wide||settings.depthOfField||useHistory||settings.motionVectors||settings.rain||settings.snowfall||activeFX||external||local||fx?.game?.diffusion
  const target=new T.RenderTarget(1,1,{
    type:settings.hdr?T.HalfFloatType:T.UnsignedByteType,count:wide?3:useMRT?2:1
  })
  if(settings.indirectDraws||external) target.depthTexture=new T.DepthTexture(1,1,T.UnsignedIntType)
  target.texture.name='output'
  const projection=borrow?previous.projection:new T.Matrix4()
  const vectors=settings.motionVectors||reserve
  const gain=borrow?previous.gain:wide&&vectors?uniform(+settings.motionVectors):null
  const motion=borrow?previous.motion:useMRT?velocityPass(vectors,projection,wide,gain):null
  const attachments=gain?{motion,projection,gain,reserved:!!reserve}:null
  if(useMRT) {
    const v=target.textures[1]
    v.name='velocity'
    v.type=T.HalfFloatType
    v.magFilter=v.minFilter=T.NearestFilter
  }
  if(wide){
    const surface=target.textures[2]
    surface.name='reflector'
    surface.type=T.HalfFloatType
    surface.minFilter=surface.magFilter=T.NearestFilter
  }
  const reflection=reflect?reflections(target,settings,lights):null
  const reflected=reflection?.output??target
  const contact=local?contactPass(reflected.texture,target.textures[1],settings):null
  const shaded=contact?.target??reflected
  const diffuse=fx?.game?.diffusion?diffusionPass(shaded.texture,target.textures[1]):null
  const base=diffuse?.target??shaded
  const spells=activeFX?spellPass(fx,base.texture,target.textures[1],settings,{writeMask:useHistory}):null
  const combined=spells?.target??base
  const game=external?gamePass(fx.game,target,combined,settings):null
  const source=game?.result??combined
  const history=frameHistory({settings,projection,source:source.texture,motion:target.textures[1],game,spells})
  const finish=optics(useHistory?history.targets:[source],settings,extensions.post,fx?.feedback,target.textures[1])
  function resize(w,h,scale) {
    const x=Math.max(1,Math.round(w*scale)),y=Math.max(1,Math.round(h*scale))
    target.setSize(x,y)
    reflection?.resize(x,y)
    contact?.resize(x,y)
    diffuse?.resize(x,y)
    spells?.target.setSize(x,y)
    game?.resize(x,y)
    history.resize(x,y,settings.temporalUpscale?w:x,settings.temporalUpscale?h:y)
    finish.resize()
  }
  function draw(r,scene,camera,dt,culler,town) {
    town?.materials?.prepareLight(r,settings)
    town?.materials?.captureBed?.(r,scene,town,settings)
    reflection?.capture(r,scene,town)
    if(camera.coordinateSystem!==r.coordinateSystem){
      camera.coordinateSystem=r.coordinateSystem
      camera.updateProjectionMatrix()
    }
    if(gain)gain.value=+settings.motionVectors
    // Injection shares the fog pass. Charge both lighting and integration
    // to VFX while the game supplies participating media.
    const volumes=settings.volumeEffects && settings.effects && fx?.usage().volumes>0
    if(volumes)measure(true)
    try{town?.materials?.prepareFog(r,camera,settings,town,dt)}finally{if(volumes)measure(false)}
    const cut=history.begin(camera,dt)
    try {
      culler?.before(camera,settings,projection)
      r.setRenderTarget(target)
      r.setMRT(motion)
      if(town?.stream?.draw)town.stream.draw(()=>r.render(scene,camera))
      else r.render(scene,camera)
      culler?.after(camera,target.depthTexture,settings,projection)
      r.setMRT(null)
      reflection?.draw(r,camera)
      contact?.draw(r,camera,history.frame)
      diffuse?.draw(r,camera)
      town?.materials?.plumes?.(r,camera,settings,base,target.textures[1])
      measure(true)
      try {
        spells?.draw(r,camera)
        game?.draw(r,scene,camera,town?.panes)
      }finally{measure(false)}
    }
    catch(error){history.reset('interrupted');throw error}
    finally {
      history.restore()
      r.setMRT(null)
      r.setRenderTarget(null)
    }
    const next=history.resolve(r)
    finish.draw(r,next,dt,cut,camera)
    if(settings.rain||settings.snowfall) town?.drawRain?.(r,camera,target.textures[1])
  }
  function dispose() {
    reflection?.dispose()
    contact?.dispose()
    diffuse?.dispose()
    spells?.dispose()
    game?.dispose()
    target.dispose()
    history.dispose()
    finish.dispose()
  }
  // Compile in the main MRT layout, with the scene light set and fog,
  // outside the visible draw. Three restores render state before awaiting.
  const stage=new T.Scene()
  const compile=(r,scene,camera,mesh)=>inLine(r,()=>{
    const target0=r.getRenderTarget(),mrt0=r.getMRT()
    stage.fogNode=scene.fogNode
    const parent=mesh.parent,frustum=mesh.frustumCulled,visible=mesh.visible
    try{
      mesh.frustumCulled=false
      mesh.visible=true
      stage.children.push(mesh)
      r.setRenderTarget(target)
      r.setMRT(motion)
      return inTurn(r,()=>r.compileAsync(stage,camera,scene))
    }finally{
      r.setMRT(mrt0)
      r.setRenderTarget(target0)
      stage.children.pop()
      mesh.frustumCulled=frustum
      mesh.visible=visible
      mesh.parent=parent
    }
  })
  return {attachments,resize,draw,dispose,compile,reset:history.reset,history}
}
