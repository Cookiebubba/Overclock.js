import * as T from "../../node_modules/three/build/three.webgpu.js"
import {passTexture,uniform} from "../../node_modules/three/build/three.tsl.js"
import {effects,effectBindings} from '../effects.js'
import {gameEffects,gamePass} from '../game-fx.js'
import {spellPass} from '../incantation.js'
import {motionOutputs,motionTexture} from './history.js'
import {separateAttachments} from './three-adapter.js'

// One scene render supplies the unmodified light gather and metric
// depth. Publish a different colour texture for grade, haze and bloom.
class ImpactPass extends T.PassNode {
  static get type(){return 'ImpactPass'}
  constructor(renderer,scene,camera,fx,settings,temporal,game,media){
    super(T.PassNode.COLOR,scene,camera,{samples:0})
    const velocity=motionTexture(this)
    this._extra={}
    let receiver
    if(settings.decals){
      // Thin marks belong on the authored surface. A shoe or sleeve
      // close to it may also be inside the projector. RGBA supplies
      // source alpha for the transparent draw's hardware blend, even
      // though only the red channel is sampled by the projector.
      receiver=this.getTexture('receiver')
      receiver.type=T.UnsignedByteType
      receiver.format=T.RGBAFormat
      receiver.minFilter=receiver.magFilter=T.NearestFilter
      this._extra.receiver=uniform(1).onObjectUpdate(({object})=>
        +(object.userData.receiveDecals??!object.isSkinnedMesh))
    }
    if(!temporal){
      // Even an unjittered picture needs linear depth at the effect.
      this.setMRT(motionOutputs(false,new T.Matrix4(),this._extra))
      this._release=separateAttachments(renderer)
    }
    this._bursts=spellPass(fx,this.getTexture('output'),velocity,settings,{
      reserveDense:settings.denseParticles,receiver,media,writeMask:temporal&&settings.reactiveEffects})
    if(game){
      this._fx=fx
      this._game=gamePass(game,this.renderTarget,this._bursts.target,settings,{normals:null,mask:receiver,media})
      this._game.resize(this.renderTarget.width,this.renderTarget.height)
    }
    this._draws=0
  }
  updateBefore(frame){
    super.updateBefore(frame)
    const {width,height}=this.renderTarget
    this._bursts.target.setSize(width,height)
    this._bursts.draw(frame.renderer,this.camera)
    if(this._game){
      this._game.resize(width,height)
      this._game.draw(frame.renderer,this.scene,this.camera)
      this._fx.projected+=this._game.projected
    }
    this._draws++
  }
  dispose(){
    this._release?.()
    this._game?.dispose()
    this._bursts.dispose()
    super.dispose()
  }
}

// Time belongs to the host. An ordinary spawn advances by step(dt),
// while a reserved event can seek directly to an authored age. With
// gameEffects enabled, game.frame() exposes the pre-effect colour and
// metric depth for caller materials. Supply an actor group for outlines.
export function impactLayer({preset='high',definitions={},lights,actors,settings={}}={}){
  if(!['low','medium','high','ultra'].includes(preset))throw RangeError('Invalid impact preset')
  const options={effects:true,decals:true,spellSmoke:false,ribbons:false,distortion:false,
    denseParticles:false,curlNoise:true,effectTiles:true,reactiveEffects:true,gameEffects:false}
  for(const [key,value] of Object.entries(settings)){
    if(!Object.hasOwn(options,key)||typeof value!=='boolean')throw TypeError('Invalid impact setting '+key)
    options[key]=value
  }
  if(actors&&(!options.gameEffects||!actors.isObject3D))throw TypeError('Outlines need game effects and an actor group')
  const config=Object.freeze({...options,preset,gpuParticles:true,projectedDecals:true,particleCollision:false,
    customCompute:options.gameEffects,customDecals:options.gameEffects&&options.decals,outlines:!!actors})
  const game=config.gameEffects?gameEffects(actors??new T.Group(),{receivers:config.decals}):null
  // Fallback meshes hold event state, but never enter the world scene.
  const fx=effects(new T.Group(),lights,preset,definitions,config.customDecals?game:null)
  let pass,disposed=false
  function live(){if(disposed)throw Error('Impact layer disposed')}
  function connect(renderer,scene,camera,temporal,media){
    live()
    if(pass)throw Error('Impact layer already connected')
    if(!renderer.backend?.isWebGPUBackend||!camera.isPerspectiveCamera)
      throw TypeError('GPU impacts need WebGPU and a perspective camera')
    pass=new ImpactPass(renderer,scene,camera,fx,config,temporal,game,media?.atRange?media:null)
    const linked=pass
    pass.addEventListener('dispose',()=>{if(pass===linked)pass=null})
    const overlay=pass._game?.separate?passTexture(pass,pass._game.result.texture):null
    const light=pass._bursts.media?passTexture(pass,pass._bursts.target.texture):null
    const result=light?pass.renderTarget:pass._game?.result??pass._bursts.target
    return {pass,colour:passTexture(pass,result.texture),light,overlay,bursts:pass._bursts,game:pass._game,extra:pass._extra}
  }
  fx.step(0,config,true)
  return {fx,game,bindings:effectBindings(fx,game),settings:config,connect,
    step(dt,seconds){
      live()
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid impact step')
      if(seconds!==undefined&&(!Number.isFinite(seconds)||seconds<0))throw RangeError('Invalid effect time')
      fx.step(dt,config,true)
      game?.step(dt,seconds)
    },
    stats:()=>({draws:pass?._draws??0,capacity:pass?._bursts.capacity??0,
      media:!!pass?._bursts.media,game:pass?._game?.stats(),...fx.usage()}),
    dispose(){
      if(disposed)return
      if(pass)throw Error('Dispose the connected world before its impact layer')
      disposed=true
      fx.dispose()
      game?.dispose()
    }}
}
