import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,vec2,vec3,vec4,float,mix,uniform,normalView,normalWorld,materialColor,
  positionView,positionViewDirection,screenUV,cameraProjectionMatrix,texture,materialEmissive,smoothstep,uv,refract} from "../node_modules/three/build/three.tsl.js"

function bound(n,min,max,label){
  if(!Number.isFinite(n)||n<min||n>max)throw RangeError('Invalid '+label)
  return n
}

export const profiles=Object.freeze({
  skin:{distance:.022,tint:0xff7341},
  marble:{distance:.041,tint:0xe4f9ff},
  wax:{distance:.058,tint:0xffb653},
  foliage:{distance:0,tint:0xa6e763},
  cloth:{distance:0,tint:0xffbf80}
})

// The transparent layer is submitted after the opaque HDR copy. Follow
// the bent view ray into that image and reject hits in front of the pane.
// The caller supplies the approximate world thickness along the normal.
export function materialLibrary(frame,lights,s,allocate){
  function painted(map,channel='r'){
    if(!map)return float(1)
    if(!map.isTexture||!['r','g','b','a'].includes(channel))throw TypeError('Expected a linear thickness texture and channel')
    const strength=uniform(0).onRenderUpdate(()=>+(s.opticalMaps!==false))
    return mix(1,texture(map)[channel],strength)
  }
  function glass({ior=1.5,thickness=.12,roughness=.08,attenuation=.32,color=0x80c9bc,dispersion=.013,
    thicknessMap=null,thicknessChannel,colorMap=null,normalMap=null}={},paint=null){
    bound(ior,1,2.8,'index of refraction')
    bound(thickness,.0001,8,'thickness')
    bound(roughness,0,1,'roughness')
    bound(attenuation,.0001,100,'attenuation length')
    bound(dispersion,0,.08,'dispersion')
    const buffer=frame()
    const tint=uniform(new T.Color(color))
    const enabled=uniform(0).onRenderUpdate(()=>+s.transmission)
    const m=new T.MeshBasicNodeMaterial({transparent:true,depthWrite:false,fog:false})
    const thicknessScale=painted(thicknessMap,thicknessChannel)
    if(colorMap&&!colorMap.isTexture)throw TypeError('Expected a glass color texture')
    const absorption=colorMap?tint.mul(mix(vec3(1),texture(colorMap).rgb,
      uniform(0).onRenderUpdate(()=>+(s.opticalMaps!==false)))):tint
    const perturb=normalMap?texture(normalMap).rg.mul(2).sub(1):vec2(0)
    const st=screenUV
    m.fragmentNode=Fn(()=>{
      const n=normalView.add(vec3(perturb.mul(.19),0)).normalize().toVar()
      const V=positionViewDirection
      const cosine=n.dot(V).clamp()
      const fresnel=float(((ior-1)/(ior+1))**2)
      const reflection=mix(fresnel,1,cosine.oneMinus().pow(5))
      const ray=refract(V.negate(),n,float(1/ior))
      const length=thicknessScale.mul(thickness).div(n.dot(ray).abs().max(.22)).toVar()
      const projected=cameraProjectionMatrix.mul(vec4(positionView.add(ray.mul(length)),1))
      const target=projected.xy.div(projected.w.max(.001)).mul(vec2(.5,-.5)).add(.5)
      const edge=target.min(target.oneMinus())
      const inside=smoothstep(.001,.035,edge.x.min(edge.y))
      const hit=buffer.sampleDepth(target)
      const safe=hit.lessThan(.001).or(hit.greaterThan(positionView.z.negate().sub(.009)))
      const delta=target.sub(st).mul(inside).mul(safe.toFloat()).toVar()
      const q=st.add(delta)
      const spread=delta.mul(dispersion)
      const blur=vec2(.5625,1).mul(roughness**2*.024)
      const through=vec3(buffer.sampleColor(q.add(spread)).r,buffer.sampleColor(q).g,buffer.sampleColor(q.sub(spread)).b)
      const haze=buffer.sampleColor(q.add(blur)).add(buffer.sampleColor(q.sub(blur)))
        .add(buffer.sampleColor(q.add(blur.mul(vec2(1,-1)))))
        .add(buffer.sampleColor(q.sub(blur.mul(vec2(1,-1))))).mul(.25)
      const attenuationRGB=absorption.max(.003).min(1).log().mul(length.div(attenuation)).exp()
      const transmitted=mix(through,haze,Math.min(1,roughness*2)).mul(attenuationRGB)
      const sheen=buffer.sampleColor(st.add(n.xy.mul(vec2(.12,-.12))).clamp())
        .mul(.51).add(vec3(.14,.28,.49).mul(normalWorld.y.mul(.53).add(.62)))
      const glint=lights.surface(1,float(1),vec3(0),normalWorld,float(1),float(roughness)).mul(.73).min(5)
      const output=mix(transmitted,sheen,reflection).add(glint).add(vec3(.009,.021,.022))
      const alpha=mix(.42,1,enabled)
      if(paint){
        // Preserve the fired pigment even at the fallback preset. The pane
        // is blended with straight alpha. Its emitted energy must not
        // change with the opacity of the underlying transmissive layer.
        const body=mix(absorption.mul(.43),output,enabled)
        return vec4(body.add(paint.div(alpha)),alpha)
      }
      return vec4(mix(tint.mul(.43),output,enabled),alpha)
    })()
    return m
  }

  function scatter({profile='skin',radius=profiles[profile]?.distance,tint=profiles[profile]?.tint,
    thickness=.52,thicknessMap=null,thicknessChannel,...options}={}){
    if(!Object.hasOwn(profiles,profile))throw TypeError('Unknown scatter profile')
    bound(radius,0,.25,'diffusion radius')
    bound(thickness,0,1,'relative thickness')
    const thin=profiles[profile].distance===0
    const m=new T.MeshStandardNodeMaterial({roughness:.51,...options})
    if(thin)m.side=T.DoubleSide
    const active=uniform(0).onRenderUpdate(()=>+(thin?s.thinTransmission:s.subsurfaceScattering))
    const coverage=painted(thicknessMap,thicknessChannel).mul(thickness)
    const strength=coverage.oneMinus().mul(active)
    // r180 emits a vec3 constant by reading x/y/z. A Color holds r/g/b
    // instead, so vec3(Color) silently made all transmitted light black.
    const tintNode=vec3(...new T.Color(tint).toArray())
    const through=Fn(()=>{
      const source=vec3(0).toVar()
      If(active.greaterThan(0),()=>{source.assign(lights.transmit(thin))})
      return source.mul(tintNode).mul(strength)
    })()
    m.emissiveNode=materialEmissive.add(materialColor.rgb.mul(lights.irradiance().add(through)).add(through.mul(thin?.072:.18)))
    // The unused velocity alpha stores a signed diffusion distance, in
    // metres. Negative denotes a broader red lobe for skin and wax.
    if(!thin && radius>0){
      allocate()
      m.diffusionNode=float(profile==='marble'?radius:-radius).mul(active)
    }
    return m
  }
  return {glass,scatter}
}

export function diffusionPass(source,depth){
  const pixel=uniform(new T.Vector2()),focus=uniform(1)
  const targets=[0,1].map(()=>new T.RenderTarget(1,1,{type:source.type,depthBuffer:false}))
  function filter(input,direction){
    const mat=new T.NodeMaterial()
    mat.depthTest=mat.depthWrite=false
    mat.fragmentNode=Fn(()=>{
      const st=uv()
      const aux=texture(depth,st).toVar()
      const center=texture(input,st).rgb.toVar()
      const out=center.toVar()
      If(aux.w.abs().greaterThan(.00001).and(aux.z.greaterThan(.03)),()=>{
        const radius=aux.w.abs().toVar()
        const amount=radius.mul(focus).div(aux.z).min(36)
        const lobe=aux.w.lessThan(0).select(vec3(.94,.46,.31),vec3(.68,.82,.89))
        const sum=vec3(0).toVar(),weights=vec3(0).toVar()
        Loop({start:-5,end:6,type:'int'},({i})=>{
          const d=i.toFloat().div(5)
          const tap=d.mul(d.abs())
          const q=st.add(direction.mul(pixel).mul(tap.mul(amount)))
          const neighbor=texture(depth,q).level(0)
          const difference=neighbor.z.sub(aux.z).div(radius.mul(1.5))
          const related=neighbor.w.sub(aux.w).abs().lessThan(radius.mul(.12)).toFloat()
          const weight=vec3(tap).div(lobe).pow2().mul(-2.5).exp().mul(related).div(difference.mul(difference).add(1))
          sum.addAssign(texture(input,q).level(0).rgb.mul(weight))
          weights.addAssign(weight)
        })
        out.assign(sum.div(weights.max(.001)))
      })
      return vec4(out,1)
    })()
    return new T.QuadMesh(mat)
  }
  const stages=[filter(source,vec2(1,0)),filter(targets[0].texture,vec2(0,1))]
  return {target:targets[1],
    resize(x,y){for(const t of targets)t.setSize(x,y);pixel.value.set(1/x,1/y)},
    draw(r,camera){
      focus.value=camera.isPerspectiveCamera?targets[0].height*camera.projectionMatrix.elements[5]*.5:0
      try{for(let i=0;i<2;i++){r.setRenderTarget(targets[i]);stages[i].render(r)}}
      finally{r.setRenderTarget(null)}
    },
    dispose(){for(const t of targets)t.dispose();for(const q of stages)q.material.dispose()}}
}
