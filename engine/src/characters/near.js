import {Frustum,Matrix4,Sphere,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {createCharacter} from './index.js'

// A small, fixed pool, allocated before the world compiles. No cloning,
// reloading, skeleton allocation or shader switching at a distance boundary.
export async function nearCharacters(asset,parent,options,capacity){
  const {distance=6,limit=4,margin=.15}=options.near
  if(!(distance>0&&Number.isFinite(distance)&&Number.isSafeInteger(limit)&&limit>0&&margin>=0&&margin<1))
    throw RangeError('Invalid near character distance, limit or margin')
  const slots=[],omit=new Uint8Array(capacity),choices=[]
  const view=new Frustum(),sphere=new Sphere(),matrix=new Matrix4(),eye=new Vector3()
  const dispose=()=>slots.forEach(slot=>slot.actor.dispose())
  try{
    for(let i=0;i<Math.min(limit,capacity);i++){
      const actor=await createCharacter({...options,scene:parent,
        source:{scene:asset.model,animations:asset.clips},height:asset.height,scale:1,
        materials:{},motions:{},rootMotion:false,state:{},ground:options.ground})
      actor.object.visible=false
      slots.push({actor,index:-1})
    }
  }catch(e){dispose();throw e}
  function clear(){
    omit.fill(0)
    for(const slot of slots){slot.index=-1;slot.actor.object.visible=false}
  }
  function update(dt,camera,members,clips){
    if(!camera){clear();return}
    eye.setFromMatrixPosition(camera.matrixWorld)
    view.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),
      camera.coordinateSystem,camera.reversedDepth)
    choices.length=0
    for(let i=0;i<members.length;i++){
      const {x,y,z,scale}=members[i]
      const radius=asset.height*scale*.65
      sphere.center.set(x,(y??options.ground?.(x,z)??0)+radius*.75,z)
      sphere.radius=radius
      const score=sphere.center.distanceTo(eye)/(omit[i]?1+margin:1)
      if(score>distance||!view.intersectsSphere(sphere))continue
      let j=choices.length
      while(j>0&&choices[j-1].score>score)j--
      if(j<slots.length){
        choices.splice(j,0,{score,i})
        if(choices.length>slots.length)choices.pop()
      }
    }
    omit.fill(0)
    for(const {i} of choices)omit[i]=1
    for(const slot of slots)if(!omit[slot.index]){
      slot.index=-1
      slot.actor.object.visible=false
    }
    for(const {i} of choices){
      const slot=slots.find(s=>s.index===i)??slots.find(s=>s.index<0)
      const {actor}=slot,s=members[i],c=clips[i],reset=slot.index!==i
      slot.index=i
      actor.object.visible=true
      actor.object.scale.setScalar(s.scale)
      const walking=c===asset.walk,running=c===asset.run,idle=c===asset.idle
      actor.update(dt,{...s,reset,clip:walking||running||idle?null:c.name,
        time:s.phase*c.duration,move:idle?0:1,fast:running?1:0})
    }
  }
  return {omit,clear,update,dispose,slots}
}
