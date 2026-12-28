import {GRID} from './space-wgsl.js'

// What the weather of each place has besides the clouds in the volumes, on
// the graphics card: ice and small cells in one layer, rain in the other.
// See weatherMap in core.js. A new map comes every few seconds of weather.
// Meanwhile the one in use turns into it, so nothing in the sky jumps.
const M=GRID.map
const code=/* wgsl */`
@group(0) @binding(0) var past: texture_2d_array<f32>;
@group(0) @binding(1) var next: texture_2d_array<f32>;
@group(0) @binding(2) var used: texture_storage_2d_array<rgba8unorm,write>;
@group(0) @binding(3) var<uniform> part: vec4f;
@compute @workgroup_size(8,8)
fn turn(@builtin(global_invocation_id) id: vec3u) {
  textureStore(used,id.xy,0,mix(textureLoad(past,id.xy,0,0),textureLoad(next,id.xy,0,0),part.x));
  // Two bytes hold each number of the rain.
  let a = textureLoad(past,id.xy,1,0);
  let b = textureLoad(next,id.xy,1,0);
  let v = mix(a.rg*255.0+a.ba,b.rg*255.0+b.ba,part.x);
  let whole = min(floor(v),vec2f(255.0));
  textureStore(used,id.xy,1,vec4f(whole/255.0,v-whole));
}`
const blend=(a,b,k)=>Object.fromEntries(Object.keys(a).map(n=>[n,a[n]+(b[n]-a[n])*k]))

export function weatherMaps(device){
  const V=GPUTextureUsage,make=(label,usage)=>device.createTexture({label,size:[M,M,2],format:'rgba8unorm',usage})
  const used=make('Weather of each place',V.TEXTURE_BINDING|V.STORAGE_BINDING|V.COPY_SRC|V.COPY_DST)
  const [past,next]=['before','to come'].map(s=>make('Weather of each place '+s,V.TEXTURE_BINDING|V.COPY_DST))
  const part=device.createBuffer({label:'Weather map part',size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const write=(texture,bytes)=>device.queue.writeTexture({texture},bytes,{bytesPerRow:M*4,rowsPerImage:M},[M,M,2])
  let pipeline,group,now=null,from=null,to=null,k=1,over=1,due=false
  const ready=device.createComputePipelineAsync({label:'Weather map',layout:'auto',compute:{module:device.createShaderModule({label:'Weather map',code}),entryPoint:'turn'}}).then(v=>{
    pipeline=v
    group=device.createBindGroup({layout:v.getBindGroupLayout(0),entries:[...[past,next,used].map((t,binding)=>({binding,resource:t.createView()})),{binding:3,resource:{buffer:part}}]})
  })
  // The next map, the "most" that any place on it has of each number, and
  // "even", what the whole world had alike at its "time". With "all" it is
  // in use at once.
  function set({map,most,even={},time=0},all=false){
    if(all||!now){
      write(used,map)
      now={most,even,time};to=null;due=false
      return
    }
    const encoder=device.createCommandEncoder({label:'Weather map'})
    encoder.copyTextureToTexture({texture:used},{texture:past},[M,M,2])
    device.queue.submit([encoder.finish()])
    write(next,map)
    from=now.even;to={most,even,time};k=0
    over=Math.max(.05,Math.abs(time-now.time))
    now={...now,most:most.map((v,i)=>Math.max(v,now.most[i])),time}
  }
  // So many seconds of weather later. It gets there within a few seconds
  // also when the weather's own time stands still.
  function step(passed){
    if(!to)return
    k=Math.min(1,k+Math.max(passed/over,1/180));due=true
    now={...now,even:blend(from,to.even,k)}
    if(k===1){now=to;to=null}
  }
  function draw(encoder){
    if(!due)return
    due=false
    device.queue.writeBuffer(part,0,Float32Array.of(k,0,0,0))
    const pass=encoder.beginComputePass({label:'Weather map'})
    pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(M/8,M/8);pass.end()
  }
  return {ready,texture:used,set,step,draw,get now(){return now},bytes:M*M*8*3,
    dispose(){for(const v of [used,past,next,part])v.destroy()}}
}
