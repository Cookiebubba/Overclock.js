import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,positionWorld,normalWorld,uniform,reference,renderGroup,mix} from "../../node_modules/three/build/three.tsl.js"
import {volumeLight} from '../scene/three-light.js'
import {sharedPoints} from './point-batch.js'

// Only sample the world's published depth. Adding its ShadowNode to
// this draw would render another shadow map with the foreground scene.
function sunVisibility(sun,depth,type){
  const shadow=sun.shadow,reader=new T.ShadowNode(sun)
  const filterFn=shadow.filterNode||reader.getShadowFilterFn(type)
  if(!filterFn||type===T.VSMShadowMap||depth.isArrayTexture)return null
  const matrix=uniform(shadow.matrix).setGroup(renderGroup)
  const intensity=reference('intensity','float',shadow).setGroup(renderGroup)
  const offset=reference('normalBias','float',shadow).setGroup(renderGroup)
  return Fn(builder=>{
    const p=positionWorld.add(normalWorld.mul(offset))
    const shadowCoord=reader.setupShadowCoord(builder,matrix.mul(p))
    const light=reader.setupShadowFilter(builder,{filterFn,shadowCoord,shadow,depthTexture:depth})
    return mix(1,light,intensity)
  })()
}

function visible(light,eye){
  if(!light.layers.test(eye.layers))return false
  for(let o=light;o;o=o.parent)if(!o.visible)return false
  return true
}

// Two lenses at one eye. The view model retains its camera-local pose
// outside this draw. Game effects and animation never see the temporary
// world transform. Lights and textures belong to the world.
export function viewLighting({scene,camera,model,effects,key,fill},world){
  if(!world?.scene?.isScene||!world.camera?.isCamera)throw TypeError('World lighting needs a scene and camera')
  const {scene:source,camera:eye,sun,fill:ambient,points=[],volume}=world
  if(sun&&!sun.isDirectionalLight||ambient&&!ambient.isHemisphereLight)
    throw TypeError('Expected a directional sun and a hemisphere fill')
  const updates=[],copies=[]
  let count=0,active=0,field
  for(const lamp of new Set(points)){
    if(!lamp?.isPointLight||lamp.castShadow)throw TypeError('Expected point batches or unshadowed point lights')
    const batch=sharedPoints(lamp),slots=batch?.points.length??1
    const copy=batch??new T.PointLight()
    if(!batch){
      copy.colorNode=lamp.colorNode
      updates.push(()=>{
        lamp.getWorldPosition(copy.position)
        copy.color.copy(lamp.color)
        copy.intensity=lamp.intensity
        copy.distance=lamp.distance
        copy.decay=lamp.decay
      })
    }
    updates.push(()=>{
      copy.visible=visible(lamp,eye)
      if(copy.visible)active+=slots
    })
    count+=slots
    copies.push(copy)
    scene.add(copy)
  }
  camera.add(model,effects)
  scene.add(camera)
  if(!ambient)scene.remove(fill)
  if(!sun)scene.remove(key)
  const origin=new T.Vector3()
  const power=uniform(new T.Color()).setGroup(renderGroup)
  let binding,shadow='off'
  function sunlight(renderer){
    const cast=sun.castShadow&&renderer.shadowMap.enabled
    const depth=cast?sun.shadow.map?.depthTexture:null
    const type=cast?renderer.shadowMap.type:null
    const filter=sun.shadow.filterNode,graph=sun.colorNode
    if(!binding||binding.depth!==depth||binding.type!==type||binding.graph!==graph||
        binding.filter!==filter||binding.source!==sun.shadow){
      // Three captures the graph on the light's first draw. Replace
      // only our proxy when the world changes its shadow resources.
      if(binding){
        scene.remove(key)
        key.dispose()
        key=new T.DirectionalLight()
        scene.add(key)
      }
      binding={depth,type,graph,filter,source:sun.shadow}
      key.colorNode=graph??power
      shadow='off'
      if(cast){
        const sample=depth&&sunVisibility(sun,depth,type)
        shadow=sample?'map':depth?'unsupported':'waiting'
        if(sample)key.colorNode=key.colorNode.mul(sample)
      }
    }
    // Keep ambient and local lighting while awaiting a published map.
    key.visible=visible(sun,eye)&&(shadow==='off'||shadow==='map')
    sun.getWorldPosition(key.position).sub(sun.target.getWorldPosition(origin))
    key.color.copy(sun.color)
    key.intensity=sun.intensity
    power.value.copy(sun.color).multiplyScalar(sun.intensity)
  }
  function begin(renderer){
    if(volume&&!field){
      // The world depth does not describe the hands. Read only
      // the 3D irradiance, never the screen-space history.
      field=volumeLight(renderer,volume,{useScreen:false})
      scene.add(field)
    }
    if(sun)sunlight(renderer)
    if(ambient){
      ambient.getWorldPosition(fill.position)
      fill.color.copy(ambient.color)
      fill.groundColor.copy(ambient.groundColor)
      fill.intensity=ambient.intensity
      fill.visible=visible(ambient,eye)
    }
    active=0
    for(const update of updates)update()
    scene.environment=source.environment
    scene.environmentIntensity=source.environmentIntensity
    scene.environmentRotation.copy(source.environmentRotation)
    eye.getWorldPosition(camera.position)
    eye.getWorldQuaternion(camera.quaternion)
  }
  function end(){
    camera.position.set(0,0,0)
    camera.quaternion.identity()
    camera.updateMatrixWorld(true)
  }
  return {begin,end,get key(){return key},
    stats:()=>({sun:!!binding&&key.visible,shadowed:shadow==='map'&&key.visible,shadow,
      fill:!!ambient&&fill.visible,field:!!field,environment:!!scene.environment,points:count,visiblePoints:active}),
    dispose(){
      for(const light of copies)light.dispose()
      field?.dispose()
      key.dispose()
      fill.dispose()
      scene.environment=null
    }}
}
