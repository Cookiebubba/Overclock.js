import * as T from "../../node_modules/three/build/three.webgpu.js"
import {wgsl,wgslFn,texture,sampler,int} from "../../node_modules/three/build/three.tsl.js"

// The ground up close: a set of tiling materials (rock, scree, grass,
// snow..., cooked by tools/engine/cook-ground.js into two array
// textures) laid out by the landscape's control pages
// (tools/engine/cook-control.js), which name the two materials with the
// most weight at every texel and how they share it.
//
//   const set=await loadGround(renderer,'/ground/ground.json')
//   const land=await landscape(renderer,url,{ground:set,detail:{range:300}})
//
// One set serves any number of landscapes; a landscape names its
// materials (manifest.control.materials) and finds them in the set by
// name.
export async function loadGround(renderer,url,{anisotropy=8}={}){
  if(!renderer.backend.device?.features.has('texture-compression-bc'))return null
  const base=new URL(url,globalThis.location?.href),get=async(u,as)=>{const r=await fetch(u);if(!r.ok)throw Error('Failed to load '+u+' ('+r.status+')');return r[as]()}
  const manifest=await get(base,'json'),{size,materials}=manifest
  const array=async(t,srgb)=>{
    const bytes=new Uint8Array(await get(new URL(t.file,base),'arrayBuffer'))
    const mipmaps=t.levels.map(([offset,length],k)=>({data:bytes.subarray(offset,offset+length),width:Math.max(4,size>>k),height:Math.max(4,size>>k)}))
    const a=new T.CompressedArrayTexture(mipmaps,size,size,materials.length,T.RGBA_BPTC_Format,T.UnsignedByteType)
    a.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace
    a.wrapS=a.wrapT=T.RepeatWrapping
    a.minFilter=T.LinearMipmapLinearFilter;a.magFilter=T.LinearFilter
    a.anisotropy=anisotropy
    a.needsUpdate=true
    return a
  }
  const [colour,detail]=await Promise.all([array(manifest.textures.colour,true),array(manifest.textures.detail,false)])
  return {materials,size,colour,detail,bytes:colour.mipmaps.reduce((n,m)=>n+m.data.length,0)*2,dispose(){colour.dispose();detail.dispose()}}
}

const helpers=wgsl(`
struct LsSurface { colour: vec4<f32>, bend: vec3<f32>, ra: vec2<f32> }

// One projection of one material, added with weight w. ax, ay: where the picture's right and up point in the world.
fn lsLayer(ct: texture_2d_array<f32>, cs: sampler, dt: texture_2d_array<f32>, ds: sampler, layer: i32, uv: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>, ax: vec3<f32>, ay: vec3<f32>, w: f32, s: ptr<function, LsSurface>) {
  let c = textureSampleGrad(ct, cs, uv, layer, dx, dy);
  let d = textureSampleGrad(dt, ds, uv, layer, dx, dy);
  let n = d.xy * 2.0 - 1.0;
  (*s).colour += c * w;
  (*s).bend += (ax * n.x + ay * n.y) * w;
  (*s).ra += d.zw * w;
}

// A material at a point: from above, and for a cliff material on steep ground from the two sides.
fn lsSurfaceAt(ct: texture_2d_array<f32>, cs: sampler, dt: texture_2d_array<f32>, ds: sampler, k: f32, w: f32, flg: vec4<f32>, p: vec3<f32>, n: vec3<f32>, px: vec3<f32>, py: vec3<f32>, s: ptr<function, LsSurface>) {
  let layer = i32(flg.x + 0.5);
  let side = flg.y * smoothstep(0.78, 0.6, n.y);
  if (side < 1.0) {
    lsLayer(ct, cs, dt, ds, layer, p.xz * k, px.xz * k, py.xz * k, vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, -1.0), (1.0 - side) * w, s);
  }
  if (side > 0.0) {
    let a = n.xz * n.xz;
    let t = a.x * a.x / (a.x * a.x + a.y * a.y + 1e-6);
    if (t > 0.02) {
      lsLayer(ct, cs, dt, ds, layer, vec2<f32>(p.z, -p.y) * k, vec2<f32>(px.z, -px.y) * k, vec2<f32>(py.z, -py.y) * k, vec3<f32>(0.0, 0.0, 1.0), vec3<f32>(0.0, 1.0, 0.0), side * t * w, s);
    }
    if (t < 0.98) {
      lsLayer(ct, cs, dt, ds, layer, vec2<f32>(p.x, -p.y) * k, vec2<f32>(px.x, -px.y) * k, vec2<f32>(py.x, -py.y) * k, vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), side * (1.0 - t) * w, s);
    }
  }
}

// Far from the eye a material is drawn larger (far.y times), so its repeats do not line up into a pattern; far.x is how far that has gone.
fn lsSurface(ct: texture_2d_array<f32>, cs: sampler, dt: texture_2d_array<f32>, ds: sampler, prm: vec4<f32>, flg: vec4<f32>, p: vec3<f32>, n: vec3<f32>, px: vec3<f32>, py: vec3<f32>, far: vec2<f32>) -> LsSurface {
  var s: LsSurface;
  if (far.x < 1.0) { lsSurfaceAt(ct, cs, dt, ds, prm.w, 1.0 - far.x, flg, p, n, px, py, &s); }
  if (far.x > 0.0) { lsSurfaceAt(ct, cs, dt, ds, prm.w / far.y, far.x, flg, p, n, px, py, &s); }
  return s;
}

// The two materials with the most weight at a point between four control texels: (first, second, the second's share,
// the share of the far colour that is the landscape's own picture and not the materials' mean colours).
fn lsPick(control: texture_2d<f32>, at: vec2<f32>) -> vec4<f32> {
  let q = at - 0.5;
  let i = vec2<i32>(floor(q));
  let f = q - floor(q);
  var ids: array<f32, 8>;
  var ws: array<f32, 8>;
  var own = 0.0;
  for (var k = 0; k < 4; k++) {
    let t = textureLoad(control, i + vec2<i32>(k & 1, k >> 1), 0);
    let w = select(1.0 - f.x, f.x, (k & 1) == 1) * select(1.0 - f.y, f.y, k > 1);
    own += w * t.w;
    ids[2 * k] = floor(t.x * 255.0 + 0.5);
    ws[2 * k] = w * (1.0 - t.z);
    ids[2 * k + 1] = floor(t.y * 255.0 + 0.5);
    ws[2 * k + 1] = w * t.z;
  }
  var a = 0.0; var b = 0.0; var wa = 0.0; var wb = 0.0;
  for (var k = 0; k < 8; k++) {
    var w = ws[k];
    if (w <= 0.0) { continue; }
    for (var j = k + 1; j < 8; j++) {
      if (ids[j] == ids[k]) { w += ws[j]; ws[j] = 0.0; }
    }
    if (w > wa) { b = a; wb = wa; a = ids[k]; wa = w; } else if (w > wb) { b = ids[k]; wb = w; }
  }
  return vec4<f32>(a, b, wb / max(wa + wb, 1e-6), own);
}
`)

// Columns: colour, world normal, (roughness, occlusion, 0). opts: fade (0: only the far colour, 1: all of the material), tint, blend depth, normal strength. wide: see lsSurface; its z is 1 for a landscape with generated ground.
const ground=wgslFn(`
fn lsGround(ct: texture_2d_array<f32>, cs: sampler, dt: texture_2d_array<f32>, ds: sampler, control: texture_2d<f32>, params: texture_2d<f32>, at: vec2<f32>, p: vec3<f32>, n: vec3<f32>, picture: vec3<f32>, opts: vec4<f32>, wide: vec3<f32>) -> mat3x3<f32> {
  let px = dpdx(p);
  let py = dpdy(p);
  if (opts.x <= 0.0 && wide.z == 0.0) { return mat3x3<f32>(picture, n, vec3<f32>(1.0, 1.0, 0.0)); }
  let pick = lsPick(control, at);
  let pa = textureLoad(params, vec2<i32>(i32(pick.x), 0), 0);
  // Ground without a picture of its own (generated ground) is, from afar, the mean colour of its materials.
  var far = picture;
  if (wide.z > 0.0) {
    far = mix(mix(pa.rgb, textureLoad(params, vec2<i32>(i32(pick.y), 0), 0).rgb, pick.z), picture, pick.w);
    if (opts.x <= 0.0) { return mat3x3<f32>(far, n, vec3<f32>(1.0, 1.0, 0.0)); }
  }
  var s = lsSurface(ct, cs, dt, ds, pa, textureLoad(params, vec2<i32>(i32(pick.x), 1), 0), p, n, px, py, wide.xy);
  var mean = pa.rgb;
  if (pick.z > 0.02) {
    let pb = textureLoad(params, vec2<i32>(i32(pick.y), 0), 0);
    let o = lsSurface(ct, cs, dt, ds, pb, textureLoad(params, vec2<i32>(i32(pick.y), 1), 0), p, n, px, py, wide.xy);
    // The higher surface wins: stones stand out of the grass before the grass is gone.
    let ha = s.colour.a + 1.0 - pick.z;
    let hb = o.colour.a + pick.z;
    let top = max(ha, hb) - opts.z;
    let ba = max(ha - top, 0.0);
    let bb = max(hb - top, 0.0);
    let t = bb / (ba + bb);
    s.colour = mix(s.colour, o.colour, t);
    s.bend = mix(s.bend, o.bend, t);
    s.ra = mix(s.ra, o.ra, t);
    mean = mix(mean, pb.rgb, t);
  }
  // The far colour keeps its say: the material is tinted by how the place differs from the material's own mean.
  let tint = clamp(far / max(mean, vec3<f32>(0.02)), vec3<f32>(0.3), vec3<f32>(3.0));
  let colour = s.colour.rgb * mix(vec3<f32>(1.0), tint, opts.y);
  let f = opts.x;
  return mat3x3<f32>(mix(far, colour, f), normalize(n + s.bend * (opts.w * f)), vec3<f32>(mix(1.0, s.ra.x, f), mix(1.0, s.ra.y, f), 0.0));
}
`,[helpers])

// Per control index: row 0 the material's mean colour and repeats a metre, row 1 its layer in the set and whether it is a cliff material.
export function groundParams(set,names){
  const data=new Uint16Array(names.length*8),h=T.DataUtils.toHalfFloat
  for(const [k,name] of names.entries()){
    const layer=Math.max(0,set.materials.findIndex(m=>m.name===name)),m=set.materials[layer]
    if(set.materials[layer].name!==name)console.warn('landscape: the ground set has no material "'+name+'"')
    data.set([h(m.mean[0]),h(m.mean[1]),h(m.mean[2]),h(1/m.metres)],k*4)
    data.set([h(layer),h(m.cliff?1:0),0,0],(names.length+k)*4)
  }
  const t=new T.DataTexture(data,names.length,2,T.RGBAFormat,T.HalfFloatType)
  t.minFilter=t.magFilter=T.NearestFilter
  t.needsUpdate=true
  return t
}

// {colour, normal (world), roughness, occlusion} of the ground at a point. at: the point in control atlas texels.
export function groundSurface({set,params,control,at,position,normal,far,opts,wide}){
  const m=ground({ct:texture(set.colour),cs:sampler(set.colour),dt:texture(set.detail),ds:sampler(set.detail),control:texture(control),params:texture(params),at,p:position,n:normal,picture:far,opts,wide}).toVar()
  const c2=m.element(int(2))
  return {colour:m.element(int(0)),normal:m.element(int(1)),roughness:c2.x,occlusion:c2.y}
}
