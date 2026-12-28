import {Matrix4} from "../../node_modules/three/build/three.webgpu.js"
import {bakeCrowd,crowdLevels,crowd} from '../crowd.js'
import {actorMesh} from '../scene/motion.js'
import {characterAsset} from './index.js'
import {nearCharacters} from './near.js'
import {arcChord} from './stride.js'
import {crowdPose} from './crowd-pose.js'
import {bakeSupports,supportHeight} from './supports.js'

// One clock, one rig bake and one draw per occupied level per part.
// Keep authoritative placement separate from view-dependent sorting.
// All positions are world coordinates under an identity scene parent.
export async function createCharacterCrowd(options){
  const {scene,ground=()=>0,instances=[],capacity=instances.length,fps=30,levels={},fade=.15,
    pixels=1.5,hold=.12,pad=2,screenHeight=1080}=options
  if(!(Number.isSafeInteger(capacity)&&capacity>0&&capacity>=instances.length&&fps>0&&Number.isFinite(fps)))
    throw RangeError('Invalid crowd capacity or frame rate')
  // Attach the actual draw materials, never the hidden baking template.
  const asset=await characterAsset({...options,skins:undefined})
  let baked,batch,near,skin
  function dispose(){
    near?.dispose()
    skin?.release()
    batch?.object.removeFromParent()
    for(const m of batch?.meshes??[]){m.geometry.dispose();m.material.dispose()}
    baked?.texture.dispose()
    asset.dispose()
  }
  try{
    const {idle,walk,run,walkStride,runStride,walkSpeed,runSpeed}=asset
    const clips=options.clips?.map(name=>{
      const clip=asset.clips.find(c=>c.name===name)
      if(!clip)throw Error('Missing crowd clip '+name)
      return clip
    })??[...new Set([idle,walk,run].filter(Boolean))]
    if(!clips.length)throw Error('Choose animation clips for the crowd')
    asset.object.traverse(m=>{
      if(m.isMesh&&(!m.isSkinnedMesh||Array.isArray(m.material)))
        throw Error('Crowd requires skinned parts with one material per mesh')
    })
    baked=bakeCrowd(asset.object,clips,{fps})
    const ranges=new Map(clips.map((c,i)=>[c,baked.clips[i]]))
    const conform=options.conform!==false&&!!options.ground
    const plant=options.feet!==false&&(options.chains?.length??2)<=4&&!!(idle||walk||run)
    const feet=conform||plant?bakeSupports(asset,baked,options.chains,plant,conform):{tables:[],tracks:[],edges:[]}
    const pose=feet.tracks.length?crowdPose(asset,feet,capacity):null
    baked.supportBytes=[...feet.tables,...feet.tracks,...feet.edges].reduce((bytes,t)=>bytes+t.byteLength,0)
    baked.weightBytes=pose?.weightBytes??0
    baked.stepBytes=pose?.data.byteLength??0
    if(levels!==false)await crowdLevels(baked,levels)
    batch=crowd(baked,capacity,{fade:fade>0,pose})
    for(const mesh of batch.meshes)actorMesh(mesh,options.shadows)
    if(options.skins&&batch.meshes.some(m=>m.material.userData.cookedTextures))
      skin=await options.skins.attach(batch.object,{texturePixels:batch.texturePixels})
    if(options.near)near=await nearCharacters(asset,batch.object,options,capacity)
    const members=[],playing=[],matrix=new Matrix4(),allowed=new Map(clips.map(c=>[c.name,c]))
    function set(i,update){
      if(!Number.isInteger(i)||i<0||i>members.length||i>=capacity)throw RangeError('Crowd slots must be consecutive and within capacity')
      const s={x:0,z:0,yaw:0,speed:0,phase:0,scale:1,...members[i],...update}
      if(![s.x,s.z,s.yaw,s.speed,s.phase,s.scale,s.y??0,s.rate??0,s.turnRate??0].every(Number.isFinite)||s.scale<=0)
        throw RangeError('Invalid crowd member')
      if(s.clip!=null&&!allowed.has(s.clip))throw Error('Clip was not baked: '+s.clip)
      members[i]=s
      place(i,s,0)
    }
    function place(i,s,dt){
      const {yaw,speed,scale}=s,v=Math.abs(speed)
      const gait=v<.02?idle:v<(walkSpeed+runSpeed)*.5?walk:run
      const clip=allowed.get(s.clip)??allowed.get(gait?.name)??clips[0]
      playing[i]=clip
      const rate=s.rate??(v>=.02&&(clip===run||clip===walk)?
        speed/(scale*(clip===run?runStride:walkStride)):1/clip.duration)
      s.phase+=rate*dt;s.phase-=Math.floor(s.phase)
      const half=(s.turnRate??0)*dt*.5,chord=arcChord(speed*dt,half)
      s.x+=Math.sin(yaw+half)*chord;s.z+=Math.cos(yaw+half)*chord
      s.yaw+=2*half
      matrix.makeRotationY(s.yaw)
      matrix.multiplyScalar(scale)
      matrix.elements[15]=1
      const range=ranges.get(clip)
      const standing=clip===idle&&!v
      const walking=v>=.02&&(clip===walk||clip===run)
      const active=s.grounded!==false&&(standing||walking)
      pose?.place(i,range,s,rate,active,standing)
      let y=s.y??ground(s.x,s.z)
      if(s.y==null&&conform&&feet.tables.length&&s.grounded!==false)
        y=supportHeight(feet.tables,range,s,matrix,ground,y,asset.height,active?pose:null,i)
      if(!Number.isFinite(y))throw RangeError('Invalid crowd ground height')
      matrix.setPosition(s.x,y,s.z)
      batch.set(i,{matrix,clip:clip.name,phase:s.phase,rate:0})
    }
    instances.forEach((s,i)=>set(i,s))
    let time=0
    function update(dt,camera,view={}){
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid crowd time step')
      time+=dt
      for(let i=0;i<members.length;i++)place(i,members[i],dt)
      camera?.updateWorldMatrix(true,false)
      if(view.near===false)near?.clear()
      else near?.update(dt,camera,members,playing)
      return batch.cull(camera,{height:screenHeight,pixels,pad,hold,fade,now:time,...view,omit:near?.omit})
    }
    scene?.add(batch.object)
    return {object:batch.object,baked,set,update,dispose,
      get nearby(){return near?.slots.filter(s=>s.index>=0).map(s=>s.index)??[]},
      get drawn(){return batch.drawn},get count(){return members.length},
      state:()=>members.map(s=>({...s})),
      apply(state){
        if(state.length>capacity)throw RangeError('Crowd exceeds capacity')
        members.length=0
        near?.clear()
        batch.apply({time:0,count:0,matrices:[],anims:[]})
        state.forEach((s,i)=>set(i,s))
      }}
  }catch(e){dispose();throw e}
}
