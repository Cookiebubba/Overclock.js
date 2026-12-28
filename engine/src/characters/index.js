import {AnimationMixer,MathUtils} from "../../node_modules/three/build/three.webgpu.js"
import {characterBody} from './import.js'
import {characterRig,retargetMotion} from './rig.js'
import {readBVH} from '../model-loader.js'
import {footPlacement} from './feet.js'
import {inPlaceCycle,movementAt} from './stride.js'
import {secondaryPose} from './secondary.js'

export {characterBody,characterRig,readBVH,retargetMotion}

const wrap=x=>x-Math.floor(x)
const flat=()=>0
const patterns={idle:/^idle(?!.*(?:aim|weapon|talk|torch))/i,walk:/^walk(?:[ _.-]?(?:loop|forward|fwd))?$/i,run:/^(?:run|jog)/i}
function select(clips,type,gaits){
  if(gaits?.[type]!=null){
    const c=clips.find(c=>c.name===gaits[type])
    if(!c)throw Error('Missing '+type+' clip '+gaits[type])
    return c
  }
  return clips.find(c=>patterns[type].test(c.name))??clips.find(c=>c.name.toLowerCase().includes(type))
}

export async function characterAsset(options){
  const asset=await characterBody(options.source,options)
  try{
    const clips=asset.clips.slice()
    for(const [name,entry] of Object.entries(options.motions??{})){
      const motion=typeof entry==='string'?{url:entry}:entry
      const source=motion.url?await readBVH(motion.url,options):motion
      const clip=retargetMotion(asset.object,source,{to:options.bones,...motion,name})
      const i=clips.findIndex(c=>c.name===name)
      if(i>=0)clips[i]=clip
      else clips.push(clip)
    }
    const rig=characterRig(asset.model,options.bones)
    const idle=select(clips,'idle',options.gaits)
    function gait(type){
      const c=select(clips,type,options.gaits)
      const result=inPlaceCycle(asset,c,rig.hips,options.rootMotion)
      if(c!==result.clip)clips[clips.indexOf(c)]=result.clip
      return result
    }
    const walk=gait('walk'),run=gait('run')
    const {height}=asset
    const {walkStride=walk.stride??height*.72,runStride=run.stride??height*2.65,
      walkSpeed=height*.76,runSpeed=height*2.15}=options
    if(![walkStride,runStride,walkSpeed,runSpeed].every(x=>x>0&&Number.isFinite(x))||runSpeed<=walkSpeed)
      throw RangeError('Invalid character strides or speeds')
    return {...asset,clips,rig,idle,walk:walk.clip,run:run.clip,walkStride,runStride,walkSpeed,runSpeed}
  }catch(e){asset.dispose();throw e}
}

// The game owns movement and collision. Positions and headings can be
// supplied absolutely or integrated from speed and yaw. Distances are
// metres, angles radians. +Z is forward and +Y up in the game world.
export async function createCharacter(options){
  const {scene,ground=flat,chains,feet:plant=true}=options
  const asset=await characterAsset(options)
  const {object,model,height,idle,walk,run,clips,rig,walkStride,runStride,walkSpeed,runSpeed}=asset
  try{
    const feet=footPlacement(asset,rig,plant?chains:[])
    const secondary=secondaryPose(asset,options)
    const mixer=new AnimationMixer(model),actions=new Map()
    const {walkPhase=0,runPhase=0,blendTime=.09}=options
    if(![walkPhase,runPhase,blendTime].every(Number.isFinite)||blendTime<0)
      throw RangeError('Invalid gait phase or blend time')
    let phase=0,time=0,speed=0,yaw=0,turn=0,move=0,fast=0,first=true
    let clip=null,grounded=true
    function play(c,t,w){
      if(!c||w<=0)return
      let a=actions.get(c)
      if(!a){
        a=mixer.clipAction(c).play().setEffectiveWeight(0)
        a.paused=true
        actions.set(c,a)
      }
      a.time=wrap(t)*c.duration
      a.setEffectiveWeight(a.weight+w)
    }
    function update(dt,input={}){
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected a non-negative time step')
      if(input.phase!=null&&!Number.isFinite(input.phase))throw RangeError('Expected a finite gait phase')
      for(const w of [input.move,input.fast,input.turn]){
        if(w!=null&&!(Number.isFinite(w)&&w>=0&&w<=1))throw RangeError('Invalid animation weight')
      }
      const name=input.clip===undefined?clip:input.clip
      const explicit=name==null?null:clips.find(c=>c.name===name)
      if(name!=null&&!explicit)throw Error('Unknown motion '+name)
      const lastYaw=yaw,previous=speed
      const heading=input.yaw??yaw,velocityInput=input.speed??speed,clock=input.time??time+dt
      const travel=velocityInput*dt
      const x=input.x??object.position.x+Math.sin(heading)*travel
      const z=input.z??object.position.z+Math.cos(heading)*travel
      const y=input.y??ground(x,z)
      if(![velocityInput,x,y,z,heading,clock].every(Number.isFinite))throw RangeError('Invalid character state')
      yaw=heading;speed=velocityInput;time=clock
      grounded=input.grounded!==false
      secondary.clear()
      if(input.reset||Math.hypot(x-object.position.x,z-object.position.z)>height*.6){
        feet.reset()
        first=true
      }else feet.clear()
      object.position.set(x,y,z)
      object.rotation.y=yaw
      const velocity=Math.abs(speed)
      const delta=Math.atan2(Math.sin(yaw-lastYaw),Math.cos(yaw-lastYaw))
      const turning=!first&&dt>0&&velocity<.05?Math.abs(delta)/dt:0
      const alpha=first||!blendTime?1:-Math.expm1(-dt/blendTime)
      const moving=MathUtils.smoothstep(velocity,.02,walkSpeed*.65)
      const running=MathUtils.smoothstep(velocity,walkSpeed,runSpeed)
      move=input.move??MathUtils.lerp(move,moving,alpha)
      fast=input.fast??MathUtils.lerp(fast,running,alpha)
      turn=input.turn??MathUtils.lerp(turn,MathUtils.smoothstep(turning,.05,1),alpha)
      const stride=MathUtils.lerp(walkStride,runStride,fast)
      phase=wrap(input.phase??phase+travel/stride+turning*dt*2/Math.PI)
      if(clip!==name){feet.reset();secondary.reset()}
      clip=name
      for(const action of actions.values())action.setEffectiveWeight(0)
      if(explicit)play(explicit,time/explicit.duration,1)
      else{
        play(idle, idle?time/idle.duration:0,1-move)
        play(walk??run??idle,phase+walkPhase,move*(1-fast))
        play(run??walk??idle,phase+runPhase,move*fast)
      }
      mixer.update(0)
      object.updateMatrixWorld(true)
      if(plant&&grounded&&!explicit)
        feet.update(options.ground??(()=>y),dt,{idle:move<.1,phase,turn})
      else feet.reset()
      secondary.update(dt,{speed,previous,delta,yaw,first})
      first=false
      return object
    }
    function state(){
      const {x,y,z}=object.position
      return {x,y,z,yaw,speed,time,phase,move,fast,turn,clip,grounded}
    }
    function dispose(){
      secondary.reset()
      feet.reset()
      mixer.stopAllAction()
      mixer.uncacheRoot(model)
      asset.dispose()
    }
    const actor={...asset,feet:feet.legs,update,state,dispose,
      sample:(message,now)=>movementAt(message,now,asset)}
    update(0,options.state)
    scene?.add(object)
    return actor
  }catch(e){asset.dispose();throw e}
}
