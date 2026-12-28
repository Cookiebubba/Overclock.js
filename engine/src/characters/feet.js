import {Vector3,Quaternion,MathUtils} from "../../node_modules/three/build/three.webgpu.js"

const up=new Vector3(0,1,0)
const position=b=>new Vector3().setFromMatrixPosition(b.matrixWorld)
const rotation=b=>b.getWorldQuaternion(new Quaternion()).normalize()
const aimAxis=new Vector3(),aimQ=new Quaternion(),parentQ=new Quaternion()
function orient(bone,q){
  bone.parent.getWorldQuaternion(parentQ).invert()
  bone.quaternion.multiplyQuaternions(parentQ,q).normalize()
  bone.updateMatrixWorld(true)
}

function aim(a,b,point){
  const origin=position(a)
  aimAxis.subVectors(point,origin).normalize()
  aimQ.setFromUnitVectors(position(b).sub(origin).normalize(),aimAxis)
  orient(a,aimQ.multiply(rotation(a)))
}

// Law of cosines in the bend plane of the animated knee. Project the
// existing bend perpendicular to the new axis, retaining limb twist.
function solve(l){
  const {hip,knee,foot,target,orientation}=l
  const x=position(hip),y=position(knee),z=position(foot)
  const a=x.distanceTo(y),b=y.distanceTo(z)
  const axis=target.clone().sub(x)
  const d=MathUtils.clamp(axis.length(),Math.abs(a-b)+1e-5,a+b-1e-5)
  axis.normalize()
  const pole=y.sub(x)
  pole.addScaledVector(axis,-pole.dot(axis))
  if(pole.lengthSq()<1e-8){
    pole.copy(l.forward)
    pole.addScaledVector(axis,-pole.dot(axis))
  }
  const along=(a*a-b*b+d*d)/(2*d)
  const bend=x.addScaledVector(axis,along).addScaledVector(pole.normalize(),Math.sqrt(Math.max(0,a*a-along*along)))
  aim(hip,knee,bend)
  aim(knee,foot,target)
  orient(foot,orientation)
}

// A sole has two supports. The back rolls off after the ball lands.
// Keep each marker in its bone's local space so tests can inspect the
// final pose independently of the solver's requested target.
function soleEnds(object,foot,toe,floor,length){
  const heel=position(foot),front=toe?position(toe):heel.clone().add(new Vector3(0,0,.1*length)),p=new Vector3()
  const axis=front.clone().sub(heel).setY(0).normalize()
  let back=0,end=Math.hypot(front.x-heel.x,front.z-heel.z)
  const envelope=[]
  for(const x of [-.35,0,.35])for(const z of [-3,-.6,-.08,0,.08,.6,3])
    envelope.push({x,z,min:Infinity})
  const bones=new Set()
  foot.traverse(o=>bones.add(o))
  object.traverse(m=>{
    if(!m.isSkinnedMesh)return
    const {skinIndex,skinWeight}=m.geometry.attributes
    for(let i=0;i<skinIndex.count;i++){
      let weight=0
      for(let j=0;j<4;j++)if(bones.has(m.skeleton.bones[skinIndex.getComponent(i,j)]))
        weight+=skinWeight.getComponent(i,j)
      if(weight<.6)continue
      m.getVertexPosition(i,p).applyMatrix4(m.matrixWorld)
      if(p.y>floor+.09*length)continue
      const above=p.y-floor
      const z=p.sub(heel).dot(axis)
      const x=p.x*axis.z-p.z*axis.x
      for(const e of envelope){
        const d=above+e.x*x+e.z*z
        if(d<e.min){e.min=d;e.mesh=m;e.index=i}
      }
      if(above>.025*length)continue
      end=Math.max(end,z);back=Math.min(back,z)
    }
  })
  const samples=envelope.filter((e,i)=>e.mesh&&envelope.findIndex(f=>f.mesh===e.mesh&&f.index===e.index)===i)
  return [heel.clone().addScaledVector(axis,back*.85),heel.clone().addScaledVector(axis,end*.95),samples]
}

function makeLeg(object,name,{hip,knee,foot,toe},floor){
  if(!(hip&&knee&&foot))return
  const a=position(hip),b=position(knee),c=position(foot)
  const length=a.distanceTo(b)+b.distanceTo(c)
  if(!Number.isFinite(length)||length<1e-5)throw Error('Degenerate leg '+name)
  function mark(bone,p){
    p.y=floor
    return {bone,local:bone.worldToLocal(p),world:new Vector3()}
  }
  const ends=soleEnds(object,foot,toe,floor,length)
  const heel=mark(foot,toe?ends[0]:c),ball=toe?mark(toe,position(toe)):heel
  const tip=toe?mark(toe,ends[1]):heel
  const markers=toe?[heel,ball,tip]:[heel]
  return {name,hip,knee,foot,toe,markers,length,heel,ball,tip,samples:ends[2]??[],
    forward:new Vector3(),target:new Vector3(),orientation:new Quaternion(),
    planted:false,support:null,anchor:new Vector3(),release:new Vector3(),serial:0,heading:0,twist:0}
}

function normalAt(ground,x,z,r){
  return new Vector3(ground(x-r,z)-ground(x+r,z),2*r,ground(x,z-r)-ground(x,z+r)).normalize()
}

function refresh(l){
  for(const m of l.markers)m.world.copy(m.local).applyMatrix4(m.bone.matrixWorld)
}

export function footPlacement({object,body,height:baseHeight},rig,chains){
  const defs=chains??['left','right'].map(s=>({name:s,hip:s+'UpperLeg',knee:s+'LowerLeg',foot:s+'Foot',toe:s+'Toes'}))
  function find(key){
    if(!key)return
    const b=rig[key]??object.getObjectByName(key)
    if(chains&&!b)throw Error('Unknown leg joint '+key)
    return b
  }
  const legs=defs.map(({name,hip,knee,foot,toe})=>makeLeg(object,name,{
    hip:find(hip),knee:find(knee),foot:find(foot),toe:find(toe)
  },0)).filter(Boolean)
  if(chains&&legs.length!==chains.length)throw Error('A leg needs hip, knee and foot joints')
  const saved=new Map()
  for(const l of legs)for(const b of [l.hip,l.knee,l.foot])saved.set(b,b.quaternion.clone())
  const baseY=body.position.y
  let applied=false,previousDrop=0
  function clear(){
    if(!applied)return
    for(const [b,q] of saved)b.quaternion.copy(q)
    body.position.y=baseY
    applied=false
  }
  function reset(){
    clear()
    previousDrop=0
    for(const l of legs){
      l.planted=false;l.support=null;l.release.setScalar(0);l.twist=0
    }
  }

  function update(ground,dt,{idle=false,turn=0,phase=0}={}){
    if(!legs.length)return
    applied=true
    const size=object.scale.y,height=baseHeight*size
    for(const [b,q] of saved)q.copy(b.quaternion)
    const origin=position(object),facing=rotation(object)
    let drop=Math.max(0,previousDrop-dt*height*.4)
    for(const [i,l] of legs.entries()){
      l.forward.set(0,0,1).applyQuaternion(facing)
      const ankle=position(l.foot)
      const stride=(phase+i/legs.length)%1
      const step=turn*Math.max(0,Math.sin(stride*2*Math.PI))**2
      refresh(l)
      const low=Math.min(l.heel.world.y,l.ball.world.y,l.tip.world.y)-origin.y
      const wants=(idle||low<height*(l.planted?.014:.009))&&step<.02
      // Transfer a heel strike to the ball as the heel rises. Hysteresis
      // avoids repeatedly changing anchors on a nearly flat foot.
      let support=l.ball.world.y<=l.heel.world.y+height*.002?l.ball:l.heel
      if(l.planted&&l.support===l.ball)support=l.ball
      if(l.tip.world.y<support.world.y-.002||l.planted&&l.support===l.tip)support=l.tip
      const old=l.planted
      if(old&&(!wants||support.world.distanceTo(l.anchor)>l.length*size*.42)){
        l.planted=false
        l.release.subVectors(l.anchor,l.support.world)
        l.release.y=0
        l.release.clampLength(0,height*.08)
      }
      if(wants&&!old){
        l.planted=true;l.support=support
        l.anchor.copy(support.world)
        l.heading=object.rotation.y
        l.serial++
        l.release.setScalar(0)
      }else if(l.planted&&support!==l.support){
        l.anchor.add(support.world).sub(l.support.world)
        l.support=support;l.serial++
      }
      l.release.multiplyScalar(Math.exp(-dt*26))
      const pivot=l.planted?l.anchor:support.world
      const h=ground(pivot.x,pivot.z)
      if(!Number.isFinite(h))throw RangeError('Expected a finite ground height')
      const n=normalAt(ground,pivot.x,pivot.z,height*.032)
      const tilt=new Quaternion().setFromUnitVectors(up,n)
      const influence=l.planted?1:1-MathUtils.smoothstep(low,0,height*.085)
      tilt.slerp(new Quaternion(),1-influence)
      // Cancel the body's yaw while loaded. Pitch and toe roll stay
      // animated. Let go of the twist during swing, before landing.
      if(l.planted){
        const angle=l.heading-object.rotation.y
        l.twist=MathUtils.clamp(Math.atan2(Math.sin(angle),Math.cos(angle)),-.86,.86)
      }else l.twist*=Math.exp(-dt*23)
      if(l.twist)tilt.multiply(new Quaternion().setFromAxisAngle(up,l.twist))
      l.orientation.copy(tilt).multiply(rotation(l.foot))
      l.target.copy(ankle)
      if(l.planted){
        l.anchor.y=h
        l.target.sub(support.world).applyQuaternion(tilt).add(l.anchor)
        // Keep the horizontal pin. A rounded boot rolls around it on
        // slopes. Check the actual skinned lower envelope for clearance.
        let gap=Infinity
        const v=new Vector3()
        for(const {mesh,index} of l.samples){
          mesh.getVertexPosition(index,v).applyMatrix4(mesh.matrixWorld)
          v.sub(ankle).applyQuaternion(tilt).add(l.target)
          gap=Math.min(gap,v.y-ground(v.x,v.z))
        }
        if(Number.isFinite(gap))l.target.y-=MathUtils.clamp(gap,-height*.035,height*.035)
      }else{
        l.target.add(l.release)
        l.target.y+=Math.max(0,h-origin.y-low)+step*height*.047
      }
      // A pin below a fully extended leg needs a lower pelvis. Use
      // the greatest deficit over the supporting legs once per pose.
      if(l.planted){
        const hip=position(l.hip),dx=hip.x-l.target.x,dz=hip.z-l.target.z
        const reach=Math.sqrt(Math.max(0,(l.length*size-.0002)**2-dx*dx-dz*dz))
        drop=Math.max(drop,hip.y-l.target.y-reach)
      }
    }
    previousDrop=Math.min(drop,height*.12)
    body.position.y-=previousDrop/size
    if(drop>0)body.updateMatrixWorld(true)
    for(const l of legs){
      if(!l.planted)l.target.y-=Math.min(drop,height*.12,Math.max(0,l.target.y-ground(l.target.x,l.target.z)-height*.06))
      solve(l)
      refresh(l)
    }
  }
  return {legs,clear,reset,update}
}
