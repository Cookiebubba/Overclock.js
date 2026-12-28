// Several small numbers in one of 32 bits, packed by hand. WGSL has
// pack2x16snorm and pack4x8unorm for this, but on a Mac (M4, macOS 26.6, Chrome
// 159) a pixel shader that writes what they return into a picture of whole
// numbers now and then writes 0 or 1 instead. Unpacking is sound there.
// Each is here as WGSL and as a node.
import {Vector2,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {select,uniform,wgslFn} from "../../node_modules/three/build/three.tsl.js"

// A way to face, folded onto a square as an octahedron unfolds.
export const FOLD=`fn layeredFold(n: vec3f) -> u32 {
  let u=n/max(abs(n.x)+abs(n.y)+abs(n.z),1e-30);
  let p=select(u.xy,(vec2f(1)-abs(u.yx))*select(vec2f(-1),vec2f(1),u.xy>=vec2f(0)),u.z<0.0);
  let q=vec2i(round(clamp(p,vec2f(-1),vec2f(1))*32767.0));
  return (u32(q.x) & 0xffffu) | (u32(q.y) << 16u);
}`
export const UNFOLD=`fn layeredUnfold(w: u32) -> vec3f {
  let p=unpack2x16snorm(w);
  let z=1.0-abs(p.x)-abs(p.y);
  return normalize(vec3f(select(p,(vec2f(1)-abs(p.yx))*select(vec2f(-1),vec2f(1),p>=vec2f(0)),z<0.0),z));
}`
// Four numbers from 0 to 1.
export const BYTES=`fn layeredBytes(v: vec4f) -> u32 {
  let b=vec4u(clamp(v,vec4f(0),vec4f(1))*255.0+.5);
  return b.x | (b.y << 8u) | (b.z << 16u) | (b.w << 24u);
}`
// Two ways across one, always the same two (after Duff and others, 2017).
export const ACROSS=`fn layeredAcross(n: vec3f, second: bool) -> vec3f {
  let s=select(-1.0,1.0,n.z>=0.0);
  let a=-1.0/(s+n.z);
  let b=n.x*n.y*a;
  return select(vec3f(1.0+s*n.x*n.x*a,s*b,-s*n.x),vec3f(b,s+n.y*n.y*a,-n.y),second);
}`
// A distance, and in its last nine bits two numbers from 0 to 1, the second of
// them rounded up. That moves it by less than a sixteen thousandth of itself: a
// tenth of a pixel.
export const BESIDE=`fn layeredBeside(v: f32, small: f32, more: f32) -> f32 {
  return bitcast<f32>((bitcast<u32>(v) & ~511u) | u32(round(sqrt(clamp(small,0.0,1.0))*31.0)) | (u32(ceil(sqrt(clamp(more,0.0,1.0))*15.0)) << 5u));
}`
export const SMALL=`fn layeredSmall(v: f32) -> f32 {
  let n=f32(bitcast<u32>(v) & 31u)/31.0;
  return n*n;
}`
export const MORE=`fn layeredMore(v: f32) -> f32 {
  let n=f32((bitcast<u32>(v) >> 5u) & 15u)/15.0;
  return n*n;
}`
export const beside=wgslFn(BESIDE),fold=wgslFn(FOLD),unfold=wgslFn(UNFOLD),bytes=wgslFn(BYTES),across=wgslFn(ACROSS)

// One of two values that are at hand already, never around a picture whose
// reading should be left out. three.js writes its select() as an if with two
// assignments, which makes long shaders much longer, and only on request as the
// one of WGSL. Of that it forgets the value where it is used a second time
// (r187), so here it is kept at once.
export const pick=(when,a,b)=>select(when,a,b).uniformFlow().toVar()

// What goes only by a number that a game sets, and is the same at every pixel, is
// worked out here, once for each picture: to divide takes a pixel ten times as long
// as to multiply. us: that number, or two or three in one (a uniform), or a list of
// such, what: a name for what comes of it, f: how, from their values: a number or a
// list of them.
const kept=new WeakMap()
export function worked(us,what,f){
  const [u]=us=[us].flat(),all=kept.get(u)??kept.set(u,new Map()).get(u);let it=all.get(what)
  if(!it){
    let was=null,now=f(...us.map(u=>u.value))
    const list=Array.isArray(now),held=list?now.length===2?new Vector2():new Vector3():0,same=(v,i)=>typeof v==='number'?v===was[i]:v.equals(was[i])
    it=uniform(held)
    // Rounded as it lies there, or three would take it for new each time.
    Object.defineProperty(it,'value',{set(){},get(){
      if(!was||!us.every((u,i)=>same(u.value,i))){
        const values=us.map(u=>u.value);was=values.map(v=>typeof v==='number'?v:v.clone());now=f(...values);now=list?held.set(...now.map(Math.fround)):Math.fround(now)
      }
      return now
    }})
    all.set(what,it)
  }
  return it
}
const one=v=>1/(Math.abs(v)<1e-9?1e-9:v)
export const over=u=>worked(u,'over',v=>typeof v==='number'?one(v):v.toArray().map(one))
