// One cluster page per message: fetch, inflate, undo the plane filter in
// the scene core (scalar JS when the module is unavailable), verify.
// Speaks the protocol of src/page-queue.js.
import {browserSceneCore,decodePage} from './dag.js'
import {verifyPage} from '../chunk.js'

const core=browserSceneCore().catch(()=>null)
self.onmessage=async({data:job})=>{
  try{
    const response=await fetch(job.url)
    if(!response.ok)throw Error('Missing page '+response.status)
    const packed=await new Response(response.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
    if(packed.byteLength%4)throw Error('Damaged page')
    const words=new Uint32Array(packed),wasm=await core
    const plain=wasm?wasm.decodePage(words):decodePage(words)
    const data=new Uint8Array(plain.buffer,plain.byteOffset,plain.byteLength)
    await verifyPage(data,job)
    const entry=performance.getEntriesByName(job.url,'resource').at(-1)
    self.postMessage({data,end:entry?.responseEnd?performance.timeOrigin+entry.responseEnd:0},[data.buffer])
  }catch(error){
    self.postMessage({error:error.message})
  }
}
