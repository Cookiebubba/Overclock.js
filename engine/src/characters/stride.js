import {Matrix3,Vector3,PropertyBinding,MathUtils} from "../../node_modules/three/build/three.webgpu.js"

// The chord of a constant-speed circular arc has a straight-line limit
// even for tiny turn rates. Animation phase follows arc length.
export function arcChord(distance,half){
  return distance*(Math.abs(half)<1e-6?1-half*half/6:Math.sin(half)/half)
}

// Extrapolate from a shared message, never from the previous render.
export function movementAt({x,z,yaw,speed,phase=0,time,turnRate=0},now,gait){
  if(![x,z,yaw,speed,phase,time,turnRate,now].every(Number.isFinite))throw RangeError('Invalid movement message')
  const dt=now-time,half=dt*turnRate*.5
  const distance=speed*dt
  const chord=arcChord(distance,half)
  const v=Math.abs(speed),turning=v<.05?Math.abs(turnRate):0
  const move=MathUtils.smoothstep(v,.02,gait.walkSpeed*.65)
  const fast=MathUtils.smoothstep(v,gait.walkSpeed,gait.runSpeed)
  const stride=MathUtils.lerp(gait.walkStride,gait.runStride,fast)
  const cycle=phase+distance/stride+turning*dt*2/Math.PI
  return {time:now,speed,x:x+chord*Math.sin(yaw+half),z:z+chord*Math.cos(yaw+half),yaw:yaw+2*half,
    phase:cycle-Math.floor(cycle),move,fast,turn:MathUtils.smoothstep(turning,.05,1),clip:null}
}

// A physics or network controller already places the body in the world.
// Take linear travel out of a looping walk/run, preserving vertical bob,
// lateral sway and authored speed variations inside the loop. Measure
// travel after file axis and unit corrections, subtract in track space.
export function inPlaceCycle(asset,clip,hips,rootMotion=true){
  if(!clip||rootMotion===false)return {clip}
  const {object,model,height}=asset
  const roots=new Set()
  if(typeof rootMotion==='string'){
    const bone=object.getObjectByName(rootMotion)
    if(!bone)throw Error('Unknown travel bone '+rootMotion)
    roots.add(bone)
  }else{
    for(let b=hips;b&&b!==object;b=b.parent)roots.add(b)
    roots.add(model)
  }
  const tracks=clip.tracks.slice(),total=new Vector3()
  let changed=false
  for(const [index,t] of tracks.entries()){
    if(!t.name.endsWith('.position')||t.times.length<2)continue
    const binding=PropertyBinding.parseTrackName(t.name)
    const node=PropertyBinding.findNode(model,binding.objectName==='bones'?binding.objectIndex:binding.nodeName)
    if(!roots.has(node))continue
    const step=t.getValueSize()
    // glTF CUBICSPLINE stores velocity, value, velocity at each time.
    if(step!==3&&step!==9)continue
    const offset=step===9?3:0
    const delta=new Vector3().fromArray(t.values,t.values.length-step+offset)
      .sub(new Vector3().fromArray(t.values,offset))
    const axes=new Matrix3().setFromMatrix4(node.parent.matrixWorld)
    delta.applyMatrix3(axes).setY(0)
    if(delta.length()<height*.025)continue
    total.add(delta)
    delta.applyMatrix3(axes.invert())
    const next=tracks[index]=t.clone(),span=t.times.at(-1)-t.times[0]
    if(!(span>0))throw RangeError('Invalid travel key times')
    for(let i=0;i<t.times.length;i++){
      const u=(t.times[i]-t.times[0])/span
      for(let j=0;j<step;j++){
        const scale=j>=offset&&j<offset+3?u:1/span
        next.values[i*step+j]-=scale*delta.getComponent(j%3)
      }
    }
    changed=true
  }
  if(!changed)return {clip}
  const cycle=clip.clone()
  cycle.tracks=tracks
  return {clip:cycle,stride:total.length()||undefined}
}
