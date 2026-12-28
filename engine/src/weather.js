import {cells} from './breakers.js'
import {roadFinish} from './roads.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { texture, vec2, vec3, smoothstep, float, mix, sin, positionWorld, normalWorldGeometry, faceDirection } from "../node_modules/three/build/three.tsl.js"

// Seamless multi-octave fields shared by roof runoff, mineral stains and
// wet patches. World projection keeps the wear continuous across kit seams.
export function weatherNoise(water=false){
  const n=256,bytes=new Uint8Array(n*n*4)
  let seed=852023
  function random(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296}
  const lerp=(a,b,f)=>a+(b-a)*f*f*(3-2*f)
  const sum=new Float32Array(n*n*3)
  for(let octave=0;octave<7;octave++){
    const m=4<<octave
    const table=Float32Array.from({length:m*m},()=>random()-.5)
    const at=(x,y)=>table[(x%m)+m*(y%m)]
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const u=x*m/n,v=y*m/n,i=Math.floor(u),j=Math.floor(v)
      const f=lerp(lerp(at(i,j),at(i+1,j),u-i),lerp(at(i,j+1),at(i+1,j+1),u-i),v-j)
      const k=3*(x+y*n)
      sum[k]+=f*.63**octave
      if(octave>=2) sum[k+1]+=f*.6**(octave-2)
      if(octave>=4) sum[k+2]+=f*.58**(octave-4)
    }
  }
  for(let i=0;i<n*n;i++){
    for(let j=0;j<3;j++) bytes[4*i+j]=Math.round(T.MathUtils.clamp(128+sum[3*i+j]*164,0,255))
    bytes[4*i+3]=255
  }
  if(water)cells(bytes,n)
  const data=new T.DataTexture(bytes,n,n)
  data.wrapS=data.wrapT=T.RepeatWrapping
  data.minFilter=T.LinearMipmapLinearFilter
  data.magFilter=T.LinearFilter
  data.generateMipmaps=true
  data.needsUpdate=true
  return data
}

export function weather(noise,controls,color,detail,pavement,metal,joint,stone,growthScale=1,road){
  const p=positionWorld
  const projected=p.xz.add(p.y.mul(vec2(.61,.83)))
  const macro=texture(noise,projected.mul(.081))
  const small=texture(noise,projected.mul(.267).add(.246))
  const up=normalWorldGeometry.mul(faceDirection).y
  const top=smoothstep(.64,.98,up)
  const wear=roadFinish(road,road?controls.roadWear.mul(top).mul(pavement):0,joint,growthScale)
  const pocket=macro.r.mul(.72).add(small.r.mul(.22)).add(macro.g.mul(.18)).add(wear.drain)
  const cracks=color?color.a.oneMinus():float(0)
  const finish=controls.wetCoat
  const waterline=detail?detail.b.sub(.54).mul(-.235).mul(stone).add(small.g.sub(.5).mul(.12)):float(0)
  let pool=smoothstep(.48,.64,pocket.add(cracks.mul(.18)).add(waterline.mul(finish))).mul(top).mul(controls.wetness).mul(controls.puddles??1)
    .mul(pavement.max(smoothstep(.5,2.1,p.y).oneMinus()))
  let wet=controls.wetness.mul(top.mul(.54).add(macro.g.mul(.21)).add(.19)).max(pool)
  const exposed=controls.exposureMask
  if(exposed){
    wet=wet.mul(exposed.y.oneMinus()).add(controls.wetness.mul(exposed.x))
    pool=pool.min(wet)
  }
  const foot=smoothstep(-.25,2,p.y.add(macro.r.mul(1.5)).sub(1)).oneMinus()
  const soot=smoothstep(.26,.84,small.r.mul(.45).add(macro.g.mul(.55)).add(cracks.mul(.46)))
  const stain=soot.mul(foot.mul(.48).add(.28)).mul(controls.weathering)
  const moss=smoothstep(.50,.71,macro.g.mul(.47).add(small.g.mul(.23)).add(foot.mul(.25)).add(cracks.mul(.4)))
    .mul(controls.weathering).mul(metal.oneMinus()).mul(pavement.mul(.74).oneMinus())
  const variation=small.b.sub(.5).mul(.36).add(macro.r.sub(.5).mul(.36)).mul(controls.weathering)
  const growth=joint.mul(macro.g).mul(controls.weathering)
  // Saturated porous materials lose diffuse return under a film of water.
  const soaked=controls.wetOptics?controls.wetOptics.mul(finish).mul(metal.oneMinus()):float(0)
  const darken=wet.mul(.39).add(soaked.mul(wet).mul(pool.mul(.12).add(.105)))
  const shade=vec3(1).add(variation).mul(stain.oneMinus()).mul(mix(vec3(1),vec3(.36,.52,.24),moss.max(growth).mul(growthScale)))
    .mul(darken.oneMinus()).mul(wear.shade)
  const textureRough=detail?detail.a.sub(.58).mul(.32):float(0)
  const dry=mix(.42,small.g.mul(.18).add(.206).add(textureRough),finish).add(wear.rough)
  const rough=mix(dry,float(.12),pool).add(small.b.mul(.07)).clamp(.12,.56)
  const spec=mix(top.mul(wet).mul(mix(.21,1,pool)),wet.mul(top.mul(.64).add(.46)),finish)
  const ripple=sin(p.z.mul(31).add(small.g.mul(2))).mul(.004)
  const slope=detail?detail.rg.sub(.5).mul(mix(.35,.032,pool)):vec2(0)
  const normal=vec3(slope.x.add(ripple),1,slope.y.add(small.b.sub(.5).mul(.03))).normalize()
  return {shade,wet,rough,spec,normal,pool}
}
