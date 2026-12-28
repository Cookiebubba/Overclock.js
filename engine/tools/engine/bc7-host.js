import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {bc7Module,wasmEncoder} from './bc7-wasm.js'

export const coreDir=fileURLToPath(new URL('./bc7-core/',import.meta.url))
export const coreHash=createHash('sha256')
  .update(readFileSync(join(coreDir,'encoder.rs')))
  .update(readFileSync(join(coreDir,'main.rs'))).digest('hex')
const suffix=process.platform==='win32'?'.exe':''
export const nativeFile=join(coreDir,'../../../.cache',`bc7-${process.platform}-${process.arch}-${coreHash}${suffix}`)

// One bounded pipe per cold chain, inside the existing Node worker. Avoid
// process launch for thumbnails and avoid duplicating very large inputs.
function nativeChain(levels,width,height,material){
  const header=Buffer.alloc(16)
  header.write('BC71')
  header.writeUInt32LE(width,4)
  header.writeUInt32LE(height,8)
  header.writeUInt32LE(+material,12)
  const sizes=levels.map((_,i)=>Math.ceil(Math.max(1,width>>i)/4)*Math.ceil(Math.max(1,height>>i)/4)*16)
  const bytes=sizes.reduce((a,b)=>a+b,0)
  const input=Buffer.concat([header,...levels.map(m=>m.levelData)])
  const {stdout,status,error}=spawnSync(nativeFile,[],{input,maxBuffer:bytes+65536,windowsHide:true,timeout:120000})
  if(error||status!==0||stdout.length!==bytes)throw error??Error('BC7 native encoder failed')
  let offset=0
  return sizes.map(size=>{
    const mip=stdout.subarray(offset,offset+size)
    offset+=size
    return mip
  })
}

export function hostEncoder(mode=process.env.BC7_ENCODER??'auto'){
  if(mode==='js')return null
  if(!['native','wasm','auto'].includes(mode))throw Error('Unknown BC7 encoder')
  const native=mode!=='wasm'&&existsSync(nativeFile)
  let wasm
  return (levels,w,h,material)=>{
    const bounded=w<=8192&&h<=8192&&w*h<=4096**2
    if(mode==='native'&&!bounded)throw RangeError('BC7 native input exceeds the pipe budget')
    if(mode==='native'||(native&&bounded&&w*h>=512**2)){
      try{return nativeChain(levels,w,h,material)}
      catch(error){if(mode==='native')throw error}
    }
    try{
      wasm??=wasmEncoder(readFileSync(bc7Module))
      return wasm(levels,w,h,material)
    }catch(error){
      if(mode==='wasm')throw error
      return null
    }
  }
}
