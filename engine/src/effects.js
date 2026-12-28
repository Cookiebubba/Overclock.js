import {reservations,velocities} from './replay.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { vector } from './lights.js'
import { recipe,budgetFor } from './authoring.js'
import { projector } from './projector.js'

export function effects(scene,lights,preset,definitions={},game) {
  const budget=budgetFor(preset)
  const library=new Map(),fallback=recipe({},budget)
  function define(name,data) {
    if(typeof name!=='string'||!name.trim()) throw TypeError('Expected effect name')
    library.set(name,recipe(data,budget))
  }
  for(const [key,value] of Object.entries(definitions)) define(key,value)
  const slots=reservations(admit)
  let evicted=0
  function retire(o) {
    if(o?.parent!==motes && o?.parent!==stains) return false
    const slot=slots.get(o)
    if(slot)return slot.release()
    o.removeFromParent()
    o.userData.projector?.dispose()
    o.material.dispose()
    o.dispose?.()
    return true
  }
  function cancel(o) {
    if(!retire(o)) return false
    for(const l of o.userData.lights??[]) l.remaining=0
    if(o.userData.decal) retire(o.userData.decal)
    return true
  }
  function admit(group,limit){
    if(group.children.length>=limit){cancel(group.children[0]);evicted++}
  }
  const motes=new T.Group(), stains=new T.Group()
  scene.add(motes,stains)
  const gem=new T.OctahedronGeometry(.038)
  const ring=new T.RingGeometry(.63,1,48)
  const up=new T.Vector3(0,0,1)

  function makeBurst(name,options={},reserve=false) {
    const def=library.get(name)??fallback
    const {pos,dir=[0,1,0],scale=def.scale,color=def.color,life=def.life,from,normal}=options
    const {seed=1}=options
    if(!reserve)admit(motes,budget.emitters)
    const mat=new T.MeshBasicMaterial({color,transparent:true,blending:T.AdditiveBlending,depthWrite:false})
    const burst=new T.InstancedMesh(gem,mat,Math.min(32,def.count))
    burst.frustumCulled=false
    burst.name=name
    burst.position.copy(vector(pos))
    const axis=vector(dir).normalize()
    const motion=Array.from({length:burst.count},()=>new T.Vector3())
    const source=from?vector(from):null
    const attached=[]
    for(const l of def.lights) {
      const at=l.at==='from'?source:burst.position
      if(!lights||!at&&!reserve)continue
      const entry=lights.spawn({...l,pos:at,color:l.color??color,life:reserve?0:l.life??life})
      if(!reserve)entry.pos=at
      attached.push(entry)
    }
    let decal
    try {
      if(def.decal)decal=makeMark({...def.decal,pos,normal,color:def.decal.color??color},reserve)
    }catch(error){mat.dispose();burst.dispose();throw error}
    const data=Object.assign(burst.userData,{time:0,life,velocities:motion,scale,axis,seed,from:source,def,lights:attached,decal:reserve?decal?.object:decal})
    velocities(data)
    if(reserve){
      data.origin=source??new T.Vector3()
      return slots.create(burst,motes,budget.emitters,false,attached,decal)
    }
    motes.add(burst)
    return burst
  }
  function removeDecal(stain) {
    return stain?.parent===stains && retire(stain)
  }
  function makeMark(options={},reserve=false) {
    const {pos,normal=[0,1,0],radius=.45,color=0xff843d,life=6,shape='seal',opacity=1,
      depth=Math.max(.05,radius*.16),progress=1,style=0,rotation=0}=options
    const stain=new T.Mesh(ring,new T.MeshBasicMaterial({color,side:T.DoubleSide,transparent:true,
      polygonOffset:true,polygonOffsetUnits:-4,polygonOffsetFactor:-2,depthWrite:false}))
    const n=vector(normal).normalize()
    stain.position.copy(vector(pos)).addScaledVector(n,.012)
    stain.quaternion.setFromUnitVectors(up,n)
    stain.scale.setScalar(radius)
    const state=Object.assign(stain.userData,{time:0,life,axis:n,shape,center:vector(pos),
      depth,progress,style,rotation,opacity})
    if(reserve&&options.seed!==undefined&&options.rotation===undefined)state.rotation=options.seed*2.399963229728653
    stain.rotateZ(state.rotation)
    stain.material.opacity=opacity
    if(options.texture||options.material){
      if(!game)throw Error('A projected material needs game effects and decals')
      try {state.projector=projector(game.frame(),stain,options)}
      catch(error){stain.material.dispose();throw error}
      if(reserve)state.projector.scene=game.projectors
      else game.projectors.add(state.projector.mesh)
    }
    const detach=stain.remove.bind(stain)
    stain.remove=(...children)=>children.length?detach(...children):removeDecal(stain)
    stain.update=patch=>{
      if(stain.parent!==stains) return false
      if(patch.pos!==undefined){
        if(patch.pos?.isVector3)state.center.copy(patch.pos)
        else if(patch.pos)state.center.fromArray(patch.pos)
        else state.center.setScalar(0)
      }
      if(patch.normal!==undefined){
        if(patch.normal?.isVector3)n.copy(patch.normal)
        else if(patch.normal)n.fromArray(patch.normal)
        else n.setScalar(0)
        n.normalize()
      }
      if(patch.color!==undefined)stain.material.color.set(patch.color)
      if(patch.radius!==undefined)stain.scale.setScalar(Math.max(.001,patch.radius))
      for(const key of ['style','progress','opacity','depth','rotation','life']) {
        if(patch[key]!==undefined)state[key]=patch[key]
      }
      stain.position.copy(state.center).addScaledVector(n,.012)
      stain.quaternion.setFromUnitVectors(up,n)
      stain.rotateZ(state.rotation)
      return true
    }
    if(reserve)return slots.create(stain,stains,budget.marks,true)
    admit(stains,budget.marks)
    stains.add(stain)
    return stain
  }
  const temp=new T.Object3D()
  function step(dt,settings,webgpu=false) {
    api.submitted=api.projected=0
    motes.visible=settings.effects && !(webgpu && settings.gpuParticles)
    stains.visible=settings.decals && !settings.projectedDecals
    for (const group of [motes,stains]) for(let i=group.children.length-1;i>=0;i--) {
      const o=group.children[i], state=o.userData
      const t=state.time+=state.manualClock&&dt!==Infinity?0:dt
      if(t>=state.life) {
        retire(o)
        continue
      }
      const fade=1-t/state.life
      o.material.opacity=Math.min(1,fade*2)*(state.opacity??1)
      if(group===stains){
        state.projector?.sync()
      }
      if(group===stains || !motes.visible) continue
      state.velocities.forEach((v,j)=>{
        temp.position.copy(v).multiplyScalar(t)
        temp.position.y-=.5*state.def.gravity*t*t
        temp.scale.setScalar(state.scale*state.def.size*fade)
        temp.updateMatrix()
        o.setMatrixAt(j,temp.matrix)
      })
      o.instanceMatrix.needsUpdate=true
    }
  }
  function usage(){
    // The recipe count and fallback mesh capacity can differ. Report
    // selected instances separately from the GPU work actually submitted.
    let particles=0,fallbackParticles=0,fallbackMarks=0
    for(const o of motes.children){
      particles+=o.userData.def.count
      if(motes.visible&&o.visible)fallbackParticles+=o.count
    }
    if(stains.visible)for(const o of stains.children)if(o.visible)fallbackMarks++
    return {budget,particles,fallbackParticles,fallbackMarks,simulatedParticles:api.submitted,projectedMarks:api.projected,
      volumes:lights?.volumes?.live.length??0,emitters:motes.children.length,marks:stains.children.length,evicted,lights:lights?.live.length??0}
  }
  const api={motes,stains,submitted:0,projected:0,game,removeDecal,spawn:(name,options)=>makeBurst(name,options),add:options=>makeMark(options),
    reserve:(name,options)=>makeBurst(name,options,true),reserveMark:options=>makeMark(options,true),
    step,define,cancel,usage,budget,projectors:slots.projectors,clear:()=>step(Infinity,{}),
    dispose(){this.clear();slots.dispose();library.clear();gem.dispose();ring.dispose()}}
  return api
}

// Keep mark creation and draw registration distinct in both public hosts.
export function effectBindings(core,game){
  const {reserve,spawn,define,cancel,usage,reserveMark,add,removeDecal}=core
  const fx={reserve,spawn,define,cancel,usage}
  if(game)Object.assign(fx,{frame:game.frame,add:game.add,remove:game.remove,compute:game.compute})
  return {fx,decals:{reserve:reserveMark,add,remove:removeDecal}}
}
