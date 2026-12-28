import {Quaternion,Vector3,MathUtils} from "../../node_modules/three/build/three.webgpu.js"

// Optional cosmetic pose offsets. The game root and leg targets are
// never integrated here. Restore before the mixer evaluates another pose.
const v=()=>new Vector3(),q=()=>new Quaternion()
const step=1/90
function turnWorld(bone,delta){
  const parent=bone.parent.getWorldQuaternion(q())
  bone.quaternion.premultiply(parent.clone().invert().multiply(delta).multiply(parent)).normalize()
  bone.updateMatrixWorld(true)
}

export function secondaryPose(asset,{springs=[],lean=.38}){
  const {model,rig}=asset
  const spine=rig.spine??rig.chest
  const saved=new Map()
  function remember(bone){
    if(bone&&!saved.has(bone))saved.set(bone,bone.quaternion.clone())
    return bone
  }
  function find(name){
    const b=rig[name]??model.getObjectByName(name)
    if(!b)throw Error('Unknown secondary joint '+name)
    return b
  }
  if(!Number.isFinite(lean))throw RangeError('Invalid lean gain')
  if(lean&&spine){remember(spine);remember(rig.head)}
  const used=new Set()
  const chains=springs.map(({bones,frequency=3,damping=.65,gravity=1.5,limit=.65,colliders=[]})=>{
    if(!Array.isArray(bones)||bones.length<2)throw Error('A spring needs at least two joints')
    if(![frequency,damping,gravity,limit].every(Number.isFinite)||frequency<=0||frequency>10||
       damping<0||damping>1||limit<0||limit>Math.PI)throw RangeError('Invalid secondary motion settings')
    const joints=bones.map(find)
    const links=joints.slice(0,-1).map((bone,i)=>{
      const end=joints[i+1]
      if(end.parent!==bone||used.has(bone)||!end.position.lengthSq())
        throw Error('Use consecutive, distinct spring joints of nonzero length')
      used.add(bone)
      return {bone:remember(bone),end,p:v(),velocity:v(),ready:false}
    })
    const spheres=colliders.map(({bone,radius,offset=[0,0,0]})=>{
      if(!Number.isFinite(radius)||radius<=0)throw RangeError('Invalid collider radius')
      return {bone:find(bone),radius,offset:v().fromArray(offset),world:v()}
    })
    return {links,omega:frequency*2*Math.PI,damping,gravity,limit,spheres}
  })
  let applied=false,remainder=0,pitch=0,roll=0
  function clear(){
    if(applied)for(const [b,r] of saved)b.quaternion.copy(r)
    applied=false
  }
  function reset(){
    clear()
    remainder=pitch=roll=0
    for(const {links} of chains)for(const link of links)link.ready=false
  }
  function update(dt,{speed,previous,delta,yaw,first}){
    if(!saved.size)return
    if(first||dt>.15)reset()
    for(const [b,r] of saved)r.copy(b.quaternion)
    applied=true
    if(lean&&spine&&dt>0&&!first){
      const alpha=-Math.expm1(-dt/.12)
      // Acceleration pitches the trunk. Centripetal acceleration rolls
      // it into the turn. Counter-rotate the head to steady the gaze.
      pitch=MathUtils.lerp(pitch,MathUtils.clamp(lean*Math.atan((speed-previous)/dt/9.81),-.17,.17),alpha)
      roll=MathUtils.lerp(roll,MathUtils.clamp(-lean*Math.atan(speed*delta/dt/9.81),-.25,.25),alpha)
      const tilt=q().setFromAxisAngle(v().set(Math.cos(yaw),0,-Math.sin(yaw)),pitch)
        .multiply(q().setFromAxisAngle(v().set(Math.sin(yaw),0,Math.cos(yaw)),roll))
      turnWorld(spine,tilt)
      if(rig.head)turnWorld(rig.head,tilt.invert().slerp(q(),.36))
    }
    if(!chains.length)return
    remainder+=Math.min(dt,.1)
    const steps=Math.floor(remainder/step)
    remainder-=steps*step
    for(const {links,omega,damping,gravity,limit,spheres} of chains){
      for(const s of spheres)s.world.copy(s.offset).applyMatrix4(s.bone.matrixWorld)
      for(const link of links){
        const {bone,end,p,velocity}=link
        const origin=v().setFromMatrixPosition(bone.matrixWorld)
        const goal=v().setFromMatrixPosition(end.matrixWorld)
        const axis=goal.clone().sub(origin),length=axis.length()
        if(!link.ready){
          link.ready=true
          p.copy(goal);velocity.setScalar(0)
          continue
        }
        const before=v(),direction=v()
        axis.normalize()
        for(let i=0;i<steps;i++){
          before.copy(p)
          velocity.multiplyScalar(1-2*damping*omega*step).addScaledVector(direction.subVectors(goal,p),omega*omega*step)
          velocity.y-=gravity*step
          p.addScaledVector(velocity,step)
          for(const s of spheres){
            direction.subVectors(p,s.world)
            if(direction.lengthSq()<s.radius*s.radius)p.copy(s.world).addScaledVector(direction.normalize(),s.radius)
          }
          direction.subVectors(p,origin).normalize()
          const angle=axis.angleTo(direction)
          if(angle>limit){
            const swing=q().setFromUnitVectors(axis,direction).slerp(q(),1-limit/angle)
            direction.copy(axis).applyQuaternion(swing)
          }
          p.copy(origin).addScaledVector(direction,length)
          velocity.subVectors(p,before).divideScalar(step)
        }
        direction.subVectors(p,origin).normalize()
        const angle=axis.angleTo(direction),swing=q().setFromUnitVectors(axis,direction)
        if(angle>limit)swing.slerp(q(),1-limit/angle)
        turnWorld(bone,swing)
      }
    }
  }
  return {clear,reset,update}
}
