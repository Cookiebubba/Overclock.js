import {uniformArray} from "../node_modules/three/build/three.tsl.js"

// Only the engine owns these arrays. Lights finish updating all slots before
// the first shadow or camera draw. Never alias a user uniform, per-object
// state, a skin, or any array a game callback might edit between passes.
const arrays=new WeakSet()
export function lightArray(values,type='vec4'){
  arrays.add(values)
  return uniformArray(values,type)
}

// Three r180 clones each NodeUniformBuffer for every RenderObject, even
// when all copies use the exact same node. Install the first backing store
// before WebGPUBindingUtils creates the other bind groups. Their WGSL,
// binding points and cache keys are unchanged.
export function lightBuffers(renderer,settings,stats){
  const b=renderer.backend,utils=b.bindingUtils
  if(!b.isWebGPUBackend||!utils?.createBindGroup||!utils.updateBinding)return
  const groups=new WeakMap(),store=new WeakMap()
  const create=utils.createBindGroup,write=utils.updateBinding
  const make=b.createUniformBuffer,destroy=b.destroyUniformBuffer
  let epoch=0
  stats.savedLightWrites=0
  function share(binding){
      const node=binding.nodeUniform
      if(!binding.isUniformBuffer||!arrays.has(node?.array))return
      const data=b.get(binding)
      if(data.buffer!==undefined)return store.has(binding)
      let state=groups.get(node)
      if(!state){
        const size=binding.byteLength
        const buffer=b.device.createBuffer({size,label:'Frame lighting',usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
        groups.set(node,state={size,buffer,epoch:-1})
      }
      if(binding.byteLength!==state.size)return
      data.buffer=state.buffer
      store.set(binding,state)
      return true
  }
  utils.createBindGroup=function(group,layout){
    if(settings.sharedLightBuffers)for(const binding of group.bindings)share(binding)
    return create.call(this,group,layout)
  }
  // r187 creates each uniform buffer in the backend before it builds the
  // bind group, so share it there; the shared buffer outlives its users.
  if(make&&destroy){
    b.createUniformBuffer=function(binding){
      if(!(settings.sharedLightBuffers&&share(binding)))return make.call(this,binding)
    }
    b.destroyUniformBuffer=function(binding){
      if(store.has(binding))b.delete(binding)
      else destroy.call(this,binding)
    }
  }
  utils.updateBinding=function(binding){
    const state=binding.nodeUniform&&store.get(binding)
    if(state&&settings.sharedLightBuffers){
      if(epoch&&state.epoch===epoch){
        stats.savedLightWrites++
        return
      }
      // A lazy WGSL build can replace UniformArrayNode.value with a new,
      // zeroed array after the render update. Always pack the current slots.
      binding.nodeUniform.update()
      write.call(this,binding)
      state.epoch=epoch
      return
    }
    return write.call(this,binding)
  }
  return ()=>{epoch++;stats.savedLightWrites=0}
}
