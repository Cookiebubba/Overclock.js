// Shades every pixel one sees of the layered things once.
//
// A card shades two by two pixels at a time, and does so again for every
// triangle that touches them. Where triangles are a few pixels large, as here,
// that makes three times the work, for a shader that is long as it is: at full
// quality more than half of a frame. So the picture is made in three steps.
//
//   thin    only which triangle is seen at each pixel, how far away it is and
//           how it lies: all layered things with one short shader
//   layers  what the layers say there (evaluate.js): colour, shine, facing. A
//           shader for each material, for its own pixels only
//   light   in the picture itself, with whatever lights and shadows it has. The
//           shader knows nothing of layers any more
//
// Two shaders that are short enough run faster than one that is not, too: cards
// keep only so much of a shader at hand.
//
// Between the first two the card lists where each material is seen: tiles of
// sixteen by sixteen pixels, and one by one those blocks of two by two in which
// there is more than one surface. There the pixels of each go together, so that
// differences between neighbours, which say how sharply a picture is read, are
// always those of one surface. (All of it in blocks is no slower on some cards,
// but a Mac works on one triangle at a time and has room for eight blocks: there
// it took four times as long.) What a triangle knows of itself is worked out
// from its three vertices, and so is how that changes from pixel to pixel.
//
// Who draws in another way (shadows, mirrors, several samples a pixel, a flat
// camera) gets the triangles with the whole shader, as if this were not there.
//
//   const once=shadeOnce(renderer,{room})
//   once.join({cut,mesh,group,words,say,light})   // see below
//
// The idea is Burns and Hunt's (2013).
import {BufferGeometry,DepthTexture,Float32BufferAttribute,FloatType,IndirectStorageBufferAttribute,LinearFilter,Matrix3,Matrix4,Mesh,NearestFilter,RedFormat,RenderTarget,RGBAIntegerFormat,RGFormat,RGIntegerFormat,Scene,UnsignedByteType,UnsignedIntType,Vector2,Vector3,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,bitangentView,cameraWorldMatrix,mrt,normalFlat,normalViewGeometry,normalWorldGeometry,overrideNodes,positionLocal,positionPrevious,positionView,positionViewDirection,positionWorld,screenCoordinate,ivec2,tangentView,texture,textureLoad,uint,uniform,uvec2,uvec4,varyingProperty,vec2,vec3,vec4,vertexIndex,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {colourPass,compileFor,compiling,recordingPass} from '../render/three-adapter.js'
import {adopt} from '../virtual/nodes.js'
import {reliefShadows} from './cast.js'
import {boundTo} from './tessellate.js'
import {FOLD,UNFOLD,unfold} from './words.js'

const MOST_KINDS=255,TRIANGLE=0xffffff
// Triangles in pixels, with y down. Around the middle of a block: it holds the
// four centres and no other. And the two halves of a tile.
const AROUND=[[-1.57,1],[1.57,1],[0,-1.75]],HALVES=[[0,0],[0,16],[16,0],[16,16],[16,0],[0,16]]

const FRAME=`
struct Frame {
  clip: mat4x4f, view: mat4x4f,
  lens: vec4f,                         // a pixel looks along (at*lens.xy+lens.zw, 1)
  size: vec2u, most: u32, kinds: u32
};
@group(0) @binding(0) var<uniform> frame: Frame;`

// numbered: whether the card says itself which triangle it draws. Else every
// triangle has three corners of its own, and the vertices are worked out more
// often.
const thinShader=numbered=>`${numbered?'enable primitive_index;':''}${FRAME}
@group(0) @binding(1) var<storage,read> pool: array<vec4u>;
@group(0) @binding(2) var<storage,read> index: array<u32>;
@group(1) @binding(0) var<storage,read> args: array<u32,16>;
struct Corner {
  @builtin(position) at: vec4f,
  @location(0) eye: vec3f,
  @location(1) @interpolate(flat,either) triangle: u32
};
struct Thin { @location(0) own: vec2u, @location(1) far: f32 };

@vertex fn corner(@builtin(vertex_index) i: u32) -> Corner {
  let p=vec4f(bitcast<vec3f>(pool[${numbered?'i':'index[i]'}].xyz),1);
  return Corner(frame.clip*p,(frame.view*p).xyz,(args[12] << 24u) | (${numbered?'args[2]':'i'}/3u));
}
${FOLD}
// Which way it lies. One too small for a way of its own faces the eye.
fn lies(n: vec3f) -> u32 {
  return select(0u,layeredFold(n),abs(n.x)+abs(n.y)+abs(n.z)>0.0);
}
@fragment fn thin(c: Corner${numbered?', @builtin(primitive_index) n: u32':''}) -> Thin {
  return Thin(vec2u(c.triangle${numbered?'+n':''},lies(cross(dpdy(c.eye),dpdx(c.eye)))),c.eye.z);
}`

// An entry of a list: 12 bits each say which block, two which of its pixels
// stands for it and four which belong to it. The last two are 0 for that, or 1
// and 2 for the halves of the tile that block is in: of all blocks there that
// are whole and of the same material.
// counts: how many entries each material has, then where its next one goes. 256:
// entries in all, 257: those beyond the first of their block.
// whole: for each tile, which of its blocks are of one surface (64 bits).
const planShader=`${FRAME}
@group(0) @binding(1) var own: texture_2d<u32>;
@group(0) @binding(2) var far: texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> found: array<u32>;
@group(0) @binding(4) var<storage,read_write> counts: array<atomic<u32>,260>;
@group(0) @binding(5) var<storage,read_write> args: array<vec4u>;
@group(0) @binding(6) var<storage,read_write> sorting: array<u32,4>;
@group(0) @binding(7) var<storage,read_write> list: array<u32>;
@group(0) @binding(8) var<storage,read_write> whole: array<vec2u>;

var<workgroup> wholes: array<atomic<u32>,2>;
var<workgroup> here: array<atomic<u32>,8>;
var<workgroup> items: array<u32,256>;
var<workgroup> held: atomic<u32>;
var<workgroup> wanted: atomic<u32>;
var<workgroup> crowded: bool;
var<workgroup> begin: u32;

${UNFOLD}
// How far along b the plane through a lies.
fn meets(n: vec3f, a: vec3f, b: vec3f, z: f32) -> f32 {
  let d=dot(n,b);
  return z*dot(n,a)/select(d,1e-9,abs(d)<1e-9);
}

@compute @workgroup_size(8,8)
fn gather(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) tile: vec3u) {
  let block=id.xy;
  var z: array<f32,4>;
  var n: array<vec3f,4>;
  var ray: array<vec3f,4>;
  var kind: array<u32,4>;
  var seen=0u;
  for(var i=0u;i<4u;i++) {
    let p=block*2u+vec2u(i & 1u,i >> 1u);
    if(any(p>=frame.size)) {continue;}
    let a=textureLoad(own,p,0).xy;
    kind[i]=a.x >> 24u;
    if(kind[i]==0u) {continue;}
    seen|=1u << i;
    z[i]=textureLoad(far,p,0).x;
    n[i]=layeredUnfold(a.y);
    ray[i]=vec3f((vec2f(p)+.5)*frame.lens.xy+frame.lens.zw,1);
  }
  var entries: array<u32,4>;
  var count=0u;
  var merged: array<u32,4>;
  var fewest=0u;
  for(var way=0u;way<2u;way++) {
    var left=seen;
    for(var i=0u;i<4u;i++) {
      if((left & (1u << i))==0u) {continue;}
      var members=1u << i;
      for(var j=i+1u;j<4u;j++) {
        if((left & (1u << j))==0u || kind[j]!=kind[i]) {continue;}
        // Both planes have to explain how far apart the two are, up to twice
        // over and a pixel or two for the bend between them.
        let step=min(abs(meets(n[i],ray[i],ray[j],z[i])-z[i]),abs(meets(n[j],ray[j],ray[i],z[j])-z[j]));
        let pixel=length(ray[j]-ray[i])*min(abs(z[i]),abs(z[j]));
        if(way==1u || abs(z[j]-z[i])<=2.0*step+2.0*pixel) {members|=1u << j;}
      }
      left&=~members;
      let entry=block.x | (block.y << 12u) | (i << 24u) | (members << 26u);
      if(way==0u) {entries[count]=entry;count++;} else {merged[fewest]=entry;fewest++;}
    }
  }
  // One surface all over: the first such block of a material speaks for the
  // whole tile.
  if(count==1u && (entries[0] >> 26u)==15u) {
    let k=kind[0];
    atomicOr(&wholes[lane >> 5u],1u << (lane & 31u));
    if(((atomicOr(&here[k >> 5u],1u << (k & 31u)) >> (k & 31u)) & 1u)==0u) {
      entries[1]=entries[0] | (2u << 30u);
      entries[0]|=1u << 30u;
      merged=entries;
      count=2u;
      fewest=2u;
    } else {
      count=0u;
    }
  }
  if(count>1u) {atomicAdd(&wanted,count-1u);}
  // Every block has room for one entry. More than that comes out of a shared
  // supply. Should that ever run out, a material's pixels in a block go together.
  workgroupBarrier();
  if(lane==0u) {
    let more=atomicLoad(&wanted);
    crowded=more>0u && atomicAdd(&counts[257],more)+more>frame.most-((frame.size.x+1u)/2u)*((frame.size.y+1u)/2u);
  }
  workgroupBarrier();
  if(crowded) {count=fewest;entries=merged;}
  for(var i=0u;i<count;i++) {
    atomicAdd(&counts[kind[(entries[i] >> 24u) & 3u]],1u);
    items[atomicAdd(&held,1u)]=entries[i];
  }
  workgroupBarrier();
  if(lane==0u) {
    let all=atomicLoad(&held);
    if(all>0u) {begin=atomicAdd(&counts[256],all);}
    whole[tile.y*((frame.size.x+15u)/16u)+tile.x]=vec2u(atomicLoad(&wholes[0]),atomicLoad(&wholes[1]));
  }
  workgroupBarrier();
  let all=atomicLoad(&held);
  for(var i=lane;i<all;i+=64u) {if(begin+i<frame.most) {found[begin+i]=items[i];}}
}

@compute @workgroup_size(1)
fn sum() {
  var at=0u;
  for(var k=0u;k<frame.kinds;k++) {
    let n=atomicLoad(&counts[k]);
    args[k]=vec4u(3u*n,1u,3u*at,0u);
    atomicStore(&counts[k],at);
    at+=n;
  }
  sorting=array<u32,4>((min(atomicLoad(&counts[256]),frame.most)+255u)/256u,1u,1u,0u);
}

@compute @workgroup_size(256)
fn sort(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=min(atomicLoad(&counts[256]),frame.most)) {return;}
  let entry=found[id.x];
  let lead=(entry >> 24u) & 3u;
  let p=vec2u(entry & 0xfffu,(entry >> 12u) & 0xfffu)*2u+vec2u(lead & 1u,lead >> 1u);
  list[atomicAdd(&counts[textureLoad(own,p,0).x >> 24u],1u)]=entry;
}`

const cornerOf=wgslFn(`
fn layeredCorner(i: u32, entry: u32, size: vec2f) -> vec4f {
  var around=array<vec2f,3>(${AROUND.map(c=>`vec2f(${c})`)});
  var halves=array<vec2f,6>(${HALVES.map(c=>`vec2f(${c})`)});
  let block=vec2u(entry & 0xfffu,(entry >> 12u) & 0xfffu);
  let half=entry >> 30u;
  var p=vec2f(block*2u+1u)+around[i%3u];
  if(half>0u) {p=vec2f((block >> vec2u(3u))*16u)+halves[(half-1u)*3u+i%3u];}
  p/=size;
  return vec4f(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);
}`)
// Whether a pixel belongs to the entry, and the pixel that stands for it.
// kind: of the entry, whole: which blocks of its tile are. own: what is seen at
// the pixel itself.
const ownsPixel=wgslFn(`
fn layeredOwns(at: vec2f, entry: u32, kind: u32, whole: vec2u, own: u32) -> bool {
  let p=vec2u(at);
  if((entry >> 30u)==0u) {return ((entry >> (26u+(p.x & 1u)+2u*(p.y & 1u))) & 1u)==1u;}
  let b=(p >> vec2u(1u)) & vec2u(7u);
  let i=b.y*8u+b.x;
  return ((whole[i >> 5u] >> (i & 31u)) & 1u)==1u && (own >> 24u)==kind;
}`)
const pixelOf=wgslFn(`
fn layeredPixel(at: vec2f, entry: u32, own: bool) -> vec2i {
  let p=vec2u(at);
  let lead=(entry >> 24u) & 3u;
  return vec2i(select((p & ~vec2u(1u))+vec2u(lead & 1u,lead >> 1u),p,own || (entry >> 30u)>0u));
}`)
// Where a pixel is, from the eye. Those that belong to something else go on
// along the plane of the one that stands for them.
const pointOf=wgslFn(`
fn layeredPoint(at: vec2f, pixel: vec2i, own: bool, far: f32, plane: vec3f, lens: vec4f) -> vec3f {
  let ray=vec3f(at*lens.xy+lens.zw,1);
  if(own) {return ray*far;}
  let lead=vec3f((vec2f(pixel)+.5)*lens.xy+lens.zw,1);
  let d=dot(plane,ray);
  return ray*(far*clamp(dot(plane,lead)/select(d,1e-9,abs(d)<1e-9),.5,2.0));
}`)

// shadows: how many metres the relief's own shadows are looked for (cast.js), 0
// for none at all. sun: whose, or null for the strongest in the scene. shade: how
// many metres around a place it counts how open that is, 0 for not at all.
export function shadeOnce(renderer,{room,shadows=.1,shade=.06,sun:given=null,name='layered'}){
  const {backend}=renderer,{device}=backend,U=GPUBufferUsage,S=GPUShaderStage,numbered=device.features.has('primitive-index')
  const integers={type:UnsignedIntType,magFilter:NearestFilter,minFilter:NearestFilter}
  const thin=new RenderTarget(1,1,{count:2,...integers,format:RGIntegerFormat,depthTexture:new DepthTexture(1,1,FloatType)}),said=new RenderTarget(1,1,{count:2,...integers,format:RGBAIntegerFormat,depthBuffer:false})
  Object.assign(thin.textures[1],{type:FloatType,format:RedFormat})
  ;['own','far'].forEach((n,i)=>{thin.textures[i].name=n});said.textures.forEach((t,i)=>{t.name='said'+i})
  // Sixteen bytes a pixel say what most materials have to say. Another sixteen
  // are only there once something is that needs them.
  const words=[...said.textures];said.textures.length=1
  let layout=null
  // Where the relief really is, once the layers have put it right, and how much
  // of the sun and of the sky it leaves each pixel.
  const reached=said.textures[0].clone(),left=new RenderTarget(1,1,{type:UnsignedByteType,format:RGFormat,magFilter:LinearFilter,minFilter:LinearFilter,depthBuffer:false})
  Object.assign(reached,{name:'reached',type:FloatType,format:RedFormat})
  // Two of the one and one of the other are 36 bytes a pixel, and a card need
  // not allow more than 32.
  const casts=(shadows>0||shade>0)&&device.limits.maxColorAttachmentBytesPerSample>=36?reliefShadows(device,{name}):null,toSun=uniform(new Vector3(0,1,0))
  const attach=()=>{said.textures.length=0;said.textures.push(words[0],...casts?[reached]:[],...second?[words[1]]:[])}
  let second=false,casting=!!casts&&shadows>0,opening=!!casts&&shade>0;attach()

  // ---- the first step, and the lists
  const make=(label,size,usage=0)=>device.createBuffer({label:name+' '+label,size,usage:U.STORAGE|U.COPY_DST|usage})
  const settings=new ArrayBuffer(160),floats=new Float32Array(settings),numbers=new Uint32Array(settings),frame=device.createBuffer({label:name+' frame',size:160,usage:U.UNIFORM|U.COPY_DST})
  const counts=make('counts',260*4,U.COPY_SRC),args=make('blocks to draw',(MOST_KINDS+1)*16,U.INDIRECT|U.COPY_SRC),sorting=make('sorting',16,U.INDIRECT),indirect=adopt(backend,args,1,IndirectStorageBufferAttribute)
  const buffer=(binding,visibility,type)=>({binding,visibility,buffer:{type}})
  const shared=device.createBindGroupLayout({entries:[buffer(0,S.VERTEX|S.FRAGMENT,'uniform'),buffer(1,S.VERTEX,'read-only-storage'),...numbered?[]:[buffer(2,S.VERTEX,'read-only-storage')]]}),each=device.createBindGroupLayout({entries:[buffer(0,S.VERTEX,'read-only-storage')]})
  const module=device.createShaderModule({label:name+' thin',code:thinShader(numbered)}),plan=device.createShaderModule({label:name+' plan',code:planShader})
  // Made side by side, and not one after the other while the card waits.
  const pipes=new Map(),steps={},pipeOf=both=>device.createRenderPipelineAsync({label:name+' thin',layout:device.createPipelineLayout({bindGroupLayouts:[shared,each]}),
    vertex:{module,entryPoint:'corner'},fragment:{module,entryPoint:'thin',targets:[{format:'rg32uint'},{format:'r32float'}]},
    primitive:{topology:'triangle-list',cullMode:both?'none':'back'},depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}}).then(p=>{pipes.set(both,p)})
  const ready=Promise.all([pipeOf(false),pipeOf(true),casts?.ready,...['gather','sum','sort'].map(entryPoint=>device.createComputePipelineAsync({label:name+' '+entryPoint,layout:'auto',compute:{module:plan,entryPoint}}).then(p=>{steps[entryPoint]=p}))])
  const USED={gather:['frame','own','far','found','counts','whole'],sum:['frame','counts','args','sorting'],sort:['frame','own','found','counts','list']},AT=['frame','own','far','found','counts','args','sorting','list','whole']

  let wide=0,high=0,most=0,found=null,list=null,whole=null,listed=null,torn=null,views=null,groups=null,seenPool=null,poolGroup=null
  function grow(w,h){
    if(!layout)layout=mrt(Object.fromEntries(said.textures.map(t=>[t.name,uvec4(0)])))
    if(w<=wide&&h<=high)return
    wide=Math.max(wide,w);high=Math.max(high,h)
    for(const t of [thin,said,...casts?[left]:[]]){t.setSize(wide,high);renderer.initRenderTarget(t)}
    for(const b of [found,list,whole])b?.destroy()
    // Twice as many as there are blocks.
    most=Math.ceil(wide/2)*Math.ceil(high/2)*2
    found=make('blocks',most*4);list=make('blocks in order',most*4);whole=make('whole blocks',Math.ceil(wide/16)*Math.ceil(high/16)*8);listed=adopt(backend,list,1);torn=adopt(backend,whole,2)
    views=Object.fromEntries([...thin.textures.map(t=>[t.name,t]),['depth',thin.depthTexture]].map(([k,t])=>[k,backend.get(t).texture.createView()]))
    const all={frame:{buffer:frame},own:views.own,far:views.far,found:{buffer:found},counts:{buffer:counts},args:{buffer:args},sorting:{buffer:sorting},list:{buffer:list},whole:{buffer:whole}}
    if(casts){views.reached=backend.get(reached).texture.createView();views.left=backend.get(left.texture).texture.createView();casts.bind(views.own,views.reached,backend.get(words[0]).texture.createView())}
    groups=Object.fromEntries(Object.entries(USED).map(([k,keys])=>[k,device.createBindGroup({label:name+' '+k,layout:steps[k].getBindGroupLayout(0),entries:keys.map(n=>({binding:AT.indexOf(n),resource:all[n]}))})]))
  }

  // ---- what a pixel is and what it finds, as nodes
  const size=uniform(new Vector2(1,1)),lens=uniform(new Vector4()),eye=uniform(new Vector3()),ray=uniform(new Vector3()),right=uniform(new Vector3()),up=uniform(new Vector3())
  const entry=varyingProperty('uint','layeredEntry'),kindOf=varyingProperty('uint','layeredKind'),wholeOf=varyingProperty('uvec2','layeredWhole'),at=screenCoordinate.xy,owns=ownsPixel({at,entry,kind:kindOf,whole:wholeOf,own:textureLoad(thin.textures[0],ivec2(at)).x})
  const pixel=pixelOf({at,entry,own:owns}),lists=boundTo('uint',()=>listed??indirect),tiles=boundTo('uvec2',()=>torn??indirect),pool=boundTo('uvec4',()=>room.pool),index=boundTo('uint',()=>room.index)
  const block=Fn(()=>{
    entry.assign(lists.element(vertexIndex.div(3)))
    const b=uvec2(entry.bitAnd(0xfff),entry.shiftRight(12).bitAnd(0xfff)).toVar(),lead=entry.shiftRight(24).bitAnd(3)
    kindOf.assign(textureLoad(thin.textures[0],ivec2(b.mul(2).add(uvec2(lead.bitAnd(1),lead.shiftRight(1))))).x.shiftRight(24))
    wholeOf.assign(tiles.element(b.y.shiftRight(3).mul(uint(size.x).add(15).shiftRight(4)).add(b.x.shiftRight(3))))
    return cornerOf({i:vertexIndex,entry,size})
  })()
  const seenOwn=textureLoad(thin.textures[0],pixel),plane=unfold({w:seenOwn.y}),view=pointOf({at,pixel,own:owns,far:textureLoad(thin.textures[1],pixel).x,plane,lens}),world=cameraWorldMatrix.mul(vec4(view,1)).xyz,way=cameraWorldMatrix.mul(vec4(plane,0)).xyz
  // What a pixel knows from the triangle that is seen there, to be asked for
  // inside a Fn. read: something the vertices say. change: how that changes to
  // the next pixel on the right and to the one above. front: 1, or -1 where one
  // sees its back, and null where nobody can.
  const triangle=(cut,both)=>()=>{
    const first=seenOwn.x.bitAnd(TRIANGLE).mul(3).toVar(),corners=[0,1,2].map(k=>{
      const id=index.element(first.add(k)).toVar(),rows=[]
      return cut.fields(k=>rows[k]??=pool.element(id.add(k)).toVar())
    })
    const P=corners.map(c=>c.position[1]().toVar()),a=P[1].sub(P[0]).toVar(),b=P[2].sub(P[0]).toVar(),s=eye.sub(P[0]).toVar()
    // Where the line of sight meets its plane, in shares of the corners: each of
    // these goes evenly with the way one looks (after Moeller and Trumbore).
    const A=b.cross(s).toVar(),B=s.cross(a).toVar(),C=b.cross(a).toVar(),d=ray.add(right.mul(at.x)).add(up.mul(at.y)).toVar()
    const det=d.dot(C).toVar(),whole=det.abs().lessThan(1e-30).select(float30(det),det).toVar(),uv=vec2(d.dot(A),d.dot(B)).div(whole).toVar()
    // A pixel lies in its triangle. One that only stands beside it does not.
    const w=owns.select(uv.clamp(0,1),uv.clamp(-8,8)).toVar()
    const step=v=>{
      const next=whole.add(v.dot(C)).toVar(),safe=next.div(whole).max(.25).mul(whole)
      return vec2(d.add(v).dot(A),d.add(v).dot(B)).div(safe).sub(uv).toVar()
    }
    const x=step(right),y=step(up.negate()),known=new Map(),of=key=>known.get(key)??known.set(key,corners.map(c=>c[key][1]().toVar())).get(key)
    const mixed=(key,by)=>{const [p,q,r]=of(key);return q.sub(p).mul(by.x).add(r.sub(p).mul(by.y))}
    return {read:key=>of(key)[0].add(mixed(key,w)),change:key=>[mixed(key,x).toVar(),mixed(key,y).toVar()],world:P[0].add(a.mul(w.x)).add(b.mul(w.y)).toVar(),eye,front:both?det.sign():null}
  }
  const float30=v=>v.lessThan(0).select(-1e-30,1e-30)
  // How open it is around there: a pixel alone, between two that stand higher by
  // chance, would be black.
  const around=pixel=>{const p=vec2(pixel).add(.5),all=vec2(texture(left.texture).size());return [[-.5,-.5],[.5,-.5],[-.5,.5],[.5,.5]].map(([x,y])=>texture(left.texture,p.add(vec2(x,y)).div(all)).level(0).y).reduce((a,b)=>a.add(b)).mul(.25)}

  // ---- who takes part, and when
  const members=new Map(),scene=new Scene();scene.name=name+' layers'
  // asking: who is to be in the picture that is under way, by the number Three
  // gives every picture. One may be drawn in the middle of another.
  const asking=new Map(),number=()=>renderer._nodes.nodeFrame.renderId
  // level: within how many others its pictures are drawn. The world draws its
  // scene within that of its finish, and these within the scene's.
  let on=true,open=null,level=2
  // Whether what is being drawn now can be drawn this way. Three asks while it
  // goes through a scene, so it has to be told from what the renderer is doing:
  // r187 keeps that in _currentRenderContext and _callDepth.
  function takes(object){
    const context=renderer._currentRenderContext
    if(!on||!context||renderer.logarithmicDepthBuffer||renderer.reversedDepthBuffer)return false
    // Not while a picture is under way that is drawn so itself: there is one
    // room for what is known of its pixels.
    if(open!==null&&renderer._callDepth>open)return false
    if(context.stateKey?.endsWith('orthographic'))return false
    const target=renderer.getRenderTarget()
    if((target?target.samples:renderer.samples)>0||target&&(target.isCubeRenderTarget||target.isRenderTarget3D||target.depth>1||target.scissorTest)||renderer.getActiveMipmapLevel?.())return false
    if(target){const {viewport:v,width,height}=target;if(v&&(v.x||v.y||v.z!==width||v.w!==height)||Math.max(width,height)>8192)return false}
    let top=object;while(top.parent)top=top.parent
    return !top.overrideMaterial
  }
  // cut: its triangles (tessellate.js). mesh: what draws them in the usual way.
  // group: where its light goes. both: seen from behind too. words: how many
  // pictures of four numbers a pixel it needs, 1 or 2. say(given): a material
  // that works out the layers for `given` (above) and writes these numbers down.
  // light(texels): one that lights what they say.
  function join({cut,mesh,group,both=false,words:needed=1,say,light}){
    let kind=1;while([...members.values()].some(m=>m.kind===kind))kind++
    if(kind>MOST_KINDS)return null
    if(needed>1&&!second){said.dispose();second=true;attach();layout=null;wide=high=0}
    const geometry=()=>{const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute(9,3));g.setIndirect(indirect,16*kind);return g}
    const part=(material,label)=>{
      Object.assign(material,{vertexNode:block,maskNode:owns,depthWrite:false})
      const o=new Mesh(geometry(),material)
      Object.assign(o,{name:mesh.name+' '+label,frustumCulled:false,raycast(){},matrixAutoUpdate:false});o.userData={noField:true,noDag:true,noMerge:true}
      return o
    }
    const seen=triangle(cut,both);if(casts)Object.assign(seen,{far:textureLoad(thin.textures[1],pixel).x,sun:toSun,longest:Math.max(shadows,1e-3)})
    const layers=part(say(seen),'layers'),lit=part(light(words.slice(0,needed).map(t=>textureLoad(t,pixel)),casts?{sun:toSun,light:textureLoad(left.texture,pixel).x,open:around(pixel),deep:textureLoad(reached,pixel).x.div(textureLoad(thin.textures[1],pixel).x)}:null),'light')
    // Its light lies where the triangles do.
    Object.assign(lit.material,{depthNode:textureLoad(thin.depthTexture,at).x,depthWrite:true,contextNode:overrideNodes([[positionWorld,world],[positionLocal,world],[positionPrevious,lit.material.userData.layered?.was?.(world)??world],[positionView,view],[positionViewDirection,view.negate().normalize()],[normalFlat,plane],[normalWorldGeometry,way],[normalViewGeometry,vec3(0,0,1)],[tangentView,vec3(1,0,0)],[bitangentView,vec3(0,1,0)]],null,'fragment')})
    // Which way they face, for a shadow filter that follows the slope
    // (render/receiver-plane.js): from one pixel to the next it cannot be told
    // where one of them ends.
    lit.material.receiverNormal=way
    lit.renderOrder=-.5;lit.receiveShadow=mesh.receiveShadow
    cut.slot=kind;scene.add(layers);group.add(lit)
    const m={kind,cut,mesh,layers,lit,both,bound:null,group:null};members.set(mesh,m)
    // The one is there where the other is not.
    const shows=(o,mine)=>{
      let there=true
      Object.defineProperty(o,'visible',{configurable:true,enumerable:true,set(v){there=v},get(){
        if(!there||!mesh.parent)return false
        const here=!m.off&&takes(o)
        if(here&&mine&&(!compiling(renderer)||recordingPass(renderer))){const n=number();if(!asking.has(n))asking.set(n,new Set());asking.get(n).add(m)}
        return here===mine
      }})
    }
    shows(mesh,false);shows(lit,true)
    // Whichever is drawn first makes what all of them read.
    lit.onBeforeRender=(r,s,camera)=>{
      const wanted=asking.get(number())
      if(wanted){asking.delete(number());picture(camera,wanted,s)}
    }
    return {get on(){return !m.off},set on(v){m.off=!v},leave(){members.delete(mesh);layers.removeFromParent();lit.removeFromParent();for(const o of [mesh,lit])Object.defineProperty(o,'visible',{value:true,writable:true,configurable:true,enumerable:true});for(const o of [layers,lit]){o.geometry.setIndirect(null);o.geometry.dispose();o.material.dispose()}}}
  }

  // The strongest light from afar that throws shadows, looked for now and then.
  let strongest=null,frames=0
  function sunOf(scene){
    if(given)return given
    if(!strongest?.parent||!strongest.visible||++frames>240){frames=0;strongest=null;scene.traverseVisible(o=>{if(o.isDirectionalLight&&o.castShadow&&!(strongest?.intensity>=o.intensity))strongest=o})}
    return strongest
  }
  const clip=new Matrix4(),turn=new Matrix3(),v=new Vector3(),drawn=new Vector2()
  // All of it, for the picture that is being drawn. What is sent off here runs
  // before that does.
  function picture(camera,wanted,lit){
    open=renderer._callDepth;level=open+1
    const target=renderer.getRenderTarget();if(target)drawn.set(target.width,target.height);else renderer.getDrawingBufferSize(drawn)
    const {x:w,y:h}=drawn,e=camera.projectionMatrix.elements
    grow(w,h);size.value.copy(drawn);lens.value.set(-2/(w*e[0]),2/(h*e[5]),(1-e[8])/e[0],-(1+e[9])/e[5])
    // The same line of sight in the world.
    const l=lens.value;turn.setFromMatrix4(camera.matrixWorld)
    eye.value.setFromMatrixPosition(camera.matrixWorld);ray.value.set(-l.z,-l.w,-1).applyMatrix3(turn);right.value.set(-l.x,0,0).applyMatrix3(turn);up.value.set(0,-l.y,0).applyMatrix3(turn)
    floats.set(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements,0);floats.set(camera.matrixWorldInverse.elements,16);floats.set(l.toArray(),32);numbers.set([w,h,most,1+Math.max(0,...[...members.values()].map(m=>m.kind))],36)
    device.queue.writeBuffer(frame,0,settings)
    const poolNow=backend.get(room.pool).buffer,indexNow=backend.get(room.index).buffer
    if(seenPool!==poolNow){seenPool=poolNow;poolGroup=device.createBindGroup({label:name+' thin',layout:shared,entries:[frame,poolNow,...numbered?[]:[indexNow]].map((buffer,binding)=>({binding,resource:{buffer}}))})}
    const encoder=device.createCommandEncoder({label:name+' thin'});encoder.clearBuffer(counts)
    const pass=encoder.beginRenderPass({label:name+' thin',colorAttachments:[views.own,views.far].map(view=>({view,clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'})),depthStencilAttachment:{view:views.depth,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}})
    pass.setViewport(0,0,w,h,0,1);pass.setScissorRect(0,0,w,h);pass.setBindGroup(0,poolGroup);if(numbered)pass.setIndexBuffer(indexNow,'uint32')
    for(const m of members.values()){
      if(!(m.layers.visible=wanted.has(m)))continue
      if(m.bound!==m.cut.args){m.bound=m.cut.args;m.group=device.createBindGroup({label:name+' thing',layout:each,entries:[{binding:0,resource:{buffer:m.bound}}]})}
      pass.setPipeline(pipes.get(m.both));pass.setBindGroup(1,m.group)
      if(numbered)pass.drawIndexedIndirect(m.bound,0);else pass.drawIndirect(m.bound,32)
    }
    pass.end()
    const lists=encoder.beginComputePass({label:name+' plan'})
    for(const k of ['gather','sum','sort']){
      lists.setPipeline(steps[k]);lists.setBindGroup(0,groups[k])
      if(k==='sort')lists.dispatchWorkgroupsIndirect(sorting,0);else if(k==='sum')lists.dispatchWorkgroups(1);else lists.dispatchWorkgroups(Math.ceil(w/16),Math.ceil(h/16))
    }
    lists.end();device.queue.submit([encoder.finish()])
    said.viewport.set(0,0,w,h);said.scissor.set(0,0,w,h)
    colourPass(renderer,()=>{renderer.setRenderTarget(said);renderer.setMRT(layout);renderer.render(scene,camera)})
    if(!casts)return
    const sun=casting?sunOf(lit):null
    if(sun)toSun.value.setFromMatrixPosition(sun.matrixWorld).sub(v.setFromMatrixPosition(sun.target.matrixWorld)).transformDirection(camera.matrixWorldInverse)
    const last=device.createCommandEncoder({label:name+' cast'})
    casts.draw(last,views.left,{lens:l.toArray(),sun:toSun.value.toArray(),reach:sun?shadows:0,near:opening?shade:0,width:w,height:h});device.queue.submit([last.finish()])
  }

  // ready: to be awaited before the first picture.
  return {join,numbered,ready,
    // What is known of the pixels, to look into.
    thin,said,left:casts&&left,
    // The relief's own shadows, off to compare.
    get casting(){return casting},set casting(v){casting=!!v&&!!casts&&shadows>0},
    // And how open a place is.
    get opening(){return opening},set opening(v){opening=!!v&&!!casts&&shade>0},
    // Off, everything is drawn in the usual way, to compare.
    get on(){return on},set on(value){on=!!value},
    // A new frame: nothing is under way any more.
    begin(){open=null;asking.clear()},
    // Its shaders ahead of the first picture, while others may go on being drawn.
    // The light's are made with those of the scene they are in.
    async compile(camera){
      await ready
      if(!members.size)return
      grow(16,16)
      for(const m of members.values())m.layers.visible=true
      await (await compileFor(renderer,{target:said,mrt:layout,level},scene,camera,scene)).ready
    },
    // How many entries each has and how many there are, once the card is done.
    async audit(){
      const read=device.createBuffer({size:260*4+(MOST_KINDS+1)*16,usage:U.COPY_DST|U.MAP_READ}),encoder=device.createCommandEncoder()
      encoder.copyBufferToBuffer(counts,0,read,0,260*4);encoder.copyBufferToBuffer(args,0,read,260*4,(MOST_KINDS+1)*16);device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ);const n=new Uint32Array(read.getMappedRange().slice(0));read.destroy()
      return {numbered,entries:n[256],more:n[257],most,each:Object.fromEntries([...members.values()].map(m=>[m.mesh.name,n[260+4*m.kind]/3]))}
    },
    get megabytes(){return +(wide*high*(16+16*(second?2:1)+(casts?6:0))/2**20+most*8/2**20).toFixed(1)},
    dispose(){casts?.dispose();left.dispose();thin.dispose();said.dispose();for(const b of [frame,counts,args,sorting,found,list,whole])b?.destroy()}}
}
