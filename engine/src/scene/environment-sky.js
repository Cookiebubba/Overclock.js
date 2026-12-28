import * as T from "../../node_modules/three/build/three.webgpu.js"
import {skyTable,skyMoments} from './sky-light.js'

const cache=new WeakMap()
const srgb=Float32Array.from({length:256},(_,i)=>new T.Color().setRGB(i/255,0,0,T.SRGBColorSpace).r)
function read(texture){
  if(!texture?.isDataTexture||texture.mapping!==T.EquirectangularReflectionMapping||
    texture.format!==T.RGBAFormat||!texture.image?.data)
    return {reason:'Expected an equirectangular RGBA data texture'}
  const {data,width,height}=texture.image
  const previous=cache.get(texture)
  if(previous?.version===texture.version)return previous
  let decode
  if(texture.colorSpace===T.SRGBColorSpace&&texture.type===T.UnsignedByteType)decode=x=>srgb[x]
  else if(!texture.colorSpace||texture.colorSpace===T.LinearSRGBColorSpace){
    if(texture.type===T.UnsignedByteType)decode=x=>x/255
    if(texture.type===T.HalfFloatType)decode=T.DataUtils.fromHalfFloat
    if(texture.type===T.FloatType)decode=x=>x
  }
  if(!decode)return {reason:'Unsupported sky colour space or pixel type'}
  let result
  try{
    const table=skyTable({width,height,data,decode,flipY:texture.flipY})
    result={table,moments:skyMoments(table)}
  }catch(error){
    result={reason:error.message}
  }
  result.version=texture.version
  cache.set(texture,result)
  return result
}

// The scene environment is already the source of material reflections.
// Sample its unfiltered radiance for escaping rays, not the display sky.
// The CPU needs the forward rotation for the irradiance coefficients.
// The shader gets its transpose to look up a world-space ray in the image.
export function environmentSky(scene,previous,readCube){
  // One that stands in for the scene's own picture, and only far away
  // changes its light, leaves the picture as it is around the eye.
  const node=scene.environmentNode
  if(node&&(!scene.environment||node.picture?.value!==scene.environment))return {reason:'The environment node has no CPU sky image'}
  if(!scene.environment)return {reason:'No environment map'}
  const texture=scene.environment
  const image=readCube&&texture.isCubeTexture&&texture.isRenderTargetTexture?readCube(texture):read(texture)
  if(image.reason)return image
  const rotation=scene.environmentRotation
  // Read back it is some frames older than what the materials see. Where both
  // say how bright their sky is, it gets the strength of theirs.
  const [seen,read_]=[texture.userData?.light,image.light],intensity=scene.environmentIntensity*(seen>0&&read_>0?seen/read_:1)
  if(!(intensity>=0&&Number.isFinite(intensity)))return {reason:'Invalid environment intensity'}
  if(previous?.image===image&&previous.intensity===intensity&&previous.rotation.equals(rotation))return previous
  const matrix=new T.Matrix4().makeRotationFromEuler(rotation)
  const {a,x,y,z}=image.moments
  const open={a:a.map(v=>v*intensity),x:[],y:[],z:[]}
  const v=new T.Vector3()
  for(let c=0;c<3;c++){
    v.set(x[c],y[c],z[c]).applyMatrix4(matrix).multiplyScalar(intensity)
    open.x.push(v.x);open.y.push(v.y);open.z.push(v.z)
  }
  return {image,intensity,rotation:rotation.clone(),inverse:matrix.transpose().elements,open}
}
