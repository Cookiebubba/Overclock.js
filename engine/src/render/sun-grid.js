import {Matrix4,Quaternion,Vector3} from "../../node_modules/three/build/three.webgpu.js"

// A map that is kept may stay with the direction it was drawn for while
// the next one is made (shadow-rolling.js, scene checker). It is asked
// before its light is placed: `turn(towards,place)`, where `place` puts the
// light where the map belongs for a direction.
export const keptMaps=new WeakMap()
// How far such a light may be from the direction it was asked for, in
// radians. Whatever compares the two has to allow that much.
export const sunLag=sun=>keptMaps.get(sun)?.lag??0

// The matrices of a map for a place where its light stood or will stand:
// {matrixWorld, target, turned}. Its camera is upright as it was there.
const upright=new Vector3()
export function matricesAt(shadow,place){
  const {up}=shadow.camera
  upright.copy(up)
  if(place.turned)up.copy(place.turned)
  shadow.updateMatrices(place)
  up.copy(upright)
}

// A sun that goes further than this at once (in radians) has been put
// somewhere else, and its grid starts anew.
const LEAP=.004

// Tracking must move by whole texels. The outer shadow fade needs
// the same pitch to reserve room for a half step on either side.
export const sunGridPitch=(step,texel)=>texel*Math.max(1,Math.round(step/texel))

// Follow a point in the plane perpendicular to the sun. Adjacent cells
// are a whole number of shadow texels apart. Leave depth anchored at
// the play area, or advance depth in large steps for open worlds.
//
// When the sun turns, the texels keep their places at that point. Counted
// from the play area instead, a thousand metres off, the smallest turn would
// put every edge at another place between two texels, and all shadows would
// flicker with every map that is drawn for a turning sun. So a direction has
// its grid from where the one before it had it. There are two, because a kept
// map asks for the direction it stands for and for the next one in turn.
// The map does not turn about the light either, as it would with an edge that
// is always level: `camera.up` comes along.
export function sunGrid(sun,{centre=[0,0,0],distance,step=4,depthStep=0}={}){
  if(!sun?.isDirectionalLight||!sun.shadow.camera.isOrthographicCamera||
    !Array.isArray(centre)||centre.length!==3||!Array.from(centre).every(Number.isFinite)||
    !Number.isFinite(step)||step<=0||!Number.isFinite(depthStep)||depthStep<0||!Number.isFinite(distance)||distance<=0)
    throw RangeError('Invalid sun grid')
  const anchor=new Vector3().fromArray(centre),right=new Vector3(),up=new Vector3(),normal=new Vector3()
  const origin=new Vector3(),direction=new Vector3(),delta=new Vector3(),basis=new Matrix4(),turn=new Quaternion()
  const level=sun.shadow.camera.up.clone()
  // towards: the direction. up: of the map's camera. from: a corner of a texel.
  // here: the one at the point.
  let [now,other]=[0,1].map(()=>({towards:new Vector3(),up:new Vector3(),from:new Vector3(),here:new Vector3()}))
  function place(object,world){
    object.position.copy(world)
    object.parent?.worldToLocal(object.position)
    object.updateMatrixWorld()
  }
  function follow(point,towards){
    const {camera:c,mapSize:m}=sun.shadow
    if(!(towards.lengthSq()>0)||!(c.right>c.left&&c.top>c.bottom&&c.zoom>0&&m.x>0&&m.y>0)||c.view?.enabled)
      throw RangeError('Expected a direction and a full orthographic sun map')
    const dx=sunGridPitch(step,(c.right-c.left)/c.zoom/m.x),dy=sunGridPitch(step,(c.top-c.bottom)/c.zoom/m.y)
    direction.copy(towards).normalize()
    if(!now.towards.equals(direction)){
      ;[now,other]=[other,now]
      if(!now.towards.equals(direction)){
        now.towards.copy(direction)
        if(other.towards.distanceTo(direction)<LEAP){
          now.from.copy(other.here)
          now.up.setFromMatrixColumn(basis.lookAt(other.towards,origin,other.up),1).applyQuaternion(turn.setFromUnitVectors(other.towards,direction))
        }else{now.from.copy(anchor);now.up.copy(level)}
      }
    }
    c.up.copy(now.up)
    basis.lookAt(direction,origin,now.up)
    right.setFromMatrixColumn(basis,0)
    up.setFromMatrixColumn(basis,1)
    delta.subVectors(point,now.from)
    const x=Math.round(delta.dot(right)/dx)*dx,y=Math.round(delta.dot(up)/dy)*dy
    normal.setFromMatrixColumn(basis,2)
    now.here.copy(now.from).addScaledVector(right,x).addScaledVector(up,y).addScaledVector(normal,delta.dot(normal))
    const off=delta.subVectors(anchor,now.from).dot(normal)
    const z=depthStep?Math.round(delta.subVectors(point,anchor).dot(normal)/depthStep)*depthStep:0
    delta.copy(now.from).addScaledVector(right,x).addScaledVector(up,y).addScaledVector(normal,off+z)
    place(sun.target,delta)
    place(sun,delta.addScaledVector(direction,distance))
  }
  return (point,towards)=>{
    const map=keptMaps.get(sun)
    if(map)map.turn(towards,towards=>follow(point,towards))
    else follow(point,towards)
  }
}
