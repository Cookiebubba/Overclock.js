import {bodyWgsl,densityWgsl,spaceWgsl} from './space-wgsl.js'
import {readerWgsl} from './march-wgsl.js'
import {SPREAD} from './flash-wgsl.js'

// The light of a flash inside a storm. It wanders for kilometres through the
// cloud, gets out where that is thin, crosses open air and lights whatever
// stands on the other side. It spreads like heat, so it is found like the
// warmth of a room with a stove: cells of 240 metres hand light to each other
// until nothing changes any more. A coarse picture of the storm comes first,
// and each finer one begins with what the last one found, so that few rounds
// are enough. All that is worked out in the moments before the flash begins,
// a piece in each frame.
//
// Held against flashes that were traced ray by ray this explains most of
// what makes a storm so deep when it lights up from inside: bright clefts,
// dark heads and towers before a bright wall, glowing undersides of the ice.
const {n:N,h:H,cell:CELL}=SPREAD
// Four pictures of the storm, each half as fine as the last. "first": where
// its cells begin in the buffers. "rounds" over it, and how boldly each cell
// is moved. All rounds of the last one, which begins from nothing, are done
// at once, see "calm".
const LEVELS=[[4,1.5],[16,1.7],[24,1.7],[20,1.7]].map(([rounds,bold],i)=>({n:N>>i,h:H>>i,rounds,bold}))
LEVELS.reduce((first,v)=>(v.first=first,first+v.n*v.n*v.h),0)
const CELLS=LEVELS.reduce((a,v)=>a+v.n*v.n*v.h,0),LAST=LEVELS.length-1
// What holds light up. Thick cloud lets it wander about 22 metres between two
// turns. In open air it flies as far as the walls stand apart.
const CLOUD=(3*CELL/22).toFixed(1),AIR=.4,SKIN=2
// What comes out of a cloud counts as bright as so much light on a white
// wall, for a flash of size 1.
const GAIN=36
// Metres of the box under the base of the storm.
const UNDER=720
// How many are kept: the one that burns, one that waits, and the one at work.
const KEPT=3

const commonWgsl=/* wgsl */`
struct Task {
  size: vec3u,     // cells across, across and up
  first: u32,      // where they begin
  other: u32,      // where those of the picture before or after this one begin
  colour: u32,     // every other cell takes its turn
  bold: f32,
  part: f32,       // what a cell gets of the flash, for a distance of 0
}
struct Flash {
  mid: vec4f,      // middle of the box and the height of its lowest cells
  start: vec4f,    // where the flash begins, in cells, w how much its light counts
  way: vec4f,      // how far it runs on from there, w one if it strikes the ground
}
fn index(c: vec3u, size: vec3u) -> u32 { return c.x+size.x*(c.y+size.y*c.z); }
`
const stepWgsl=/* wgsl */`
${commonWgsl}
@group(0) @binding(0) var<uniform> task: Task;
@group(0) @binding(1) var<uniform> flash: Flash;
@group(0) @binding(2) var<storage,read_write> light: array<f32>;
@group(0) @binding(3) var<storage,read_write> cells: array<u32>;
@group(0) @binding(4) var<storage,read_write> result: array<u32>;
`
// The channel shines along its whole length. Cells near it get their share.
const sourceWgsl=/* wgsl */`
fn source(c: vec3u) -> f32 {
  let wide = ${N}.0/f32(task.size.x);
  let p = (vec3f(c)+0.5)*wide-0.5-flash.start.xyz;
  var d = p-flash.way.xyz*clamp(dot(p,flash.way.xyz)/max(dot(flash.way.xyz,flash.way.xyz),1e-3),0.0,1.0);
  var far = dot(d,d);
  if (flash.way.w>0.0) { far = min(far,dot(p.xy,p.xy)+max(p.z,0.0)*max(p.z,0.0)); }
  let near = max(0.0,1.0-sqrt(far)/(1.2*wide));
  return task.part*near*near;
}
// What passes between two neighbours, for one unit of difference.
fn pass_(a: vec2f, b: vec2f) -> f32 { return 1.0/((a.x+b.x)*0.5+${SKIN}.0*abs(a.y-b.y)); }
// The same for a cell at the edge of the box: beyond lies some more of what
// is there, and then open space.
fn away(a: vec2f) -> f32 { return 1.0/(a.x*10.0*f32(task.size.x)/${N}.0+${(AIR/2).toFixed(2)}); }
`

// How hard it is to get through each cell, and how much of it is cloud.
const fillShader=/* wgsl */`
${spaceWgsl}
${readerWgsl}
${bodyWgsl}
${densityWgsl}
${commonWgsl}
@group(1) @binding(0) var<uniform> task: Task;
@group(1) @binding(1) var<uniform> flash: Flash;
@group(1) @binding(3) var<storage,read_write> cells: array<u32>;
@compute @workgroup_size(4,4,4)
fn fill(@builtin(global_invocation_id) id: vec3u) {
  let c = id+vec3u(0u,0u,task.other);
  let q = vec3f(c)-vec3f(${(N-1)/2},${(N-1)/2},0.0);
  let p = flash.mid.xyz+q.xzy*${CELL}.0;
  let v = cloud(p,body(p),${CELL}.0);
  // So little water stops no light.
  let inside = select(v.inside,-2000.0,v.water<0.002&&v.inside>0.0);
  let full = clamp(0.5+inside/${CELL}.0,0.0,1.0);
  cells[index(c,task.size)] = pack2x16float(vec2f(mix(${(AIR*CELL).toFixed(1)}/(max(-inside,0.0)+100.0),${CLOUD},full),full));
}
`
// Eight cells become one, twice as long and as hard to get through.
const thinShader=/* wgsl */`
${stepWgsl}
@compute @workgroup_size(4,4,4)
fn thin(@builtin(global_invocation_id) id: vec3u) {
  var sum = vec2f(0.0);
  for (var k = 0u; k < 8u; k++) {
    sum += unpack2x16float(cells[task.other+index(id*2u+vec3u(k&1u,(k>>1u)&1u,k>>2u),task.size*2u)]);
  }
  cells[task.first+index(id,task.size)] = pack2x16float(sum*vec2f(0.25,0.125));
}
`
// The coarsest picture fits into the memory of one group, which goes round
// and round over it.
const {n:n3,h:h3}=LEVELS[LAST]
const calmShader=/* wgsl */`
${stepWgsl}
${sourceWgsl}
var<workgroup> held: array<vec2f,${n3*n3*h3}>;
var<workgroup> lit: array<f32,${n3*n3*h3}>;
var<workgroup> gets: array<f32,${n3*n3*h3}>;
@compute @workgroup_size(${n3*h3})
fn calm(@builtin(local_invocation_index) row: u32) {
  let y = row/${n3}u;
  let z = row%${n3}u;
  for (var x = 0u; x < ${n3}u; x++) {
    let i = x+${n3}u*row;
    held[i] = unpack2x16float(cells[task.first+i]);
    gets[i] = source(vec3u(x,z,y));
    lit[i] = 0.0;
  }
  workgroupBarrier();
  for (var turn = 0u; turn < ${2*LEVELS[LAST].rounds}u; turn++) {
    for (var x = (y+z+turn)&1u; x < ${n3}u; x += 2u) {
      let i = x+${n3}u*row;
      let a = held[i];
      var sum = gets[i];
      var all_ = 0.0;
      if (x>0u) { let g = pass_(a,held[i-1u]); all_ += g; sum += g*lit[i-1u]; } else { all_ += away(a); }
      if (x<${n3-1}u) { let g = pass_(a,held[i+1u]); all_ += g; sum += g*lit[i+1u]; } else { all_ += away(a); }
      if (z>0u) { let g = pass_(a,held[i-${n3}u]); all_ += g; sum += g*lit[i-${n3}u]; } else { all_ += away(a); }
      if (z<${n3-1}u) { let g = pass_(a,held[i+${n3}u]); all_ += g; sum += g*lit[i+${n3}u]; } else { all_ += away(a); }
      if (y>0u) { let g = pass_(a,held[i-${n3*n3}u]); all_ += g; sum += g*lit[i-${n3*n3}u]; } else { all_ += away(a); }
      if (y<${h3-1}u) { let g = pass_(a,held[i+${n3*n3}u]); all_ += g; sum += g*lit[i+${n3*n3}u]; } else { all_ += away(a); }
      lit[i] += task.bold*(sum/all_-lit[i]);
    }
    workgroupBarrier();
  }
  for (var x = 0u; x < ${n3}u; x++) { let i = x+${n3}u*row; light[task.first+i] = lit[i]; }
}
`
// A finer picture begins with what the coarser one before it found.
const riseShader=/* wgsl */`
${stepWgsl}
@compute @workgroup_size(4,4,4)
fn rise(@builtin(global_invocation_id) id: vec3u) {
  let size = task.size/2u;
  let near = id/2u;
  let next = clamp(vec3i(near)+select(vec3i(-1),vec3i(1),(id&vec3u(1u))==vec3u(1u)),vec3i(0),vec3i(size)-1);
  var sum = 0.0;
  for (var k = 0u; k < 8u; k++) {
    let s = vec3u(k&1u,(k>>1u)&1u,k>>2u);
    let w = mix(vec3f(0.75),vec3f(0.25),vec3f(s));
    sum += w.x*w.y*w.z*light[task.other+index(select(near,vec3u(next),s==vec3u(1u)),size)];
  }
  light[task.first+index(id,task.size)] = sum;
}
`
const roundShader=/* wgsl */`
${stepWgsl}
${sourceWgsl}
@compute @workgroup_size(4,4,4)
fn round_(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3u(id.x*2u+((id.y+id.z+task.colour)&1u),id.yz);
  let i = index(c,task.size);
  let a = unpack2x16float(cells[task.first+i]);
  var sum = source(c);
  var all_ = 0.0;
  var ways = array<u32,3>(1u,task.size.x,task.size.x*task.size.y);
  for (var k = 0u; k < 3u; k++) {
    if (c[k]>0u) {
      let j = task.first+i-ways[k];
      let g = pass_(a,unpack2x16float(cells[j]));
      all_ += g; sum += g*light[j];
    } else { all_ += away(a); }
    if (c[k]+1u<task.size[k]) {
      let j = task.first+i+ways[k];
      let g = pass_(a,unpack2x16float(cells[j]));
      all_ += g; sum += g*light[j];
    } else { all_ += away(a); }
  }
  let own = light[task.first+i];
  light[task.first+i] = own+task.bold*(sum/all_-own);
}
`
// What the skin of the clouds shows: the light that falls on it from the air,
// all of which it sends back, and what comes out. Kept on both sides of each
// skin, with how much of it there is. Where none is near, it is the light in
// the air.
const gatherShader=/* wgsl */`
${stepWgsl}
${sourceWgsl}
@compute @workgroup_size(4,4,4)
fn gather(@builtin(global_invocation_id) c: vec3u) {
  let i = index(c,task.size);
  let a = unpack2x16float(cells[i]);
  let own = light[i];
  var sum = vec2f(own,1.0)*0.002;
  var ways = array<u32,3>(1u,task.size.x,task.size.x*task.size.y);
  for (var k = 0u; k < 6u; k++) {
    let m = k/2u;
    let up = (k&1u)==1u;
    if (select(c[m]==0u,c[m]+1u==task.size[m],up)) { continue; }
    let j = select(i-ways[m],i+ways[m],up);
    let b = unpack2x16float(cells[j]);
    let w = abs(a.y-b.y);
    if (w<0.002) { continue; }
    let there = light[j];
    let out = max(0.0,(own-there)*pass_(a,b)*sign(a.y-b.y));
    sum += w*vec2f(select(own,there,b.y<a.y)+2.0*out,1.0);
  }
  cells[${CELLS}u+i] = pack2x16float(vec2f(sum.x/sum.y*flash.start.w,sum.y));
}
`
// Cells beside a skin that have none of their own take its light. So it does
// not change from one to the next, and a place between them sees no seams.
const settleShader=/* wgsl */`
${stepWgsl}
@compute @workgroup_size(4,4,4)
fn settle(@builtin(global_invocation_id) c: vec3u) {
  var counts = array<f32,4>(1.0,0.02,0.01,0.005);
  var sum = vec2f(0.0);
  for (var k = 0u; k < 27u; k++) {
    let s = vec3i(vec3u(k%3u,(k/3u)%3u,k/9u))-1;
    let q = vec3i(c)+s;
    if (any(q<vec3i(0))||any(q>=vec3i(task.size))) { continue; }
    let v = unpack2x16float(cells[${CELLS}u+index(vec3u(q),task.size)]);
    sum += vec2f(v.x,1.0)*v.y*counts[dot(s,s)];
  }
  light[index(c,task.size)] = sum.x/sum.y;
}
`
// Two cells in one number, for the picture.
const keepShader=/* wgsl */`
${stepWgsl}
@compute @workgroup_size(4,4,4)
fn keep(@builtin(global_invocation_id) id: vec3u) {
  let i = index(vec3u(id.x*2u,id.yz),task.size);
  result[task.other+4u+i/2u] = pack2x16float(vec2f(light[i],light[i+1u]));
}
`

// "space": the clouds' volumes, see space.js.
export function flashLight(device,space){
  const U=GPUBufferUsage,C=GPUShaderStage.COMPUTE,uniform=(size,dynamic=false)=>({type:'uniform',hasDynamicOffset:dynamic,minBindingSize:size})
  const own=device.createBindGroupLayout({label:'Flash light',entries:[{binding:0,visibility:C,buffer:uniform(32,true)},{binding:1,visibility:C,buffer:uniform(48)},
    ...[2,3,4].map(binding=>({binding,visibility:C,buffer:{type:'storage'}}))]})
  const filling=device.createBindGroupLayout({label:'Flash cells',entries:[{binding:0,visibility:C,buffer:uniform(32,true)},{binding:1,visibility:C,buffer:uniform(48)},{binding:3,visibility:C,buffer:{type:'storage'}}]})
  const pipe=(code,entryPoint,...bindGroupLayouts)=>device.createComputePipelineAsync({label:'Flash '+entryPoint,layout:device.createPipelineLayout({bindGroupLayouts}),
    compute:{module:device.createShaderModule({label:'Flash '+entryPoint,code}),entryPoint}})
  const pipes={}
  const ready=Promise.all([pipe(fillShader,'fill',space.layout,filling),...[[thinShader,'thin'],[calmShader,'calm'],[riseShader,'rise'],[roundShader,'round_'],[gatherShader,'gather'],[settleShader,'settle'],[keepShader,'keep']].map(v=>pipe(...v,own))])
    .then(([fill,...rest])=>Object.assign(pipes,{fill},...rest.map((p,i)=>({[['thin','calm','rise','round','gather','settle','keep'][i]]:p}))))
  const tasks=[],SLICES=H/4
  const task=(kind,level,{other=0,colour=0,groups,cost})=>tasks.push({kind,level,other,colour,groups,cost})
  const whole=v=>[v.n/4,v.n/4,Math.ceil(v.h/4)],count=v=>v.n*v.n*v.h
  for(let k=0;k<SLICES;k++)task('fill',0,{other:k*H/SLICES,groups:[N/4,N/4,H/SLICES/4],cost:5})
  for(let l=1;l<=LAST;l++)task('thin',l,{other:LEVELS[l-1].first,groups:whole(LEVELS[l]),cost:2})
  task('calm',LAST,{groups:[1,1,1],cost:120})
  for(let l=LAST-1;l>=0;l--){
    const v=LEVELS[l]
    task('rise',l,{other:LEVELS[l+1].first,groups:whole(v),cost:3})
    for(let k=0;k<2*v.rounds;k++)task('round',l,{colour:k&1,groups:[Math.ceil(v.n/8),v.n/4,Math.ceil(v.h/4)],cost:l?4:8})
  }
  task('gather',0,{groups:whole(LEVELS[0]),cost:12})
  task('settle',0,{groups:whole(LEVELS[0]),cost:15})
  for(let slot=0;slot<KEPT;slot++)task('keep',0,{other:slot*SPREAD.words,groups:[N/8,N/4,H/4],cost:5})
  const total=tasks.reduce((a,t)=>a+t.cost,0)-tasks.at(-1).cost
  const steps=device.createBuffer({label:'Flash steps',size:256*tasks.length,usage:U.UNIFORM|U.COPY_DST}),shape=device.createBuffer({label:'Flash',size:48,usage:U.UNIFORM|U.COPY_DST})
  const rows=new ArrayBuffer(256*tasks.length)
  let buffers=null,groups=null,busy=null
  // Whose light each place holds, and the places, the oldest light first.
  const names=Array(KEPT).fill(null),places=names.map((v,i)=>i)
  // The room for all this is taken when a storm needs it for the first time.
  function make(){
    const hold=(label,words)=>device.createBuffer({label,size:4*words,usage:U.STORAGE|U.COPY_DST|U.COPY_SRC})
    buffers=[hold('Flash light',CELLS),hold('Flash cells',CELLS+count(LEVELS[0])),hold('Light of flashes',KEPT*SPREAD.words)]
    const [light,cells,result]=buffers,at=[{binding:0,resource:{buffer:steps,size:32}},{binding:1,resource:{buffer:shape}}]
    groups={own:device.createBindGroup({layout:own,entries:[...at,...[light,cells,result].map((buffer,i)=>({binding:2+i,resource:{buffer}}))]}),
      fill:device.createBindGroup({layout:filling,entries:[...at,{binding:3,resource:{buffer:cells}}]})}
    space.setSpread(result)
  }
  // The flash in cells of the box, and what its light is shared out by: the
  // sum over all cells of what "source" gives them.
  function shares({from,way,ground}){
    const long=way.reduce((a,v)=>a+v*v,0),ends=[0,1].map(t=>from.map((v,i)=>v+way[i]*t))
    return LEVELS.map(({n,h},l)=>{
      const wide=2**l,reach=1.2*wide,size=[n,n,h],low=[0,1,2].map(i=>Math.max(0,Math.floor((Math.min(ends[0][i],ends[1][i])-reach+.5)/wide-.5))),
        high=[0,1,2].map(i=>Math.min(size[i]-1,Math.ceil((Math.max(ends[0][i],ends[1][i])+reach+.5)/wide-.5)))
      if(ground)low[2]=0
      let sum=0
      for(let z=low[2];z<=high[2];z++)for(let y=low[1];y<=high[1];y++)for(let x=low[0];x<=high[0];x++){
        const p=[x,y,z].map((v,i)=>(v+.5)*wide-.5-from[i]),t=Math.max(0,Math.min(1,(p[0]*way[0]+p[1]*way[1]+p[2]*way[2])/Math.max(long,1e-3)))
        let far=p.reduce((a,v,i)=>a+(v-way[i]*t)**2,0)
        if(ground)far=Math.min(far,p[0]*p[0]+p[1]*p[1]+Math.max(p[2],0)**2)
        sum+=Math.max(0,1-Math.sqrt(far)/reach)**2
      }
      // A coarse cell has larger faces, so the same light raises it less.
      return sum>0?1/(sum*4**l):0
    })
  }
  // Begins with a flash: "name" its own, at [x,y,z] on the clouds' square,
  // from where it runs on by "span", over a storm with its base at "base".
  // It takes the place of the oldest light, but not of the one named "keep".
  function begin(name,{at,span,ground=false,base=0,size=1},keep=null){
    if(!pipes.fill)return false
    if(!buffers)make()
    const slot=places.find(i=>keep===null||names[i]!==keep),low=base-UNDER
    const mid=[at[0]+span[0]/2,low,at[2]+span[2]/2],from=[(at[0]-mid[0])/CELL+(N-1)/2,(at[2]-mid[2])/CELL+(N-1)/2,(at[1]-low)/CELL],way=[span[0]/CELL,span[2]/CELL,span[1]/CELL]
    const part=shares({from,way,ground})
    tasks.forEach((t,i)=>{
      const v=LEVELS[t.level],u=new Uint32Array(rows,256*i,8),f=new Float32Array(rows,256*i,8)
      u.set([v.n,v.n,v.h,v.first,t.other,t.colour]);f.set([v.bold,part[t.level]],6)
    })
    device.queue.writeBuffer(steps,0,rows)
    device.queue.writeBuffer(shape,0,Float32Array.of(...mid,0,...from,GAIN*size*size,...way,ground?1:0))
    device.queue.writeBuffer(buffers[2],4*slot*SPREAD.words,Float32Array.of(...mid,0))
    names[slot]=null
    busy={name,slot,at:0,due:0}
    return true
  }
  // Goes on with it, by a share of the whole.
  function work(encoder,share=1){
    if(!busy)return
    busy.due+=share*total
    const pass=encoder.beginComputePass({label:'Flash light'})
    for(;busy.at<tasks.length;busy.at++){
      const t=tasks[busy.at]
      if(t.kind==='keep'&&t.other!==busy.slot*SPREAD.words)continue
      if(share<1&&busy.due<t.cost*.5)break
      busy.due-=t.cost
      pass.setPipeline(pipes[t.kind])
      if(t.kind==='fill'){pass.setBindGroup(0,space.group);pass.setBindGroup(1,groups.fill,[256*busy.at])}
      else pass.setBindGroup(0,groups.own,[256*busy.at])
      pass.dispatchWorkgroups(...t.groups)
    }
    pass.end()
    if(busy.at<tasks.length)return
    names[busy.slot]=busy.name
    places.push(...places.splice(places.indexOf(busy.slot),1))
    busy=null
  }
  return {ready,begin,work,
    // Where the light of a flash is found, -1 as long as it is not complete.
    // "soon": the rest of it is done in this frame.
    slot:(name,soon=false)=>soon&&busy?.name===name?busy.slot:names.indexOf(name),
    get busy(){return busy?.name??null},forget(){names.fill(null);places.sort();busy=null},
    get result(){return buffers?.[2]??null},
    get bytes(){return buffers?buffers.reduce((a,b)=>a+b.size,0):0},
    dispose(){for(const b of [steps,shape,...buffers??[]])b.destroy()}}
}
