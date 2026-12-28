import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,Break,vec2,vec3,vec4,float,texture,mix,smoothstep,atan,asin,
  cameraPosition} from "../node_modules/three/build/three.tsl.js"
import {nearHill,farHill,ridges,forestRings} from './ridges.js'
import {opening} from './indirect.js'

const tau=2*Math.PI
// The background is evaluated per visible ray. It is outside the gameplay
// far plane and never writes either depth or a collision surface.
export function highlands({limits,controls,clock,noise,own,settings}){
  const [left,right,front,back]=limits??[-50,50,-50,50]
  const ultra=settings.preset==='ultra'
  const width=ultra?4096:settings.preset==='high'?3072:2048
  const steps=ultra?89:settings.preset==='high'?61:41
  const stride=ultra?6:settings.preset==='high'?5:3
  const rows=(steps-1)*stride+1
  const field=own(new T.DataTexture(new Uint16Array(4),1,1,T.RGBAFormat,T.HalfFloatType))
  field.wrapS=T.RepeatWrapping
  field.minFilter=field.magFilter=T.LinearFilter
  field.needsUpdate=true
  // Four rings per row in the tail of the same half-float texture.
  // The far peaks need no tree samples. Preserve the 1x1 placeholder
  // until the first request and the same binding across preset changes.
  const n=Math.ceil(Math.log(966/nearHill)/Math.log(farHill/nearHill)*(steps-1))
  const height=rows+Math.ceil(n/4)
  function prepare(s){
    if(!s.distantTerrain||field.image.width!==1)return
    const values=ridges(width,rows)
    const data=new Uint16Array(width*height*4)
    for(let i=0;i<values.length;i++)data[i]=T.DataUtils.toHalfFloat(values[i])
    const forest=forestRings(width,steps)
    for(let i=0;i<n;i++)for(let x=0;x<width;x++){
      data[((rows+(i>>2))*width+x)*4+(i%4)]=T.DataUtils.toHalfFloat(forest[i*width+x]*.1)
    }
    field.dispose()
    field.image={data,width,height}
    field.needsUpdate=true
  }
  prepare(settings)
  const centre=vec2((left+right)*.5,(front+back)*.5)
  const eye=cameraPosition.xz.sub(centre)
  const ratio=(farHill/nearHill)**(1/(steps-1))
  const night=controls.twilight
  const key=mix(vec3(-.56,.6,.57),vec3(...opening),night).normalize()
  function sample(dir,sky){
    return Fn(()=>{
      const result=vec4(sky,9000).toVar()
      If(controls.distantTerrain.greaterThan(0).and(dir.y.lessThan(.54)).and(dir.y.greaterThan(-.29)),()=>{
        const forward=dir.xz.normalize().toVar()
        const right=vec2(forward.y.negate(),forward.x)
        const slope=dir.y.div(dir.xz.length())
        const azimuth=atan(forward.y,forward.x).div(tau).add(.5)
        const side=eye.dot(right).clamp(-nearHill+.1,nearHill-.1)
        const ahead=eye.dot(forward)
        const radius=float(nearHill).toVar()
        const previous=float(0).toVar()
        const contact=vec4(0).toVar()
        const tree=float(0).toVar()
        // With the ray in the XZ plane, crossing each ring is a right
        // triangle. The angular offset handles parallax across the town.
        Loop(steps,({i})=>{
          const along=radius.pow(2).sub(side.mul(side)).max(.01).sqrt()
          const u=azimuth.add(asin(side.div(radius)).div(tau))
          const v=i.toFloat().mul(stride).add(.5).div(height)
          const top=texture(field,vec2(u,v)).level(0).r
          const distance=along.sub(ahead).max(0)
          const extra=float(0).toVar()
          If(radius.lessThan(966).and(controls.firGrove.greaterThan(0)),()=>{
            const band=i.toFloat().div(4).floor().add(rows+.5).div(height)
            const peaks=texture(field,vec2(u,band)).level(0).toVar()
            extra.assign(peaks.element(i.mod(4)))
          })
          const ground=cameraPosition.y.add(distance.mul(slope)).sub(top)
          const gap=ground.sub(extra)
          If(gap.lessThanEqual(0),()=>{
            tree.assign(ground.div(extra.max(.001)).clamp())
            const f=gap.negate().div(previous.sub(gap).max(.001)).clamp()
            const r=radius.mul(f.mul(1/ratio-1).add(1)).max(nearHill)
            const k=azimuth.add(asin(side.div(r)).div(tau))
            const d=r.pow(2).sub(side.mul(side)).sqrt().sub(ahead).max(1)
            contact.assign(vec4(k,v.sub(f.mul(stride/height)),d,cameraPosition.y.add(d.mul(slope))))
            Break()
          })
          previous.assign(gap)
          radius.mulAssign(ratio)
        })
        If(contact.z.greaterThan(0),()=>{
          const angular=vec2(contact.x.mul(5),contact.w.div(contact.z).mul(.84))
          const fault=texture(noise,angular.add(.51)).level(0)
          const fissure=fault.rg.sub(.5).mul(vec2(.008,.029))
          const offset=contact.xy.add(fissure.mul(vec2(1,rows/height)))
          const terrain=texture(field,vec2(offset.x,offset.y.min((rows-.5)/height))).level(0).toVar()
          const dist=contact.z
          const altitude=contact.w
          const planar=forward.mul(dist).add(eye)
          const radial=planar.div(planar.length().max(.001))
          const grad=radial.mul(terrain.b).add(vec2(radial.y.negate(),radial.x).mul(terrain.g))
          const normal=vec3(grad.x.negate(),1,grad.y.negate()).normalize()
          const band=vec2(contact.x.mul(41).add(altitude.mul(.0014)),altitude.mul(.0039)).add(fault.rg.mul(.42))
          const grit=texture(noise,band).level(1.25).toVar()
          const rough=texture(noise,band.mul(vec2(3.1,1.2))).level(1.32).toVar()
          const slope=normal.y.add(grit.g.mul(.27)).add(rough.r.mul(.18))
          const frost=smoothstep(.69,1.1,slope)
            .mul(smoothstep(406,790,altitude.add(grit.r.mul(167)).add(controls.frost.mul(410))))
          const lichens=mix(vec3(.039,.055,.059),vec3(.18,.17,.179),smoothstep(64,390,altitude))
          const albedo=mix(lichens,vec3(.69,.79,.91),frost).mul(terrain.a.mul(.61).oneMinus())
          const crack=rough.g.mul(.43).add(grit.r.mul(.57))
          const lit=normal.dot(key).add(crack.sub(.5).mul(.43)).max(0)
          const ambient=mix(vec3(.24,.37,.58),vec3(.036,.064,.123),night).mul(normal.y.mul(.38).add(.62))
          const low=mix(vec3(.94,.91,.84),vec3(.616,.323,.15),night)
          const cloud=texture(noise,planar.mul(.00034).add(clock.mul(.0014))).level(1.1)
          const beam=smoothstep(.16,.74,cloud.r).mul(.76).add(.26)
          const crest=smoothstep(330,840,altitude)
          const direct=low.mul(lit).mul(beam).mul(controls.sun).mul(crest.mul(.51).add(.76))
          const surface=ambient.add(direct).mul(albedo).mul(crack.mul(.52).add(.76))
          const alignment=dir.dot(key).max(0)
          const glow=alignment.pow(11).mul(controls.sun)
          const fog=texture(noise,vec2(contact.x.mul(3.3),altitude.mul(.00086)).add(clock.mul(.0016))).level(1.1)
          const base=smoothstep(47,315,altitude).oneMinus()
          const drift=texture(noise,vec2(contact.x.mul(1.95),altitude.mul(.0011)).add(clock.mul(.0015))).level(1.45)
          const bank=controls.clouds.mul(smoothstep(.37,.78,drift.r.mul(.81).add(drift.g.mul(.31))).mul(crest.mul(.85).oneMinus()))
          const haze=base.mul(fog.r.mul(.61).add(.18)).mul(controls.heightFog).add(bank.mul(.71))
          const optical=dist.mul(.000253).mul(controls.skyContinuity.oneMinus()).add(haze).mul(controls.snowfall.mul(.41).add(1))
          const veil=optical.negate().exp().oneMinus()
          const air=mix(vec3(.38,.49,.61),vec3(.047,.077,.136),night)
            .add(vec3(.48,.238,.141).mul(glow)).mul(mix(.21,1,controls.sun))
          const atmosphere=mix(air,sky.min(1.33),glow.mul(.42).add(bank.mul(.27)).add(.058))
          const valley=smoothstep(18,101,altitude).oneMinus().mul(controls.firGrove)
          const light=mix(air,sky.min(2.17),glow.mul(.73).add(.105))
          const vapour=valley.mul(controls.fog).mul(bank.mul(.22).add(.21)).mul(glow.mul(.7).add(.4))
          const leaf=mix(surface,vec3(.013,.029,.024).mul(crack.add(.43)),tree.mul(.91))
          const covered=mix(leaf,atmosphere,veil.mul(tree.mul(.15).oneMinus()))
          const radiance=mix(covered,light,vapour)
          result.assign(vec4(mix(sky,radiance,smoothstep(-.29,-.15,dir.y)),dist.div(dir.xz.length().max(.01))))
        })
      })
      return result
    })()
  }
  return {prepare,sample}
}
