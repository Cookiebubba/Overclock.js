import {worldGround} from './world-ground.js'
import {rockShelves} from './rock-shelves.js'
import {iceRelief} from './ice-relief.js'
import {keeping} from '../kept-answers.js'

let source
keeping(self)
self.onmessage=({data:{terrain,settings,asset,x,z,band,pages,targets,record,indexed,input}})=>{
  try{
    source??=(asset==='ice'?iceRelief:rockShelves)(worldGround(terrain,terrain.seed),settings,{targets,record,indexed})
    const buffers=[]
    function build(x,z,band,moves){
      const result=source.page(x,z,band,moves)
      // A far page may only have a height interval. Do not drop it
      // from the batch or the next mesh would go to the wrong page.
      for(const p of (band?result.value??[]:result)){
        if(p.moves)p.moveBytes=p.moves.byteLength
        if(moves)p.replayed=true
        for(const array of Object.values(p))if(ArrayBuffer.isView(array))buffers.push(array.buffer)
      }
      return result
    }
    const page=pages?pages.map(item=>build(...item)):build(x,z,band,input)
    self.postMessage({page},buffers)
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
