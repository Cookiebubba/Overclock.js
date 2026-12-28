import {Matrix4} from "../../node_modules/three/build/three.webgpu.js"
import {pipelineAhead,pipelineNow} from './pipeline-ahead.js'

// Which cells of the kept maps of a sun a picture reads (shadow-ledger.js).
// The card looks at one pixel in 64 of the depth of the last picture and
// counts it for the map, or the two of them, that give it its shadow. The
// answer comes a few frames later. Until then, and for whoever turns round
// quickly, a cell counts as one that nobody reads.
const STEP=8,EVERY=4,MAPS=3

const code=n=>/* wgsl */`
struct Sun{a:vec4f,b:vec4f,z:vec4f,at:vec4f}
struct View{toWorld:mat4x4f,size:vec2u,shift:vec2u,suns:array<Sun,${MAPS}>,many:vec4u}
@group(0) @binding(0) var depth:texture_depth_2d;
@group(0) @binding(1) var<uniform> view:View;
@group(0) @binding(2) var<storage,read_write> counts:array<atomic<u32>>;
@compute @workgroup_size(8,8) fn count(@builtin(global_invocation_id) id:vec3u){
  let p=id.xy*${STEP}u+view.shift;
  if(any(p>=view.size)){return;}
  let z=textureLoad(depth,p,0);
  if(z>=1.0){return;}
  let far=view.toWorld*vec4f((vec2f(p)+0.5)/vec2f(view.size)*vec2f(2.0,-2.0)+vec2f(-1.0,1.0),z,1.0);
  let q=vec4f(far.xyz/far.w,1.0);
  // The finest map comes first. Where it is all that counts nobody reads the next.
  for(var k=0u;k<view.many.x;k++){
    let sun=view.suns[k];
    let at=vec2f(dot(sun.a,q),dot(sun.b,q));
    let out=max(max(abs(at.x*sun.at.w-1.0),abs(at.y*sun.at.w-1.0)),abs(dot(sun.z,q)));
    if(out>=0.99){continue;}
    let cell=vec2u(at+sun.at.xy);
    atomicAdd(&counts[(k*${n}u+min(cell.y,${n-1}u))*${n}u+min(cell.x,${n-1}u)],1u);
    if(out<sun.at.z){break;}
  }
}`

const counting=n=>['Who reads the sun maps, '+n,device=>
  ({layout:'auto',compute:{module:device.createShaderModule({label:'Who reads the sun maps',code:code(n)}),entryPoint:'count'}})]
export const readersAhead=(device,n)=>pipelineAhead(device,...counting(n))
export function shadowReaders(device,n){
  const pipeline=pipelineNow(device,...counting(n))
  const bytes=MAPS*n*n*4
  const counts=device.createBuffer({label:'Readers of the sun maps',size:bytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST})
  const answer=device.createBuffer({label:'Readers of the sun maps, read',size:bytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})
  const data=new ArrayBuffer(64+16+MAPS*64+16),floats=new Float32Array(data),words=new Uint32Array(data)
  const uniform=device.createBuffer({label:'Readers of the sun maps, view',size:data.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const toWorld=new Matrix4()
  let busy=false,frames=0,group=null,of=null,gone=false
  // maps: from the finest to the widest, each {ledger, camera, full}: the share
  // of its half width within which nothing but it is read.
  function look(depth,eye,maps){
    if(busy||frames++%EVERY)return false
    if(of!==depth){
      group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:depth.createView()},
        {binding:1,resource:{buffer:uniform}},{binding:2,resource:{buffer:counts}}]})
      of=depth
    }
    // From the eye: a place in a wide world would lose its last digits here.
    toWorld.copy(eye.matrixWorld).setPosition(0,0,0).multiply(eye.projectionMatrixInverse)
    floats.set(toWorld.elements)
    const turn=frames/EVERY|0
    words.set([depth.width,depth.height,turn*5%STEP,turn*3%STEP],16)
    const places=maps.map(({ledger:l,camera:c,full},k)=>{
      const e=c.matrixWorld.elements,m=l.metres,w=eye.matrixWorld.elements,range=2/(c.far-c.near)
      const along=k=>w[12]*e[k]+w[13]*e[k+1]+w[14]*e[k+2]
      const deep=e[12]*e[8]+e[13]*e[9]+e[14]*e[10]-along(8)
      floats.set([e[0]/m,e[1]/m,e[2]/m,along(0)/m-l.left,-e[4]/m,-e[5]/m,-e[6]/m,-along(4)/m-l.top,
        -e[8]*range,-e[9]*range,-e[10]*range,(deep-c.near)*range-1,l.left-l.x,l.top-l.y,full,2/l.side],20+16*k)
      return {ledger:l,x:l.x,y:l.y}
    })
    words[20+16*MAPS]=maps.length
    device.queue.writeBuffer(uniform,0,data)
    const encoder=device.createCommandEncoder({label:'Who reads the sun maps'})
    encoder.clearBuffer(counts)
    const pass=encoder.beginComputePass({label:'Who reads the sun maps'})
    pass.setPipeline(pipeline);pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(Math.ceil(depth.width/STEP/8),Math.ceil(depth.height/STEP/8))
    pass.end()
    encoder.copyBufferToBuffer(counts,0,answer,0,bytes)
    device.queue.submit([encoder.finish()])
    busy=true
    const all=1/(Math.ceil(depth.width/STEP)*Math.ceil(depth.height/STEP))
    answer.mapAsync(GPUMapMode.READ).then(()=>{
      const seen=new Uint32Array(answer.getMappedRange()).slice()
      answer.unmap()
      busy=false
      places.forEach(({ledger,x,y},k)=>{
        ledger.read=(i,j)=>(i-=x,j-=y,i<0||j<0||i>=n||j>=n?0:seen[(k*n+j)*n+i]*all)
      })
    },()=>{busy=gone})
    return true
  }
  return {look,dispose(){gone=busy=true;counts.destroy();answer.destroy();uniform.destroy()}}
}
