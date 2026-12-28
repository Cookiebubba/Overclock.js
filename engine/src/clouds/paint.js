import {cloudsWgsl} from './view.js'

// The whole sky as one large picture, for a sky that stands still and for
// one that goes to a file. The same rays that a camera sends out, several
// for each pixel, block by block, so that the work can be spread as thin as
// anybody likes.
//
// Across, the picture goes once round. Its rows are even in elevation, from
// "low" up to the zenith, the first one at the bottom. The colours share an
// exponent and take four bytes a pixel. Two more pictures have half the size.
// One holds how much of what is behind the clouds shows, for the sun and the
// stars. The other says how much the clouds alone hide and how far away they
// are, so that they can be laid over land that lies behind them.
//
// Two small ones are for an eye that has moved on. One
// has the sky as it would look without the nearest cloud in each direction.
// The other has the distance of that cloud, smooth and up to a little beyond
// its rim, and then that of what stands behind it. See still-look.js.
export const BLOCK=[256,64],STEP=512
const SLOTS=64,HALF=Math.PI/2
// A night is darker than the format reaches. "level" is how bright clouds are
// against those of a clear day.
export const gainOf=level=>Math.max(1,Math.min(4096,1/Math.max(1e-6,level)))

// Three numbers with one exponent, as in the texture format rgb9e5ufloat.
// "noise" decides between two steps, so that no bands show.
export const sharedWgsl=/* wgsl */`
fn share_exponent(rgb: vec3f, noise: f32) -> u32 {
  let v = clamp(rgb,vec3f(0.0),vec3f(65000.0));
  let e = max(-15,frexp(max(v.r,max(v.g,max(v.b,1e-9)))).exp);
  let m = min(vec3u(floor(ldexp(v,vec3i(9-e))+noise)),vec3u(511u));
  return m.r|(m.g<<9u)|(m.b<<18u)|(u32(e+15)<<27u);
}
`
// Of the clouds in a direction: how much they hide (z), and times that the
// mean logarithm of their distance, 13 steps of twice as far from NEAR on,
// and how far that is spread, up to WIDE such steps. What lies "away" metres
// off then stands behind so much of them. Cloud and rain hide more and more
// on the way through, so what is in them is hidden in part. How much more is
// a curve with those two numbers that fits a wall of cloud as well as rain
// that is alike from the eye on (Weibull's). For rain under a deck it is
// some two hundredths off in the mean, and near the eye, where dark trees
// show every bit, about as good as true.
export const NEAR=16,TWICE=13,WIDE=2.5
// Farther off than this a cloud hardly moves before the ones behind it.
const AFAR=9000
const wayWgsl=/* wgsl */`
fn pack_way(w: vec4f) -> u32 {
  let logs = w.zw/max(w.x,1e-6);
  let wide = sqrt(max(0.0,logs.y-logs.x*logs.x));
  let v = w.x*vec3f(clamp((logs.x-${Math.log2(NEAR)}.0)/${TWICE}.0,0.0,1.0),min(1.0,wide/${WIDE}),1.0);
  let n = vec3u(round(clamp(v,vec3f(0.0),vec3f(1.0))*1023.0));
  return n.x|(n.y<<10u)|(n.z<<20u)|(3u<<30u);
}
`
export const behindWgsl=/* wgsl */`
fn cloudsBefore(way: vec4f, away: f32) -> f32 {
  if (way.z<0.004) { return 0.0; }
  let on = log2(max(away,1.0)/${NEAR}.0)-way.x/way.z*${TWICE}.0;
  return way.z*(1.0-exp(-exp(min(on/max(way.y/way.z*${(WIDE*Math.sqrt(6)/Math.PI).toFixed(4)},0.013)-0.5772,4.0))));
}
`
const blockWgsl=/* wgsl */`
${cloudsWgsl}
struct Block {
  corner: vec2u, // its first pixel in the picture
  size: vec2u,  // the whole picture
  row: u32,     // its first row in the buffers
  rays: u32,    // for each pixel
  low: f32,     // elevation of the lowest row
  gain: f32,    // makes a night bright enough for the format
  pace: vec4f,  // of a ray, see march
  shafts: u32,  // steps through the air, for the light between clouds
  moves: u32,   // whether the eye may move on
  ground: u32,  // the lowest row that looks past level ground
}
@group(2) @binding(0) var<uniform> block: Block;
fn scattered(q: vec2u) -> vec2f {
  let own = fract(52.9829189*fract(dot(vec2f(q%vec2u(4096u)),vec2f(0.06711056,0.00583715))));
  return vec2f(own,fract(own*57.31+0.618034*f32((q.x&3u)+4u*(q.y&3u))));
}
fn picture_way(q: vec2f) -> vec3f {
  let at = q/vec2f(block.size);
  let turn = (at.x-0.5)*6.2831853;
  let up = mix(block.low,${HALF},at.y);
  return vec3f(cos(turn)*cos(up),sin(up),sin(turn)*cos(up));
}
// How much hides somewhere, and how much it counts beside others when only
// the nearest one is to say how far away things are there.
fn nearest_first(hides: f32, near: f32) -> f32 { return hides*hides*near*near*near; }
// The first of eight by eight pixels from such a row on up. What hangs before
// level ground ends there and does not say how far away the rest is.
fn first_above(row: u32) -> u32 {
  return select(0u,(block.ground-row)*8u,block.ground>row&&block.ground<row+8u);
}
`
const shader=/* wgsl */`
${blockWgsl}
${sharedWgsl}
${wayWgsl}
@group(2) @binding(1) var<storage,read_write> words: array<u32>;
@group(2) @binding(2) var<storage,read_write> gaps: array<u32>;
@group(2) @binding(3) var<storage,read_write> distances: array<u32>;
@group(2) @binding(4) var<storage,read_write> near_ways: array<vec2u>;
@group(2) @binding(5) var<storage,read_write> behind: array<vec2u>;
var<workgroup> open: array<vec4f,64>;
var<workgroup> own_ways: array<vec4f,64>;
@compute @workgroup_size(8,8)
fn paint_sky(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) index: u32) {
  let q = block.corner+id.xy;
  let noise = scattered(q);
  var sum = vec4f(0.0);
  var way = vec4f(0.0);
  for (var i = 0u; i < block.rays; i++) {
    let k = f32(i);
    let dir = picture_way(vec2f(q)+fract(noise+vec2f(0.7548777,0.5698403)*k));
    let hit = seen(sky.eye.xyz,dir,1e9,fract(noise.x+0.6180340*k),6.2831853/f32(block.size.x),block.pace,i32(block.shafts));
    sum += vec4f(max(clear_sky(dir)*hit.left+hit.rgb,vec3f(0.0)),hit.left);
    way += hit.way;
  }
  sum /= f32(block.rays);
  let wide = block.size.x;
  let rows = block.row+id.y;
  words[rows*wide+q.x] = share_exponent(sum.rgb*block.gain,noise.y);
  open[index] = sum;
  own_ways[index] = way/f32(block.rays);
  workgroupBarrier();
  // Four places of the smaller picture make one word.
  if (index<4u) {
    var four = vec4f(0.0);
    for (var k = 0u; k < 4u; k++) {
      let a = index*16u+k*2u;
      four[k] = (open[a].a+open[a+1u].a+open[a+8u].a+open[a+9u].a)*0.25;
    }
    gaps[(rows/8u*4u+index)*(wide/8u)+q.x/8u] = pack4x8unorm(four);
  }
  if (index<16u) {
    let to = vec2u(index&3u,index>>2u);
    let a = to.y*16u+to.x*2u;
    let four = (own_ways[a]+own_ways[a+1u]+own_ways[a+8u]+own_ways[a+9u])*0.25;
    distances[(rows/8u*4u+to.y)*(wide/2u)+q.x/8u*4u+to.x] = pack_way(four);
  }
  if (block.moves==0u) { return; }
  // The sky itself, for all places where nothing near hides the rest.
  if (index<4u) {
    let to = vec2u(index&1u,index>>1u);
    var all = vec4f(0.0);
    for (var k = 0u; k < 16u; k++) { all += open[to.y*32u+to.x*4u+(k>>2u)*8u+(k&3u)]*0.0625; }
    all = vec4f(all.rgb*block.gain,all.a);
    behind[(rows/8u*2u+to.y)*(wide/4u)+q.x/8u*2u+to.x] = vec2u(pack2x16float(all.rg),pack2x16float(all.ba));
  }
  // How much hides here, and that by its distance in kilometres, first with
  // the nearest cloud saying how far that is, then all of them.
  if (index==0u) {
    var near = vec2f(0.0);
    var all = vec2f(0.0);
    let from_ = first_above(q.y);
    for (var k = from_; k < 64u; k++) {
      let w = own_ways[k];
      let by = 1000.0*w.x/max(w.y,1.0);
      near += vec2f(by,1.0)*nearest_first(w.x,by);
      all += vec2f(w.x,w.x*by)/f32(64u-from_);
    }
    near_ways[rows/8u*(wide/8u)+q.x/8u] = vec2u(pack2x16float(vec2f(all.x,all.x*near.x/max(near.y,1e-12))),pack2x16float(all));
  }
}
`
// Then the same for what stands behind the nearest clouds, in places of eight
// by eight pixels, with one ray for each of those.
const behindShader=/* wgsl */`
${blockWgsl}
@group(2) @binding(1) var near_ways: texture_2d<f32>;
@group(2) @binding(2) var smooth_ways: texture_storage_2d<rgba16float,write>;
@group(2) @binding(3) var behind: texture_storage_2d<rgba16float,write>;
var<workgroup> nearest: vec4f;
var<workgroup> seen_all: array<vec4f,64>;
var<workgroup> seen_ways: array<vec2f,64>;
// Where a ray comes out of the cloud that it met about so far away.
fn past_cloud(eye: vec3f, dir: vec3f, met: f32) -> f32 {
  let margin = shell();
  var t = met*1.08;
  for (var i = 0; i < 60; i++) {
    let p = along(eye,dir,t);
    let b = body(p);
    if (free_air(p,b,margin)>0.0) { break; }
    t += max(b.x*0.9,max(40.0,t*0.02));
  }
  return t;
}
@compute @workgroup_size(8,8)
fn paint_behind(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) id: vec3u, @builtin(local_invocation_index) index: u32) {
  let at = block.corner/8u+group.xy;
  // The nearest cloud counts for all places around it as well, so that all
  // of its rim moves along with it. Places are narrower the higher they are.
  if (index==0u) {
    let size = vec2i(textureDimensions(near_ways));
    let least = i32(block.ground/8u);
    let up = mix(block.low,${HALF},(f32(at.y)+0.5)/f32(size.y));
    let reach = i32(clamp(ceil(0.9/max(cos(up),0.01)),1.0,6.0));
    var near = vec2f(0.0);
    var most = 0.0;
    for (var y = -1; y <= 1; y++) { for (var x = -reach; x <= reach; x++) {
      let w = textureLoad(near_ways,vec2i((i32(at.x)+x+size.x)%size.x,clamp(i32(at.y)+y,least,size.y-1)),0).rg;
      let by = w.y/max(w.x,1e-6);
      near += vec2f(by,1.0)*nearest_first(w.x,by);
      most = max(most,w.x);
    } }
    nearest = vec4f(most,most*near.x/max(near.y,1e-12),textureLoad(near_ways,vec2i(i32(at.x),max(i32(at.y),least)),0).ba);
  }
  let front = workgroupUniformLoad(&nearest);
  if (front.x>0.02&&front.y*${AFAR/1000}.0>front.x) {
    let q = at*8u+id.xy;
    let noise = scattered(q);
    let dir = picture_way(vec2f(q)+noise);
    let past = past_cloud(sky.eye.xyz,dir,1000.0*front.x/front.y);
    let hit = seen(sky.eye.xyz,dir,1e9,noise.x,25.132741/f32(block.size.x),vec4f(block.pace.xyz,past),i32(block.shafts));
    seen_all[index] = vec4f(max(clear_sky(dir)*hit.left+hit.rgb,vec3f(0.0)),hit.left);
    seen_ways[index] = hit.way.xy;
    workgroupBarrier();
    if (index<4u) {
      let to = vec2u(index&1u,index>>1u);
      var all = vec4f(0.0);
      for (var k = 0u; k < 16u; k++) { all += seen_all[to.y*32u+to.x*4u+(k>>2u)*8u+(k&3u)]*0.0625; }
      textureStore(behind,at*2u+to,vec4f(all.rgb*block.gain,all.a));
    }
    if (index==0u) {
      var all = vec2f(0.0);
      let from_ = first_above(q.y);
      for (var k = from_; k < 64u; k++) { all += vec2f(seen_ways[k].x,1000.0*seen_ways[k].x*seen_ways[k].x/max(seen_ways[k].y,1.0))/f32(64u-from_); }
      textureStore(smooth_ways,at,vec4f(front.xy,all));
    }
  } else if (index==0u) { textureStore(smooth_ways,at,front); }
}
`

export function skyPainter(device,{space,air}){
  const C=GPUShaderStage.COMPUTE,V=GPUTextureUsage,U=GPUBufferUsage
  const own=device.createBindGroupLayout({label:'Sky picture',entries:[{binding:0,visibility:C,buffer:{hasDynamicOffset:true}},
    ...[1,2,3,4,5].map(binding=>({binding,visibility:C,buffer:{type:'storage'}}))]})
  const second=device.createBindGroupLayout({label:'Sky behind clouds',entries:[{binding:0,visibility:C,buffer:{hasDynamicOffset:true}},{binding:1,visibility:C,texture:{}},
    ...[2,3].map(binding=>({binding,visibility:C,storageTexture:{format:'rgba16float'}}))]})
  const pipe=(label,layout,code,entryPoint)=>device.createComputePipelineAsync({label,layout:device.createPipelineLayout({bindGroupLayouts:[space.layout,air.layout,layout]}),
    compute:{module:device.createShaderModule({label,code}),entryPoint}})
  let first,then
  const ready=Promise.all([pipe('Sky picture',own,shader,'paint_sky'),pipe('Sky behind clouds',second,behindShader,'paint_behind')]).then(v=>{[first,then]=v})
  const state=device.createBuffer({label:'Sky picture',size:256*SLOTS,usage:U.UNIFORM|U.COPY_DST})
  const data=new ArrayBuffer(256*SLOTS),f=new Float32Array(data),u=new Uint32Array(data)
  // An empty picture. "first" and "rows" make it a strip of a higher one, and
  // without "moves" it is only right for an eye that stays. "floor" is the
  // lowest place across its height that looks past level ground.
  function canvas({width,height=width/2,low=-HALF,floor=0,first=0,rows=height,moves=false}){
    if(width%STEP||rows%BLOCK[1])throw RangeError(`A sky picture is a multiple of ${STEP} wide and of ${BLOCK[1]} high`)
    const make=(label,format,k,usage=0)=>device.createTexture({label,size:[width/k,rows/k],format,usage:V.TEXTURE_BINDING|V.COPY_DST|V.COPY_SRC|usage})
    const picture=make('Sky picture','rgb9e5ufloat',1),gaps=make('Sky picture gaps','r8unorm',2),ways=make('Sky picture distances','rgb10a2unorm',2)
    const under=moves?{behind:make('Sky picture behind clouds','rgba16float',4,V.STORAGE_BINDING),smooth:make('Sky picture smooth distances','rgba16float',8,V.STORAGE_BINDING)}:{}
    return {picture,gaps,ways,...under,width,height,low,floor,first,rows,moves,gain:1,bytes:width*rows*(moves?5.875:5.25),
      destroy(){for(const t of [picture,gaps,ways,...Object.values(under)])t.destroy()}}
  }
  // Paints it bit by bit: each call does so many blocks and tells whether
  // that was all. "pace" is how a ray goes, see march in march-wgsl.js, and
  // "shafts" how many steps it takes for the light between clouds. The
  // clouds, the light and the eye have to stay as they are until the end.
  function paint(to,{rays=6,pace,shafts=24,gain=1}){
    const {width,height,low,floor,rows,moves}=to,across=width/BLOCK[0],pieces=[]
    // What costs about the same makes a piece: a block of the picture, or
    // several of what is behind.
    for(let y=0;y<rows;y+=BLOCK[1])for(let x=0;x<width;x+=BLOCK[0])pieces.push({x,y,wide:BLOCK[0]})
    if(moves)for(let y=0;y<rows;y+=BLOCK[1])for(let x=0;x<width;x+=rays*BLOCK[0])pieces.push({x,y,wide:Math.min(rays*BLOCK[0],width-x),second:true})
    const all=pieces.length
    let done=0,buffers=null,near=null,groups=null
    const clear=()=>{for(const b of buffers??[])b.destroy();near?.destroy();buffers=near=groups=null}
    function open(){
      buffers=[4,.25,1,...moves?[.125,.5]:[1/BLOCK[1],1/BLOCK[1]]].map(n=>width*BLOCK[1]*n).map(size=>device.createBuffer({label:'Sky picture strip',size,usage:U.STORAGE|U.COPY_SRC}))
      const bind=(layout,list)=>device.createBindGroup({layout,entries:[{buffer:state,size:64},...list].map((resource,binding)=>({binding,resource}))})
      groups=[bind(own,buffers.map(buffer=>({buffer})))]
      if(!moves)return
      near=device.createTexture({label:'Sky picture near clouds',size:[width/8,rows/8],format:'rgba16float',usage:V.TEXTURE_BINDING|V.COPY_DST})
      groups[1]=bind(second,[near,to.smooth,to.behind].map(t=>t.createView()))
    }
    function work(count=1){
      if(!groups)open()
      const n=Math.min(count,all-done,SLOTS),encoder=device.createCommandEncoder({label:'Sky picture'})
      for(let i=0;i<n;i++){
        const {x,y}=pieces[done+i],at=i*64
        u.set([x,to.first+y,width,height,0,rays],at)
        f.set([low,gain,...pace],at+6)
        u.set([shafts,moves?1:0,Math.floor(floor*height)],at+12)
      }
      device.queue.writeBuffer(state,0,data,0,n*256)
      for(let i=0;i<n;){
        const {second}=pieces[done+i],pass=encoder.beginComputePass({label:second?'Sky behind clouds':'Sky picture'})
        pass.setPipeline(second?then:first);pass.setBindGroup(0,space.group);pass.setBindGroup(1,air.group)
        do{
          pass.setBindGroup(2,groups[second?1:0],[i*256])
          pass.dispatchWorkgroups(pieces[done+i].wide/8,BLOCK[1]/8)
        }while(++i<n&&(second||(done+i)%across))
        pass.end()
        // A strip is copied when its last block is there.
        if(second||(done+i)%across)continue
        const {y}=pieces[done+i-1],copy=(k,texture,by,bytes)=>encoder.copyBufferToTexture({buffer:buffers[k],bytesPerRow:width/by*bytes},{texture,origin:[0,y/by]},[width/by,BLOCK[1]/by])
        copy(0,to.picture,1,4);copy(1,to.gaps,2,1);copy(2,to.ways,2,4)
        if(moves){copy(3,near,8,8);copy(4,to.behind,4,8)}
      }
      device.queue.submit([encoder.finish()])
      done+=n
      if(done<all)return false
      to.gain=gain
      clear()
      return true
    }
    return {work,pieces:all,get done(){return done},stop(){clear();done=all}}
  }
  return {ready,canvas,paint,dispose(){state.destroy()}}
}
