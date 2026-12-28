// How far away is the farthest thing the eye meets in this rectangle? A
// picture of depth, halved again and again, where each texel keeps the
// farthest of the four below it. Whatever is nowhere nearer to the eye than
// that cannot be seen in the rectangle, and need not be drawn.
// Depth runs from 0 at the eye to 1, as a perspective camera of Three gives
// it. All levels lie in one storage buffer, so one dispatch makes them all.

export const PYRAMID_LEVELS=6
// Pixels a side that one workgroup takes to its last level.
const TILE=2**PYRAMID_LEVELS

// Where each level lies in the buffer: [first value, width, height].
export function pyramidLayout(width,height){
  const levels=[]
  let size=0
  for(let k=1;k<=PYRAMID_LEVELS;k++){
    const w=Math.ceil(width/2**k),h=Math.ceil(height/2**k)
    levels.push([size,w,h])
    size+=w*h
  }
  return {levels,size}
}

// The size of the picture and the finest level whose texels fit into the
// thirteen and twelve bits a question has for them, then the levels.
export const PYRAMID_WORDS=4*(PYRAMID_LEVELS+1)
export function pyramidSettings(width,height,out=new Uint32Array(PYRAMID_WORDS)){
  const least=Math.max(0,Math.ceil(Math.log2(width/8192)),Math.ceil(Math.log2(height/4096)))
  out.set([width,height,least,0])
  pyramidLayout(width,height).levels.forEach((l,k)=>out.set([...l,0],4*(k+1)))
  return out
}

// Whoever asks takes the eye for the point where all rays meet, and depth for
// a function of the distance alone. An oblique near plane breaks the second.
export function plainPerspective({elements:p}){
  return !p[2]&&!p[3]&&!p[6]&&!p[7]&&p[11]===-1&&!p[12]&&!p[13]&&!p[15]
}

const settingsCode=`
struct DepthPyramid { size: vec4u, levels: array<vec4u,${PYRAMID_LEVELS}> }
`

// Some of the picture may have been drawn by a compute shader, which has no
// picture of depth to draw into (landscape/cover-raster.js). `drawn` then has
// two words for every pixel. The second is the depth with all its bits turned
// around, 0 where nothing has been drawn. binding: where a shader has it, null
// for a picture that is all in one place.
const depthCode=binding=>binding===null?`
fn depthAt(at: vec2u) -> f32 { return textureLoad(picture,at,0); }
`:`
@group(0) @binding(${binding}) var<storage,read> drawn: array<vec2u>;
fn depthAt(at: vec2u) -> f32 {
  let bits = drawn[at.y*pyramid.size.x+at.x].y;
  return min(textureLoad(picture,at,0),select(1.0,bitcast<f32>(~bits),bits != 0u));
}
`

// A thread takes eight by eight pixels as far as it can on its own, to one
// value of the third level. Those of a group then meet.
const buildCode=binding=>settingsCode+depthCode(binding)+`
@group(0) @binding(0) var<uniform> pyramid: DepthPyramid;
@group(0) @binding(1) var picture: texture_depth_2d;
@group(0) @binding(2) var<storage,read_write> farthest: array<f32>;
var<workgroup> met: array<f32,64>;

fn keep(level: u32, at: vec2u, value: f32) {
  let l = pyramid.levels[level-1u];
  if (all(at < l.yz)) { farthest[l.x+at.y*l.y+at.x] = value; }
}
fn farther(v: vec4f) -> f32 { return max(max(v.x,v.y),max(v.z,v.w)); }
// Beyond the edge of the picture nothing is far.
fn pixel(at: vec2u) -> f32 {
  return select(0.0,depthAt(min(at,pyramid.size.xy-1u)),all(at < pyramid.size.xy));
}
@compute @workgroup_size(8,8)
fn build(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) id: vec3u) {
  let own = group.xy*8u+id.xy;
  var third = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let a = vec2u(i & 1u,i >> 1u);
    var second = vec4f(0.0);
    for (var j = 0u; j < 4u; j++) {
      let at = own*4u+a*2u+vec2u(j & 1u,j >> 1u);
      let p = at*2u;
      second[j] = farther(vec4f(pixel(p),pixel(p+vec2u(1u,0u)),pixel(p+vec2u(0u,1u)),pixel(p+vec2u(1u,1u))));
      keep(1u,at,second[j]);
    }
    third[i] = farther(second);
    keep(2u,own*2u+a,third[i]);
  }
  let value = farther(third);
  keep(3u,own,value);
  met[id.y*8u+id.x] = value;
  var reach = 1u;
  for (var level = 4u; level <= ${PYRAMID_LEVELS}u; level++) {
    workgroupBarrier();
    // The first of each two by two gathers the other three.
    if (all((id.xy & vec2u(2u*reach-1u)) == vec2u(0u))) {
      let i = id.y*8u+id.x;
      met[i] = farther(vec4f(met[i],met[i+reach],met[i+8u*reach],met[i+9u*reach]));
      keep(level,own >> vec2u(level-3u),met[i]);
    }
    reach *= 2u;
  }
}
`
export const pyramidCode=buildCode(null)

// For a shader that asks. It binds the settings as \`pyramid\`, the picture of
// depth itself as \`picture\` and the buffer as \`farthest\`, where it likes.
// First turn a rectangle into a question, one word that can be kept. Then
// ask, with the depth of the nearest point of what might be hidden.
// binding: as for depthCode.
export const askCode=binding=>settingsCode+depthCode(binding)+`
// A rectangle that is too large for the coarsest level.
const PYRAMID_NONE = 0xffffffffu;
// Pixels from lo to hi, both included and inside the picture. The finest
// level where they lie in four by four texels at the most.
fn pyramidTexels(lo: vec2u, hi: vec2u) -> u32 {
  let span = max(hi.x-lo.x,hi.y-lo.y);
  var level = max(pyramid.size.z,select(0u,firstLeadingBit(span)-1u,span > 3u));
  if (any((hi >> vec2u(level))-(lo >> vec2u(level)) > vec2u(3u))) { level++; }
  if (level > ${PYRAMID_LEVELS}u) { return PYRAMID_NONE; }
  let a = lo >> vec2u(level);
  let n = (hi >> vec2u(level))-a;
  return a.x | (a.y << 13u) | (n.x << 25u) | (n.y << 27u) | (level << 29u);
}
fn farthestAt(level: u32, at: vec2u) -> f32 {
  if (level == 0u) { return depthAt(at); }
  let l = pyramid.levels[level-1u];
  return farthest[l.x+at.y*l.y+at.x];
}
// True if on every pixel of the rectangle something nearer has been drawn.
fn hiddenBehind(texels: u32, depth: f32) -> bool {
  if (texels == PYRAMID_NONE) { return false; }
  let level = texels >> 29u;
  let a = vec2u(texels & 8191u,(texels >> 13u) & 4095u);
  let n = vec2u(texels >> 25u,texels >> 27u) & vec2u(3u);
  for (var y = 0u; y <= n.y; y++) {
    for (var x = 0u; x <= n.x; x++) {
      if (farthestAt(level,a+vec2u(x,y)) >= depth) { return false; }
    }
  }
  return true;
}
`
export const hiddenCode=askCode(null)

// drawn: for a picture that a compute shader has drawn a part of.
const pipelines=[new WeakMap(),new WeakMap()]
export function pyramidPipeline(device,drawn=false){
  const known=pipelines[+drawn]
  let made=known.get(device)
  if(!made){
    const module=device.createShaderModule({label:'Depth pyramid',code:drawn?buildCode(3):pyramidCode})
    made=device.createComputePipelineAsync({label:'Depth pyramid',layout:'auto',compute:{module,entryPoint:'build'}})
    known.set(device,made)
    made.catch(()=>known.delete(device))
  }
  return made
}

// The pyramid of one picture of depth. `resize` as the picture does, `build`
// inside a compute pass once the picture is drawn. It stays valid for as
// long as that picture does.
export function depthPyramid(device,pipeline){
  const U=GPUBufferUsage
  const settings=device.createBuffer({label:'Depth pyramid settings',size:PYRAMID_WORDS*4,usage:U.UNIFORM|U.COPY_DST})
  // What a shader reads that asks before there is a picture.
  const none=device.createTexture({label:'No depth yet',size:[1,1],format:'depth32float',usage:GPUTextureUsage.TEXTURE_BINDING})
  const blank=none.createView()
  let buffer=null,width=0,height=0,group=null,seen=null,also=null
  const pyramid={settings,
    get buffer(){return buffer},get width(){return width},get height(){return height},
    // The picture that the pyramid was made from last.
    get picture(){return seen??blank},get valid(){return !!seen},
    get bytes(){return settings.size+4+(buffer?.size??0)},
    resize(w,h){
      if(buffer&&w===width&&h===height)return
      buffer?.destroy()
      width=w;height=h;group=seen=null
      buffer=device.createBuffer({label:'Depth pyramid',size:pyramidLayout(w,h).size*4,usage:U.STORAGE|U.COPY_SRC})
      device.queue.writeBuffer(settings,0,pyramidSettings(w,h))
    },
    // The picture it was made from is no more.
    forget(){group=seen=also=null},
    // drawn: what a compute shader has drawn of it, if the pipeline is for that.
    build(pass,view,drawn=null){
      if(seen!==view||also!==drawn)group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:settings}},{binding:1,resource:view},{binding:2,resource:{buffer}},
        ...drawn?[{binding:3,resource:{buffer:drawn}}]:[]]})
      seen=view
      also=drawn
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,group)
      pass.dispatchWorkgroups(Math.ceil(width/TILE),Math.ceil(height/TILE))
    },
    dispose(){buffer?.destroy();settings.destroy();none.destroy();buffer=group=seen=also=null}}
  return pyramid
}
