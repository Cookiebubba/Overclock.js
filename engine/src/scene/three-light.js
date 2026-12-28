// The irradiance volume of src/scene/gpu-light.js for Three's forward
// materials. The volume is traced and filtered by the raw compute passes;
// here it is copied once a frame into one Three-owned 3D texture (SH L1,
// the three colour channels stacked along z) and read by a TSL node with the same
// level choice and basis as `irradiance()` in light-wgsl.js.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {texture3D,sampler,uniform,renderGroup,materialReference,positionWorld,normalWorld,vec2,ivec2,vec3,vec4,float,int,select,mix,smoothstep,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {PROBE_STEP} from './light-wgsl.js'
import {gatherFetch,gatherFetchLinear,gatherMirror,gatherMirrorLinear} from './gather-wgsl.js'
import {LAYERS} from './gpu-gather.js'
import {shareGroups} from '../render/three-adapter.js'

// Where a world point reads level l: probe-texture coordinates, and
// whether the level holds it (six voxels in from each face). Plain numbers,
// the twin of the node below, for tests and CPU queries.
export function volumeCoordinates(p,n,origin,l,{size,probes,levels}){
  const [ox,oy,oz,w]=origin,o=[ox,oy,oz],cell=w*PROBE_STEP
  const inside=p.every((v,a)=>(v-o[a])/w>=6&&(v-o[a])/w<=size-6)
  const s=p.map((v,a)=>Math.min(probes-.5,Math.max(.5,(v+n[a]*cell*.5-o[a])/cell)))
  return {inside,uvw:[s[0]/probes,s[1]/probes,(s[2]+l*probes)/(probes*levels)]}
}

// Irradiance under the open sky of light-wgsl.js `sky()` on a surface
// facing n, in the volume's own terms (SH L1 through the cosine lobe):
// a + b * n.y per channel, with X and Z terms for an image. The volume only keeps probes near surfaces
// awake, so the clear-sky reference cannot be read from it.
export function skyIrradiance({zenith,horizon,ground,environment},steps=512){
  const a=[0,0,0],b=[0,0,0],mix=(x,y,t)=>x+(y-x)*t
  for(let i=0;i<steps;i++){
    const y=-1+(i+.5)*2/steps,t=Math.min(1,Math.max(0,y*1.4+.1)),e=Math.min(1,Math.max(0,(y+.15)/.15)),s=e*e*(3-2*e)
    for(let c=0;c<3;c++){
      const radiance=mix(ground[c],mix(horizon[c],zenith[c],t),s)*2*Math.PI*2/steps
      a[c]+=radiance*.282095*.886227
      b[c]+=radiance*y*.488603*1.023327
    }
  }
  const {open}=environment??{}
  if(open)for(let c=0;c<3;c++){
    a[c]+=open.a[c]
    b[c]+=open.y[c]
  }
  return {a,b,x:open?.x??[0,0,0],z:open?.z??[0,0,0]}
}

export function openIrradiance({a,b,x,z},n){
  return a.map((v,c)=>Math.max(0,v+b[c]*n[1]+x[c]*n[0]+z[c]*n[2]))
}

// The sky of the light pass that a hemisphere light stands for.
// Three's hemisphere light gives a surface facing up `color * intensity`
// of irradiance and one facing down `groundColor * intensity`. The volume
// shares a host's ambient by the ratio of what it holds to its own clear
// sky (`ambient` below), so the two must agree in the open: this returns
// the zenith and ground radiance whose clear-sky irradiance (skyIrradiance
// above) is the hemisphere light's for both facings. A uniform light of
// intensity I is a sky of radiance I / pi. A side that would need negative
// radiance (a black ground under a bright sky, whose horizon band already
// lights a floor facing down) is held at zero.
const hemisphereBasis=(()=>{
  const model=(z,g)=>{const {a,b}=skyIrradiance({zenith:[z,0,0],horizon:[(z+g)/2,0,0],ground:[g,0,0]});return [a[0]+b[0],a[0]-b[0]]}
  const [zu,zd]=model(1,0),[gu,gd]=model(0,1),det=zu*gd-gu*zd
  return {zu,zd,gu,gd,det}
})()
export function skyFromHemisphere({color,groundColor=color,intensity=1}){
  const {zu,zd,gu,gd,det}=hemisphereBasis
  const up=[color.r,color.g,color.b],down=[groundColor.r,groundColor.g,groundColor.b]
  const zenith=[],ground=[]
  for(let c=0;c<3;c++){
    const u=up[c]*intensity,d=down[c]*intensity
    let z=(u*gd-gu*d)/det,g=(zu*d-u*zd)/det
    if(g<0){g=0;z=u/zu}
    if(z<0){z=0;g=d/gd}
    zenith.push(z);ground.push(g)
  }
  return {zenith,ground,horizon:zenith.map((z,c)=>(z+ground[c])/2)}
}

// Trilinear read of the packed volume with loads only: a sampler would be
// the seventeenth of some materials, and WebGPU's default (and Dawn's
// most on D3D12) is sixteen per stage.
// facing > 0: a probe behind the surface's plane has no say, one
// less than half a cell in front of it a partial one, as in `irradiance()`
// of light-wgsl.js. q is half a cell off the surface along the normal the
// basis carries, so the weights never all vanish.
// seen > 0: a probe has a say only if it sees the point
// (probe_free and probe_open in light-wgsl.js). Where no probe is left the
// plain trilinear read stands.
// The texture holds twelve volumes of n cells a side, four side by side
// along x in each of three stacks of `stride` slices: red, green, blue and
// a spare, then what each probe sees on each of its eight sides.
const fetch=wgslFn(`fn volumeFetch(t: texture_3d<f32>, q: vec3<f32>, base: i32, n: i32, stride: i32, basis: vec4<f32>, facing: f32, seen: f32) -> vec3<f32> {
  let g = q - 0.5;
  let c = vec3<i32>(floor(g));
  let f = g - floor(g);
  let normal = vec3<f32>(basis.w, basis.y, basis.z) / 1.023327;
  var sum = vec3<f32>(0.0);
  var total = 0.0;
  var plain = vec3<f32>(0.0);
  for (var k = 0; k < 8; k++) {
    let o = vec3<i32>(k & 1, (k >> 1) & 1, k >> 2);
    let p = clamp(c + o, vec3<i32>(0), vec3<i32>(n - 1)) + vec3<i32>(0, 0, base);
    let w3 = mix(1.0 - f, f, vec3<f32>(o));
    let even = w3.x * w3.y * w3.z;
    let front = clamp(dot(vec3<f32>(o) - f + 0.5 * normal, normal) * 2.0, 0.0, 1.0);
    var share = even * mix(1.0, front, facing);
    if (seen > 0.0) {
      let s = textureLoad(t, p + vec3<i32>((k & 3) * n, 0, (1 + (k >> 2)) * stride), 0);
      let u = vec3<u32>(s.xyz + 0.5);
      let axis = vec3<f32>(u & vec3<u32>(63u)) / 32.0;
      let pair = vec3<f32>(u >> vec3<u32>(6u)) / 16.0;
      let a = abs(f - vec3<f32>(o));
      let m = clamp((axis - a) * 4.0 + 0.5, vec3<f32>(0.0), vec3<f32>(1.0));
      let xy = clamp((min(a.x, a.y) - pair.x) * 4.0 - 0.5, 0.0, 1.0);
      let yz = clamp((min(a.y, a.z) - pair.y) * 4.0 - 0.5, 0.0, 1.0);
      let zx = clamp((min(a.z, a.x) - pair.z) * 4.0 - 0.5, 0.0, 1.0);
      let all3 = clamp((min(a.x, min(a.y, a.z)) - s.a) * 4.0 - 0.5, 0.0, 1.0);
      share *= m.x * m.y * m.z * (1.0 - xy) * (1.0 - yz) * (1.0 - zx) * (1.0 - all3);
    }
    let held = vec3<f32>(dot(textureLoad(t, p, 0), basis), dot(textureLoad(t, p + vec3<i32>(n, 0, 0), 0), basis), dot(textureLoad(t, p + vec3<i32>(2 * n, 0, 0), 0), basis));
    plain += even * held;
    sum += share * held;
    total += share;
  }
  return max(select(plain, sum / max(total, 1e-5), total > 0.0005), vec3<f32>(0.0));
}`)

// Materials with a spare sampler can ask the hardware to interpolate
// each colour's four coefficients. q is already clamped to probe centres
// inside this level. Normalize after adding the channel and level offsets.
const filtered=wgslFn(`fn interpolatedVolume(t: texture_3d<f32>, linearSampler: sampler, q: vec3<f32>, base: i32, n: i32, basis: vec4<f32>) -> vec3<f32> {
  let inv = vec3<f32>(1.0) / vec3<f32>(textureDimensions(t));
  let uvw = (q + vec3<f32>(0.0, 0.0, f32(base))) * inv;
  let stepX = vec3<f32>(f32(n) * inv.x, 0.0, 0.0);
  let r = dot(textureSampleLevel(t, linearSampler, uvw, 0.0), basis);
  let g = dot(textureSampleLevel(t, linearSampler, uvw + stepX, 0.0), basis);
  let b = dot(textureSampleLevel(t, linearSampler, uvw + stepX * 2.0, 0.0), basis);
  return max(vec3<f32>(r, g, b), vec3<f32>(0.0));
}`)

// Where a point lies in the volume: probe coordinates within the finest level
// that holds it, and in w the first slice of that level, less than nothing if
// none does. A level comes as what turns a world point into voxels from its
// middle: an offset, and voxels a metre. So a test is one sum and one product
// an axis, and only the level that is taken is brought to probes.
export function volumePlaceCode(levels,size,probes){
  const mid=size/2
  return `fn volumePlace(p: vec3<f32>, n: vec3<f32>, ${Array.from({length:levels},(_,l)=>`l${l}: vec4<f32>`).join(', ')}) -> vec4<f32> {
  // Held by none: the first probe, which may still show where the picture's own light ends.
  var at = vec4<f32>(vec3<f32>(${-size}.0), -1.0);
${Array.from({length:levels},(_,i)=>levels-1-i).map(l=>`  let s${l} = p * l${l}.w + l${l}.xyz;
  let a${l} = abs(s${l});
  at = select(at, vec4<f32>(s${l}, ${l*probes}.0), max(a${l}.x, max(a${l}.y, a${l}.z)) <= ${mid-6}.0);`).join('\n')}
  return vec4<f32>(clamp(at.xyz * ${1/PROBE_STEP} + (n * 0.5 + ${mid/PROBE_STEP}.0), vec3<f32>(0.5), vec3<f32>(${probes-.5})), at.w);
}`
}

// The screen gather first, the volume where it does not hold the point
// (and not read at all where it does). linear: with the material's sampler for
// the volume, and with `taps` for the gather as well.
function combine(linear,taps=false){
  const parameters=linear?'linearSampler: sampler,':'stride: i32, facing: f32, seen: f32,'
  const volume=linear?'interpolatedVolume(t, linearSampler, q, base, n, basis)':'volumeFetch(t, q, base, n, stride, basis, facing, seen)'
  return wgslFn(`fn lightFetch${linear?'Linear':''}${taps?'Taps':''}(t: texture_3d<f32>, q: vec3<f32>, base: i32, n: i32, basis: vec4<f32>, ${parameters}
    s: texture_2d<f32>, at: vec2<f32>, pv: vec3<f32>, nv: vec3<f32>, dims: vec2<i32>, rows: i32, lens: vec4<f32>, on: f32) -> vec4<f32> {
  var near = vec4<f32>(0.0);
  if (on > 0.0) {
    near = ${taps?'gatherFetchLinear(s, linearSampler,':'gatherFetch(s,'} at, pv, nv, dims, rows, lens, basis);
    near.a *= on;
    if (near.a >= 0.999) { return near; }
  }
  return vec4<f32>(mix(${volume}, near.rgb, near.a), near.a);
}`,[linear?filtered:fetch,wgslFn(taps?gatherFetchLinear:gatherFetch)])
}
const fetchBoth=combine(false),filteredBoth=[combine(true),combine(true,true)]

const fetchMirror=wgslFn(gatherMirror),filteredMirror=wgslFn(gatherMirrorLinear)

// A light can inject a changing texture into a completely static
// material. r187 otherwise updates just its shared uniform buffers.
// Mark only shaders which actually build this texture lookup so the
// binding always follows the current history, including after a resize.
// It is the same texture for a whole picture, so it is bound for all of it
// and what a draw has bound for itself stays the same from frame to frame.
class GatherTexture extends T.TextureNode{
  constructor(...a){
    super(...a)
    this.setGroup(renderGroup)
  }
  setup(builder){
    if(builder.observer)builder.observer.hasNode=true
    return super.setup(builder)
  }
}

// Share the two compute histories with materials. Only one texture is
// bound on each draw. Its identity changes with the resolved frame.
// filtered: a material that brings a linear sampler for the volume reads this
// with it too (gatherFetchLinear). Off, everything reads it texel by texel.
export function screenIrradiance(renderer,{filtered=true}={}){
  function make(w,h){
    const image=new T.StorageTexture(w,h)
    image.name='Screen gather'
    image.type=T.HalfFloatType
    image.minFilter=image.magFilter=T.NearestFilter
    image.generateMipmaps=false
    renderer.initTexture(image)
    return image
  }
  shareGroups(renderer)
  // A valid binding is required even while the gather has no input.
  let images=[make(1,LAYERS)]
  // One value a render, not one an object (see `per` in volumeIrradiance).
  const per=(...a)=>uniform(...a).setGroup(renderGroup)
  const node=new GatherTexture(images[0]),view=per(new T.Matrix4()),lens=per(new T.Vector4(1,1,0,0)),half=per(new T.Vector2(1,1)),rows=per(1,'int'),on=per(0),mirrored=per(0)
  function lookup(p,n,reflection=false){
    const pv=view.mul(vec4(p,1)).xyz.toVar(),nv=view.mul(vec4(n,0)).xyz
    const at=pv.xy.mul(lens.xy).div(pv.z.negate().max(1e-3)).sub(lens.zw).mul(vec2(.5,-.5)).add(.5).mul(half).toVar()
    const edge=at.min(half.sub(at))
    const inset=edge.x.min(edge.y)
    // The diffuse lookup clamps its four taps and checks their distance
    // from the receiver plane. Let that plane continue just beyond the
    // previous image while yielding smoothly to the volume. Reflections
    // also accept taps off the plane, so never extend them past the edge.
    const trust=reflection?select(at.greaterThanEqual(vec2(0)).all().and(at.lessThan(half).all()),float(1),float(0))
      :smoothstep(half.x.min(half.y).mul(-.05),float(0),inset)
    return {s:node,at,pv,nv,dims:ivec2(half),rows,lens,on:select(pv.z.lessThan(-.06),on.mul(trust),float(0))}
  }
  function allocate(w,h){
    const old=images
    images=[make(w,h),make(w,h)]
    node.value=images[0]
    for(const image of old)image.dispose()
    on.value=0
    return images.map(image=>renderer.backend.get(image).texture)
  }
  function sync(gather){
    const r=gather?.resolved
    if(!r){on.value=0;return}
    const image=images[r.index]
    if(r.texture!==renderer.backend.get(image).texture)throw Error('Mismatched screen gather storage')
    node.value=image
    rows.value=r.half[1]
    view.value.fromArray(r.view)
    lens.value.fromArray(r.lens)
    half.value.fromArray(r.half)
    // Four taps want two texels each way.
    on.value=Math.min(...r.half)>1?1:0
    mirrored.value=r.mirror?1:0
  }
  // What the mirror layer shows from p on a surface facing n: radiance
  // in rgb, and in a whether the layer has anything for the point (the
  // point is in the image the layer was traced for, and the layer is on).
  // linearSampler: of a material that has one.
  function mirror(p,n,linearSampler=null){
    const {s,at,pv,nv,dims,rows,lens,on}=lookup(p,n,true),taps={t:s,at,pv,nv,dims,rows,lens}
    const got=filtered&&linearSampler?filteredMirror({...taps,linearSampler}):fetchMirror(taps)
    return vec4(got.rgb,got.a.mul(on).mul(mirrored))
  }
  return {lookup,mirror,allocate,sync,on,filtered,get texture(){return node.value},dispose(){for(const image of images)image.dispose()}}
}

export function volumeIrradiance(renderer,light,fields,{screen=null}={}){
  const backend=renderer.backend,{probes,levels}=light,{size}=fields.clip
  // One texture, so that a material near the sampled-texture limit pays
  // one binding. Twelve volumes, four side by side along x in each of three
  // stacks of levels: red, green, blue and a spare, then what each probe
  // sees on each of its eight sides.
  const packed=new T.Data3DTexture(new Uint16Array(probes*4*probes*probes*levels*3*4),probes*4,probes,probes*levels*3)
  packed.name='Irradiance volume'
  packed.format=T.RGBAFormat;packed.type=T.HalfFloatType
  // r187 adds a sampler binding for every filterable texture, even
  // when a material only uses textureLoad. Keep this binding nearest.
  // Only a shader requesting interpolation binds the small sampler source.
  packed.minFilter=packed.magFilter=T.NearestFilter
  packed.wrapS=packed.wrapT=packed.wrapR=T.ClampToEdgeWrapping
  packed.generateMipmaps=false
  packed.needsUpdate=true
  renderer.initTexture(packed)
  let linearSampler
  function interpolationSampler(){
    if(!linearSampler){
      const source=new T.DataTexture(new Uint8Array(4),1,1)
      source.name='Volume interpolation sampler'
      source.minFilter=source.magFilter=T.LinearFilter
      source.needsUpdate=true
      packed.addEventListener('dispose',()=>source.dispose())
      linearSampler=sampler(source)
    }
    return linearSampler
  }
  // One value a render, not one an object: every material reads the same
  // volume, and a uniform array left in the per-object group reached the
  // first-built programs stale (sealed rooms kept the host's whole
  // ambient until any light change rebuilt them; gpu-51).
  const per=(...a)=>uniform(...a).setGroup(renderGroup)
  const origins=Array.from({length:levels},()=>per(new T.Vector4()))
  const voxels=origins.map(({value:o})=>per(new T.Vector4()).onRenderUpdate((_,{value:v})=>v.set(-o.x/o.w-size/2,-o.y/o.w-size/2,-o.z/o.w-size/2,1/o.w)))
  const place=wgslFn(volumePlaceCode(levels,size,probes))
  const openX=per(new T.Vector3()),openZ=per(new T.Vector3())
  const openA=per(new T.Vector3()),openB=per(new T.Vector3()),facing=per(0),seen=per(0)
  const clearSky=n=>openA.add(openB.mul(n.y)).add(openX.mul(n.x)).add(openZ.mul(n.z)).max(0)
  // The volume at p for a surface facing n: irradiance, and whether any
  // level holds the point.
  const filters={linear:false,load:false,fallback:null},whole=()=>!light.light.facing&&!light.light.seen
  function sample(p,n,screenWeight,useScreen=true,interpolate=false,samplerNode){
    const basis=vec4(.886227,n.y.mul(1.023327),n.z.mul(1.023327),n.x.mul(1.023327))
    const at=place({p,n,...Object.fromEntries(voxels.map((v,l)=>['l'+l,v]))}).toVar(),found=at.w.greaterThanEqual(0).toFloat()
    const linear=interpolate&&whole()
    filters[linear?'linear':'load']=true
    if(interpolate&&!linear)filters.fallback='Probe visibility weights require individual loads'
    const volume={t:texture3D(packed),q:at.xyz,base:at.w.max(0).toInt(),n:int(probes),basis}
    // A material may already have a linear clamp sampler in this stage.
    if(linear)volume.linearSampler=samplerNode??interpolationSampler()
    else Object.assign(volume,{stride:int(probes*levels),facing,seen})
    if(!screen||!useScreen)return {held:(linear?filtered:fetch)(volume),found}
    const lookup=screen.lookup(p,n)
    if(screenWeight)lookup.on=lookup.on.mul(mix(float(1),screenWeight,found))
    const both=(linear?filteredBoth[+!!screen.filtered]:fetchBoth)({...volume,...lookup}).toVar()
    return {held:both.rgb,found:found.max(both.a)}
  }
  // Irradiance arriving at p on a surface facing n. Outside every level:
  // the open sky's hemisphere, or the share of it that `beyond` names.
  function irradiance(p=positionWorld,n=normalWorld,{useScreen=true,interpolate=false,samplerNode,beyond=null}={}){
    const {held,found}=sample(p,n,null,useScreen,interpolate,samplerNode)
    return mix(beyond?clearSky(n).mul(beyond):clearSky(n),held,found)
  }
  // The same, as a share of what a surface facing the same way receives
  // under the open sky. One where nothing occludes, under one inside, over
  // one where bounced sun adds more than the sky lost. For a host whose
  // own ambient terms are right in the open and know nothing of walls:
  // Three's `aoNode` takes this.
  function share(p=positionWorld,n=normalWorld,{most=2}={}){
    const {held,found}=sample(p,n),weights=vec3(.2126,.7152,.0722)
    const clear=clearSky(n).dot(weights).max(1e-4)
    return mix(float(1),held.dot(weights).div(clear).clamp(0,most),found)
  }
  // For a host that already has an ambient of its own (a hemisphere light,
  // an environment map) and adds this volume as a light (`volumeLight`
  // below): what to multiply that ambient by and what to add to it so
  // that the sum is the volume's irradiance where the sky is hidden and
  // the host's own, plus the volume's bounce, where it is open. Occlusion
  // multiplies after the sum in Three, hence the division.
  //   host * share + (held - model * share),  model = the clear sky as the volume sees it
  function ambient(p=positionWorld,n=normalWorld,{least=.05,screenWeight,interpolate=false,useScreen=true,samplerNode,beyond=null}={}){
    const {held,found}=sample(p,n,screenWeight,useScreen,interpolate,samplerNode),weights=vec3(.2126,.7152,.0722)
    const clear=clearSky(n).max(1e-4)
    const share=mix(beyond??float(1),held.dot(weights).div(clear.dot(weights)).clamp(least,1),found).toVar()
    return {share,extra:mix(vec3(0),held.div(share).sub(clear),found)}
  }
  // After light.render in the same encoder. mask: the levels to copy
  // (light.changed); all of them when left out.
  const copied=new Uint32Array(levels)   // light.boxes as last copied
  function sync(encoder,mask=2**levels-1){
    fields.clip.origin.forEach((o,l)=>origins[l].value.set(...o))
    const clear=light.light.clear??skyIrradiance(light.light)
    openX.value.set(...clear.x);openZ.value.set(...clear.z)
    openA.value.set(...clear.a);openB.value.set(...clear.b)
    facing.value=light.light.facing?1:0
    // Only once every level has its boxes: until then the plain read.
    seen.value=light.light.seen&&light.boxed===2**levels-1?1:0
    const texture=backend.get(packed).texture
    for(let l=0;l<levels;l++){
      if(mask>>l&1)light.irradiance().forEach((from,i)=>encoder.copyTextureToTexture({texture:from,origin:[0,0,l*probes]},{texture,origin:[i*probes,0,l*probes]},[probes,probes,probes]))
      if(light.light.seen&&copied[l]!==light.boxes[l]){
        copied[l]=light.boxes[l]
        for(let i=0;i<2;i++)encoder.copyTextureToTexture({texture:light.free(),origin:[0,0,(i*levels+l)*probes]},{texture,origin:[0,0,((1+i)*levels+l)*probes]},[probes*4,probes,probes])
      }
    }
  }
  // The linear sampler of a material that asks for this light to be filtered, or null.
  const samplerOf=m=>m.userData?.irradianceFilter==='linear'&&whole()?m.irradianceSamplerNode??interpolationSampler():null
  return {irradiance,share,ambient,sync,samplerOf,texture:packed,origins,filters,bytes:probes**3*levels*8*12}
}

// The volume as a light of a Three scene: every lit node material in it
// takes `ambient()` above with no change to the material.
export class VolumeLight extends T.Light{
  constructor(volume,{useScreen=true}={}){
    super()
    this.useScreen=useScreen
    this.volume=volume
    this.isVolumeLight=true
    this.type='VolumeLight'
  }
}
class VolumeLightNode extends T.AnalyticLightNode{
  setup(builder){
    // Three runs BasicLightingModel to combine baked light and the
    // authored AO map even on an unlit material. Do not darken that sum
    // with the share of the sky visible to a diffuse receiver.
    if(builder.material.isMeshBasicMaterial)return
    builder.context.irradianceVolume=this.light.volume
    // A material that lights many kinds of surfaces brings a node for this.
    const screenWeight=builder.material.screenWeightNode??(builder.material.userData?.irradianceScreenWeight==null?null:
      materialReference('userData.irradianceScreenWeight','float').clamp())
    const interpolate=builder.material.userData?.irradianceFilter==='linear'
    const samplerNode=builder.material.irradianceSamplerNode
    // How much of the sky a place sees, by what its material knows of it. It
    // counts where no probe does: far away, where the volume has ended.
    const beyond=builder.material.skyBeyond??null
    const {share,extra}=this.light.volume.ambient(positionWorld,normalWorld,{screenWeight,interpolate,samplerNode,useScreen:this.light.useScreen,beyond})
    builder.context.ambientOcclusion.mulAssign(share)
    builder.context.irradiance.addAssign(extra)
  }
}
VolumeLight.registerNode(VolumeLightNode)
export function volumeLight(renderer,volume,options){
  return new VolumeLight(volume,options)
}
