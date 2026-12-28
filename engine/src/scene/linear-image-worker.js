import {readImage,packRG} from './linear-image.js'

self.onmessage=async({data:{ao,roughness}})=>{
  try{
    const [r,g]=await Promise.all([readImage(ao),readImage(roughness)])
    const pair=packRG([r,0],[g,1],true)
    self.postMessage({pair},[pair.data.buffer])
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
