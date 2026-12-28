import {PointLight} from "../../node_modules/three/build/three.webgpu.js"
import {pointSet} from './point-set.js'

// Reusable unshadowed point lights for transient effects. Reserve once,
// set and seek on the producer's clock. No shader change on activation.
export function pointPool(renderer,{capacity=64,grid=capacity>32,sourceRadius=0}={}){
  if(!Number.isSafeInteger(capacity)||capacity<1||capacity>128)throw RangeError('Invalid light pool capacity')
  const points=Array.from({length:capacity},()=>new PointLight(0xffffff,0,1))
  const set=pointSet(renderer,points,{grid,sourceRadius})
  const free=points.slice().reverse()
  const bright=[]
  let disposed=false
  function spawn(){
    if(disposed)throw Error('Light pool disposed')
    if(!free.length)throw RangeError('Light pool full')
    const p=free.pop()
    let strength=0,released=false
    function check(){
      if(released||disposed)throw Error('Light slot released')
    }
    return {
      set(pos,color,intensity,radius){
        check()
        if(!(Number.isFinite(intensity)&&intensity>=0&&Number.isFinite(radius)&&radius>0&&
          Number.isFinite(pos?.[0])&&Number.isFinite(pos[1])&&Number.isFinite(pos[2])))
          throw RangeError('Invalid light position, strength or range')
        p.position.fromArray(pos)
        if(Array.isArray(color))p.color.fromArray(color)
        else p.color.set(color)
        p.distance=radius
        strength=intensity
      },
      seek(age){
        check()
        if(!Number.isFinite(age))throw RangeError('Invalid light age')
        p.intensity=age<0?0:strength
      },
      remove(){
        if(released||disposed)return
        released=true
        p.intensity=0
        free.push(p)
      }
    }
  }
  // The bounce field accepts eight moving lights. Keep the original
  // order on ties and retain all sources in the direct pass.
  function inputs(){
    bright.length=0
    for(const p of points){
      if(p.intensity<=0)continue
      let i=bright.length
      while(i&&bright[i-1].intensity<p.intensity)i--
      if(i>=8)continue
      for(let j=Math.min(bright.length,7);j>i;j--)bright[j]=bright[j-1]
      bright[i]=p
    }
    return bright.map(p=>({position:p.position.toArray(),range:p.distance,
      radiance:[p.color.r*p.intensity,p.color.g*p.intensity,p.color.b*p.intensity]}))
  }
  function stats(){
    let active=0
    for(const p of points)if(p.intensity>0)active++
    return {...set.stats(),reserved:disposed?0:capacity-free.length,active}
  }
  function dispose(){
    if(disposed)return
    disposed=true
    for(const p of points)p.intensity=0
    set.dispose()
  }
  return {group:set.group,spawn,inputs,stats,dispose}
}
