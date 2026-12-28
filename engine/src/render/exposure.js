// Meter the *linear* scene colour, before presentation, UI or exposure.
// A small centre-weighted histogram includes the foreground even when
// bright sky or a few very bright lamps occupy part of the frame.
const bins=96,low=-18,perStop=4
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const fraction=v=>Number.isFinite(v)&&v>=0&&v<=1

export function exposureSettings(input={}){
  const {target=.07,min=.85,max=8,strength=.8,percentiles=[.08,.78],
    skyWeight=.2,open=1.7,close=3.1,interval=.08,cloudMin=.7*min}=input
  if(![target,min,max,open,close,interval,cloudMin].every(x=>Number.isFinite(x)&&x>0)||
    min>max||cloudMin>min||!fraction(strength)||!fraction(skyWeight)||
    !Array.isArray(percentiles)||percentiles.length!==2||!percentiles.every(fraction)||
    !(percentiles[0]<percentiles[1]))throw RangeError('Invalid camera exposure')
  return {mode:'camera',target,min,max,strength,percentiles:[...percentiles],skyWeight,open,close,interval,cloudMin}
}

// Fractional end bins avoid jumps when samples move through a cutoff.
// Return a relative gain. The authored exposure remains the base.
// "min" suits land. Sunlit cloud is several times as bright, and where it
// fills the view it would drown in white. There the gain may fall as far as
// "cloudMin". "clouds" is the share of the metered light behind cloud.
export function meterReading(histogram,settings,colour,clouds=0){
  if(histogram.length!==bins||colour&&colour.length!==bins)throw RangeError('Invalid light histogram')
  const total=histogram.reduce((sum,n)=>sum+n,0)
  if(!total)return null
  const {target,min,max,strength,cloudMin,percentiles:[a,b]}=settings
  let start=0,sum=0,cool=0
  for(let i=0;i<bins;i++){
    const end=start+histogram[i]
    const weight=Math.max(0,Math.min(end,b*total)-Math.max(start,a*total))
    sum+=weight*(low+(i+.5)/perStop)
    // Count the colour of exactly the part that set the exposure.
    if(colour&&weight)cool+=weight*colour[i]/histogram[i]
    start=end
  }
  const luminance=2**(sum/((b-a)*total))
  const full=clamp((clouds-.3)/.5,0,1),least=min*(cloudMin/min)**(full*full*(3-2*full))
  const reading={luminance,gain:clamp((target/luminance)**strength,least,max)}
  if(colour)reading.cool=clamp(cool/((b-a)*total),0,1)
  return reading
}

// Rates are stops per second. A discontinuity invalidates outstanding
// samples. Until the first reading arrives hold the last known value.
export function iris(settings){
  const {open,close,interval}=settings
  let value=0,reading=null,epoch=0,cool=0,left=0
  return {
    get epoch(){return epoch},
    get cool(){return cool},
    reset(){epoch++;reading=null},
    measure(histogram,id=epoch,colour,clouds=0){
      if(id!==epoch)return false
      const next=meterReading(histogram,settings,colour,clouds)
      if(!next)return false
      if(!reading){
        value=Math.log2(next.gain)
        cool=next.cool??0
      }
      reading=next
      left=1.5*interval
      return true
    },
    step(seconds){
      if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Invalid exposure interval')
      if(reading){
        // A reading comes every few frames. Take until about the next one to
        // get there, or a light that changes evenly makes the picture throb.
        const share=seconds<left?seconds/left:1
        left=Math.max(0,left-seconds)
        value+=clamp((Math.log2(reading.gain)-value)*share,-close*seconds,open*seconds)
        if(reading.cool!=null)cool+=(reading.cool-cool)*(-Math.expm1(-4*seconds))
      }
      return 2**value
    },
    stats:()=>({gain:2**value,goal:reading?.gain??null,luminance:reading?.luminance??null})
  }
}

// Whatever moves the camera more than a metre a frame counts as a cut, so a
// fast flight is one in every frame. Its scene goes on, and the meter needs
// a few frames for a reading. Only a cut after a calm second is a new scene.
export function newScene(){
  let calm=Infinity
  return (seconds,cut)=>{
    const fresh=cut&&calm>1
    calm=cut?0:calm+seconds
    return fresh
  }
}

// The extra votes travel with the same asynchronous read. Use the
// measured sky for the actual white, never the colour of the terrain.
// A green canopy, a warm lamp and the sky itself should not qualify, nor
// should a cloud.
const blueVote=/* wgsl */`
  if (z!=clear) {
    let c=rgb/max(lum,1e-6);
    let blue=smoothstep(.08,.60,c.b-c.r)*smoothstep(-.05,.38,c.b-c.g)*smoothstep(-.06,.24,c.g-c.r);
    atomicAdd(&counts[${bins}u+bin],u32(round(weight*blue*(1.0-cloud))));
  }
`
// A picture drawn over the scene, such as clouds, counts as well. Its share
// is the last number.
const numbers=colour=>(colour?bins*2:bins)+1
const meterShader=(colour,over)=>/* wgsl */`
${over?'@group(0) @binding(3) var over: texture_2d<f32>;':''}
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var<storage,read_write> counts: array<atomic<u32>,${numbers(colour)}>;
override sky: f32;
override clear: f32;

@compute @workgroup_size(8,8)
fn meter(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy)+0.5)/vec2f(96.0,64.0);
  let pixel = vec2i(uv*vec2f(textureDimensions(image)));
  var rgb = textureLoad(image,pixel,0).rgb;
  var cloud = 0.0;
  ${over?`let front = textureLoad(over,vec2i(uv*vec2f(textureDimensions(over))),0);
  rgb = rgb*front.a+front.rgb;
  cloud = 1.0-front.a;`:''}
  let lum = dot(rgb,vec3f(0.2126,0.7152,0.0722));
  if (!(lum>=0.0 && lum<=65504.0)) { return; }
  let z = textureLoad(depth,pixel,0);
  let delta = uv-vec2f(0.5,0.55);
  let weight = 256.0/(1.0+7.0*dot(delta,delta)) * select(1.0,sky,z==clear);
  let stop = log2(max(lum,exp2(${low}.0)));
  let bin = u32(clamp((stop-(${low}.0))*${perStop}.0,0.0,${bins-1}.0));
  atomicAdd(&counts[bin],u32(round(weight)));${colour?blueVote:''}
  ${over?`atomicAdd(&counts[${numbers(colour)-1}],u32(round(weight*cloud)));`:''}
}
`

// One small asynchronous read, at most one outstanding. Never wait for
// the meter in the frame loop. The submitted clock includes its compute.
export async function cameraExposure(renderer,pass,input,colour=false,over=null){
  const bytes=numbers(colour)*4
  const settings=exposureSettings(input),lens=iris(settings),fresh=newScene()
  if(!pass?.renderTarget?.depthTexture)throw Error('Camera exposure requires an HDR pass with depth')
  const {backend}=renderer,{device}=backend
  const module=device.createShaderModule({label:'Camera light meter',code:meterShader(colour,!!over)})
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'meter',
    constants:{sky:settings.skyWeight,clear:renderer.reversedDepthBuffer?0:1}}})
  const U=GPUBufferUsage
  const counts=device.createBuffer({label:'Light histogram',size:bytes,usage:U.STORAGE|U.COPY_DST|U.COPY_SRC})
  const read=device.createBuffer({label:'Light meter return',size:bytes,usage:U.MAP_READ|U.COPY_DST})
  let source,z,front,bind,waiting=null,closed=false,failure,elapsed=Infinity,samples=0,accepted=0
  function reset(){lens.reset();elapsed=Infinity}
  function step(dt,cut=false){
    if(failure)throw failure
    if(fresh(dt,cut))reset()
    elapsed+=dt
    return lens.step(dt)
  }
  function submit(){
    if(closed||waiting||elapsed<settings.interval)return
    const {texture,depthTexture}=pass.renderTarget
    const image=backend.get(texture).texture,depth=backend.get(depthTexture).texture
    if(!image||!depth)throw Error('Light meter missing scene colour or depth')
    const layer=over?.()
    if(over&&!layer)return
    if(source!==image||depth!==z||front!==layer){
      source=image;z=depth;front=layer
      bind=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:image.createView()},{binding:1,resource:depth.createView({aspect:'depth-only'})},
        {binding:2,resource:{buffer:counts}},...(layer?[{binding:3,resource:layer.createView()}]:[])]})
    }
    const encoder=device.createCommandEncoder()
    encoder.clearBuffer(counts)
    const compute=encoder.beginComputePass({label:'Camera light meter'})
    compute.setPipeline(pipeline);compute.setBindGroup(0,bind)
    compute.dispatchWorkgroups(12,8)
    compute.end()
    encoder.copyBufferToBuffer(counts,0,read,0,bytes)
    device.queue.submit([encoder.finish()])
    samples++
    const epoch=lens.epoch
    elapsed=0
    waiting=read.mapAsync(GPUMapMode.READ).then(()=>{
      if(closed)return
      try{
        const values=new Uint32Array(read.getMappedRange()),light=values.subarray(0,bins)
        const total=light.reduce((sum,n)=>sum+n,0),clouds=total?values.at(-1)/total:0
        if(lens.measure(light,epoch,colour?values.subarray(bins,bins*2):null,clouds))accepted++
      }
      finally{read.unmap()}
    }).catch(e=>{if(!closed)failure=e}).finally(()=>{waiting=null})
  }
  return {step,submit,reset,ready:()=>waiting,get cool(){return colour?lens.cool:null},
    stats:()=>({...lens.stats(),samples,accepted,settings,pending:!!waiting}),
    dispose(){closed=true;counts.destroy();read.destroy()}}
}
