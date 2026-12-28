import {Box3,Matrix4,Vector3} from "../../node_modules/three/build/three.webgpu.js"

// Each envelope is an immutable set of world boxes for *all* positions
// of a caster, including shader displacement. Never forget a previous
// footprint during a page lifetime, even if the caster has left.
export function shadowRegions(camera,width,height){
  const clip=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
  const seen=new WeakSet(),rows=new Uint32Array(16),box=new Box3()
  const dx=Math.ceil(width/16),dy=Math.ceil(height/16)
  let full=false,cached=[]
  function mark(boxes){
    if(full)return
    if(!Array.isArray(boxes)||!boxes.length){full=true;return}
    if(seen.has(boxes))return
    seen.add(boxes)
    cached=null
    for(const bounds of boxes){
      if(!bounds?.isBox3||bounds.isEmpty()){full=true;return}
      const {min,max}=box.copy(bounds).applyMatrix4(clip)
      if(![min.x,min.y,max.x,max.y].every(Number.isFinite)){full=true;return}
      const x0=Math.max(0,Math.floor(((1+min.x)*width*.5-2)/dx))
      const x1=Math.min(15,Math.floor(((1+max.x)*width*.5+2)/dx))
      const y0=Math.max(0,Math.floor(((1-max.y)*height*.5-2)/dy))
      const y1=Math.min(15,Math.floor(((1-min.y)*height*.5+2)/dy))
      if(x0>x1||y0>y1)continue
      const mask=(2<<(x1-x0))-1
      for(let y=y0;y<=y1;y++)rows[y]|=mask<<x0
    }
  }
  function regions(){
    if(full)return null
    if(cached)return cached
    const rects=[]
    let area=0
    for(let j=0;j<16;){
      const mask=rows[j],top=j*dy
      do{j++}while(j<16&&mask===rows[j])
      if(!mask||top>=height)continue
      const h=Math.min(height,j*dy)-top
      for(let i=0;i<16;){
        if(!(mask&(1<<i))){i++;continue}
        const left=i*dx
        while(mask&(1<<i))i++
        const w=Math.min(width,i*dx)-left
        if(w<=0)continue
        area+=w*h
        rects.push({origin:[left,top,0],size:[w,h,1]})
      }
    }
    if(rects.length>20||area*4>=3*width*height){full=true;return null}
    return cached=rects
  }
  return {mark,regions}
}

// Only called by the explicit diagnostic, between rendered frames.
// Compare all four channels, including clear colour under old movers.
export async function checkShadowColour(device,{size,live,saved},restore){
  const [width,height]=size,pitch=Math.ceil(width*4/256)*256
  const plane=pitch*height
  const buffer=device.createBuffer({size:plane*3,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
  function copy(texture,i,encoder){
    encoder.copyTextureToBuffer({texture},{buffer,offset:i*plane,bytesPerRow:pitch},size)
  }
  try{
    const before=device.createCommandEncoder()
    copy(saved[0],0,before);copy(live[0],1,before)
    device.queue.submit([before.finish()])
    restore()
    const after=device.createCommandEncoder()
    copy(live[0],2,after)
    device.queue.submit([after.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    const data=new Uint32Array(buffer.getMappedRange())
    let changed=0
    for(let y=0;y<height;y++)for(let i=y*pitch/4,end=i+width;i<end;i++){
      if(data[i]!==data[i+plane/4])changed++
      if(data[i]!==data[i+plane/2])throw Error('Shadow colour mismatch at '+i)
    }
    return {changed,compared:width*height}
  }finally{
    buffer.destroy()
  }
}

// Compare depth in place, including depth24plus which cannot be mapped
// directly. Read only two counters back. The live page is never restored
// by this diagnostic, so it can also check that old movers disappeared.
// within: differences of up to so much are none.
export async function checkShadowDepth(device,{size,live,saved,within=0}){
  const [width,height]=size,owned=[]
  try{
    const copy=device.createTexture({size,format:saved[1].format,
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
    owned.push(copy)
    const counts=device.createBuffer({size:8,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC})
    owned.push(counts)
    const read=device.createBuffer({size:8,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})
    owned.push(read)
    const module=device.createShaderModule({code:`
      @group(0) @binding(0) var original:texture_depth_2d;
      @group(0) @binding(1) var current:texture_depth_2d;
      @group(0) @binding(2) var<storage,read_write> counts:array<atomic<u32>,2>;
      @compute @workgroup_size(8,8)
      fn compare(@builtin(global_invocation_id) id:vec3u){
        if(any(id.xy>=textureDimensions(original))){return;}
        let depth=textureLoad(original,id.xy,0);
        if(depth<1.){atomicAdd(&counts[0],1u);}
        if(abs(depth-textureLoad(current,id.xy,0))>${within}){atomicAdd(&counts[1],1u);}
      }`})
    const pipe=device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'compare'}})
    const bindings=device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[
      {binding:0,resource:copy.createView()},{binding:1,resource:live[1].createView()},
      {binding:2,resource:{buffer:counts}}]})
    const encoder=device.createCommandEncoder()
    encoder.copyTextureToTexture({texture:saved[1]},{texture:copy},size)
    const pass=encoder.beginComputePass()
    pass.setPipeline(pipe)
    pass.setBindGroup(0,bindings)
    pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8))
    pass.end()
    encoder.copyBufferToBuffer(counts,0,read,0,8)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const [occupied,changed]=new Uint32Array(read.getMappedRange())
    read.unmap()
    return {compared:width*height,occupied,changed}
  }finally{for(const resource of owned)resource.destroy()}
}

// A point in a directional map's last rendered projection. Work from
// the saved matrix even when the light has moved on to its next page.
// WebGPU's texture rows run downwards, opposite the light's Y axis.
export function shadowWindow(transform,[width,height],options,reversed=false){
  const {point,radius=1}=options??{}
  if(!Array.isArray(point)||point.length!==3||![...point].every(Number.isFinite)||
     !Number.isInteger(radius)||radius<0||radius>64)
    throw RangeError('Expected a finite world point and a shadow radius from 0 to 64 texels')
  const p=new Vector3().fromArray(point).applyMatrix4(transform)
  const x=Math.floor(p.x*width),y=Math.floor((1-p.y)*height)
  if(!(x>=0&&x<width&&y>=0&&y<height&&p.z>=0&&p.z<=1))
    throw RangeError('Point outside the sun map')
  const left=Math.max(0,x-radius),top=Math.max(0,y-radius)
  const w=Math.min(width,x+radius+1)-left,h=Math.min(height,y+radius+1)-top
  // Each row of the orthographic matrix gives UV or depth per metre.
  const e=transform.elements,span=i=>1/Math.hypot(e[i],e[i+4],e[i+8])
  const texel=[span(0)/width,span(1)/height],scale=span(2)*(reversed?-1:1)
  function report(samples){
    const offsets=[]
    for(let j=0;j<h;j++){
      const row=[]
      for(let i=0;i<w;i++){
        const z=samples[j*w+i]
        row.push(z===(reversed?0:1)?null:(p.z-z)*scale)
      }
      offsets.push(row)
    }
    return {origin:[left,top],pixel:[x,y],texel,offsets}
  }
  return {left,top,w,h,report}
}

// On demand between frames. Load only the requested live texels, even
// for depth24plus. Keep the bounds beside the samples in one buffer.
export async function readShadowWindow(device,texture,{left,top,w,h,report}){
  const bytes=w*h*4
  // The minimum storage binding includes one f32 after two vec2u
  // fields, rounded up to the struct's eight-byte alignment.
  const data=device.createBuffer({size:Math.max(24,16+bytes),
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC,mappedAtCreation:true})
  let read
  try{
    new Uint32Array(data.getMappedRange()).set([left,top,w,h])
    data.unmap()
    read=device.createBuffer({size:bytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})
    const module=device.createShaderModule({code:`
      struct Window { origin:vec2u, extent:vec2u, samples:array<f32> }
      @group(0) @binding(0) var current:texture_depth_2d;
      @group(0) @binding(1) var<storage,read_write> result:Window;
      @compute @workgroup_size(8,8)
      fn sampleDepth(@builtin(global_invocation_id) id:vec3u){
        if(any(id.xy>=result.extent)){return;}
        result.samples[id.y*result.extent.x+id.x]=textureLoad(current,result.origin+id.xy,0);
      }`})
    const pipe=device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'sampleDepth'}})
    const bindings=device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[
      {binding:0,resource:texture.createView()},{binding:1,resource:{buffer:data}}]})
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass()
    pass.setPipeline(pipe)
    pass.setBindGroup(0,bindings)
    pass.dispatchWorkgroups(Math.ceil(w/8),Math.ceil(h/8))
    pass.end()
    encoder.copyBufferToBuffer(data,16,read,0,bytes)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    return report(new Float32Array(read.getMappedRange()))
  }finally{read?.destroy();data.destroy()}
}
