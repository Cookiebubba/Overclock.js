// The summed froxels of src/scene/gpu-media.js for Three's post chain: a
// Three-owned copy of the 3D texture (as three-light.js copies the
// irradiance volume) and a node that lays the media over a frame's colour
// from its depth.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {texture3D,uniform,screenUV,vec3,vec4,float,mix,log,wgslFn,int,Fn,If} from "../../node_modules/three/build/three.tsl.js"
import {perRender,perRenderArray} from '../render/per-render.js'
import {mediaExtent,MEDIA_SLOTS} from './media-wgsl.js'

// slot: the largest grid in cells, when the media are to shadow surfaces (`shadow`).
// One volume's share of sunlight left at q (cell units) towards d (mediaCastEntry in gpu-media.js): its sun
// trace read, with textureLoad and its own trilinear weights, where the ray
// enters the grid. No sampler: the game's materials have none to spare.
const cast=wgslFn(`fn mediaCast(t: texture_3d<f32>, q: vec3<f32>, d: vec3<f32>, dims: vec4<f32>, shift: i32) -> f32 {
  if (dims.w < 0.5) { return 1.0; }
  let t0 = -q / d;
  let t1 = (dims.xyz - q) / d;
  let lo = min(t0, t1);
  let hi = max(t0, t1);
  let enter = max(max(lo.x, lo.y), max(lo.z, 0.0));
  if (min(hi.x, min(hi.y, hi.z)) <= enter) { return 1.0; }
  let at = clamp(q + d * enter, vec3<f32>(0.5), dims.xyz - 0.5) - 0.5;
  let c = vec3<i32>(floor(at));
  let f = at - floor(at);
  let top = vec3<i32>(dims.xyz) - 1;
  var sum = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3<i32>(k & 1, (k >> 1) & 1, k >> 2);
    let w = mix(1.0 - f, f, vec3<f32>(o));
    sum += w.x * w.y * w.z * textureLoad(t, min(c + o, top) + vec3<i32>(shift, 0, 0), 0).r;
  }
  return sum;
}`)

export function mediaHaze(renderer,{froxels,near,reach,slot=null,moments=false}){
  const backend=renderer.backend,[w,h,d]=froxels
  const extent=mediaExtent(froxels,moments),layers=extent[2]
  const image=new T.Data3DTexture(new Uint16Array(w*h*layers*4),...extent)
  image.name='Media froxels'
  image.format=T.RGBAFormat;image.type=T.HalfFloatType
  image.minFilter=image.magFilter=T.LinearFilter
  image.wrapS=image.wrapT=image.wrapR=T.ClampToEdgeWrapping
  image.generateMipmaps=false
  image.needsUpdate=true
  renderer.initTexture(image)
  const on=uniform(0),unproject=uniform(new T.Matrix4())
  // [r, g, b] the media add towards the eye and the share of the frame
  // left, for the pixel whose depth-buffer value is `depth`.
  const world=uniform(new T.Matrix4())
  function column(depth,coord=screenUV){
    const ndc=vec4(coord.x.mul(2).sub(1),coord.y.mul(-2).add(1),depth,1)
    const view=unproject.mul(ndc).toVar()
    return {...path(view.xyz.div(view.w).length(),coord),view}
  }
  function path(range,coord){
    const distance=range.clamp(near,reach)
    // The summed value at a slice's far side belongs to the texel's far face.
    const boundary=log(distance.div(near)).div(Math.log(reach/near)).mul(d).clamp(0,d).toVar()
    const z=boundary.sub(.5).max(.5).div(layers)
    const got=texture3D(image,vec3(coord,z)).level(0)
    const blend=boundary.min(1).mul(on)
    const sample=vec4(got.rgb.mul(blend),mix(float(1),got.a,blend))
    return {sample,boundary,distance}
  }
  const at=depth=>column(depth).sample
  const atRange=(distance,coord=screenUV)=>path(distance,coord).sample
  // Interpolate the premultiplied distance over the same two slices
  // and the same four rays as the accumulated light. One more 3D
  // sampler here would cost a binding on every subsequent pass.
  function moment(index,coord){
    const slice=index.div(4).floor().add(d+.5).div(layers)
    return texture3D(image,vec3(coord,slice)).level(0).element(int(index.mod(4)))
  }
  // The share of sunlight left at a world point after the media between it
  // and the sun: the sun's trace through each volume (gpu-media.js), read
  // where the ray from the point towards the sun enters the volume. For a
  // light's colour node. Lamps are not shadowed.
  const atlas=slot?[slot[0]*MEDIA_SLOTS,slot[1],slot[2]]:null
  let traced=null,seen=-1
  if(atlas){
    traced=new T.Data3DTexture(new Uint8Array(atlas[0]*atlas[1]*atlas[2]*4).fill(255),...atlas)
    traced.name='Media sun trace'
    traced.format=T.RGBAFormat;traced.type=T.UnsignedByteType
    traced.minFilter=traced.magFilter=T.NearestFilter
    traced.generateMipmaps=false
    traced.needsUpdate=true
    renderer.initTexture(traced)
  }
  // Read inside the sun's colour, so by every lit material: one value a render (render/per-render.js).
  const places=perRenderArray(Array.from({length:MEDIA_SLOTS*2},()=>new T.Vector4())),towards=perRender(new T.Vector3(0,1,0)),casting=perRender(0)
  function shadow(p){
    if(!atlas)return float(1)
    // Never parallel to a face, so the slab test needs no special case.
    const d=towards,t=texture3D(traced)
    let left=float(1)
    for(let i=0;i<MEDIA_SLOTS;i++){
      const place=places.element(i*2)
      left=left.mul(cast({t,q:p.sub(place.xyz).div(place.w),d,dims:places.element(i*2+1),shift:int(i*slot[0])}))
    }
    return mix(float(1),left,casting)
  }
  function over(colour,depth,coord=screenUV){
    if(!api.foreground){
      const m=column(depth,coord).sample.toVar()
      return colour.mul(m.a).add(m.rgb)
    }
    if(!moments)throw Error('Foreground air needs media depth moments')
    return Fn(()=>{
      // The surface may gather scene depth. Let Three register that
      // sampler before the separate depth read below.
      const surface=colour.toVar()
      const {sample,view,boundary,distance}=column(depth,coord)
      const m=sample.toVar(),out=surface.mul(m.a).add(m.rgb).toVar()
      If(m.a.lessThan(.999),()=>{
        const z=boundary.sub(1).max(0).toVar()
        const weight=m.a.oneMinus().toVar()
        const sum=mix(moment(z.floor(),coord),moment(z.ceil(),coord),z.fract()).mul(boundary.min(1))
        const range=sum.div(weight).clamp(near,distance).toVar()
        const ray=world.mul(vec4(view.xyz.div(view.w).normalize(),0)).xyz
        const eye=world.mul(vec4(0,0,0,1)).xyz
        const air=api.foreground(eye.add(ray.mul(range)).toVar(),eye)
        // The background already contains the whole air path. Restore
        // only the foreground radiance blocked by the local medium,
        // and attenuate the medium's own light along that same path.
        out.addAssign(air.colour.mul(weight).sub(m.rgb).mul(air.opacity))
      })
      return out
    })()
  }
  // Copies the froxels in (same encoder, after media.render); drawn false: the frame is left as it is.
  function sync(encoder,media,camera,drawn=true){
    if(!drawn){on.value=0;casting.value=0;return}
    if(atlas){
      if(media.traces!==seen){
        encoder.copyTextureToTexture({texture:media.through},{texture:backend.get(traced).texture},atlas)
        seen=media.traces
        media.records().forEach((r,i)=>{
          places.array[i*2].set(...(r?r.slice(0,4):[0,0,0,1]));places.array[i*2+1].set(...(r?[r[4],r[5],r[6],1]:[1,1,1,0]))
        })
      }
      casting.value=1
    }
    if(extent.some((n,i)=>n!==media.extent[i]))throw Error('Mismatched media dimensions')
    encoder.copyTextureToTexture({texture:media.summed},{texture:backend.get(image).texture},extent)
    if(moments)world.value.copy(camera.matrixWorld)
    unproject.value.copy(camera.projectionMatrixInverse)
    on.value=1
  }
  // The direction to the sun, kept off the grid's axes for the slab test.
  const aim=v=>{towards.value.set(...[v.x,v.y,v.z].map(c=>Math.abs(c)<1e-4?1e-4:c))}
  const api={at,atRange,over,shadow,sync,on,aim,casting,places,foreground:null,get texture(){return image},bytes:w*h*layers*8,
    dispose(){image.dispose();traced?.dispose()}}
  return api
}
