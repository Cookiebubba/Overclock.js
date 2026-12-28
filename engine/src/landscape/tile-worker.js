// Fetches, inflates and bakes height tiles off the main thread, and
// with them their colour pages (GPU blocks: only inflated) and control
// pages (bytes as stored). A tile of generated ground is made here
// (generate.js), and a tile on the rim of a designed patch is the
// fetched one mixed into the made one.
import {unpackHeights,inflate,bakeTile,pageStep,BORDER} from './codec.js'
import {generator,patchMask} from './generate.js'
import {groundBounds} from './patch-heights.js'
import {opened,pressed} from '../pressed.js'
let gen=null,genKey=''
function maker(recipe){
  const k=JSON.stringify(recipe)
  if(k!==genKey){gen=generator(recipe);genKey=k}
  return gen
}
const range=async({url,offset,length})=>{
  const r=await fetch(url,{headers:{Range:`bytes=${offset}-${offset+length-1}`}})
  if(!r.ok)throw Error(url+': HTTP '+r.status)
  const bytes=new Uint8Array(await r.arrayBuffer())
  // A server that ignores Range answers with the whole file.
  return inflate(r.status===200&&bytes.length!==length?bytes.subarray(offset,offset+length):bytes)
}
// kept: the tile as a run before this one made it (kept-answers.js). keep: write it down.
// squares: no tile is wanted, only how low and how high the ground lies in these (patch-choice.js).
// A procedural source may install this same handler in its own worker,
// or use it locally when its field is a game callback.
export async function tileRequest({id,url,offset,length,tile,step,q,colour,control,make,kept,keep,squares,recipe},post,makeField=maker){
  try{
    if(squares){
      const bounds=groundBounds(makeField(recipe),squares)
      post({id,bounds},[bounds.buffer])
      return
    }
    const [page,blocks,stored]=await Promise.all([url?range({url,offset,length}):null,colour?range(colour):null,control?range(control):null])
    let heights=page&&unpackHeights(page,tile+1+2*BORDER),ids=stored,made=null,slope,sediment,spans,note
    if(make){
      // make: {recipe, L, x, z, cell, origin, control, patch, base}: base is the fetched tile's own (in quanta).
      let t
      if(kept)t=await opened(kept)
      else{
        const from=performance.now(),gen=makeField(make.recipe)
        const under=heights&&Float32Array.from(heights,v=>(make.base+v)*q)
        t=gen.tile({...make,tile,q,under,ids,mask:under?patchMask(make.patch):null})
        if(keep){const ms=performance.now()-from;note={bytes:await pressed(t),ms}}
      }
      heights=t.heights;ids=t.control;slope=t.slope;sediment=t.sediment;spans=t.spans
      made=[t.base,t.min,t.max,slope,spans,t.quarters]
    }
    const texels=bakeTile(heights,tile,step,q,slope)
    post({id,texels,step:pageStep(heights,tile,q),colour:blocks,control:ids,made,sediment,...note&&{pressed:note}},[texels,blocks,ids,sediment,spans].filter(Boolean).map(a=>a.buffer))
  }catch(e){post({id,error:String(e?.message??e)})}
}

if(typeof self!=='undefined'&&typeof document==='undefined')
  self.onmessage=({data})=>tileRequest(data,self.postMessage.bind(self))
