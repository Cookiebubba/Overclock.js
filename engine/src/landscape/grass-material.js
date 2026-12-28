// An individual blade has a keel between two faces. At a distance
// each strip represents a tuft and takes more of the ground's normal.
import {MeshPhysicalMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {float,frontFacing,mix,normalize,smoothstep,transformNormalToView,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {leafMaterial} from '../render/leaf.js'
import {surfaceGather} from '../render/surface-gather.js'

const fraction=x=>Number.isFinite(x)&&x>=0&&x<=1

export function bladeSettings(settings,translucency,roughness){
  const {turn=.84,fold=.42,keel=0,wear=null,veins=.64,indirect=false,sparseLight=0,lightSpread=0,screenWeight,filter=[.86,1,.53]}=settings
  if(typeof settings!=='object'||Array.isArray(settings)||
     typeof indirect!=='boolean'||screenWeight!==undefined&&!fraction(screenWeight)||
     ![turn,fold,keel,veins,sparseLight,lightSpread,roughness,translucency].every(fraction)||
     !Array.isArray(filter)||filter.length!==3||!Array.from(filter).every(fraction))
    throw RangeError('Invalid grass blade lighting')
  if(wear!==null&&(!fraction(wear.amount)||!Array.isArray(wear.tip)||wear.tip.length!==3||!Array.from(wear.tip).every(fraction)))
    throw RangeError('Invalid grass blade wear')
  const ageing=wear?.amount?{amount:wear.amount,tip:wear.tip.slice()}:null
  return {turn,fold,keel,wear:ageing,veins,indirect,sparseLight,lightSpread,screenWeight,filter:filter.map(v=>v*translucency),roughness}
}

const ribs=(side,phase)=>side.mul(11.7).add(phase.mul(1.6))

export function bladeMaterial(settings,inputs){
  return litBlade(settings,bladeSurface(settings,inputs))
}

// Complete the local blade surface while its triangle neighbours
// are available for derivatives. The forward and pixel paths share it.
export function bladeSurface({turn,fold,keel,wear,veins},{normal,colour,ground,far,distantLeaves}){
  const side=ground.w,u=side.abs()
  const span=side.fwidth()
  // Integrate the two sides when the blade is only a pixel wide.
  const detail=far.oneMinus().mul(smoothstep(.27,1.95,span).oneMinus())
  // Use the horizontal projection for the shading crease. It weakens
  // on bent tips, leaving the rolled normals to turn with the blade.
  const width=vec3(normal.z,0,normal.x.negate())
  // Interpolation through the midrib softens the V into a cylinder.
  // Sharpen the central crease while letting the two outer edges
  // keep their own normals. Restore the original fold during retreat.
  const folded=distantLeaves>1?colour.w.max(0):colour.w
  const crease=keel?u.mul(folded).oneMinus().mul(fold):fold
  let slope=smoothstep(0,.21,u).mul(side.sign()).mul(crease).mul(detail)
  let soil=ground.xyz,streaks=float(0)
  if(wear){
    // The ground faces up. Its other two components fully determine
    // the vertical, leaving one channel for distance along the leaf.
    soil=vec3(ground.x,ground.xz.dot(ground.xz).oneMinus().max(.0001).sqrt(),ground.z)
    const phase=ground.y
    const across=ribs(side,phase)
    const resolved=smoothstep(.78,2.83,across.fwidth()).oneMinus()
      .mul(detail).mul(phase.greaterThanEqual(0).select(wear.amount,0))
    // Low relief either side of each pale rib. Small changes along
    // the length break up the lines without locking them to the wind.
    const rib=across.add(phase.mul(4.3).cos().mul(.24))
    slope=slope.add(rib.sin().mul(resolved).mul(.116))
    streaks=rib.cos().add(side.mul(8.7).sub(phase.mul(2)).sin().mul(.59)).mul(resolved).mul(.231)
  }
  const face=normalize(normal.xyz.add(width.mul(slope))).mul(frontFacing.select(1,-1))
  const facing=distantLeaves>1?colour.w.min(0).mul(.154).add(.55):.55
  const share=mix(facing,float(turn),detail)
  // Stop drawing the smaller veins before there are fewer than two
  // pixels to cover a vein. A lighter margin and keel remain.
  const fine=smoothstep(.018,.08,span).oneMinus().mul(detail)
  const vein=u.mul(34).cos().mul(.064).add(u.mul(69).cos().mul(.026)).mul(fine)
  const midrib=smoothstep(.024,.18,u).oneMinus().mul(.42)
  const rim=smoothstep(.76,.98,u).mul(.18)
  const pigment=colour.rgb.mul(midrib.add(rim).sub(.068).mul(detail).add(vein).add(streaks).mul(veins).add(1))
  return {soil,face,share,detail,pigment}
}

export function litBlade({indirect,lightSpread,screenWeight,filter,roughness},{soil,face,share,detail,pigment}){
  const leaf=leafMaterial(new MeshPhysicalMaterial({roughness,ior:1.42}),{filter,indirect})
  if(screenWeight!==undefined)surfaceGather(leaf,screenWeight,{filter:'linear'})
  const direction=normalize(mix(soil,face,share))
  leaf.normalNode=transformNormalToView(direction)
  if(lightSpread){
    // Between leaves a strip represents more than one orientation.
    // Treat the two directions separately as individual folds recede.
    leaf.leafAxisA=vec4(transformNormalToView(normalize(soil)),detail.oneMinus().mul(lightSpread))
    leaf.leafAxisB=vec4(transformNormalToView(face),share)
  }
  leaf.colorNode=pigment
  leaf.roughnessNode=mix(.8,float(roughness),detail)
  return leaf
}
