import {GLTFLoader} from "../node_modules/three/examples/jsm/loaders/GLTFLoader.js"
import {MeshoptDecoder} from "../node_modules/three/examples/jsm/libs/meshopt_decoder.module.js"
import {sharedImages} from './streaming.js'

// Three's mesh decoder is a module singleton. Preserve its worker pool
// across maps. The Basis transcoder belongs to a renderer and its device.
let meshWorkers=0
export async function modelLoader(renderer,{
  manager,baseURL,ktx2Path=true,workers=false,preload=false,activity={reusedImages:0}
}={}){
  if(workers){
    if(!meshWorkers&&typeof Worker==='function'&&MeshoptDecoder.useWorkers){
      meshWorkers=Math.min(4,Math.max(1,(navigator.hardwareConcurrency||4)-2))
      MeshoptDecoder.useWorkers(meshWorkers)
    }
    await MeshoptDecoder.ready
  }
  const loader=new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  sharedImages(loader,activity)
  let decoder=null
  function dispose(){
    // r187 counts a KTX2 loader as active only after init() but
    // decrements on every dispose(), even for an unused loader.
    if(decoder?.transcoderPending)decoder.dispose()
    decoder=null
  }
  if(ktx2Path){
    const {KTX2Loader}=await import("../node_modules/three/examples/jsm/loaders/KTX2Loader.js")
    decoder=new KTX2Loader(manager).detectSupport(renderer)
    // true uses the transcoder packaged with this copy of Three. A
    // shipped game may resolve an explicit directory via its manifest.
    if(ktx2Path!==true){
      const path=new URL(ktx2Path,new URL(baseURL||'.',globalThis.document?.baseURI)).href
      decoder.setTranscoderPath(path.endsWith('/')?path:path+'/')
    }
    if(preload)try{await decoder.init()}catch(error){dispose();throw error}
    loader.setKTX2Loader(decoder)
  }
  return {loader,meshWorkers,activity,dispose}
}

// Standalone reads for the same formats in characters, props and tools.
// A caller doing many loads can keep one glTF loader and its decoder.
export function fileType(url,format){
  return (format??String(url).split(/[?#]/)[0].split('.').pop()).toLowerCase()
}

export async function loadModel(source,options={}){
  const url=String(source),format=fileType(url,options.format)
  const {manager,renderer,loader,ktx2Path=!!renderer}=options
  switch(format){
    case 'glb':case 'gltf':{
      if(loader)return loader.loadAsync(url)
      const reader=await modelLoader(renderer,{...options,ktx2Path})
      try{return await reader.loader.loadAsync(url)}finally{reader.dispose()}
    }
    case 'fbx':{
      const {FBXLoader}=await import("../node_modules/three/examples/jsm/loaders/FBXLoader.js")
      return {scene:await new FBXLoader(manager).loadAsync(url)}
    }
    case 'usd':case 'usda':case 'usdc':case 'usdz':{
      const {USDLoader}=await import("../node_modules/three/examples/jsm/loaders/USDLoader.js")
      return {scene:await new USDLoader(manager).loadAsync(url)}
    }
    case 'dae':case 'collada':{
      const {ColladaLoader}=await import("../node_modules/three/examples/jsm/loaders/ColladaLoader.js")
      const {scene}=await new ColladaLoader(manager).loadAsync(url)
      return {scene}
    }
    case 'bvh':throw Error('BVH is motion. Use readBVH with a target body.')
    default:throw Error('Unknown model format '+format)
  }
}

export async function readBVH(url,{manager}={}){
  const {BVHLoader}=await import("../node_modules/three/examples/jsm/loaders/BVHLoader.js")
  return new BVHLoader(manager).loadAsync(String(url))
}
