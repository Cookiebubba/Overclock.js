import {computeCapacity,computeCount} from './render/three-adapter.js'

// The caller owns nodes, storage and disposal. Snapshot registration order
// before dispatch so an onInit callback cannot append to the current frame.
export function computePasses(){
  const passes=new Set()
  function register(node,{enabled=true,count=null}={}){
    if(!node?.isComputeNode||!Number.isSafeInteger(computeCapacity(node))||computeCapacity(node)<=0)throw TypeError('Expected a Three ComputeNode')
    function validate(n){
      if(n!==null && (!Number.isSafeInteger(n)||n<0||n>computeCapacity(node)))
        throw RangeError('Invalid compute count')
      return n
    }
    let limit=validate(count)
    const handle={
      node,enabled:!!enabled,
      get count(){return limit},
      set count(value){limit=validate(value)},
      remove:()=>passes.delete(handle)
    }
    passes.add(handle)
    return handle
  }
  function draw(r){
    if(!passes.size||!r.backend.isWebGPUBackend)return 0
    let submitted=0
    for(const pass of [...passes]){
      if(!passes.has(pass)||!pass.enabled||pass.count===0)continue
      computeCount(r,pass.node,pass.count)
      submitted++
    }
    return submitted
  }
  const nodes=()=>[...new Set(Array.from(passes,p=>p.node))]
  return {register,draw,nodes,clear(){passes.clear()}}
}
