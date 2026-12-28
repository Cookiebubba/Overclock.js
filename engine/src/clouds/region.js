import {cloudsWgsl} from './view.js'

// The light that the sky and its clouds give to the land around, for all
// that is far from the eye. The picture that lights a scene is taken at
// the eye. From above the clouds it shows deep blue sky where the land
// below lies under bright cloud, and inside a cloud it is white all round.
// So a few rays in every frame start from places spread over the country,
// half of them on low land and half at the height of the eye, or above the
// lowest clouds while the eye is under them. What they saw in the last
// second or two is the mean light at both heights.
export const REGION={cells:64,rays:64,reach:8000}
const FACES=6
const shader=/* wgsl */`
${cloudsWgsl}
// A height, and what the clear sky there has over the one at the eye.
struct Region { low: vec4f, high: vec4f, first: u32 }
@group(2) @binding(0) var<uniform> region: Region;
@group(2) @binding(1) var<storage,read_write> found: array<vec4f>;
// One minus the cosine of twenty degrees.
const RING = 0.06;
var<workgroup> light: array<vec4f,${REGION.rays}>;
var<workgroup> way: array<vec3f,${REGION.rays}>;
@compute @workgroup_size(${REGION.rays})
fn look_round(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let cell = (region.first+group.x)%${REGION.cells}u;
  let high = (cell&1u)==1u;
  // Places and directions, spread evenly over all the rays of one height.
  let q = fract(0.5+f32((cell>>1u)*${REGION.rays}u+i)*vec4f(0.8566748838,0.7338918566,0.6287067210,0.5385972572));
  let spot = vec2f(cos(q.x*6.2831853),sin(q.x*6.2831853))*sqrt(q.y)*${REGION.reach}.0;
  let y = select(q.z,q.z*2.0-1.0,high);
  let flat = sqrt(1.0-y*y);
  let turn = vec2f(cos(q.w*6.2831853),sin(q.w*6.2831853));
  var dir = vec3f(turn.x*flat,y,turn.y*flat);
  // One in four looks close to the light, where thin cloud shines most.
  if ((i&3u)==3u) {
    let side = normalize(cross(sky.key.xyz,select(vec3f(0,1,0),vec3f(1,0,0),abs(sky.key.y)>0.9)));
    let c = 1.0-q.z*RING;
    dir = sky.key.xyz*c+(side*turn.x+cross(sky.key.xyz,side)*turn.y)*sqrt(1.0-c*c);
  }
  let even = 1.0/(0.75+0.25*select(0.0,select(1.0,2.0,high)/RING,dot(dir,sky.key.xyz)>1.0-RING));
  let place = select(region.low,region.high,high);
  let p = vec3f(sky.eye.x+spot.x,place.w,sky.eye.z+spot.y);
  let hit = seen(p,dir,1e9,fract(q.x+q.w*7.0),0.0045,vec4f(max(sky.march.x,18.0),0.009,90.0,0.0),4);
  // The clear sky in the pictures is that of the eye's height.
  var rgb = max(clear_sky(dir)*hit.left*place.rgb+hit.rgb,vec3f(0))*even;
  if (!high&&dir.y<0.0) { rgb = vec3f(0); }
  // Nothing that is seen from afar stands inside a cloud.
  let weight = mix(1.0,0.02,smoothstep(-30.0,30.0,body(p).x));
  light[i] = vec4f(rgb,1.0)*weight;
  way[i] = dir;
  workgroupBarrier();
  if (i<${FACES}u) {
    // Light on a level surface that faces each of the six ways.
    let axis = vec3f(vec3u(i/2u)==vec3u(0,1,2))*select(1.0,-1.0,(i&1u)==1u);
    var sum = vec4f(0);
    for (var k = 0u; k < ${REGION.rays}u; k++) { sum += light[k]*vec4f(vec3f(max(0.0,dot(way[k],axis))),1.0); }
    found[cell*${FACES}u+i] = sum;
  }
}
`

export function cloudRegion(device,{space,air}){
  const C=GPUShaderStage.COMPUTE,B=GPUBufferUsage,bytes=REGION.cells*FACES*16
  const own=device.createBindGroupLayout({entries:[{binding:0,visibility:C,buffer:{}},{binding:1,visibility:C,buffer:{type:'storage'}}]})
  let pipeline,taken=null,gone=false
  const ready=device.createComputePipelineAsync({label:'Light of the land around',layout:device.createPipelineLayout({bindGroupLayouts:[space.layout,air.layout,own]}),
    compute:{module:device.createShaderModule({label:'Light of the land around',code:shader}),entryPoint:'look_round'}}).then(v=>{pipeline=v})
  const state=device.createBuffer({size:48,usage:B.UNIFORM|B.COPY_DST}),found=device.createBuffer({size:bytes,usage:B.STORAGE|B.COPY_SRC})
  const group=device.createBindGroup({layout:own,entries:[{binding:0,resource:{buffer:state}},{binding:1,resource:{buffer:found}}]})
  const spare=[0,1,2].map(()=>device.createBuffer({label:'Light of the land around',size:bytes,usage:B.MAP_READ|B.COPY_DST}))
  const data=new ArrayBuffer(48),f=new Float32Array(data),u=new Uint32Array(data)
  function draw(pass,{first,count,low,high}){
    f.set([...low.gain,low.y,...high.gain,Math.max(1,high.y)]);u[8]=first
    device.queue.writeBuffer(state,0,data)
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,space.group);pass.setBindGroup(1,air.group);pass.setBindGroup(2,group)
    pass.dispatchWorkgroups(count)
  }
  // Asks for what the rays have found so far. The answer comes some frames
  // later. While three questions are open there is no fourth.
  function copy(encoder){
    taken=spare.pop()??null
    if(taken)encoder.copyBufferToBuffer(found,0,taken,0,bytes)
  }
  function read(then){
    const buffer=taken
    taken=null
    if(!buffer)return
    buffer.mapAsync(GPUMapMode.READ).then(()=>{
      if(gone)return
      then(shares(new Float32Array(buffer.getMappedRange())))
      buffer.unmap()
      spare.push(buffer)
    },()=>{})
  }
  return {ready,draw,copy,read,bytes:bytes*4,dispose(){gone=true;for(const b of [state,found,...spare,taken])b?.destroy()}}
}

// The mean light on the six faces at both heights. Rays from the land only
// went up, so half as many directions were asked.
export function shares(sums){
  const out={low:[],high:[]}
  for(const [k,name] of ['low','high'].entries())for(let i=0;i<FACES;i++){
    const v=[0,0,0,0]
    for(let c=k;c<REGION.cells;c+=2)for(let j=0;j<4;j++)v[j]+=sums[(c*FACES+i)*4+j]
    out[name].push(v.slice(0,3).map(x=>v[3]>0?x/v[3]*2*Math.PI*(k+1):0))
  }
  return out
}

// What the land itself throws back on whatever faces it. "sunny" is the
// radiance of sunlit land in the open, "open" the share of it that is.
export function fromLand(low,{ground,sunny,open}){
  const up=low[2],back=ground.map((v,i)=>sunny[i]*open+v*up[i]/Math.PI)
  return low.map((v,i)=>v.map((x,c)=>x+back[c]*(i===3?Math.PI:i===2?0:Math.PI/2)))
}
