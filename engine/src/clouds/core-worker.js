// The module a Worker is started with to place the clouds away from the
// frame loop (core.js, cloudCrew).
import {weatherCore,answer,memoryOf} from './core.js'

let core,line=Promise.resolve()
async function handle(data){
  if(data.start){
    core=await weatherCore(data.bytes)
    postMessage({ready:true})
  }else if('land' in data)core.setLand(data.land)
  else{
    const result=answer(core,data)
    postMessage(result,memoryOf(result))
  }
}
// One message after the other. The start takes a moment. A failure is
// raised here, where the page can see it.
onmessage=({data})=>{line=line.then(()=>handle(data)).catch(e=>setTimeout(()=>{throw e}))}
