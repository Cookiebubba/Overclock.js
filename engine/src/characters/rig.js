import {AnimationClip,AnimationMixer,LoopOnce,Quaternion,QuaternionKeyframeTrack,Vector3,VectorKeyframeTrack} from "../../node_modules/three/build/three.webgpu.js"

const names={
  hips:['hips','pelvis'],spine:['spine','spine01'],chest:['spine1','spine02','chest'],
  upperChest:['spine2','spine03','upperchest'],neck:['neck','neck01'],head:['head']
}
for(const side of ['left','right']){
  const s=side[0]
  for(const [part,aliases] of Object.entries({
    Shoulder:[side+'shoulder','clavicle'+s],UpperArm:[side+'arm','upperarm'+s],
    LowerArm:[side+'forearm','lowerarm'+s],Hand:['hand'+s],
    UpperLeg:[side+'upleg',side+'thigh','thigh'+s],LowerLeg:[side+'leg','calf'+s,'shin'+s],
    Foot:['foot'+s],Toes:[side+'toebase','ball'+s,'toe'+s]
  }))names[side+part]=[side+part.toLowerCase(),...aliases]
}
const clean=name=>name.toLowerCase().replace(/^.*mixamorig\d*|^.*:/,'').replace(/[^a-z0-9]/g,'')
export function characterRig(root,map={}){
  const bones=new Map(),rig={}
  root.traverse(b=>{if(b.isBone)bones.set(clean(b.name),b)})
  for(const [key,aliases] of Object.entries(names)){
    const name=aliases.find(x=>bones.has(x))
    if(name)rig[key]=bones.get(name)
  }
  for(const [key,name] of Object.entries(map)){
    if(name==null){delete rig[key];continue}
    const bone=root.getObjectByName(name)
    if(!bone)throw Error('Unknown '+key+' bone '+name)
    rig[key]=bone
  }
  return rig
}


const point=b=>b.getWorldPosition(new Vector3())
const rotation=b=>b.getWorldQuaternion(new Quaternion()).normalize()
function reach(rig){
  for(const side of ['left','right']){
    const a=rig[side+'UpperLeg'],b=rig[side+'LowerLeg'],c=rig[side+'Foot']
    if(a&&b&&c)return point(a).distanceTo(point(b))+point(b).distanceTo(point(c))
  }
  if(rig.head&&rig.hips)return point(rig.head).distanceTo(point(rig.hips))
  return 1
}

// Sample the *world* rotation change from a reference pose and express
// it in the destination parent's frame. Intermediate twist/helper bones
// need not match. Only the hips translate, in target leg-length units.
// Both rigs should face +Z with comparable rest poses (usually a T).
export function retargetMotion(target,source,{
  from={},to={},name,reference,start,end,fps=60,inPlace=true,translationScale
}={}){
  const {skeleton,clip}=source,root=source.root??skeleton?.bones[0]
  if(!root||!clip?.duration)throw Error('Expected a motion root and clip')
  const src=characterRig(root,from),dst=characterRig(target,to)
  const keys=Object.keys(dst).filter(k=>src[k])
  if(!keys.length)throw Error('No matching joints for motion')
  // CMU's MotionBuilder files prepend a calibration pose at frame zero.
  // For other BVHs request reference: 'rest' or a time in seconds.
  reference??=skeleton?0:'rest'
  start??=skeleton&&reference===0?clip.tracks[0].times[1]:0
  end??=clip.duration
  if(!(start>=0&&end>start&&end<=clip.duration&&fps>0&&fps<=240)||
    !(reference==='rest'||(Number.isFinite(reference)&&reference>=0&&reference<=clip.duration)))
    throw RangeError('Invalid motion range, reference or frame rate')
  const mixer=new AnimationMixer(root)
  const action=mixer.clipAction(clip).setLoop(LoopOnce,1)
  action.clampWhenFinished=true
  function sample(time){
    action.reset().play()
    mixer.setTime(time)
    root.updateWorldMatrix(true,true)
  }
  try{
    if(reference!=='rest')sample(reference)
    target.updateWorldMatrix(true,true)
    const scale=translationScale??reach(dst)/reach(src)
    if(!(scale>0&&Number.isFinite(scale)))throw RangeError('Invalid motion translation scale')
    const joints=new Map()
    for(const key of keys){
      const b=dst[key]
      if(joints.has(b))throw Error('Duplicate motion target '+b.name)
      joints.set(b,{b,s:src[key],bind:rotation(src[key]).invert().multiply(rotation(b)),
        parent:rotation(b.parent),world:new Quaternion(),values:[]})
    }
    // Parent can be unmapped. Carry the nearest mapped ancestor's delta
    // across the intervening fixed local transforms.
    for(const j of joints.values()){
      let p=j.b.parent
      while(p&&!joints.has(p))p=p.parent
      if(p){
        j.ancestor=joints.get(p)
        j.parent.premultiply(rotation(p).invert())
      }
    }
    const hips=keys.includes('hips')&&dst.hips
    const positions=[],times=[],tracks=[],q=new Quaternion(),v=new Vector3()
    const n=Math.ceil((end-start)*fps)
    let origin,travel
    if(hips){
      const referenceHeight=point(src.hips).y
      sample(start);origin=point(src.hips)
      // A bind-pose model usually stands taller than frame one of
      // its walk. Keep that crouch. Raw BVH offsets often start at 0.
      if(reference!=='rest'||!skeleton)origin.y=referenceHeight
      sample(end);travel=point(src.hips).sub(origin);travel.y=0
    }
    for(let i=0;i<=n;i++){
      const t=(end-start)*i/n
      times.push(t)
      sample(start+t)
      for(const j of joints.values())j.s.getWorldQuaternion(j.world).multiply(j.bind).normalize()
      for(const j of joints.values()){
        q.copy(j.parent)
        if(j.ancestor)q.premultiply(j.ancestor.world)
        q.invert().multiply(j.world).normalize().toArray(j.values,i*4)
      }
      if(hips){
        src.hips.getWorldPosition(v).sub(origin)
        if(inPlace)v.addScaledVector(travel,-i/n)
        v.multiplyScalar(scale).add(point(hips))
        hips.parent.worldToLocal(v).toArray(positions,i*3)
      }
    }
    for(const {b,values} of joints.values())tracks.push(new QuaternionKeyframeTrack(b.name+'.quaternion',times,values))
    if(hips)tracks.push(new VectorKeyframeTrack(hips.name+'.position',times,positions))
    return new AnimationClip(name??clip.name,end-start,tracks)
  }finally{
    mixer.stopAllAction()
    mixer.uncacheRoot(root)
    root.updateWorldMatrix(true,true)
  }
}
