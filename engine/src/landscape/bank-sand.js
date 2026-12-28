import {smoothstep,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {layerPair,projectedSlope} from '../render/layer-sample.js'

const within=(x,lo,hi)=>Number.isFinite(x)&&x>=lo&&x<=hi

// Preserve the broad colour of the bank. A finer survey contributes
// departures from its own mean and the relief of individual grains.
// Use the same filtered coordinates on the dry and submerged parts.
export function bankSand(layer,paired){
  const {size,mean,contrast=1,relief=1,reach=4}=layer??{}
  if(!layer?.diffuse||!layer.normal||!within(size,.05,10)||!within(contrast,0,4)||
    !within(relief,0,4)||!within(reach,.25,16)||!Array.isArray(mean)||
    mean.length!==3||!Array.from(mean).every(v=>within(v,.001,1)))
    throw RangeError('Invalid sand layer')
  const neutral=vec3(...mean)
  return (stones,p,d,gravel,speck)=>{
    const needed=gravel.greaterThan(0).and(d.lessThan(reach))
    // Rotate the finer projection, retaining the axes for its normals.
    const st=vec2(p.z,p.x.negate()).div(size)
    const texel=layerPair(layer,st,needed,null,paired)
    const slope=projectedSlope(texel.normal,vec3(0,0,1),vec3(-1,0,0))
    const fade=smoothstep(.26*reach,reach,d).oneMinus()
    const weight=fade.mul(speck.x.mul(.48).add(.92).clamp(.55,1))
    const relative=texel.diffuse.rgb.div(neutral).sub(1).mul(contrast).clamp(-.79,2.5)
    const c=stones.c.mul(relative.mul(weight).add(1))
    const b=stones.b.add(vec4(slope.xyz.mul(weight.mul(relief)),0))
    return {c,b}
  }
}
