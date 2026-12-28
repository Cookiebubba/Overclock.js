// How high the shadows of the mountains reach. For every place on the
// game's land the map holds the altitude above which the light clears all
// ridges in its way, and how soft that edge is. The search doubles its
// reach from round to round: after ten rounds it knows a thousand cells,
// though each round looks at one other place only. No crest is stepped over.
export const RIDGES={cells:640,soft:40,turn:.0004}
const shader=/* wgsl */`
struct Round { way: vec2f, reach: f32, rise: f32, size: vec2i, spread: f32, soft: f32 }
@group(0) @binding(0) var<uniform> round: Round;
@group(0) @binding(1) var<storage,read> before: array<u32>;
@group(0) @binding(2) var<storage,read_write> after: array<u32>;
@group(1) @binding(0) var map: texture_storage_2d<rgba16float,write>;
// Altitude, and how many cells away the ridge is.
fn known(q: vec2i) -> vec2f { return unpack2x16float(before[q.y*round.size.x+q.x]); }
@compute @workgroup_size(8,8)
fn widen(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy);
  if (any(q>=round.size)) { return; }
  var best = known(q);
  let p = vec2f(q)+round.way*round.reach;
  if (all(p>=vec2f(0.0))&&all(p<=vec2f(round.size-1))) {
    let i = min(vec2i(p),round.size-2);
    let f = p-vec2f(i);
    let far = mix(mix(known(i),known(i+vec2i(1,0)),f.x),mix(known(i+vec2i(0,1)),known(i+vec2i(1,1)),f.x),f.y);
    let need = far.x-round.reach*round.rise;
    if (need>best.x) { best = vec2f(need,far.y+round.reach); }
  }
  after[q.y*round.size.x+q.x] = pack2x16float(best);
}
@compute @workgroup_size(8,8)
fn show(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy);
  if (any(q>=round.size)) { return; }
  let v = known(q);
  // The last number says that the land there lies in the sun itself.
  textureStore(map,q,vec4f(v.x,round.soft+v.y*round.spread,select(0.0,1.0,v.y<=0.0),1.0));
}
`

// A land of up to "cells" a side. A finer one keeps the highest point of
// each block, because that is what throws the shadow.
export function ridgeGrid({nx,nz,origin,cell,heights},cells=RIDGES.cells){
  const step=Math.ceil(Math.max(nx,nz)/cells),w=Math.floor(nx/step),h=Math.floor(nz/step)
  if(!(w>=2&&h>=2)||heights.length!==nx*nz)throw RangeError('Invalid land for the clouds')
  const out=new Float32Array(w*h)
  let low=1/0,top=-1/0
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    let best=-1/0
    for(let b=0;b<step;b++)for(let a=0;a<step;a++)best=Math.max(best,heights[(j*step+b)*nx+i*step+a])
    out[j*w+i]=best
    if(best<low)low=best
    if(best>top)top=best
  }
  const shift=(step-1)*cell/2
  return {nx:w,nz:h,cell:cell*step,origin:[origin[0]+shift,origin[1]+shift],heights:out,relief:top-low}
}

export function ridgeShadow(device,land,cells){
  const g=ridgeGrid(land,cells),{nx,nz,cell}=g,U=GPUBufferUsage,C=GPUShaderStage.COMPUTE
  const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:C,buffer:{hasDynamicOffset:true}},
    {binding:1,visibility:C,buffer:{type:'read-only-storage'}},{binding:2,visibility:C,buffer:{type:'storage'}}]})
  const sink=device.createBindGroupLayout({entries:[{binding:0,visibility:C,storageTexture:{format:'rgba16float'}}]})
  const module=device.createShaderModule({label:'Ridge shadows',code:shader})
  const pipe=(entryPoint,bindGroupLayouts)=>device.createComputePipelineAsync({label:'Ridge shadows '+entryPoint,layout:device.createPipelineLayout({bindGroupLayouts}),compute:{module,entryPoint}})
  let widen,show
  const ready=Promise.all([pipe('widen',[layout]),pipe('show',[layout,sink])]).then(v=>{[widen,show]=v})
  const most=Math.ceil(Math.log2(Math.hypot(nx,nz)))
  const store=label=>device.createBuffer({label,size:nx*nz*4,usage:U.STORAGE|U.COPY_DST})
  const ground=store('Land under clouds'),work=[store('Ridge shadows a'),store('Ridge shadows b')]
  const texture=device.createTexture({label:'Ridge shadows',size:[nx,nz],format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC})
  const state=device.createBuffer({label:'Ridge rounds',size:256*(most+1),usage:U.UNIFORM|U.COPY_DST})
  const packed=new Uint32Array(nx*nz)
  for(let i=0;i<packed.length;i++)packed[i]=half(g.heights[i])
  device.queue.writeBuffer(ground,0,packed)
  const bind=(a,b)=>device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:state,size:32}},{binding:1,resource:{buffer:a}},{binding:2,resource:{buffer:b}}]})
  const first=bind(ground,work[0]),swap=[bind(work[0],work[1]),bind(work[1],work[0])]
  const out=device.createBindGroup({layout:sink,entries:[{binding:0,resource:texture.createView()}]})
  const last=[0,0,0]
  let updates=0
  // Draws the map again once the light has turned a little.
  function update(encoder,key){
    if(updates&&Math.hypot(key[0]-last[0],key[1]-last[1],key[2]-last[2])<RIDGES.turn)return false
    for(let i=0;i<3;i++)last[i]=key[i]
    const flat=Math.max(1e-4,Math.hypot(key[0],key[2])),rise=key[1]/flat*cell
    // Under a high sun the longest shadow is short.
    const rounds=rise>0?Math.min(most,Math.max(1,Math.ceil(Math.log2(g.relief/rise+2)))):most
    const data=new ArrayBuffer(256*(rounds+1)),f=new Float32Array(data),n=new Int32Array(data)
    for(let i=0;i<=rounds;i++){
      f.set([key[0]/flat,key[2]/flat,2**i,rise],i*64)
      n.set([nx,nz],i*64+4)
      f.set([cell*.00465/flat,RIDGES.soft],i*64+6)
    }
    device.queue.writeBuffer(state,0,data)
    const pass=encoder.beginComputePass({label:'Ridge shadows'}),x=Math.ceil(nx/8),z=Math.ceil(nz/8)
    pass.setPipeline(widen)
    for(let i=0;i<rounds;i++){
      pass.setBindGroup(0,i?swap[(i-1)%2]:first,[i*256])
      pass.dispatchWorkgroups(x,z)
    }
    pass.setPipeline(show)
    pass.setBindGroup(0,swap[(rounds-1)%2],[rounds*256]);pass.setBindGroup(1,out)
    pass.dispatchWorkgroups(x,z)
    pass.end()
    updates++
    return true
  }
  return {ready,texture,grid:[...g.origin,1/cell],update,stats:()=>({nx,nz,cell,updates}),bytes:nx*nz*20,
    dispose(){for(const v of [ground,...work,texture,state])v.destroy()}}
}
// The bits of a number as a half float.
function half(v){
  const s=v<0?0x8000:0,a=Math.abs(v)
  if(!(a>6.1e-5))return s
  const e=Math.min(15,Math.floor(Math.log2(a))),m=Math.round((a/2**e-1)*1024)
  return e===15&&m>=1023?s|0x7bff:s|(e+15<<10)+m
}
