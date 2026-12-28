import {paintedLight} from './backlight.js'
import {scalar,pair,triple,rgba} from './surface-types.js'
import {deposits,wetOverride} from './silt.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {materialReference,vec2,vec3,vec4,float,int,uniform,texture,uv,normalViewGeometry,mix,smoothstep,
  faceDirection,positionView,positionViewDirection,
  cameraPosition,positionWorld,cameraWorldMatrix,cameraViewMatrix,materialEmissive,materialColor} from "../node_modules/three/build/three.tsl.js"
import {traceHeight} from './relief.js'
import {weather} from './weather.js'
import {roadBed} from './roads.js'
import {wetFilm} from './wet-film.js'

const types={stone:1,paving:60,plaster:2,wood:124,slate:7,soil:140,grass:150,relief:160}
const channels=['r','g','b','a']
function options(value,keys){
  if(!value||typeof value!=='object'||Array.isArray(value))throw TypeError('Expected material options')
  for(const k of Object.keys(value))if(!keys.includes(k))throw TypeError('Unknown engine material option '+k)
  for(const k of ['color','tint'])if(k in value){
    const c=value[k]
    if(!(Number.isInteger(c)&&c>=0&&c<=0xffffff||typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c)))
      throw TypeError('Expected sRGB hex for '+k)
  }
}

export function recipe(value){
  if(value===undefined)return null
  options(value,['surface','heightMap','heightChannel','parallax','joints','wet','moss','puddles','deposits','wetRoughness','glass','scatter','room','lantern'])
  if('lantern' in value){
    if(value.lantern!==true||Object.keys(value).length!==1)
      throw TypeError('A lantern pane requires its own material with lantern set to true')
    return {lantern:true}
  }
  if('room' in value){
    if(Object.keys(value).length!==1)throw TypeError('Room requires its own material')
    options(value.room,['width','height','depth','lit'])
    const room={width:1,height:1.3,depth:2.8,lit:true,...value.room}
    for(const dim of ['width','height','depth'])
      if(!Number.isFinite(room[dim])||room[dim]<.2||room[dim]>12)throw RangeError('Invalid room '+dim)
    if(typeof room.lit!=='boolean')throw TypeError('Expected a boolean for lit')
    return {room}
  }
  if('glass' in value||'scatter' in value){
    if(Object.keys(value).length!==1)throw TypeError('Choose one of surface, glass or scatter')
    if('glass' in value)options(value.glass,['ior','thickness','color','attenuation','roughness','dispersion','colorMap','thicknessMap','thicknessChannel'])
    else options(value.scatter,['profile','radius','thickness','tint','thicknessMap','thicknessChannel'])
    const o=value.glass??value.scatter
    for(const key of ['colorMap','thicknessMap'])if(key in o){
      const index=o[key]
      if(!(Number.isInteger(index)&&index>=0||typeof index==='string'&&index.trim()))
        throw TypeError('Expected a glTF texture index or URI for '+key)
    }
    if('thicknessChannel' in o&&(!channels.includes(o.thicknessChannel)||!('thicknessMap' in o)))
      throw TypeError('Expected thicknessMap and an RGBA channel')
    return value
  }
  if(!Object.hasOwn(types,value.surface))throw TypeError('Unknown engine surface '+value.surface)
  const {heightMap,parallax=heightMap===undefined?0:.018,heightChannel='b'}=value
  if('wetRoughness' in value&&(!Number.isFinite(value.wetRoughness)||value.wetRoughness<0||value.wetRoughness>1))
    throw RangeError('Expected wetRoughness in [0,1]')
  for(const name of ['joints','wet','moss','puddles','deposits'])if(name in value&&typeof value[name]!=='boolean')
    throw TypeError('Expected a boolean for '+name)
  if(heightMap!==undefined&&!(Number.isInteger(heightMap)&&heightMap>=0||typeof heightMap==='string'&&heightMap.length))
    throw TypeError('Expected a glTF texture index or URI')
  if(!channels.includes(heightChannel)||heightMap==='normal'&&heightChannel!=='b')throw TypeError('Invalid height channel')
  if(!Number.isFinite(parallax)||parallax<0||parallax>.15)throw RangeError('Invalid parallax')
  if(heightMap===undefined&&(parallax||value.joints))throw TypeError('Relief requires heightMap')
  return {wet:true,moss:true,joints:false,...value,heightChannel,parallax}
}

// Share material-only sidecars across all GLBs in a map. Leave typed glTF
// dependencies with GLTFLoader so sampler and Basis settings survive.
export function sharedSidecars(own,stats,ktx2,resolve=v=>v){
  const pending=new Map()
  async function load(url){
    const href=resolve(url.href)
    if(/\.ktx2$/i.test(url.pathname)){
      if(!ktx2)throw Error('A KTX2 sidecar requires manifest.ktx2Path')
      return own(await ktx2.loadAsync(href))
    }
    if(!globalThis.createImageBitmap)return own(await new T.TextureLoader().loadAsync(href))
    const response=await fetch(href)
    if(!response.ok)throw Error('Material texture HTTP '+response.status)
    const bitmap=await createImageBitmap(await response.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'})
    own({dispose(){bitmap.close()}})
    return own(new T.Texture(bitmap))
  }
  return url=>{
    url.hash=''
    if(!pending.has(url.href))pending.set(url.href,load(url))
    else stats.reusedImages++
    return pending.get(url.href)
  }
}

// A data texture can also be referenced as albedo by the same GLB.
// Clone the sampler before assigning the appropriate colour interpretation.
export function heightReader(parser,url,own,sidecar=sharedSidecars(own,{reusedImages:0}),pool){
  const cache=new Map()
  async function read(key,color=false){
    if(key===undefined)return null
    const id=JSON.stringify([key,color])
    if(!cache.has(id))cache.set(id,(async()=>{
      let t
      if(typeof key==='number'){
        if(!parser.json.textures?.[key])throw RangeError('Missing glTF material texture '+key)
        const base=await parser.getDependency('texture',key)
        if(!base)throw Error('Could not load material texture '+key)
        own(base)
        t=own(base.clone())
      }else{
        const path=new URL(key,new URL(url,globalThis.document?.baseURI))
        const base=await sidecar(path)
        t=own(base.clone())
        t.wrapS=t.wrapT=T.RepeatWrapping
      }
      t.flipY=false
      t.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace
      t.needsUpdate=true
      const holder={t}
      pool?.(holder)
      return holder.t
    })())
    return cache.get(id)
  }
  return async(source,opt)=>{
    if(opt.heightMap==='normal'){
      if(!source.normalMap)throw TypeError('Missing packed normal map')
      return source.normalMap
    }
    const o=opt.glass??opt.scatter
    if(!o)return read(opt.heightMap)
    if(o.thicknessMap===undefined&&o.colorMap===undefined)return null
    const [thicknessMap,colorMap]=await Promise.all([read(o.thicknessMap),read(o.colorMap,true)])
    return {...(thicknessMap?{thicknessMap}:{}),...(colorMap?{colorMap}:{})}
  }
}

export function generatedGround(source,programs){
  return masonry(source,{surface:'paving',wet:true,moss:true},null,programs,0,true)
}

function masonry(source,opt,height,programs,steps,terrain=false,share){
  const {controls,noise,lights,wavelet,apply,visibility}=programs.kit
  const m=new T.MeshPhysicalNodeMaterial()
  const base=source.isMeshPhysicalMaterial?T.MeshPhysicalMaterial:T.MeshStandardMaterial
  base.prototype.copy.call(m,source)
  const remember=share?.(m,opt,height,steps)
  if(remember===true)return m
  const field=(key,type)=>share?materialReference(key,type):uniform(m[key])
  const active=terrain?controls.roadWear:controls.kitSurfaces
  const mapped=active.mul(controls.surfaceMaps)
  const relief=mapped.mul(controls.parallax)
  const stone=opt.surface==='stone'||opt.surface==='paving'
  const soft=opt.surface==='grass'||opt.surface==='soil'
  const ground=opt.surface==='paving'||soft
  const soil=controls.soilFinish.mul(active)
  const normalStrength=controls.normalMaps
  const read=(st,lod)=>texture(height,st).level(lod)[opt.heightChannel]
  const fade=smoothstep(4,18,cameraPosition.sub(positionWorld).length()).oneMinus().mul(relief)
  const size=height?Math.max(height.image.width,height.image.height):1
  // Build the frame from the unperturbed normal. Sharing the r180 TBN
  // cache with a parallax-displaced normal map can recurse into normalView.
  const dx=uv().dFdx(),dy=uv().dFdy()
  const face=normalViewGeometry.mul(faceDirection)
  const x=positionView.dFdy().cross(face),y=face.cross(positionView.dFdx())
  const axis=(a,b)=>{
    const v=x.mul(a).add(y.mul(b))
    return v.div(v.dot(v).max(1e-18).sqrt())
  }
  const u=axis(dx.x,dy.x),v=axis(dx.y,dy.y)
  const eye=positionViewDirection
  const ray=vec3(eye.dot(u),eye.dot(v),eye.dot(face))
  const coord=height&&opt.parallax?pair(traceHeight(uv(),fade.mul(opt.parallax),fade,size,steps,read,ray,controls.fineRelief)):uv()
  // Offset only the matching UV set. Preserve transforms on glTF PBR maps.
  const sample=t=>t.channel?texture(t):texture(t,coord).setUpdateMatrix(true)
  const hr=st=>texture(height,st).grad(dx,dy)[opt.heightChannel]
  const level=height?hr(coord):float(.54)
  const bed=terrain?roadBed(programs.kit.road,field('color','color'),active):null
  const joint=scalar(bed?bed.joint:opt.joints?smoothstep(.09,.56,level).oneMinus().mul(mapped):float(0))
  const color=bed?vec4(bed.color,1):m.map?vec4(field('color','color'),1).mul(sample(m.map)):vec4(field('color','color'),1)
  const dry=m.roughnessMap?sample(m.roughnessMap).g.mul(field('roughness','float')):field('roughness','float')
  const metal=m.metalnessMap?sample(m.metalnessMap).b.mul(field('metalness','float')):field('metalness','float')
  const tex=m.normalMap?sample(m.normalMap):null
  let xy=tex?tex.rg.mul(2).sub(1):vec2(0)
  if(height&&opt.parallax&&opt.heightMap!=='normal'){
    const delta=vec2(1/height.image.width,1/height.image.height)
    const slope=vec2(level.sub(hr(coord.add(vec2(delta.x,0)))),level.sub(hr(coord.add(vec2(0,delta.y)))))
    xy=xy.add(slope.div(delta).mul(Math.min(.012,opt.parallax)).clamp(-.8,.8).mul(relief))
  }
  const detail=rgba(vec4(xy.mul(.5).add(.5),mix(.54,level,mapped),dry))
  const state={...controls,roadWear:controls.roadWear.mul(active),weathering:controls.weathering.mul(active),wetness:controls.wetness.mul(opt.wet?active:0)}
  if(terrain)state.wetness=state.wetness.mul(programs.kit.road.lane.r.mul(.79).add(.21))
  if(opt.puddles===false)state.puddles=float(0)
  if(!terrain&&opt.wet)state.exposureMask=wetOverride(programs.kit.silt,state)
  if(soft)state.roadWear=state.roadWear.mul(soil)
  let rain=weather(noise,state,vec4(vec3(1),joint.oneMinus()),detail,
    opt.surface==='paving'?float(1):soft?soil:float(0),metal,joint,stone?float(1):soft?soil:float(0),opt.moss?1:0,ground?programs.kit.road:undefined)
  rain={...rain,wet:scalar(rain.wet),pool:scalar(rain.pool),spec:scalar(rain.spec),rough:scalar(rain.rough),shade:triple(rain.shade)}
  const tag=types[opt.surface]
  const albedo=color.rgb.mul(joint.mul(.59).oneMinus()).mul(rain.shade)
  if(opt.surface!=='paving')state.streetMud=state.streetMud.mul(soil)
  const silt=programs.kit.silt&&(opt.deposits??ground)&&!terrain&&
    deposits(programs.kit.silt,state,noise,detail.b,joint,albedo,rain)
  if(silt){
    const f=silt.finish
    rain={...f,pool:scalar(f.pool),spec:scalar(f.spec),wet:scalar(f.wet),rough:scalar(f.rough)}
  }
  // Keep a smoother standing-water lobe. Porous ground between puddles
  // reflects a much broader highlight and does not look like varnish.
  const roughness=opt.wetRoughness??(soft?(opt.surface==='grass'?.76:.57):undefined)
  if(roughness!==undefined){
    const open=rain.pool.oneMinus().mul(soil)
    rain.rough=mix(rain.rough,float(roughness),open)
    rain.spec=rain.spec.mul(open.mul(roughness*.84).oneMinus())
  }
  const layer=apply({
    color:silt?silt.color:albedo,
    roughness:mix(dry,rain.rough,rain.wet),metalness:metal,
    clearcoat:rain.wet.mul(controls.wetCoat).mul(metal.oneMinus()).mul(joint.mul(.46).oneMinus()).max(m.clearcoat),
    specular:rain.spec,emission:materialEmissive,id:float(tag),category:float(Math.floor(tag/10)),
    layer:int(tag===124?10:tag%10),joint,surface:opt.surface
  })
  m.colorNode=vec4(layer.color.mul(programs.occlusion).mul(visibility),color.a)
  m.metalnessNode=layer.metalness
  m.roughnessNode=layer.roughness
  const z=tex&&opt.heightMap!=='normal'?tex.b.mul(2).sub(1):xy.dot(xy).oneMinus().max(.035).sqrt()
  if(tex||height&&opt.parallax){
    const perturb=xy.mul(field('normalScale','vec2')).mul(normalStrength).mul(rain.pool.mul(.72).oneMinus())
    m.normalNode=u.mul(perturb.x).add(v.mul(perturb.y)).add(face.mul(z.max(.018))).normalize()
  }
  if(bed){
    // Differentiate view-space height against the actual sloping ground.
    const grad=x.mul(bed.height.dFdx()).add(y.mul(bed.height.dFdy()))
    const det=positionView.dFdx().dot(x)
    const strength=det.sign().mul(.014).div(det.abs().max(1e-8)).mul(normalStrength).mul(rain.pool.mul(.72).oneMinus())
    m.normalNode=face.sub(grad.mul(strength)).normalize()
  }
  if(silt){
    const h=silt.height
    const grad=x.mul(h.dFdx()).add(y.mul(h.dFdy()))
    const det=positionView.dFdx().dot(x)
    const scale=det.sign().div(det.abs().max(1e-8)).mul(normalStrength).mul(rain.pool.mul(.87).oneMinus())
    const bent=face.sub(grad.mul(scale).clamp(-1.4,1.4)).normalize()
    m.normalNode=mix(m.normalNode??face,bent,silt.coverage).normalize()
  }
  const ripple=cameraViewMatrix.mul(vec4(wavelet,0)).xyz.mul(.38).mul(rain.pool)
  const top=triple(mix(m.normalNode??face,face,rain.pool.mul(.84)).add(ripple).normalize())
  m.clearcoatNode=layer.clearcoat
  const film=wetFilm({top,face,specular:layer.specular,rough:rain.rough,pool:rain.pool,
    metal:layer.metalness,active:controls.wetOptics.mul(state.wetness).mul(controls.wetCoat)})
  m.clearcoatNormalNode=film.normal
  m.clearcoatRoughnessNode=mix(m.clearcoatRoughness,film.rough,rain.wet)
  const n=cameraWorldMatrix.mul(vec4(film.normal,0)).xyz.normalize()
  const lit=lights.surface(programs.occlusion,layer.specular,layer.color,n,controls.wetCoat,film.rough)
  m.emissiveNode=layer.emission.add(layer.color.mul(programs.indirect)).add(lit)
  m.reflectorNode=film.encode(vec4(top,layer.specular.greaterThan(.12).select(rain.rough,float(0)).negate()))
  remember?.()
  return m
}

export function upgrade(source,opt,maps,programs,library,steps,gain,share){
  if(opt.lantern){
    const m=new T.MeshStandardNodeMaterial()
    T.MeshStandardMaterial.prototype.copy.call(m,source)
    const {controls,clock,lights,noise}=programs.kit
    m.userData.lanternPane=true
    m.transparent=false
    m.depthWrite=true
    m.opacity=1
    const back=vec3(2.7,.89,.18).add(materialEmissive)
    const glass=lights.flame.pane(float(1),noise,clock,back)
    m.colorNode=materialColor.rgb.mul(controls.lanterns.mul(.94).oneMinus())
    m.reflectorNode=glass.reflector()
    m.emissiveNode=glass.rgba.rgb.mul(controls.lanterns)
    return m
  }
  if(opt.room){
    const m=new T.MeshStandardNodeMaterial()
    T.MeshStandardMaterial.prototype.copy.call(m,source)
    const interior=programs.kit.room(null,opt.room)
    const base=materialColor.rgb
    m.transparent=false
    m.depthWrite=true
    m.opacity=1
    m.colorNode=base.mul(programs.occlusion).mul(interior.a.mul(.97).oneMinus())
    m.roughnessNode=mix(m.roughness,.18,interior.a)
    m.emissiveNode=mix(materialEmissive.add(base.mul(programs.indirect)),interior.rgb,interior.a)
    return m
  }
  if(opt.glass){
    const paint=gain===undefined?null:paintedLight(source,gain,programs.kit)
    const colorMap=maps?.colorMap??(paint?source.map:null)
    const m=library.glass({...opt.glass,...maps,colorMap,normalMap:source.normalMap},paint)
    m.name=source.name
    m.side=source.side
    m.userData=paint?{...source.userData,backlight:gain}:source.userData
    return m
  }
  if(opt.scatter){
    const m=library.scatter({...opt.scatter,...maps})
    T.MeshStandardMaterial.prototype.copy.call(m,source)
    if(['cloth','foliage'].includes(opt.scatter.profile))m.side=T.DoubleSide
    m.colorNode=vec4(materialColor.rgb.mul(programs.occlusion),m.map?materialColor.a:1)
    m.emissiveNode=m.emissiveNode.add(materialColor.rgb.mul(programs.indirect))
    return m
  }
  return masonry(source,opt,maps,programs,steps,false,share)
}

// A separate submission reads the resolved HDR image. The original nodes
// remain in the LOD hierarchy so visibility and world transforms survive.
export function paneLayer(root,own,dynamic=false){
  let hidden
  const scene=new T.Scene(),pairs=[]
  const add=group=>group.traverse(o=>{
    if(!o.isMesh)return
    const all=[o.material].flat()
    if(!all.some(m=>m.userData.engine?.glass))return
    hidden??=own(new T.MeshBasicNodeMaterial({visible:false,transparent:true}))
    const pane=o.clone(false)
    const filter=glass=>{
      const selected=all.map(m=>!!m.userData.engine?.glass===glass?m:hidden)
      return Array.isArray(o.material)?selected:selected[0]
    }
    pane.material=filter(true)
    // The stream prepares the original mesh, whose visible pane material
    // now belongs to another pass. Keep its upload references reachable.
    o.paneTextures=all.filter(m=>m.userData.engine?.glass).flatMap(m=>m.kitTextures??[])
    o.material=filter(false)
    pane.matrixAutoUpdate=false
    pane.castShadow=false
    scene.add(pane)
    pairs.push({o,pane})
  })
  add(root)
  if(!pairs.length&&!dynamic)return null
  return {scene,add,update(){
    for(const {o,pane} of pairs){
      pane.userData.coverage=o.userData.coverage
      pane.visible=true
      for(let p=o;p;p=p.parent)if(!p.visible){pane.visible=false;break}
      if(pane.visible){pane.matrix.copy(o.matrixWorld);pane.matrixWorldNeedsUpdate=true}
    }
  }}
}
