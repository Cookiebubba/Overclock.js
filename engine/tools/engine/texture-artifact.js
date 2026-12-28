import * as k from "../../node_modules/three/examples/jsm/libs/ktx-parse.module.js"
import {encodeBC7} from './bc7.js'
import {digestHex} from '../../src/chunk.js'

function same(a,b){
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}

export function cookMap(bytes,target,semantic,encodeChain){
  if(!['rgba8','bc7'].includes(target))throw Error('Unsupported texture target')
  const c=k.read(bytes)
  const srgb=c.vkFormat===k.VK_FORMAT_R8G8B8A8_SRGB
  if(!srgb&&c.vkFormat!==k.VK_FORMAT_R8G8B8A8_UNORM)throw Error('Unsupported texture source')
  const {pixelWidth:w,pixelHeight:h}=c
  if(!w||!h||c.layerCount||c.faceCount!==1||c.pixelDepth||c.supercompressionScheme||
    c.levels.length!==1+Math.floor(Math.log2(Math.max(w,h))))throw Error('Expected complete 2D mip chain')
  if(target==='bc7'&&(w%4||h%4))throw Error('Base dimensions must be block aligned')
  for(const [i,m] of c.levels.entries()){
    const width=Math.max(1,w>>i),height=Math.max(1,h>>i)
    if(m.levelData.byteLength!==width*height*4)throw Error('Invalid mip payload')
  }
  if(target==='rgba8')return bytes
  const material=semantic==='surface'
  const chain=encodeChain?.(c.levels,w,h,material)
  for(const [i,m] of c.levels.entries()){
    const width=Math.max(1,w>>i),height=Math.max(1,h>>i)
    m.levelData=chain?chain[i]:encodeBC7(m.levelData,width,height,material)
    if(m.levelData.byteLength!==Math.ceil(width/4)*Math.ceil(height/4)*16)throw Error('Invalid BC7 output')
    m.uncompressedByteLength=m.levelData.byteLength
  }
  c.vkFormat=srgb?k.VK_FORMAT_BC7_SRGB_BLOCK:k.VK_FORMAT_BC7_UNORM_BLOCK
  const d=c.dataFormatDescriptor[0]
  d.colorModel=134
  d.texelBlockDimension=[3,3,0,0]
  d.bytesPlane=[16,0,0,0,0,0,0,0]
  d.samples=[{bitOffset:0,bitLength:127,channelType:0,samplePosition:[0,0,0,0],sampleLower:0,sampleUpper:0xffffffff}]
  c.keyValue.KTXwriter='BC7 texture cook'
  const out=k.write(c)
  const check=k.read(out)
  if(check.vkFormat!==c.vkFormat||check.levels.length!==c.levels.length||
    check.levels.some((level,i)=>!same(level.levelData,c.levels[i].levelData)))throw Error('KTX2 round trip failed')
  return out
}

export function textureKey(recipe,source,target,semantic){
  return digestHex(new TextEncoder().encode(JSON.stringify([1,recipe,source,target,semantic])))
}

export async function textureArtifact(input,{target,semantic,recipe,expected},store,getEncoder){
  if(!['color','surface'].includes(semantic)||!['bc7','rgba8'].includes(target)||
     !/^[0-9a-f]{64}$/.test(recipe))throw Error('Invalid texture recipe')
  const source=await digestHex(input)
  if(expected&&source!==expected)throw Error('Changed cook input')
  const key=await textureKey(recipe,source,target,semantic)
  const prior=await store.read(key)
  const hit=!!prior&&prior.hash===await digestHex(prior.data)
  const encodeChain=!hit&&target==='bc7'?await getEncoder?.():null
  const data=hit?prior.data:cookMap(input,target,semantic,encodeChain)
  const hash=hit?prior.hash:await digestHex(data)
  const {pixelWidth:width,pixelHeight:height,levelCount:levels,vkFormat}=k.read(data)
  const cached=hit||await store.write(key,{hash,data})
  return {key,inputHash:source,data,hit,cached,entry:{hash,width,height,levels,vkFormat,bytes:data.length}}
}
