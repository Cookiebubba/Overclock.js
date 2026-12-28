import {Frustum,Matrix4,Plane,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {visibilityProjection} from './history.js'

// Sweep the four sides of the eye frustum towards a directional sun.
// For a caster p to shade a visible receiver, p - t*sun must lie inside
// all four planes for some t >= 0. A sun-facing plane gives an upper
// bound on t. Compare it with zero and with every opposing lower bound.
// Omitting near and far only enlarges the set. Expand for PCF first.
// sides: of the eye frustum, or of what it may be in a while (sidesOf).
export function receiverPlanes(clip,sun,pad,both=false,sides=sidesOf(clip)){
  sides=sides.map(p=>new Plane(p.normal.clone(),p.constant+pad))
  const planes=[]
  for(const a of sides){
    const high=a.normal.dot(sun)
    if(high<0)continue
    if(!both||!high)planes.push(a)
    if(!high)continue
    for(const b of sides){
      const low=-b.normal.dot(sun)
      if(low<=0)continue
      const n=a.normal.clone().multiplyScalar(low).addScaledVector(b.normal,high)
      if(n.lengthSq()>1e-12)planes.push(new Plane(n,a.constant*low+b.constant*high).normalize())
    }
  }
  return {planes,sight:sides}
}

// The four sides of what an eye sees, or, with a span, of all that it may see
// before it has gone `way` metres and turned by `turn` radians from here.
const NO_END=1e6
function sidesOf(clip,observer=null,span=null){
  const sides=new Frustum().setFromProjectionMatrix(clip).planes.slice(0,4)
  if(!span)return sides
  const {way,turn}=span,from=new Vector3().setFromMatrixPosition(observer.matrixWorld),far=Math.sin(turn)
  const ahead=new Vector3().setFromMatrixColumn(observer.matrixWorld,2).normalize().negate()
  const corner=(a,b)=>{const d=a.normal.clone().cross(b.normal).normalize();return d.dot(ahead)<0?d.negate():d}
  const corners=[0,1].flatMap(i=>[2,3].map(j=>corner(sides[i],sides[j])))
  return sides.map(({normal:n},k)=>{
    // Turn it about the eye, away from where that looks, until all that lies
    // within is `turn` away from it. That takes more than `turn`, for in the
    // corners it has less to turn by. A side that would have to go too far has
    // nothing beyond it any more.
    const inwards=ahead.clone().addScaledVector(n,-n.dot(ahead)).normalize()
    const rise=far/Math.min(...corners.filter((_,i)=>k===(k<2?i>>1:2+(i&1))).map(d=>d.dot(inwards)))
    const side=n.clone().multiplyScalar(Math.sqrt(Math.max(0,1-rise*rise))).addScaledVector(inwards,rise)
    const open=!(turn<1.5&&rise>=0&&rise<1&&corners.every(d=>side.dot(d)>=far-1e-9))
    return open?new Plane(ahead.clone(),NO_END):new Plane(side,way-side.dot(from))
  })
}

// By the camera of a map, how much further than now an eye may see before what
// moves is drawn over that map again: {way, turn}. Without one it is drawn in
// every frame (shadow-rest.js).
const spans=new WeakMap()
export function seeFurther(camera,span){
  const {way,turn}=spans.get(camera)??{}
  if(!span)spans.delete(camera)
  else if(span.way!==way||span.turn!==turn)spans.set(camera,span)
}

const views=new WeakMap()
export function shadowReceivers(camera){
  return views.get(camera)?.volume()
}

// Only for a single observer's ordinary directional map. Use the same
// full pixel envelope as scene visibility, including on a jittered lens.
// A new volume must invalidate any retained depth and instance lists.
// when(): is it for what is drawn now? A map that is kept has to hold all
// casters, also those that nothing in view would show yet, while what moves
// over it is drawn anew in every frame.
export function observeReceivers(shadow,observer,{when=null}={}){
  const {volume,holds}=observerVolume(shadow,observer)
  views.set(shadow.camera,{observer,volume:when?()=>when()?volume():undefined:()=>volume(),holds:v=>holds(v)})
  return ()=>views.delete(shadow.camera)
}

function observerVolume(shadow,observer,reach){
  if(!observer?.isPerspectiveCamera||observer.isArrayCamera||!shadow.camera.isOrthographicCamera)
    throw TypeError('Expected a perspective observer and an orthographic shadow')
  const {camera}=shadow
  const previous=new Matrix4(),clip=new Matrix4(),last=new Vector3(),sun=new Vector3()
  let volume,margin,box,span
  const usable=()=>!shadow.filterNode&&!shadow.biasNode&&shadow.autoUpdate
  const texelOf=()=>Math.max((camera.right-camera.left)/shadow.mapSize.x,(camera.top-camera.bottom)/shadow.mapSize.y)/camera.zoom
  function padOf(texel){
    const {radius,normalBias,bias}=shadow
    // Include both components of a rotated filter and one-pixel taps,
    // depth/normal offsets and extra slack for raster rounding.
    return 4*(2+radius)*texel+Math.abs(normalBias)+Math.abs(bias)*(camera.far-camera.near)+.01+(reach??0)
  }
  return {volume(main=null,blend){
    if(!usable())return null
    const texel=texelOf(),pad=padOf(texel),further=spans.get(camera)
    clip.multiplyMatrices(visibilityProjection(observer),observer.matrixWorldInverse)
    sun.setFromMatrixColumn(camera.matrixWorld,2).normalize()
    if(volume&&previous.equals(clip)&&last.equals(sun)&&margin===pad&&span===further&&
      (main?box?.equals(main):!box))return volume
    previous.copy(clip)
    last.copy(sun)
    margin=pad
    span=further
    box=main?.clone()
    const sides=sidesOf(clip,observer,further)
    volume=receiverPlanes(clip,sun,pad,reach!==undefined,sides)
    // How much of the world a texel of the map is, in metres.
    volume.texel=texel
    Object.defineProperties(volume,{pad:{value:pad},box:{value:box}})
    if(main)volume.hole=hiddenColumns(main,blend,clip,sun,pad,sides)
    return volume
  },
  // Is all that the eye sees now in this one, which was made a while ago? Its
  // sun is the same, or the map would be another one.
  holds({sight,pad,box:then},main=null){
    if(!usable()||padOf(texelOf())>pad+1e-9||then&&!main?.equals(then))return false
    const e=visibilityProjection(observer).elements,from=new Vector3().setFromMatrixPosition(observer.matrixWorld)
    const corners=[-1,1].flatMap(x=>[-1,1].map(y=>new Vector3((x+e[8])/e[0],(y+e[9])/e[5],-1).transformDirection(observer.matrixWorld)))
    return sight.every(p=>p.distanceToPoint(from)>=pad-1e-4&&corners.every(c=>p.normal.dot(c)>=-1e-6))
  }}
}

// A wide map has a second consumer. Subsurface light can read a
// neighbouring depth on either side of the receiver. Sweep in both
// directions, allowing for the full lookup radius. Only moving
// casters opt into these volumes. Retained pages must stay complete.
const moving=new WeakMap()
export function movingReceivers(camera){
  return moving.get(camera)?.volume()??shadowReceivers(camera)
}
const lookerOf=camera=>moving.get(camera)??views.get(camera)
// The one eye that the casters in this map are chosen for, or null.
export const observerOf=camera=>lookerOf(camera)?.observer??null
// A map that did as it was (shadow-rest.js): do these receivers hold what the
// eye sees by now? And what follows from this map for others is as it was.
export const stillHold=(camera,volume)=>!!lookerOf(camera)?.holds(volume)
export const stillThere=camera=>moving.get(camera)?.stands?.()

// In the centre of the main map the outer map has zero weight. Find
// columns of the outer map whose visible receivers all lie there.
// Use the exact matrix from the main draw and the same blend boundary
// as border(), including depth. See also the sunDepth() lookup.
export function hiddenColumns(matrix,blend,clip,sun,pad,sides=sidesOf(clip)){
  if(!matrix.determinant())return
  const inverse=matrix.clone().invert()
  const centre=new Vector3(.5,.5,.5).applyMatrix4(inverse)
  const edge=.99*(1-blend)-.001
  if(edge<=0)return
  const [u,v,z]=[0,1,2].map(i=>new Vector3().setFromMatrixColumn(inverse,i).multiplyScalar(.5*edge))
  const hz=z.length(),direction=sun.dot(z.normalize())
  if(!(Math.abs(direction)>.5))return
  // Beyond either depth face, one eye plane must exclude the entire
  // face and keep excluding it as the column leaves the main box.
  for(const sign of [-1,1]){
    const face=centre.clone().addScaledVector(z,sign*hz)
    if(!sides.some(p=>p.normal.dot(sun)*direction*sign<=0&&
      p.distanceToPoint(face)+Math.abs(p.normal.dot(u))+Math.abs(p.normal.dot(v))<-.01))return
  }
  const hole=[]
  for(const axis of [u,v]){
    // Project along the actual outer light. If its direction differs
    // slightly, reserve the full sideways shift to either depth face.
    const half=axis.length()
    const shear=axis.normalize().dot(sun)/direction
    const n=axis.addScaledVector(z,-shear)
    const width=(half-hz*Math.abs(shear))/n.length()-pad
    if(!(width>0))return
    n.normalize()
    const offset=n.dot(centre)
    hole.push(new Plane(n,width-offset),new Plane(n.clone().negate(),width+offset))
  }
  return hole
}

export function observeMoving(near,far,observer,blend,radius){
  const main=new Matrix4()
  let seen=false
  const inner=observerVolume(near,observer,radius)
  const outer=observerVolume(far,observer,radius)
  const stands=()=>{seen=true;main.copy(near.matrix)}
  moving.set(near.camera,{observer,stands,holds:v=>inner.holds(v),volume(){
    const volume=inner.volume()
    seen=!!volume
    if(seen)main.copy(near.matrix)
    return volume
  }})
  moving.set(far.camera,{observer,volume:()=>outer.volume(seen?main:null,blend),
    // (Both maps are asked for in this frame, in whatever order.)
    holds:v=>outer.holds(v,near.matrix)})
  return {
    // A missing or later main draw cannot justify omitting any columns.
    reset(){seen=false},
    dispose(){moving.delete(near.camera);moving.delete(far.camera)}
  }
}

// A transformed stand's placement boxes are local to its root.
export function localReceivers(volume,matrix){
  if(!volume||matrix.determinant()===0)return null
  const inverse=matrix.clone().invert()
  const local=p=>p.clone().applyMatrix4(inverse)
  return {planes:volume.planes.map(local),hole:volume.hole?.map(local)}
}
