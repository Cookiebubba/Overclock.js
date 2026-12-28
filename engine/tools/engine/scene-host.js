import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sceneCore,sceneModule,packMesh,dagBuilder,dagClaim,dagJoin,dagLoose} from '../../src/scene/dag.js'
import {cookMeshopt} from '../../src/scene/dag-meshopt.js'
import {meshoptCore,meshoptModule} from '../../src/scene/meshopt-core.js'

export const sceneDir=fileURLToPath(new URL('./scene-core/',import.meta.url))
const sources=['dag.rs','pack.rs','field.rs','main.rs']
export const sceneHash=sources.reduce((h,f)=>h.update(readFileSync(join(sceneDir,f))),createHash('sha256')).digest('hex')
const suffix=process.platform==='win32'?'.exe':''
export const sceneNative=join(sceneDir,'../../../.cache',`scene-${process.platform}-${process.arch}-${sceneHash}${suffix}`)

// A mesh to its cooked words. SCENE_DAG=rust|meshopt|auto|meshopt-position|auto-position picks who
// builds the cluster DAG (dag.js dagBuilder); the pages are the core's
// either way.
export function cookMesh(mesh,mode,builder=process.env.SCENE_DAG??'rust'){
  if(dagBuilder(mesh,builder)==='rust')return cookDag(packMesh({...mesh,join:dagJoin(builder),loose:dagLoose(builder)}),mode)
  wasm??={}
  return cookMeshopt(wasm[true]??=sceneCore(readFileSync(sceneModule(true))),mesh,{lib:meshopt??=meshoptCore(readFileSync(meshoptModule())),claim:dagClaim(builder),join:dagJoin(builder)})
}

// Node cooks use the tracked SIMD Wasm. The native helper is opt-in: it
// measured slower on Windows. SCENE_CORE=wasm|simd|native|auto; all emit
// the same bytes.
let wasm,meshopt
export function cookDag(mesh,mode=process.env.SCENE_CORE??'auto'){
  if(mode==='native'){
    if(!existsSync(sceneNative))throw Error('Native scene helper unavailable. Select simd or wasm.')
    const dir=mkdtempSync(join(tmpdir(),'scene-'))
    try{
      writeFileSync(join(dir,'in'),mesh)
      const {status,error}=spawnSync(sceneNative,[join(dir,'in'),join(dir,'out')],{windowsHide:true,timeout:600000})
      if(error||status!==0)throw error??Error('Scene core failed')
      const out=readFileSync(join(dir,'out'))
      return new Uint32Array(out.buffer.slice(out.byteOffset,out.byteOffset+out.byteLength))
    }finally{rmSync(dir,{recursive:true,force:true})}
  }
  const simd=mode!=='wasm'
  wasm??={}
  const core=wasm[simd]??=sceneCore(readFileSync(sceneModule(simd)))
  return core(mesh)
}
