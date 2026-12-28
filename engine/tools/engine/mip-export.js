import {read,write} from "../../node_modules/three/examples/jsm/libs/ktx-parse.module.js"
import {digestHex} from '../../src/chunk.js'

export const edgeOptions=Object.freeze([1024,512,256,128])
export function inspectMips(payload){
  const c=read(new Uint8Array(payload))
  const {pixelWidth:w,pixelHeight:h,levelCount:n}=c
  if(![145,146].includes(c.vkFormat)||c.pixelDepth||c.layerCount||c.faceCount!==1||
     c.supercompressionScheme||!w||!h||w%4||h%4||n!==Math.floor(Math.log2(Math.max(w,h)))+1||
     c.levels.length!==n)throw Error('Invalid BC7 chain')
  for(let i=0;i<n;i++){
    const expected=16*Math.ceil(Math.max(1,w>>i)/4)*Math.ceil(Math.max(1,h>>i)/4)
    const level=c.levels[i]
    if(level.levelData.byteLength!==expected||level.uncompressedByteLength!==expected)
      throw Error('Incorrect BC7 payload')
  }
  return c
}

export async function exportMips(artifact,maxEdge){
  if(!edgeOptions.includes(maxEdge))throw Error('Invalid texture bound')
  const c=inspectMips(artifact.payload)
  let first=0
  while(Math.max(c.pixelWidth,c.pixelHeight)>maxEdge){
    first++
    c.pixelWidth=Math.max(1,c.pixelWidth>>1)
    c.pixelHeight=Math.max(1,c.pixelHeight>>1)
  }
  if(c.pixelWidth%4||c.pixelHeight%4)throw Error('Unaligned base level')
  c.levels=c.levels.slice(first)
  c.levelCount=c.levels.length
  const bytes=first?write(c):new Uint8Array(artifact.payload)
  const payload=bytes.byteLength===bytes.buffer.byteLength?bytes.buffer:bytes.slice().buffer
  const entry={...artifact.entry,width:c.pixelWidth,height:c.pixelHeight,levels:c.levelCount,
    bytes:bytes.length,hash:await digestHex(bytes)}
  return {...artifact,entry,payload,sourceHash:artifact.entry.hash,first}
}
