import {Box3,DirectionalLight,Frustum,Matrix4,ShadowNode,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {lightShadowMatrix,max,mix,positionWorld,smoothstep,vec4} from "../../node_modules/three/build/three.tsl.js"
import {StaticShadowPage} from './shadow-cache.js'
import {shadowPass} from './shadow-scroll.js'
import {observeReceivers,observeMoving} from './receiver-volume.js'
import {sunFilter} from './receiver-plane.js'
import {sunGrid,sunGridPitch} from './sun-grid.js'
import {perRender} from './per-render.js'

const extraCameras=new WeakMap()
const wideMaps=new WeakMap()
const fineMaps=new WeakMap()

// Solid instances that cast onto themselves may need the same surface
// resolution as the fine shadow. This is its receiver box in metres,
// centred on the eye for a tracking map, with axes along the sun grid.
export function fineSun(sun){return fineMaps.get(sun)}

// The same two projections and blend may also be read for the
// distance to the first sunlit surface. The detail map can be
// culled at individual receivers, so never depend on it for depth.
export function sunDepth(lightNode){
  const {shadowNode,light}=lightNode
  const maps=wideMaps.get(shadowNode)
  if(maps)return maps.light===light?maps:null
  return shadowNode?.isShadowNode&&shadowNode.shadow===light.shadow?{light}:null
}

// The scene still has just one source of sunlight. A view-dependent
// caster needs the actual projection and resolution of each map.
export function sunShadow(sun,camera){
  if(sun.shadow.camera===camera)return sun.shadow
  const extra=extraCameras.get(camera)
  return extra?.sun===sun?extra.shadow:null
}

// Express both receiver offsets in shadow texels. One is a signed
// fraction of the depth range, the other a distance in world units.
// The sun's eye and orthographic bounds can move between frames.
export function sunBias(shadow,{depth=.2,normal=.65}={}){
  if(!shadow?.camera?.isOrthographicCamera||!Number.isFinite(depth)||depth<0||
     !Number.isFinite(normal)||normal<0||shadow.biasNode)
    throw RangeError('Expected a regular directional shadow and nonnegative offsets')
  const {bias,normalBias}=shadow
  let texel=0
  function update(){
    const {camera:c,mapSize:m}=shadow
    const size=Math.max((c.right-c.left)/m.x,(c.top-c.bottom)/m.y)/c.zoom
    const range=c.far-c.near
    if(!Number.isFinite(size)||size<=0||c.right<=c.left||c.top<=c.bottom||!Number.isFinite(range)||range<=0)
      throw RangeError('Invalid directional shadow projection')
    texel=size
    shadow.bias=-depth*size/range
    shadow.normalBias=normal*size
  }
  update()
  return {update,stats:()=>({texel,depth:depth*texel,normal:normal*texel}),
    dispose(){Object.assign(shadow,{bias,normalBias})}}
}

// Track an additional projection without moving the light that
// supplies the direction, energy and colour of the sun.
function frame(sun,options,limit,camera,detail){
  const {centre=[0,0,0],radius,size=2048,blend=.2,follow=0,
    distance=detail?Math.max(80,2*radius):2*radius,depthStep=distance/2,filter=sun.shadow.radius}=options
  if(!Array.isArray(centre)||centre.length!==3||!Array.from(centre).every(Number.isFinite)||
     !Number.isFinite(radius)||radius<=.1||!Number.isSafeInteger(size)||size<1||size>limit||
     !Number.isFinite(blend)||blend<=0||blend>=1||!Number.isFinite(distance)||distance<=radius||
     !Number.isFinite(filter)||filter<0||!Number.isFinite(follow)||follow<0||follow>radius*.5||
     follow&&(!camera?.isCamera||!Number.isFinite(depthStep)||depthStep<=0||depthStep>distance))
    throw RangeError('Invalid sun coverage')
  const light=new DirectionalLight(),s=light.shadow
  light.name=detail?'Detail sun':'Distant sun'
  light.castShadow=true
  light.target.position.fromArray(centre)
  light.target.updateMatrixWorld()
  s.mapSize.set(size,size)
  Object.assign(s.camera,{left:-radius,right:radius,top:radius,bottom:-radius,near:.1,far:2*distance})
  s.camera.updateProjectionMatrix()
  s.camera.layers.mask=sun.shadow.camera.layers.mask
  const track=follow?sunGrid(light,{centre,distance,step:follow,depthStep}):null
  const target=new Vector3()
  function place(towards,changed){
    if(track)track(camera.getWorldPosition(target),towards)
    else if(changed){
      light.position.copy(light.target.position).addScaledVector(towards,distance)
      light.updateMatrixWorld()
    }
  }
  return {light,s,place,target,track,radius,size,blend,follow,distance,depthStep,filter}
}

// Ask for the terrain in the outer projection before loading the
// frame, even before there is a renderer or a cached shadow camera.
// Share placement and texel rounding with the projection itself.
export function sunCasters(sun,options,camera){
  const {light,s,place}=frame(sun,options,Infinity,camera,false)
  const direction=new Vector3(),target=new Vector3(),box=new Box3()
  const view=new Matrix4(),previous=new Matrix4(),frustum=new Frustum()
  let system,reversed
  function intersects(x0,y0,z0,x1,y1,z1){
    box.min.set(x0,y0,z0)
    box.max.set(x1,y1,z1)
    return frustum.intersectsBox(box)
  }
  intersects.revision=0
  return ()=>{
    sun.getWorldPosition(direction).sub(sun.target.getWorldPosition(target))
    if(!direction.lengthSq())throw Error('The sun needs a direction')
    place(direction.normalize(),true)
    s.updateMatrices(light)
    const c=s.camera
    view.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse)
    // The predicate is stable even while the sun moves. Track the
    // actual projection, including grid snapping and depth convention.
    if(system!==c.coordinateSystem||reversed!==c.reversedDepth||!previous.equals(view)){
      previous.copy(view)
      system=c.coordinateSystem
      reversed=c.reversedDepth
      frustum.setFromProjectionMatrix(view,system,reversed)
      intersects.revision++
    }
    return intersects
  }
}

function projection(sun,options,{page,limit,camera},detail){
  const {light,s,place,target,track,radius,size,blend,follow,distance,depthStep,filter}=frame(sun,options,limit,camera,detail)
  const edgeFade=detail?0:options.edgeFade??0
  if(!Number.isFinite(edgeFade)||edgeFade<0||edgeFade>1)throw RangeError('Invalid sun edge fade')
  let receiverPlane=null
  if(options.receiverPlane!=null){
    const {depth=.08,maxSlope=4}=options.receiverPlane
    if(typeof options.receiverPlane!=='object'||Array.isArray(options.receiverPlane)||
       !Number.isFinite(maxSlope)||maxSlope<=0||filter>1)
      throw RangeError('Expected receiver plane settings, positive slope limit and filter in [0,1]')
    sunBias(s,{depth,normal:0})
    receiverPlane={depth,maxSlope}
  }else if(detail)sunBias(s)
  else{
    s.normalBias=2*radius/size*.4
    s.bias=-.1/size
  }
  s.radius=filter
  s.intensity=sun.shadow.intensity
  // Kept in the way the main map is, if that has one of its own.
  const map=page?page.sibling?.(light)??new StaticShadowPage(light,page.moving):new ShadowNode(light)
  const plane=receiverPlane&&{size,step:2*radius/size/(s.camera.far-s.camera.near),
    maxSlope:receiverPlane.maxSlope,radius:filter}
  // Blend around the eye, not the stepped projection. Reserve half
  // a tracking step for the offset to that projection at any time.
  // Use a shallower receiver range than the caster range.
  let edge=null
  if(track&&(detail||edgeFade)){
    const half=detail?follow/2:sunGridPitch(follow,2*radius/size)/2
    const span=radius-half,reach=distance-s.camera.near-depthStep/2
    if(!detail&&(span<=0||reach<=0))throw RangeError('No room for sun edge fade')
    const depthScale=detail?Math.max(2,distance/(3*radius)):(s.camera.far-s.camera.near)/(2*reach)
    edge=lightShadowMatrix(light).mul(vec4(positionWorld.sub(perRender(target)),0))
      .xyz.abs().mul(2).mul(new Vector3(radius/span,radius/span,depthScale))
  }
  const origin=new Vector3()
  const fine=detail?{worldToSun:new Matrix4(),density:size/(2*radius),radius:radius-follow/2,
    depth:track?Math.min(distance/2,3*radius):distance}:null
  function update(towards,changed){
    if(page){
      map.enabled=page.enabled;map.retain=page.retain;map.partly=page.partly;map.listed=page.listed
      if(page.rest&&map.rest)map.rest.on=page.rest.on
    }
    s.intensity=sun.shadow.intensity
    place(towards,changed)
    if(fine)fine.worldToSun.lookAt(towards,origin,s.camera.up)
      .setPosition(track?target:light.target.position).invert()
  }
  return {map,light,blend,update,size,edge,fine,plane,edgeFade,
    stats:()=>({centre:light.target.position.toArray(),radius,size,blend,edgeFade,follow,filter,distance,depthStep:track?depthStep:0,receiverPlane,
      cache:page?{...map.stats(),disabled:map.disabled}:null})}
}

// Blend in the actual inner map coordinates, including the light's
// depth range. A spherical distance would lose shadows early at the
// corners or switch abruptly where the map cuts across a hillside.
function border(light,blend,edge){
  edge??=lightShadowMatrix(light).mul(positionWorld).xyz.mul(2).sub(1).abs()
  return smoothstep(.99*(1-blend),.99,max(edge.x,max(edge.y,edge.z)))
}

// Keep the normal world shadow. Add an outer projection over a fixed
// area or tracking the eye, and optionally a fine one at the feet.
// In particular the little map still needs the depth to catch a tree
// or building casting across it from well outside its width.
export function sunCoverage(sun,settings,{page=null,limit=8192,camera}={}){
  if(!sun?.isDirectionalLight||!sun.shadow.camera.isOrthographicCamera)
    throw TypeError('Sun coverage requires directional shadows')
  const conditional=settings.conditionalPCF??false
  if(typeof conditional!=='boolean')throw TypeError('Expected conditionalPCF to be boolean')
  const cull=settings.detail?.receiverCull??false
  if(typeof cull!=='boolean'||cull&&(!camera?.isPerspectiveCamera||camera.isArrayCamera))
    throw TypeError('Detail receiver culling requires one perspective camera')
  const reach=settings.movingReceiverRadius
  if(reach!=null&&(!camera?.isPerspectiveCamera||camera.isArrayCamera||!Number.isFinite(reach)||reach<0))
    throw RangeError('Moving receivers require one perspective camera and a nonnegative radius')
  const services={page,limit,camera}
  const outer=projection(sun,settings,services,false)
  const inner=settings.detail==null?null:projection(sun,settings.detail,services,true)
  const near=page??new ShadowNode(sun),far=outer.map,detail=inner?.map
  const maps=inner?[outer,inner]:[outer]
  if(inner)fineMaps.set(sun,inner.fine)
  // A map that is kept and refreshed in parts has to hold every caster.
  const stop=cull?observeReceivers(detail.shadow,camera,page?.order?{when:()=>shadowPass.get(detail.shadow.camera)==='moving'}:{}):null
  const moving=reach==null?null:observeMoving(near.shadow,far.shadow,camera,outer.blend,reach)
  for(const {map} of maps)extraCameras.set(map.shadow.camera,{sun,shadow:map.shadow})
  if(page){
    page.farPage=far
    if(detail)page.detailPage=detail
    // Within this share of its half width nothing but a map itself is read.
    page.full=.99*(1-outer.blend)
    if(detail)detail.full=.99*(1-inner.blend)
  }
  const blend=border(sun,outer.blend)
  // Soften only the outer map's contribution. A moving grid can gain
  // or lose a strip of casters at once when its centre snaps.
  const fade=outer.edgeFade?border(outer.light,outer.edgeFade,outer.edge):null
  const outerWeight=fade?blend.mul(fade.oneMinus()):blend
  const wide=mix(near,fade?mix(far,1,fade):far,blend)
  const edge=detail?border(inner.light,inner.blend,inner.edge):null
  const node=detail?mix(detail,wide,edge):wide
  // Use the actual blend values. A transition must still evaluate
  // both filters no matter how small one contribution becomes.
  const used=condition=>conditional&&(edge?condition.and(edge.greaterThan(0)):condition)
  const filters=[
    sunFilter(near,null,used(blend.lessThan(1))),
    sunFilter(far,outer.plane,used(outerWeight.greaterThan(0))),
    detail&&sunFilter(detail,inner.plane,conditional&&edge.lessThan(1))
  ]
  wideMaps.set(node,{light:sun,outer:outer.light,blend,outerWeight})
  const previous=new Vector3(),towards=new Vector3(),target=new Vector3()
  function update(){
    moving?.reset()
    sun.getWorldPosition(towards).sub(sun.target.getWorldPosition(target))
    if(!towards.lengthSq())throw Error('The sun needs a direction')
    towards.normalize()
    // Subtracting the translated endpoints introduces roundoff.
    // Do not invalidate any other page for that alone.
    const changed=previous.distanceToSquared(towards)>=1e-20
    if(changed)previous.copy(towards)
    for(const m of maps)m.update(previous,changed)
  }
  return {node,near,far,detail,size:outer.size,update,
    stats:()=>({...outer.stats(),conditionalPCF:conditional,movingReceiverRadius:reach,detail:cull?{...inner.stats(),receiverCull:true}:inner?.stats()}),
    dispose(){
      stop?.()
      moving?.dispose()
      for(const restore of filters)restore?.()
      wideMaps.delete(node)
      if(inner&&fineMaps.get(sun)===inner.fine)fineMaps.delete(sun)
      if(page){delete page.farPage;delete page.detailPage}
      else near.dispose()
      for(const {map} of maps){
        extraCameras.delete(map.shadow.camera)
        map.dispose()
      }
    }}
}
