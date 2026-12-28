import {leanWgsl} from './lean-wgsl.js'

// Shaders brought to less work away from the page (lean-shaders.js).
onmessage=({data:{id,code}})=>{
  const from=performance.now()
  let done
  try{const r=leanWgsl(code);done={code:r.code===code?null:r.code,dropped:r.dropped}}
  catch(e){done={code:null,dropped:0,error:String(e?.message??e)}}
  postMessage({id,...done,ms:performance.now()-from})
}
