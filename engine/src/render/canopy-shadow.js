import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,cameraPosition,positionWorld,texture,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {perRender} from './per-render.js'
import {sunGrid} from './sun-grid.js'
import {colourPass} from './three-adapter.js'
import {depthTarget} from './bare-shadows.js'
import {sunLight} from '../lighting/sun-light.js'

// Distant stands have more than one tree per shadow texel in places.
// Compare before bilinear interpolation so sky between two trees never
// pulls the depth of the first branch all the way back to infinity.
const shade=wgslFn(`
fn canopyLight(map: texture_depth_2d, clip: vec3<f32>, delta: vec3<f32>, settings: vec4<f32>) -> f32 {
  let range = length(delta);
  let uv = clip.xy*vec2f(0.5,-0.5)+0.5;
  let edge = min(uv,1.0-uv);
  if (range<settings.x || range>settings.z || min(edge.x,edge.y)<=0.0 || clip.z<0.0 || clip.z>1.0) {
    return 1.0;
  }
  let dims = textureDimensions(map);
  let p = clamp(uv*vec2f(dims)-0.5,vec2f(0),vec2f(dims)-1.0);
  let i = min(vec2i(p),vec2i(dims)-2);
  let f = p-vec2f(i);
  let depth = vec4f(textureLoad(map,i,0),textureLoad(map,i+vec2i(1,0),0),
    textureLoad(map,i+vec2i(0,1),0),textureLoad(map,i+vec2i(1,1),0));
  let taps = smoothstep(vec4f(0.0),vec4f(settings.w),(vec4f(clip.z)-depth));
  let visibility = mix(mix(taps.x,taps.y,f.x),mix(taps.z,taps.w,f.x),f.y);
  let outer = 1.0-smoothstep(settings.z*0.85,settings.z,range);
  return 1.0-visibility*smoothstep(settings.x,settings.y,range)*outer;
}
`)

export function canopySettings(input,radius,limit=8192){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid canopy shadow settings')
  const {size=4096,start=145,end=212,step=64,bias=1.4}=input
  if(!Number.isFinite(radius)||radius<=0||!Number.isSafeInteger(size)||size<16||size>limit||
    !Number.isFinite(start)||start<0||!Number.isFinite(end)||end<=start||end>radius*.8||
    !Number.isFinite(step)||step<=0||step>radius*.2||!Number.isFinite(bias)||bias<=0||bias>10)
    throw RangeError('Invalid canopy shadow settings')
  return {size,start,end,step,bias}
}

// Track the light in whole texels. The secondary scene shares the
// instance buffers with the colour pass and has no field or shadows.
export function canopyShadow(renderer,sun,radius,settings,material){
  if(!sun?.isDirectionalLight||renderer.reversedDepthBuffer)throw Error('Canopy needs ordinary directional shadows')
  const {size,start,end,step,bias}=canopySettings(settings,radius,renderer.backend.device.limits.maxTextureDimension2D)
  const light=new T.DirectionalLight(),camera=light.shadow.camera
  const distance=radius*1.5,near=1,far=distance*2
  Object.assign(camera,{left:-radius,right:radius,top:radius,bottom:-radius,
    near,far,coordinateSystem:renderer.coordinateSystem})
  camera.updateProjectionMatrix()
  light.shadow.mapSize.set(size,size)
  const grid=sunGrid(light,{distance,step,depthStep:radius*.25})
  const stage=new T.Scene()
  const depth=new T.DepthTexture(size,size,T.FloatType)
  depth.name='Canopy depth'
  depth.minFilter=depth.magFilter=T.NearestFilter
  const target=depthTarget(size,size,depth)
  const projection=perRender(new T.Matrix4())
  const map=texture(depth)
  const texel=radius*2/size
  const source=sun.colorNode
  const clip=projection.mul(vec4(Fn(({material})=>material.receivedShadowPositionNode??positionWorld)(),1)).xyz
  const occlusion=shade(map,clip,positionWorld.sub(cameraPosition),vec4(start,end,radius,bias*texel/(far-near)))
  const node=(source??sunLight(sun)).mul(occlusion)
  sun.colorNode=node

  const origin=new T.Vector3(),key=new T.Vector3(),previous=new T.Vector3(),centre=new T.Vector3()
  let updates=0,dirty=true
  // drive(mesh): for a geometry that needs help to draw its parts.
  function add(geometry,drive=null){
    const tree=new T.Mesh(geometry,material)
    drive?.(tree)
    stage.add(tree)
    // Three keeps a mesh it has drawn until it is told. (Scene checker.)
    return ()=>{tree.removeFromParent();tree.dispose()}
  }
  function update(eye,changed,settled){
    dirty||=changed
    if(!settled&&!updates)return
    sun.getWorldPosition(key).sub(sun.target.getWorldPosition(origin)).normalize()
    const moved=key.distanceToSquared(previous)>1e-10
    grid(eye,moved?key:previous)
    if(!moved&&centre.distanceToSquared(light.target.position)<1e-8&&(!dirty||!settled))return
    light.shadow.updateMatrices(light)
    projection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    colourPass(renderer,()=>{
      renderer.setRenderTarget(target)
      renderer.render(stage,camera)
    })
    centre.copy(light.target.position)
    if(moved)previous.copy(key)
    dirty=false
    updates++
  }
  return {add,update,stats:()=>({size,texel,start,end,bias,step,updates,blocks:stage.children.length,bytes:size*size*4}),
    dispose(){
      if(sun.colorNode===node)sun.colorNode=source
      stage.clear()
      target.dispose()
      material.dispose()
    }}
}
