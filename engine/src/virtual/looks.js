// What the pictures of a material show, for the cook.
//
// The flowers and leaves of a plant, or the books on a shelf, often share one
// picture, and their vertices only say where in it each of them is. The cook
// has to know what is there: else the larger ones stand for all the others,
// and a basket of flowers turns green with distance. The card reads the
// picture, so that one of any format will do, and says for every 128th of it,
// both ways, of what colour that is on the whole and how much of it a cutout
// leaves.
import * as T from "../../node_modules/three/build/three.webgpu.js"

const SIZE=128,GROUP=8
// How long to wait for a picture that is still being loaded, in milliseconds,
// and how many are kept for the next mesh that has the same.
const PATIENCE=5000,KEPT=48

const code=`
struct Wish {tint:vec4f,glow:vec4f,least:f32,level:f32}
@group(0) @binding(0) var<uniform> wish:Wish;
@group(0) @binding(1) var picture:texture_2d<f32>;
@group(0) @binding(2) var cutout:texture_2d<f32>;
@group(0) @binding(3) var between:sampler;
@group(0) @binding(4) var<storage,read_write> shows:array<u32>;
@compute @workgroup_size(${GROUP},${GROUP}) fn main(@builtin(global_invocation_id) at:vec3u){
  var there=vec4f(0);
  var all=vec3f(0);
  for(var i=0u;i<16;i++){
    let uv=(vec2f(at.xy)+(vec2f(vec2u(i&3,i>>2))+.5)/4)/${SIZE};
    let c=textureSampleLevel(picture,between,uv,wish.level)*wish.tint;
    let on=select(0.,1.,c.a*textureSampleLevel(cutout,between,uv,wish.level).g>=wish.least);
    let light=c.rgb+wish.glow.rgb;
    there+=vec4f(light,1)*on;
    all+=light;
  }
  let light=select(all/16,there.rgb/max(there.a,1),there.a>0);
  shows[at.y*${SIZE}+at.x]=pack4x8unorm(vec4f(sqrt(saturate(light)),there.a/16));
}`

// The one picture its colours come from, or null: none, or no telling which.
function pictureOf(m){
  if(!m.colorNode)return m.map??null
  // A picture of colours says so. Others hold numbers for something else.
  const found=new Set(),seen=new Set(),look=n=>{
    if(!n?.isNode||seen.has(n))return
    seen.add(n)
    if(n.isTextureNode&&n.value?.colorSpace===T.SRGBColorSpace)found.add(n.uvNode&&!/^(AttributeNode|UVNode)$/.test(n.uvNode.type)?null:n.value)
    for(const child of n.getChildren?.()??[])look(child)
  }
  look(m.colorNode)
  if([...seen].some(itsColour))found.add(m.map??null)
  return found.size===1?[...found][0]:null
}
const itsColour=n=>n.type==='MaterialNode'&&n.scope==='color'
const flat=t=>t?.isTexture&&!(t.isCubeTexture||t.isArrayTexture||t.isDataArrayTexture||t.isData3DTexture||t.isVideoTexture||t.isDepthTexture||t.isExternalTexture||t.isRenderTargetTexture||t.isStorageTexture||t.type===T.FloatType)
const loaded=t=>{
  const i=Array.isArray(t.image)?t.image[0]:t.image
  return t.version>0&&t.source.dataReady&&!!i&&i.complete!==false&&(i.width??i.displayWidth??0)>0
}
const WRAPS=new Map([[T.RepeatWrapping,0],[T.ClampToEdgeWrapping,1],[T.MirroredRepeatWrapping,2]])

export function looksOf(renderer){
  const {backend}=renderer,{device}=backend,held=new Map()
  let steps=null,white=null,between=null
  const maskOf=(m,map)=>m.alphaTest>0&&!m.opacityNode&&flat(m.alphaMap)&&(!map||m.alphaMap.channel===map.channel)?m.alphaMap:null
  const imageOf=m=>{const p=pictureOf(m);return flat(p)?p:null}
  const setOf=t=>'uv'+(t.channel||'')
  // Which texture coordinates its picture goes by, or null if it has none
  // that says something.
  function goesBy(m){const any=imageOf(m)??maskOf(m,null);return any?setOf(any):null}
  // Tells one look from another.
  function keyOf(m){
    const map=imageOf(m),mask=maskOf(m,map)
    return [...[map,mask].map(t=>t?t.uuid+':'+t.version:''),m.alphaTest,...tintOf(m),...glowOf(m)].join()
  }
  const tintOf=m=>m.colorNode?[1,1,1,1]:[...(m.color?.toArray()??[1,1,1]),m.opacity??1]
  const glowOf=m=>m.emissive&&!m.emissiveMap&&!m.emissiveNode?m.emissive.toArray().map(x=>x*(m.emissiveIntensity??1)):[0,0,0]
  // {size, data (RGBA, roots of light, a cutout's share), set (its name among
  // the attributes), wrap, turn (the six numbers that take a place on the
  // surface to one in the picture)}, or null if it cannot be had.
  async function read(m){
    const map=imageOf(m),mask=maskOf(m,map),any=map??mask
    if(!any)return null
    const key=keyOf(m)
    let data=held.get(key)
    held.delete(key)
    held.set(key,data??=draw(m,map,mask).catch(()=>null))
    if(held.size>KEPT)held.delete(held.keys().next().value)
    const shown=await data
    if(!shown){held.delete(key);return null}
    if(any.matrixAutoUpdate)any.updateMatrix()
    const e=any.matrix.elements
    return {size:SIZE,data:shown.slice(),set:setOf(any),wrap:[WRAPS.get(any.wrapS)??0,WRAPS.get(any.wrapT)??0],turn:[e[0],e[3],e[6],e[1],e[4],e[7]]}
  }
  async function draw(m,map,mask){
    for(const until=performance.now()+PATIENCE;[map,mask].some(t=>t&&!loaded(t));await new Promise(r=>setTimeout(r,60)))
      if(performance.now()>until)return null
    const viewOf=t=>{
      if(!t)return white??=blank()
      renderer.initTexture(t)
      return backend.get(t).texture.createView({dimension:'2d',arrayLayerCount:1})
    }
    const U=GPUBufferUsage,own=[]
    const make=(size,usage)=>{const b=device.createBuffer({label:'virtual looks',size,usage});own.push(b);return b}
    try{
      // Beside the frames, as every shader here: made at once it would hold up
      // the pictures that wait behind it.
      steps??=device.createComputePipelineAsync({label:'virtual looks',layout:'auto',compute:{module:device.createShaderModule({label:'virtual looks',code})}})
      between??=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear',mipmapFilter:'linear'})
      const pipeline=await steps
      const views=[map,mask].map(viewOf),bytes=SIZE*SIZE*4
      const wish=make(48,U.UNIFORM|U.COPY_DST),shows=make(bytes,U.STORAGE|U.COPY_SRC),out=make(bytes,U.COPY_DST|U.MAP_READ)
      // As sharp as four by four places in each of its parts can tell.
      const {width,height}=backend.get(map??mask).texture
      device.queue.writeBuffer(wish,0,Float32Array.of(...tintOf(m),...glowOf(m),0,m.alphaTest,Math.max(0,Math.log2(Math.min(width,height)/(SIZE*4))),0,0))
      const encoder=device.createCommandEncoder({label:'virtual looks'}),pass=encoder.beginComputePass({label:'virtual looks'})
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[wish,...views,between,shows].map((r,binding)=>({binding,resource:r instanceof GPUBuffer?{buffer:r}:r}))}))
      pass.dispatchWorkgroups(SIZE/GROUP,SIZE/GROUP)
      pass.end()
      encoder.copyBufferToBuffer(shows,0,out,0,bytes)
      device.queue.submit([encoder.finish()])
      await out.mapAsync(GPUMapMode.READ)
      return new Uint8Array(out.getMappedRange()).slice()
    }finally{for(const b of own)b.destroy()}
  }
  function blank(){
    const t=device.createTexture({label:'virtual looks',size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
    device.queue.writeTexture({texture:t},Uint8Array.of(255,255,255,255),{},[1,1])
    return t.createView()
  }
  return {goesBy,keyOf,read}
}
