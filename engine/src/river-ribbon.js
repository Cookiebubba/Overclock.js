import * as T from "../node_modules/three/build/three.webgpu.js"
import {attribute,positionGeometry,positionPrevious,Fn,If,Loop,Break,vec2,vec3,vec4,float,mix,smoothstep,texture,uv,positionWorld,cameraPosition,
  normalWorldGeometry,normalViewGeometry,cameraViewMatrix,materialColor,materialEmissive} from "../node_modules/three/build/three.tsl.js"
import {waves} from './breakers.js'

// Water ribbons use U from bank to bank and V in downstream metres.
// Restrict automatic selection to maps with surveyed river sections.
export function riverRibbon(piece,map){
  if(piece.riverSurface!==undefined){
    if(typeof piece.riverSurface!=='boolean')throw TypeError('Expected boolean riverSurface')
    return piece.riverSurface
  }
  return piece.layer==='water'&&Array.isArray(map.ground?.river?.sections)
}

export function surveyBox(map){
  const sections=map.ground?.river?.sections
  const box=new T.Box3()
  if(Array.isArray(sections))for(const p of sections){
    if(!Array.isArray(p)||p.length<3||!p.slice(0,3).every(Number.isFinite))continue
    const r=Number.isFinite(p[3])?Math.abs(p[3]):0
    for(const s of [-1,1])box.expandByPoint(new T.Vector3(p[0]+r*s,p[1],p[2]))
  }
  if(box.isEmpty()){
    const [l,r,a,b]=map.bounds??[-40,40,-40,40]
    box.min.set(l,0,a)
    box.max.set(r,0,b)
  }
  box.expandByVector(new T.Vector3(36,110,36))
  return box
}

// One topographic capture, shared across bends, disjoint races and LODs.
// Height in world metres lets the same trace work far below map origin.
function banks(box,preset,own){
  const size=box.getSize(new T.Vector3()),centre=box.getCenter(new T.Vector3())
  const top=box.max.y
  const cap={low:512,medium:1024,ultra:4096}[preset]??3072
  const scale=Math.min(9,cap/Math.max(size.x,size.z))
  const dim=n=>Math.max(32,Math.ceil(n*scale))
  const target=own(new T.RenderTarget(dim(size.x),dim(size.z),{type:T.HalfFloatType}))
  target.depthTexture=new T.DepthTexture(target.width,target.height,T.UnsignedIntType)
  const camera=new T.OrthographicCamera(-size.x/2,size.x/2,size.z/2,-size.z/2,.1,size.y+.1)
  camera.position.set(centre.x,top+.1,centre.z)
  camera.rotation.x=-Math.PI/2
  let stamp=-1
  function capture(r,scene,town,s){
    if(!s.water||!s.slopeWater)return
    const key=+s.twilight|s.sun<<1|s.lanterns<<2|s.fog<<3
    if(stamp===key)return
    const previous=r.getRenderTarget()
    try{
      r.setRenderTarget(target)
      town.stream.coarse(()=>r.render(town.probeScene({background:null,backgroundNode:null}),camera))
      stamp=key
    }finally{r.setRenderTarget(previous)}
  }
  const coords=xz=>xz.sub(vec2(box.min.x,box.min.z)).div(vec2(size.x,size.z))
  const elevation=st=>float(top).sub(texture(target.depthTexture,st).level(0).r.mul(size.y))
  // Depth textures use nearest sampling. Filter four independent contact
  // weights instead of interpolating heights across bridges or empty sky.
  function contact(st,y){
    const pixels=vec2(target.width,target.height)
    const q=st.mul(pixels).sub(.5)
    const base=q.floor().add(.5),f=q.fract()
    const sample=(x,z)=>{
      const d=y.sub(elevation(base.add(vec2(x,z)).div(pixels)))
      const edge=smoothstep(.065,.72,d.abs()).oneMinus()
      const usable=smoothstep(-.08,.16,d).mul(smoothstep(2.4,4,d).oneMinus())
      return vec3(edge,usable,d.clamp(.08,4).mul(usable))
    }
    const row=z=>mix(sample(0,z),sample(1,z),f.x)
    return mix(row(0),row(1),f.y)
  }
  const color=st=>texture(target.texture,st).level(0).rgb
  const trace=Fn(([p,ray,enabled])=>{
    const result=vec4(0).toVar()
    If(enabled.greaterThan(0),()=>{
      const t=float(.38).toVar()
      Loop(preset==='ultra'?21:16,()=>{
        const q=p.add(ray.mul(t)).toVar()
        const at=coords(q.xz).toVar()
        const border=at.min(at.oneMinus())
        If(border.x.min(border.y).lessThan(.002),()=>{Break()})
        const delta=elevation(at).sub(q.y).toVar()
        If(delta.greaterThan(0).and(delta.lessThan(36)),()=>{
          const weight=smoothstep(.38,2,t).mul(smoothstep(25,54,t).oneMinus())
          result.assign(vec4(color(at).min(2),weight))
          Break()
        })
        t.assign(t.mul(1.24).add(.23))
      })
    })
    return result
  })
  return {capture,coords,contact,color,trace}
}

// A surveyed mill race can float above a wider river for the last few
// metres. Match the two ends to identify the race without asset names.
// Sink only the overlapping lip. Never move the main river or bridges.
export function outletOffsets(g,matrix,river){
  const {position}=g.attributes
  const result=new T.BufferAttribute(new Float32Array(position.count*3),3)
  const {race,sections}=river??{}
  const valid=(p,n)=>Array.isArray(p)&&p.length>=n&&p.slice(0,n).every(Number.isFinite)
  if(!Array.isArray(race)||race.length<2||!Array.isArray(sections)||sections.length<2||
    !race.every(p=>valid(p,3))||!sections.every((p,i)=>valid(p,4)&&p[3]>0&&(!i||sections[i-1][2]<p[2])))return result
  const a=new T.Vector3().fromArray(race[0]),b=new T.Vector3().fromArray(race.at(-1))
  const p=new T.Vector3()
  if(!g.boundingBox)g.computeBoundingBox()
  const box=g.boundingBox.clone().applyMatrix4(matrix)
  if(box.distanceToPoint(a)>1||box.distanceToPoint(b)>1||box.max.z>b.z+3||box.min.z<a.z-3)return result
  const up=new T.Vector3(0,1,0).applyMatrix3(new T.Matrix3().setFromMatrix4(matrix).invert())
  for(let i=0;i<position.count;i++){
    p.fromBufferAttribute(position,i).applyMatrix4(matrix)
    if(p.z<race.at(-2)[2]||p.z<sections[0][2])continue
    const j=sections.findIndex(q=>q[2]>=p.z)
    if(j<1)continue
    const lo=sections[j-1],hi=sections[j]
    const at=k=>T.MathUtils.lerp(lo[k],hi[k],(p.z-lo[2])/(hi[2]-lo[2]))
    const overlap=.57*at(3)-Math.abs(p.x-at(0))
    const gap=p.y-at(1)
    if(overlap<-.72||gap<-.1||gap>1.8)continue
    const shift=-(gap+.06)*T.MathUtils.smoothstep(overlap,-.72,1.12)
    result.setXYZ(i,up.x*shift,up.y*shift,up.z*shift)
  }
  return result
}

export function slopingRiver(map,own,preset,{noise,controls,clock,lights,rings,skyColor}){
  const field=banks(surveyBox(map),preset,own)
  const changed=new WeakMap()
  const enabled=controls.slopeWater
  const p=positionWorld,st=uv()
  const dx=st.dFdx(),dy=st.dFdy()
  const det=dx.x.mul(dy.y).sub(dx.y.mul(dy.x))
  const across=p.xz.dFdx().mul(dy.y).sub(p.xz.dFdy().mul(dx.y))
  const along=p.xz.dFdy().mul(dx.x).sub(p.xz.dFdx().mul(dy.x))
  const axis=v=>v.mul(det.sign()).div(v.length().max(.0000001))
  const tangent=axis(across),current=axis(along)
  const width=across.length().div(det.abs().max(.000000001)).clamp(.1,128)
  const edge=st.x.min(st.x.oneMinus()).max(0).mul(width)
  const geom=normalWorldGeometry.mul(normalWorldGeometry.y.sign())
  const steep=smoothstep(.002,.048,geom.y.oneMinus())
  const speed=controls.riverFlow
  const time=clock.mul(speed)
  const path=vec2(st.x.mul(13),st.y.negate())
  const drift=path.add(vec2(.031,.93).mul(time))
  const swell=texture(noise,drift.mul(vec2(.082,.049)))
  const swirls=texture(noise,drift.mul(vec2(.34,.14)).add(swell.rg.mul(.18)))
  const grain=texture(noise,drift.mul(vec2(.72,.46)).add(swirls.gb.mul(.17)))
  const curl=swirls.gb.sub(.5).mul(.27).add(swell.rg.sub(.5).mul(.49))
  const wave=waves(path.add(curl.mul(1.43)),time,{wheels:[]},true)
  const turbulence=grain.gb.sub(.5).mul(steep.mul(.21).add(.093))
  const slope=wave.slope.mul(controls.breakers.mul(.66).add(.32)).add(turbulence)
    .add(swell.gb.sub(.5).mul(.095)).mul(speed)
  const tilt=current.mul(slope.y).sub(tangent.mul(slope.x)).add(rings.mul(.088))
  const normal=geom.add(vec3(tilt.x,0,tilt.y)).normalize()
  const view=cameraViewMatrix.mul(vec4(normal,0)).xyz
  const eye=p.sub(cameraPosition).normalize()
  const ray=eye.reflect(normal)
  const grazing=eye.dot(normal).abs().oneMinus().pow(5)
  const at=field.coords(p.xz)
  const contact=field.contact(at,p.y)
  const depth=contact.z.div(contact.y.max(.01))
  // Ignore elevated roofs and bridges in the top-down view. Only shallow
  // contacts take on bed colour. Deep or unsurveyed reaches stay opaque.
  const submerged=contact.y
  const pathDepth=depth.clamp(0,4).div(eye.dot(normal).abs().mul(.46).add(.54))
  const refracted=eye.refract(normal,1/1.333)
  const bed=field.color(field.coords(p.xz.add(refracted.xz.mul(depth.clamp(0,1.4)))))
  const absorption=vec3(1.59,.78,.61).mul(pathDepth).negate().exp()
  const deep=materialColor.rgb.mul(vec3(.116,.17,.164)).mul(swell.r.mul(.58).add(.79))
  const body=mix(deep,bed.min(.37).mul(.5),absorption.mul(submerged).mul(controls.waterRefraction))
  const shore=smoothstep(.02,.86,edge).oneMinus().mul(.29)
  // Follow the authored downstream tangent back to exposed rocks. Compare
  // against the local water gradient, so a steep reach alone is not a dam.
  const obstruction=distance=>{
    const delta=current.mul(distance).add(tangent.mul(swirls.g.sub(.5).mul(distance*.43)))
    const y=p.y.add(geom.xz.dot(delta).div(geom.y.max(.18)))
    const h=field.contact(field.coords(p.xz.sub(delta)),y)
    return h.x.mul(h.y.mul(.52).oneMinus())
  }
  const trail=preset==='low'?float(0):obstruction(.61).max(obstruction(1.53).mul(.69))
    .max(obstruction(2.83).mul(.37)).mul(speed)
  const shear=shore.max(contact.x.mul(.77)).add(steep.mul(.35)).add(trail.mul(.61))
  const crest=wave.height.mul(3.4).add(.46)
  const ribbon=swirls.r.mul(.45).add(grain.r.mul(.38)).add(swell.g.mul(.17))
  const wake=smoothstep(.34,.78,swirls.g.mul(.42).add(grain.b.mul(.58))).mul(trail.mul(.49))
  const foam=smoothstep(.65,.88,ribbon.add(shear.mul(.23)).add(crest.mul(.09)))
    .mul(shear.add(.09).clamp()).add(wake).mul(grain.a.mul(.55).add(.45)).clamp().mul(controls.foam)
  const sky=skyColor(ray).min(1.7).mul(.55)
  const hit=field.trace(p,ray,controls.worldReflections)
  const reflection=mix(sky,hit.rgb,hit.a)
  const amount=grazing.mul(.69).add(.091).mul(foam.oneMinus())
  const albedo=mix(body,vec3(.47,.57,.55),foam)
  const light=lights.surface(float(1),foam.oneMinus(),albedo,normal,float(1),float(.19))
  const glow=reflection.mul(amount).add(body.mul(.36)).add(foam.mul(.115)).add(light)
  function convert(original){
    if(changed.has(original))return changed.get(original)
    if(!original.isMeshStandardNodeMaterial||original.userData.engine||original.transparent)return original
    const m=own(new T.MeshStandardNodeMaterial())
    T.MeshStandardMaterial.prototype.copy.call(m,original)
    m.userData.riverSurface=true
    m.maskNode=controls.water.greaterThan(0)
    m.positionNode=Fn(builder=>{
      const joined=positionGeometry.add(attribute('riverJoin','vec3').mul(enabled))
      if(builder.renderer.getMRT()?.has('velocity'))positionPrevious.assign(joined)
      return joined
    })()
    m.colorNode=mix(original.colorNode??materialColor.rgb,albedo,enabled)
    m.emissiveNode=mix(original.emissiveNode??materialEmissive,glow,enabled)
    m.normalNode=mix(normalViewGeometry,view,enabled).normalize()
    // Length two distinguishes a local bank trace from the level channel's
    // distant cube. Screen hits can replace either fallback.
    m.reflectorNode=vec4(view.mul(2),foam.mul(.39).add(.168).mul(enabled))
    changed.set(original,m)
    return m
  }
  function bind(o){
    if(!o.geometry.attributes.uv||o.isSkinnedMesh||o.isInstancedMesh)return
    const material=Array.isArray(o.material)?o.material.map(convert):convert(o.material)
    if(![material].flat().every(m=>m.userData.riverSurface))return
    o.material=material
    o.geometry=own(o.geometry.clone())
    o.geometry.setAttribute('riverJoin',outletOffsets(o.geometry,o.matrixWorld,map.ground?.river))
    o.userData.riverSurface=true
    o.castShadow=false
  }
  return {bind,capture:field.capture}
}
