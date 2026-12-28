// Rain and snow around the eye. Farther off they are part of the clouds'
// own picture, as curtains and as mist. Close by one sees single drops.
//
// Each drop is a line as long as the way it falls while a shutter is open,
// seen from the eye, so it leans with the wind and streams past a runner.
// Drops have no memory: a number says where one is in a box that moves with
// the eye, and one that leaves on one side comes back on the other. Three
// boxes, each larger than the last, hold about as many drops on the screen.
// They are laid over the finished picture, because anti-aliasing would take
// them for noise.
//
// The rain does not know what a game has built. A game with roofs gives a
// function that says how high up the rain ends over a place. It is asked for a
// field of small squares around the eye, a few in each frame as the eye moves.
//
// Drops burst where they land. A new splash looks at a random pixel of the
// scene. If firm and fairly level ground is there, it stays at that place in
// the world for the fifth of a second that its droplets fly. So it needs to
// know nothing of the scene but its depth, and blades of grass throw none.
const BOXES=[9,25,66]            // metres
const SIZES=[.78,.92,1.05,1.25]  // drops of four sizes, against the usual one
const SHUTTER=1/45,QUICK=1/110   // seconds, for rain and for snow
const FIELD=64,CELL=.5,ASKS=96
const SPLASHES=8192,PIECES=8     // at a time, and a crown and droplets of each
const RATE=60                    // looks of a free one for a new place, a second
const DENSE=150                  // in the hardest rain, on a square metre in a second close by
const BYTES=64+12*16+4*16+4*16+64+3*16

const shader=/* wgsl */`
struct Rain {
  world: mat4x4f,           // a way from the eye into clip space
  boxes: array<vec4f,12>,   // where the drops of each box and size have come to
  moves: array<vec4f,4>,    // how far a drop of each size comes, and how wide it is
  middle: vec4f,            // of the boxes, seen from the eye, in shares of a box. How strong
  screen: vec4f,            // width and height, pixels that a metre has a metre away, share of snow
  tune: vec4f,              // clear depth, nearest distance, turn of the flakes, whether there are roofs
  seat: vec4f,              // the eye in the field of roofs, in its squares, and its height
  back: mat4x4f,            // from clip space to a way from the eye
  eye: vec4f,               // in the world, and the seconds since the last picture
  bursts: vec4f,            // looks for a place, splashes for each square metre a look stands for, how hard, a number for this picture
  wind: vec4f,              // x, z, pixels of the depth picture that a metre has a metre away
}
struct Splash {
  place: vec3f,             // in the world
  age: f32,                 // from 0 to 1
  rate: f32,                // ages in a second
  size: f32,
  seed: f32,
  room: f32,
}
@group(0) @binding(0) var<uniform> rain: Rain;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var roofs: texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> splashes: array<Splash>;
@group(0) @binding(4) var<storage,read> landed: array<Splash>;
// Which of them are to be seen, behind the four numbers of a draw.
struct List { corners: u32, pieces: atomic<u32>, first: vec2u, ids: array<u32> }
struct Seen { corners: u32, pieces: u32, first: vec2u, ids: array<u32> }
@group(0) @binding(5) var<storage,read_write> list: List;
@group(0) @binding(6) var<storage,read> seen: Seen;
struct Drop {
  @builtin(position) at: vec4f,
  @location(0) line: vec4f,                        // pixels across and along, half its width, half its length
  @location(1) @interpolate(flat) strength: f32,
  @location(2) @interpolate(flat) soft: f32,       // from a streak to a flake, and 2 for a crown
}
const SIZE = array<f32,3>(${BOXES.map(v=>v.toFixed(1)).join()});
const TAKES = array<u32,8>(2,1,2,0,2,1,2,1);
const SHOWS = array<f32,3>(0.3,0.2,0.14);
fn three(i: u32) -> vec3f {
  var v = vec3u(i,i*7919u+13u,i*104729u+7u)*1664525u+1013904223u;
  v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
  v ^= v>>vec3u(16u);
  v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
  return vec3f(v>>vec3u(8u))/16777216.0;
}
// Whether something is built over a place, seen from the eye.
fn covered(p: vec3f) -> bool {
  if (rain.tune.w<0.5||any(abs(p.xz)>=vec2f(${(FIELD/2-1.5)*CELL}))) { return false; }
  let place = vec2i(floor(rain.seat.xy+p.xz/${CELL}))&vec2i(${FIELD-1});
  return p.y+rain.seat.z<textureLoad(roofs,place,0).x;
}
// A line on the screen from one end to the other, with a rim.
fn streak(k: u32, a: vec4f, b: vec4f, half: f32, strength: f32, soft: f32) -> Drop {
  var out: Drop;
  let screen = rain.screen.xy*0.5;
  let pa = a.xy/a.w*screen;
  let pb = b.xy/b.w*screen;
  let l = length(pb-pa);
  let along = select(vec2f(0.0,1.0),(pb-pa)/max(l,1e-4),l>0.05);
  let e = f32(k>>1u);
  let s = f32(k&1u)*2.0-1.0;
  let reach = l*0.5+half+1.0;
  let across = s*(half+1.0);
  let p = (pa+pb)*0.5+along*((e*2.0-1.0)*reach)+vec2f(-along.y,along.x)*across;
  let c = mix(a,b,e);
  out.at = vec4f(p/screen*c.w,c.z,c.w);
  out.line = vec4f(across,(e*2.0-1.0)*reach,half,l*0.5+half);
  out.strength = strength;
  out.soft = soft;
  return out;
}
@vertex fn fall(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Drop {
  var out: Drop;
  out.at = vec4f(2.0,2.0,0.5,1.0);
  let box = TAKES[i&7u];
  let size = (i>>3u)&3u;
  let snow = rain.screen.w;
  let own = three(i);
  let q = fract(own+rain.boxes[box*4u+size].xyz)-0.5;
  var head = (q+rain.middle.xyz)*SIZE[box];
  // A flake sails to and fro.
  let turn = rain.tune.z*(0.7+0.6*own.x)+own.z*40.0;
  head += vec3f(sin(turn),0.0,cos(turn*0.83+own.y*9.0))*(0.22*snow);
  let far = length(head);
  let a = rain.world*vec4f(head,1.0);
  let b = rain.world*vec4f(head-rain.moves[size].xyz,1.0);
  if (min(a.w,b.w)<rain.tune.y||covered(head)) { return out; }
  let l = length((b.xy/b.w-a.xy/a.w)*rain.screen.xy)*0.5;
  let true_ = rain.moves[size].w*rain.screen.z/far;
  let half = max(true_,0.9)*0.5;
  // Rain comes in sheets, a few metres from the next.
  let sheet = own.x*6.2832*SIZE[box]/9.0;
  let gust = 0.72+0.28*sin(sheet+2.0*sin(own.z*6.2832*SIZE[box]/13.0));
  let edge = 1.0-smoothstep(0.8,1.0,2.0*max(abs(q.x),max(abs(q.y),abs(q.z))));
  // A flake is as white as what lights it, but smeared by its own movement.
  let white = pow(2.0*half/(l+2.0*half),0.7);
  let strength = rain.middle.w*mix(SHOWS[box]*gust,white,snow)*edge*pow(min(1.0,true_/(2.0*half)),mix(0.45,0.8,snow))*smoothstep(0.35,1.3,far);
  if (strength<0.004) { return out; }
  return streak(k,a,b,half,strength,snow);
}
// Where a pixel of the scene stands, seen from the eye.
fn stands(pixel: vec2i) -> vec3f {
  let size = vec2f(textureDimensions(depth));
  let at = clamp(pixel,vec2i(0),vec2i(size)-1);
  let uv = (vec2f(at)+0.5)/size;
  let q = rain.back*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,textureLoad(depth,at,0),1.0);
  return q.xyz/q.w;
}
fn show(id: u32) { list.ids[atomicAdd(&list.pieces,${PIECES}u)/${PIECES}u] = id; }
const REACH = 24.0;
@compute @workgroup_size(64) fn land(@builtin(global_invocation_id) id: vec3u) {
  var s = splashes[id.x];
  if (s.age<1.0&&s.rate>0.0) {
    s.age += rain.eye.w*s.rate;
    splashes[id.x].age = s.age;
    if (s.age<1.0) { show(id.x); return; }
  }
  let size = vec2f(textureDimensions(depth));
  let first = u32(rain.bursts.w)*65536u+id.x*8u;
  let looks = min(6u,u32(rain.bursts.x+three(first+7u).x));
  for (var k = 0u; k < looks; k++) {
    let own = three(first+k);
    let pixel = vec2i(own.xy*size);
    if (textureLoad(depth,pixel,0)==rain.tune.x) { continue; }
    let p = stands(pixel);
    let far = length(p);
    if (far>REACH||far<0.5) { continue; }
    // Ground is even over a few pixels. Grass, rims and folds are not.
    let r = stands(pixel+vec2i(3,0));
    let l = stands(pixel-vec2i(3,0));
    let u = stands(pixel-vec2i(0,3));
    let d = stands(pixel+vec2i(0,3));
    let across = r-l;
    let along = u-d;
    if (length(r+l-2.0*p)>0.2*length(across)||length(u+d-2.0*p)>0.3*length(along)) { continue; }
    var n = normalize(cross(across,along));
    n *= -sign(dot(n,p));
    if (n.y<0.75) { continue; }
    // A pixel far away stands for more ground than one close by. There the
    // splashes are smaller than pixels, and fewer do.
    let ground = far*far/(rain.wind.z*rain.wind.z*max(0.02,-dot(n,p)/far)*(1.0+far*far/81.0));
    let more = three(first+k+0x400000u);
    if (own.z>ground*rain.bursts.y||covered(p)) { continue; }
    let big = (0.45+0.55*more.x*more.x)*(0.5+0.5*rain.bursts.z);
    splashes[id.x] = Splash(rain.eye.xyz+p,more.z*rain.eye.w*2.45/big,2.45/big,big,more.y,0.0);
    show(id.x);
    return;
  }
}
// A crown that stands up for a moment, and droplets that fly out of it.
@vertex fn burst(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Drop {
  var out: Drop;
  out.at = vec4f(2.0,2.0,0.5,1.0);
  let s = landed[seen.ids[i/${PIECES}u]];
  let piece = i%${PIECES}u;
  let own = three(u32(s.seed*16000000.0)+piece*977u);
  let t = s.age/s.rate;
  let root = s.place-rain.eye.xyz;
  let far = length(root);
  var head = root;
  var tail = root;
  var wide = 0.008*s.size;
  var strength = 0.0;
  var soft = 0.4;
  if (piece==0u) {
    soft = 2.0;
    head.y += 0.05*s.size*sin(3.1416*min(1.0,t/0.1));
    wide = s.size*mix(0.01,0.042,min(1.0,t/0.1));
    strength = 0.75*smoothstep(0.0,0.01,t)*(1.0-smoothstep(0.03,0.1,t));
  } else {
    // Most leave steeply, and hang together with the crown at first.
    let up = 2.0*s.size*(0.4+0.6*own.y);
    let aside = up*(0.1+0.6*own.z*own.z);
    let turn = (own.x+f32(piece))*0.8976;
    let v = vec3f(cos(turn)*aside+rain.wind.x*0.05,up,sin(turn)*aside+rain.wind.y*0.05);
    let lands = 2.0*up/9.81;
    if (t>lands) { return out; }
    let before = max(0.0,t-0.011)*smoothstep(0.015,0.07,t);
    head += v*t-vec3f(0.0,4.905*t*t,0.0);
    tail += v*before-vec3f(0.0,4.905*before*before,0.0);
    let more = three(u32(s.seed*16000000.0)+piece*977u+0x200000u);
    wide = 0.001+0.0022*more.x*more.x;
    strength = (0.55+0.45*more.x)*smoothstep(0.0,0.012,t)*(1.0-t/lands);
  }
  let a = rain.world*vec4f(head,1.0);
  let b = rain.world*vec4f(tail,1.0);
  if (min(a.w,b.w)<rain.tune.y) { return out; }
  let true_ = wide*rain.screen.z/far;
  let half = max(true_,0.9)*0.5;
  strength *= pow(min(1.0,true_/(2.0*half)),0.45)*(1.0-smoothstep(0.25*REACH,REACH,far));
  return streak(k,a,b,half,strength,soft);
}
@fragment fn shine(in: Drop) -> @location(0) f32 {
  let all = vec2f(textureDimensions(depth));
  let z = textureLoad(depth,vec2i(in.at.xy*all/rain.screen.xy),0);
  // A lens that counts from far to near has a clear depth of 0.
  if ((in.at.z-z)*(rain.tune.x-0.5)>0.0) { discard; }
  // A crown is narrow at its foot and hollow.
  if (in.soft>1.5) {
    let h = clamp(0.5-0.5*in.line.y/in.line.w,0.0,1.0);
    let aside = abs(in.line.x)/((in.line.z+0.5)*mix(0.35,1.0,h));
    return in.strength*(1.0-smoothstep(0.7,1.2,aside))*(0.4+0.6*smoothstep(0.1,0.8,aside))*(1.0-0.8*h*h*h);
  }
  // A streak is sharp at its sides and thins out towards its ends. A flake
  // is soft all round.
  let side = clamp(in.line.z+0.5-abs(in.line.x),0.0,1.0);
  let end = clamp(in.line.w-abs(in.line.y)+0.5,0.0,1.0);
  let thin = 1.0-0.75*pow(min(1.0,abs(in.line.y)/in.line.w),3.0);
  let off = length(vec2f(in.line.x,max(0.0,abs(in.line.y)-in.line.w+in.line.z)))/(in.line.z+0.4);
  return mix(side*end*thin,1.0-smoothstep(0.2,1.0,off),in.soft)*in.strength;
}
`

// How fast rain falls that feels like that, and how wide its drops are.
export function dropOf(rain,snow=0){
  const wet=Math.sqrt(Math.max(0,rain))
  return {fall:(4.2+4.6*wet)*(1-snow)+1.25*snow,wide:(.0016+.0014*wet)*(1-snow)+.006*snow}
}

// Draws into a picture of its own that says how much of each pixel the drops
// cover, "light" is what they show there.
export function rainView(device){
  const U=GPUBufferUsage,state=device.createBuffer({label:'Rain',size:BYTES,usage:U.UNIFORM|U.COPY_DST})
  const values=new Float32Array(BYTES/4),travel=[[0,0,0],[0,0,0],[0,0,0],[0,0,0]]
  const layout=device.createBindGroupLayout({label:'Rain',entries:[{binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{}},
    {binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'depth'}},
    {binding:2,visibility:GPUShaderStage.VERTEX,texture:{sampleType:'unfilterable-float'}}]})
  // The same for the splashes, once to find places for them and once to draw.
  const S=GPUShaderStage,settling=device.createBindGroupLayout({label:'Rain that lands',entries:[{binding:0,visibility:S.COMPUTE,buffer:{}},
    {binding:1,visibility:S.COMPUTE,texture:{sampleType:'depth'}},{binding:2,visibility:S.COMPUTE,texture:{sampleType:'unfilterable-float'}},
    {binding:3,visibility:S.COMPUTE,buffer:{type:'storage'}},{binding:5,visibility:S.COMPUTE,buffer:{type:'storage'}}]})
  const bursting=device.createBindGroupLayout({label:'Splashes',entries:[{binding:0,visibility:S.VERTEX|S.FRAGMENT,buffer:{}},
    {binding:1,visibility:S.FRAGMENT,texture:{sampleType:'depth'}},{binding:4,visibility:S.VERTEX,buffer:{type:'read-only-storage'}},
    {binding:6,visibility:S.VERTEX,buffer:{type:'read-only-storage'}}]})
  const splashes=device.createBuffer({label:'Splashes',size:SPLASHES*32,usage:U.STORAGE|U.COPY_SRC})
  const list=device.createBuffer({label:'Splashes to be seen',size:16+SPLASHES*4,usage:U.STORAGE|U.INDIRECT|U.COPY_DST}),none=Uint32Array.of(4,0,0,0)
  const module=device.createShaderModule({label:'Rain',code:shader})
  const light=[0,0,0]
  const field=device.createTexture({label:'Roofs',size:[FIELD,FIELD],format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
  const heights=new Float32Array(FIELD*FIELD),asked=new Int32Array(FIELD*FIELD*2).fill(2**30)
  let pipes=null,made=null,target=null,view=null,on=false,now=null,strength=0,snow=0,turn=0,drawn=0,count=0,bursts=0,gone=0,seat=null,covered=false
  const flow=[0,0],speed=[0,0,0],order=[]
  for(let j=0;j<FIELD;j++)for(let i=0;i<FIELD;i++)order.push([i-FIELD/2,j-FIELD/2])
  order.sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))
  // Its shaders are made when it first rains.
  function build(){
    const lines=(entryPoint,layout)=>device.createRenderPipelineAsync({label:'Rain',layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
      vertex:{module,entryPoint},primitive:{topology:'triangle-strip'},
      fragment:{module,entryPoint:'shine',targets:[{format:'r8unorm',blend:{color:{srcFactor:'one',dstFactor:'one-minus-src'},alpha:{srcFactor:'one',dstFactor:'one'}}}]}})
    made??=Promise.all([lines('fall',layout),lines('burst',bursting),
      device.createComputePipelineAsync({label:'Rain that lands',layout:device.createPipelineLayout({bindGroupLayouts:[settling]}),compute:{module,entryPoint:'land'}})]).then(v=>{pipes=v})
  }
  // The squares of the field that the eye has come closer to since they were
  // last asked for, nearest first, and now and then one that is known, in
  // case something was built.
  let round=0,told=null
  function ask(roofs,[x,,z]){
    if(roofs!==told){told=roofs;asked.fill(2**30)}
    const u=Math.floor(x/CELL),v=Math.floor(z/CELL)
    let left=ASKS,changed=false
    const look=(i,j)=>{
      const k=(j&FIELD-1)*FIELD+(i&FIELD-1),h=roofs((i+.5)*CELL,(j+.5)*CELL)??-1e9
      asked[k*2]=i;asked[k*2+1]=j
      if(heights[k]!==h){heights[k]=h;changed=true}
    }
    for(const [a,b] of order){
      const i=u+a,j=v+b,k=(j&FIELD-1)*FIELD+(i&FIELD-1)
      if(asked[k*2]===i&&asked[k*2+1]===j)continue
      look(i,j)
      if(--left===0)break
    }
    for(let n=0;n<8&&left>0;n++){const [a,b]=order[round++%order.length];look(u+a,v+b)}
    if(changed)device.queue.writeTexture({texture:field},heights,{bytesPerRow:FIELD*4},[FIELD,FIELD])
  }
  // eye: in the world. rain: 0 to 1 as it feels there, snow: the share of it
  // that is snow, wind {x,z} in metres a second, time in seconds, shine: the
  // mean light from all sides, roofs: a function of x and z that says how high
  // up the rain ends there, or null.
  function update({eye,time,cut=false,rain=0,snow:white=0,wind={x:0,z:0},shine=[0,0,0],roofs=null}){
    const passed=now==null?0:Math.max(0,Math.min(.1,time-now)),fresh=cut||!seat||Math.hypot(...eye.map((v,k)=>v-seat[k]))>150
    now=time;gone+=passed
    for(let k=0;k<3;k++){
      const v=fresh||!passed?0:Math.max(-60,Math.min(60,(eye[k]-seat[k])/passed))
      speed[k]=fresh?0:passed?speed[k]+(v-speed[k])*(1-Math.exp(-passed*14)):speed[k]
    }
    seat=[...eye]
    strength+=(rain-strength)*(1-Math.exp(-passed*1.5))
    if(fresh||strength<.01&&rain===0)strength=rain
    snow=white
    on=false
    if(strength<.004)return
    build()
    covered=!!roofs
    if(roofs)ask(roofs,seat)
    turn=(turn+passed*2.2)%6283.185
    flow[0]=wind.x;flow[1]=wind.z
    const {fall}=dropOf(strength,snow)
    SIZES.forEach((size,i)=>{
      travel[i][0]+=wind.x*passed;travel[i][1]-=fall*size*passed;travel[i][2]+=wind.z*passed
      // All boxes fit into this way a whole number of times.
      for(let k=0;k<3;k++)travel[i][k]%=BOXES[0]*BOXES[1]*BOXES[2]
    })
    // A drop is a lens. It shows the wide world behind it upside down, the
    // sky as well as the ground.
    shine.forEach((v,i)=>{light[i]=v*(.8+.2*snow)})
  }
  // Into its own picture, as large as the finished one.
  function draw({world,rays,forward,lens,near,depth,clear,size:[w,h],most}){
    if(strength<.004||!pipes)return
    if(target?.width!==w||target.height!==h){
      target?.destroy()
      target=device.createTexture({label:'Rain',size:[w,h],format:'r8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC})
      view=target.createView()
    }
    const {fall,wide}=dropOf(strength,snow),part=v=>v-Math.floor(v)
    values.set(world,0)
    BOXES.forEach((box,b)=>SIZES.forEach((_,i)=>{
      for(let k=0;k<3;k++)values[16+(b*4+i)*4+k]=part((travel[i][k]-seat[k])/box-forward[k]*.36)
    }))
    SIZES.forEach((size,i)=>{
      const v=[flow[0]-speed[0],-fall*size-speed[1],flow[1]-speed[2]],open=SHUTTER+(QUICK-SHUTTER)*snow,l=Math.hypot(...v)*open,k=open*Math.min(1,1.4/Math.max(l,1e-6))
      values.set([v[0]*k,v[1]*k,v[2]*k,wide*size],64+i*4)
    })
    values.set([...forward.map(v=>v*.36),.35+.65*strength,w,h,lens*h*.5,snow,clear,Math.max(near*1.02,.2),turn,covered?1:0,
      ...[0,2].map(k=>seat[k]/CELL-FIELD*Math.floor(seat[k]/CELL/FIELD)),seat[1],0],80)
    bursts=snow<1?Math.min(SPLASHES,Math.round(most*SPLASHES/44000)):0
    values.set(rays,96)
    values.set([...seat,gone,gone*RATE,DENSE*strength**2*(1-snow)*depth.width*depth.height/(Math.max(1,bursts)*RATE),strength,drawn%1e6,
      flow[0],flow[1],lens*depth.height*.5,0],112)
    gone=0
    device.queue.writeBuffer(state,0,values)
    // Snow of the same weight is many more pieces.
    count=Math.round(most*(.12+.88*strength)*(1+snow))
    const encoder=device.createCommandEncoder({label:'Rain'}),[falling,splashing,landing]=pipes
    const scene=depth.createView(depth.format.includes('stencil')?{aspect:'depth-only'}:{}),built=field.createView()
    const group=(layout,...more)=>device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:state}},{binding:1,resource:scene},...more]})
    if(bursts){
      device.queue.writeBuffer(list,0,none)
      const pass=encoder.beginComputePass({label:'Rain that lands'})
      pass.setPipeline(landing)
      pass.setBindGroup(0,group(settling,{binding:2,resource:built},{binding:3,resource:{buffer:splashes}},{binding:5,resource:{buffer:list}}))
      pass.dispatchWorkgroups(Math.ceil(bursts/64))
      pass.end()
    }
    const pass=encoder.beginRenderPass({label:'Rain',colorAttachments:[{view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]})
    pass.setPipeline(falling)
    pass.setBindGroup(0,group(layout,{binding:2,resource:built}))
    pass.draw(4,count)
    if(bursts){
      pass.setPipeline(splashing)
      pass.setBindGroup(0,group(bursting,{binding:4,resource:{buffer:splashes}},{binding:6,resource:{buffer:list}}))
      pass.drawIndirect(list,0)
    }
    pass.end()
    device.queue.submit([encoder.finish()])
    on=true;drawn++
  }
  return {update,draw,light,splashes,get picture(){return on?target:null},
    stats:()=>({strength,snow,drops:on?count:0,splashes:on?bursts:0,drawn}),get bytes(){return (target?target.width*target.height:0)+SPLASHES*36},
    dispose(){for(const t of [target,field,state,splashes,list])t?.destroy()}}
}
