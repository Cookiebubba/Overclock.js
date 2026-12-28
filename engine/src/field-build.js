import {fieldBox,pavingBox,reflectionSource} from './river-field.js'

function view(a){
  return a&&{array:a.array,size:a.itemSize,normalized:a.normalized,stride:a.data?.stride,offset:a.offset}
}

// Only snapshot static geometry that can contribute to a trace. Keep the
// typed array views intact so the packed ward buffer is cloned just once.
// Both distance fields are built from the same copy and transferred back.
export function fieldBuild(root,plane,distant,materials,settings,own){
  if(!globalThis.Worker||!settings.progressiveLOD||!materials.limits)return
  const ultra=settings.preset==='ultra'
  const boxes={}
  if(materials.channel)boxes.canal=fieldBox(materials.channel,materials.limits,ultra)
  boxes.paving=pavingBox(materials.limits,ultra)
  const records=[]
  root.traverse(o=>{
    if(!reflectionSource(o,plane,distant))return
    const {attributes:{position,tone},index}=o.geometry
    if(!position)return
    const room=o.material.userData?.engine?.room
    records.push({matrix:o.matrixWorld.elements,position:view(position),tone:view(tone),index:view(index),
      material:{color:o.material.color,userData:{engine:{room}}},userData:{lightPane:o.userData.lightPane}})
  })
  if(!records.length)return
  const bank={ultra,done:false,failed:false}
  const worker=new Worker(new URL('./field-worker.js',import.meta.url),{type:'module'})
  bank.ready=new Promise(resolve=>{
    function finish(error=false){
      bank.failed=error
      bank.done=true
      worker.terminate()
      resolve()
    }
    own({dispose:()=>{if(!bank.done)finish()}})
    worker.onerror=()=>finish(true)
    worker.onmessage=({data})=>{
      if(data.error||data.done)finish(!!data.error)
      else bank[data.key]=data.bytes
    }
    worker.postMessage({records,boxes})
  })
  return bank
}
