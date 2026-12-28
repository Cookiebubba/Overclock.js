import {Vector3,Uint8BufferAttribute,InterleavedBufferAttribute} from "../../node_modules/three/build/three.webgpu.js"
import {attribute,vec3,float} from "../../node_modules/three/build/three.tsl.js"
import {poseStep,pivotStep} from './steps.js'

// One byte per leg per vertex, shared by all index levels and members.
// Keep the sole rigid. Ease the correction out towards the knee so the
// animation still bends there and the hip and root are unaffected.
function legWeights(mesh,legs){
  const {skinIndex,skinWeight}=mesh.geometry.attributes
  const weights=new Uint8BufferAttribute(skinIndex.count*4,4,true)
  const p=new Vector3()
  for(const [k,{knee,foot}] of legs.entries()){
    const from=knee.getWorldPosition(new Vector3()),axis=foot.getWorldPosition(new Vector3()).sub(from)
    axis.divideScalar(Math.max(1e-10,axis.lengthSq()))
    const chain=new Set(),shoe=new Set()
    knee.traverse(b=>chain.add(b))
    foot.traverse(b=>shoe.add(b))
    const kind=mesh.skeleton.bones.map(b=>shoe.has(b)?2:chain.has(b)?1:0)
    for(let i=0;i<skinIndex.count;i++){
      let boot=0,shin=0
      for(let j=0;j<4;j++){
        const part=kind[skinIndex.getComponent(i,j)]
        if(part===2)boot+=skinWeight.getComponent(i,j)
        else if(part===1)shin+=skinWeight.getComponent(i,j)
      }
      if(!boot&&!shin)continue
      const along=mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld).sub(from).dot(axis)
      const w=boot>=.6?1:Math.min(1,boot+shin*Math.max(0,Math.min(1,along)))
      weights.setComponent(i,k,w)
    }
  }
  return weights
}

export function crowdPose(asset,{legs,tracks,edges},capacity){
  const weights=[],stride=legs.length*4,data=new Float32Array(stride*capacity)
  asset.object.traverse(m=>{if(m.isSkinnedMesh)weights.push(legWeights(m,legs))})
  function bind(geometry,p,buffer){
    geometry.setAttribute('crowdLegs',weights[p])
    for(let i=0;i<legs.length;i++)
      geometry.setAttribute('crowdStep'+i,new InterleavedBufferAttribute(buffer,4,4+i*4))
    return (point,normal)=>{
      const w=attribute('crowdLegs','vec4')
      const position=point.toVar(),direction=normal.toVar()
      for(let i=0;i<legs.length;i++){
        const step=attribute('crowdStep'+i,'vec4'),s=step.w
        const c=float(1).sub(s.mul(s)).sqrt().sub(1)
        const delta=v=>vec3(c.mul(v.x).add(s.mul(v.z)),0,c.mul(v.z).sub(s.mul(v.x)))
        position.addAssign(step.xyz.add(delta(point)).mul(w.element(i)))
        direction.addAssign(delta(normal).mul(w.element(i)))
      }
      return [position,direction]
    }
  }
  function place(i,range,s,rate,active,pivot){
    const base=i*stride
    if(!active){data.fill(0,base,base+stride);return}
    if(pivot){
      for(let j=0;j<tracks.length;j++)pivotStep(data,base+j*4,s,j,tracks.length,asset.height)
      return
    }
    const f=s.phase*range.frames,k=Math.min(Math.floor(f),range.frames-1)
    const a=range.start+k,b=range.start+(k+1)%range.frames
    for(let j=0;j<tracks.length;j++)
      poseStep(data,base+j*4,tracks[j],a,b,f-k,s,rate,asset.height)
  }
  const weightBytes=weights.reduce((s,w)=>s+w.array.byteLength,0)
  return {stride,data,place,bind,weightBytes,edges}
}
