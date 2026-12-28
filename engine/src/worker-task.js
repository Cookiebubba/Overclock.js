// A single transfer, including failure during the initial clone.
// Streaming workers have a separate lifetime owned by their region.
export async function workerTask(worker,message,transfer=[]){
  try{
    return await new Promise((resolve,reject)=>{
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data)
      worker.onerror=e=>reject(Error('Worker failed. '+e.message))
      worker.onmessageerror=()=>reject(Error('Cannot read worker reply'))
      worker.postMessage(message,transfer)
    })
  }finally{worker.terminate()}
}
