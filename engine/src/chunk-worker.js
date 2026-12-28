import {readPage} from './chunk.js'

self.onmessage=async({data:job})=>{
  try{
    const data=await readPage(job)
    const entry=performance.getEntriesByName(job.url,'resource').at(-1)
    const end=entry?.responseEnd?performance.timeOrigin+entry.responseEnd:0
    self.postMessage({data,end},[data.buffer])
  }catch(error){
    self.postMessage({error:error.message})
  }
}
