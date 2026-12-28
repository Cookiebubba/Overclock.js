// Small native pipelines of our own, one for each device and name, however
// many use them. Ask for one as soon as it is known that it will be needed:
// it is then made beside the frames. Whoever needs it before that is done gets
// one made at once, for which the card's process stops some 20 ms.
const known=new WeakMap()

// describe(device): what createComputePipeline() takes, or with
// kind:'Render' createRenderPipeline(). It is called once for a name, so
// everything it depends on belongs into the name.
function entry(device,name,describe,kind){
  let own=known.get(device)
  if(!own)known.set(device,own=new Map())
  let one=own.get(name)
  if(!one){
    const descriptor={label:name,...describe(device)}
    let pipeline=null,ready=null
    own.set(name,one={
      get pipeline(){return pipeline??=device[`create${kind}Pipeline`](descriptor)},
      get made(){return pipeline!==null},
      // A fault in the shader shows when it is made at once, as an error of the device.
      get ready(){return ready??=pipeline?Promise.resolve():device[`create${kind}PipelineAsync`](descriptor).then(p=>{pipeline??=p},()=>{})}
    })
  }
  return one
}

// {pipeline, made, ready}: asked for, beside the frames.
export function pipelineAhead(device,name,describe,kind='Compute'){
  const one=entry(device,name,describe,kind)
  void one.ready
  return one
}
// The pipeline itself, now.
export const pipelineNow=(device,name,describe,kind='Compute')=>entry(device,name,describe,kind).pipeline
