import {cloudsWgsl} from './view.js'

// The whole sky with its clouds as one small picture around the eye. It
// lights the scene, fills mirrors, and is the visible sky where a camera
// has no cloud picture of its own. Drawn a few scattered tiles at a time.
export const DOME={width:1024,above:288,below:96}
const height=DOME.above+DOME.below
const shader=/* wgsl */`
${cloudsWgsl}
struct Plan { first: u32, stride: u32, tiles: u32, seed: u32, ahead: vec4f }
@group(2) @binding(0) var<uniform> plan: Plan;
@group(2) @binding(1) var dome: texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn paint(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let tile = ((plan.first+group.x)*plan.stride)%plan.tiles;
  let cell = vec2u(tile%${DOME.width/8}u,tile/${DOME.width/8}u)*8u+local.xy;
  let turn = ((f32(cell.x)+0.5)/${DOME.width}.0-0.5)*6.2831853;
  let v = (f32(cell.y)+0.5-${DOME.below}.0)/select(${DOME.below}.0,${DOME.above}.0,cell.y>=${DOME.below}u);
  // Rows are closest at the horizon on both sides.
  let y = v*abs(v)*0.75+v*0.25;
  let r = sqrt(max(0.0,1.0-y*y));
  let dir = vec3f(cos(turn)*r,y,sin(turn)*r);
  let noise = fract(52.9829189*fract(dot(vec2f(cell)+5.588238*f32(plan.seed%64u),vec2f(0.06711056,0.00583715))));
  let hit = seen(sky.eye.xyz+plan.ahead.xyz,dir,1e9,noise,0.0045,vec4f(max(sky.march.x,18.0),0.009,90.0,0.0),4);
  textureStore(dome,cell,vec4f(max(clear_sky(dir)*hit.left+hit.rgb,vec3f(0)),hit.left));
}
`
// Picture coordinates of a direction, for the shaders of the scene.
export const domeRead=/* wgsl */`
fn cloudDome(dir: vec3f) -> vec2f {
  let y = clamp(dir.y,-1.0,1.0);
  let v = sign(y)*(sqrt(0.0625+3.0*abs(y))-0.25)/1.5;
  let row = ${DOME.below}.0+v*select(${DOME.below}.0,${DOME.above}.0,y>=0.0);
  return vec2f(atan2(dir.z,dir.x)/6.2831853+0.5,row/${height}.0);
}
`

export function cloudDome(device,{space,air}){
  const C=GPUShaderStage.COMPUTE,V=GPUTextureUsage,tiles=DOME.width/8*height/8
  // A stride with no common factor visits every tile once, far apart.
  let stride=Math.round(tiles*.618)
  const gcd=(a,b)=>b?gcd(b,a%b):a
  while(gcd(stride,tiles)>1)stride++
  const own=device.createBindGroupLayout({entries:[{binding:0,visibility:C,buffer:{}},{binding:1,visibility:C,storageTexture:{format:'rgba16float'}}]})
  let pipeline
  const ready=device.createComputePipelineAsync({label:'Cloud dome',layout:device.createPipelineLayout({bindGroupLayouts:[space.layout,air.layout,own]}),
    compute:{module:device.createShaderModule({label:'Cloud dome',code:shader}),entryPoint:'paint'}}).then(v=>{pipeline=v})
  const texture=device.createTexture({label:'Cloudy sky',size:[DOME.width,height],format:'rgba16float',usage:V.STORAGE_BINDING|V.TEXTURE_BINDING|V.COPY_SRC})
  const state=device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const group=device.createBindGroup({layout:own,entries:[{binding:0,resource:{buffer:state}},{binding:1,resource:texture.createView()}]})
  let next=0,laps=0
  const plan=new ArrayBuffer(32),counts=new Uint32Array(plan),place=new Float32Array(plan)
  // True when every tile has been visited since the last time. "ahead" is
  // where the eye will be, in metres from here, when the picture is used.
  function draw(pass,share,ahead=[0,0,0]){
    if(share>=1)next=0
    const n=Math.min(tiles-next,Math.max(1,Math.ceil(tiles*share)))
    counts.set([next,stride,tiles,laps]);place.set(ahead,4)
    device.queue.writeBuffer(state,0,plan)
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,space.group);pass.setBindGroup(1,air.group);pass.setBindGroup(2,group)
    pass.dispatchWorkgroups(n)
    next+=n
    if(next<tiles)return false
    next=0;laps++
    return true
  }
  return {ready,texture,draw,get laps(){return laps},get progress(){return next/tiles},bytes:DOME.width*height*8,dispose(){texture.destroy();state.destroy()}}
}
