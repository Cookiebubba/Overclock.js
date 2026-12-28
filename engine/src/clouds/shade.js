import {cloudsWgsl} from './view.js'
import {GRID} from './space-wgsl.js'
import {LOW} from './space.js'
import {BELOW,CRISP,FAR,HIGH,MORE,PICTURES,SHADE,SHORT} from './shade-read.js'

// The shadow the clouds throw on everything in the scene. Seen from the
// light, each column keeps how much of the beam comes through the first
// cloud over the land, between which depths that cloud lies, and what all
// the clouds behind it leave of the beam. So a peak that stands in the
// layer gets the right share too, and one that stands above a low cloud is
// not mistaken for the valley below it. The picture belongs to the clouds: while
// they drift, or the sun moves, it slides along without being drawn again.
// While the next picture is drawn, strip by strip, the last one turns into
// the one before it, so nothing on the ground ever jumps.
//
// Below it lie two for all the land farther away. They are coarse and change
// little, so their strips are simply drawn again, round and round.
//
// Three short ones hold only what gets through all the clouds, see
// shade-read.js. Each is made together with its long one.
export {FAR,SHADE}
// No place in the first picture is farther from its plane than this.
const REACH=Math.round(SHADE.span*.72)
const column=/* wgsl */`
// The altitude at which a column that leans by "tilt" for each metre up meets
// the land. Above that place the way to the light is free of ridges and below
// it never is, so halving the stretch again and again finds it. Below zero
// where no land is known.
fn landing(origin: vec3f, tilt: vec2f) -> f32 {
  if (sky.ridge.z<=0.0) { return -1.0; }
  let size = vec2f(textureDimensions(ridges));
  // In cells of the land's map, at the datum and for each metre up.
  let way = (tilt+vec2f(1e-7))*sky.ridge.z;
  let foot = (wrap(origin.xz-sky.eye.xz,TILE)+sky.ridge.xy)*sky.ridge.z-way*origin.y;
  let a = -foot/way;
  let b = (size-1.0-foot)/way;
  var low = max(0.0,max(min(a.x,b.x),min(a.y,b.y)));
  var high = min(6000.0,min(max(a.x,b.x),max(a.y,b.y)));
  if (high<=low) { return -1.0; }
  var found = 0.0;
  for (var i = 0; i < 9; i++) {
    let y = 0.5*(low+high);
    let over = textureSampleLevel(ridges,repeating,(foot+way*y+0.5)/size,0.0).x-sky.ridge.w;
    if (over>y) { low = y; found = y; } else { high = y; }
  }
  return found;
}
// The same for the land around the eye, in metres along the light from
// "origin". It also serves a light that is level or comes from below.
fn landing_near(origin: vec3f, dir: vec3f) -> f32 {
  let floor_ = max(-${REACH}.0,select(-${REACH}.0,-origin.y/max(dir.y,0.001),dir.y>0.001));
  if (sky.ridge.z<=0.0) { return floor_; }
  let size = vec2f(textureDimensions(ridges));
  let way = (dir.xz+vec2f(1e-7))*sky.ridge.z;
  let foot = (wrap(origin.xz-sky.eye.xz,TILE)+sky.ridge.xy)*sky.ridge.z;
  let a = -foot/way;
  let b = (size-1.0-foot)/way;
  var low = max(floor_,max(min(a.x,b.x),min(a.y,b.y)));
  var high = min(${REACH}.0,min(max(a.x,b.x),max(a.y,b.y)));
  var found = floor_;
  for (var i = 0; i < 9; i++) {
    let s = 0.5*(low+high);
    let over = textureSampleLevel(ridges,repeating,(foot+way*s+0.5)/size,0.0).x-sky.ridge.w;
    if (over>origin.y+dir.y*s&&high>low) { low = s; found = s; } else { high = s; }
  }
  return max(floor_,found-(60.0+0.5/sky.ridge.z)/max(dir.y,0.25));
}
// The first cloud that a ray of light meets: its optical depth, where the ray
// enters and leaves it in metres along the light from "origin", and where the
// search came to its end. The round planet falls away from the ray on both
// sides of "level", and the ground is at "foot".
struct Met { depth: f32, low: f32, high: f32, s: f32, p: vec3f }
fn height_on(origin: vec3f, dir: vec3f, s: f32, level: f32) -> f32 {
  return origin.y+dir.y*s+(s-level)*(s-level)*(1.0-dir.y*dir.y)/(2.0*PLANET);
}
fn meet(origin: vec3f, dir: vec3f, least: f32, begin: f32, end: f32, foot: f32, level: f32) -> Met {
  let margin = sky.look[0].z*0.37;
  var m = Met(0.0,1e9,0.0,begin,origin);
  for (var i = 0; i < 72; i++) {
    m.p = origin+dir*m.s;
    m.p.y = height_on(origin,dir,m.s,level);
    if (m.s>=end) { break; }
    let b = body(m.p);
    // The sun is half a degree wide and blurs a shadow thrown from afar.
    let grain = max(least,(m.s-foot)*0.004);
    let shut = m.depth>9.0;
    if (shut) { if (b.x<-60.0) { break; } }
    else {
      let free = free_air(m.p,b,margin);
      if (free>0.0) { m.s += max(free*0.95,grain); continue; }
    }
    // Once nothing comes through only the far side of the cloud counts.
    var step = max(b.x,grain*1.6);
    var water = b.z;
    if (!shut) {
      let c = cloud(m.p,b,grain*0.8);
      water = c.water;
      step = max(grain*mix(1.0,1.6,b.y)+m.depth*8.0,-c.inside*0.6);
    }
    if (water>0.004) {
      m.depth += water*sky.slab.z*step;
      m.low = min(m.low,m.s);
      m.high = m.s+step;
    }
    m.s += step;
  }
  return m;
}
// A closed cloud hides the sun's disc for good. What little is left at the
// depth where the search ends would still glitter on water. No cloud at all
// is exactly one, also on cards that cut off what a stored number cannot hold.
fn comes_through(depth: f32) -> f32 { return clamp((exp(-depth)-0.000124)*1.0002,0.0,1.0); }
// The volumes know what lies between the end of a search and the sun. They
// are asked a little farther on, where their wide cells have left the cloud
// behind that was found.
fn beyond_it(m: Met, dir: vec3f) -> vec3f { return m.p+dir*1000.0; }
`
// How the short pictures keep "light", see shade-read.js: negative where a
// "low" cloud stands. The last two hundredths towards dark and bright lead out
// of what a reader cuts off. Beside them light changes twice as fast, so there
// is no step from one to the other, neither on the land nor in time.
const keptWgsl=/* wgsl */`
fn pressed(light: vec4f, crisp: f32) -> vec4f {
  let way = min(light,1.0-light);
  let left = min(way,(way-0.02)*select(vec4f(2.0),vec4f(25.0*crisp-25.0),way<vec4f(0.02)));
  return 0.5+(0.5-left)/crisp*select(vec4f(-1.0),vec4f(1.0),light>vec4f(0.5));
}
fn kept(pressed_: f32, low: bool) -> f32 { return (pressed_+${MORE})*select(1.0,-1.0,low); }`
// A cell of a short picture out of four times four around it, each column of
// the matrix a row of the picture. The second and third are its own four.
const shortWgsl=/* wgsl */`
fn four_of(v: mat4x4f) -> vec4f {
  let clear = all(v[0]>vec4f(0.0))&&all(v[1]>vec4f(0.0))&&all(v[2]>vec4f(0.0))&&all(v[3]>vec4f(0.0));
  let a = abs(v[0])+4.0*abs(v[1])+abs(v[2]);
  let b = abs(v[1])+4.0*abs(v[2])+abs(v[3]);
  let four = vec4f(a.xy+4.0*a.yz+a.zw,b.xy+4.0*b.yz+b.zw)/36.0;
  return select(-four,four,clear);
}`
const shader=/* wgsl */`
${cloudsWgsl}
${column}
// The fourth numbers are the light when the picture was begun. All strips
// look along it, however far it has turned since.
struct Plane { centre: vec4f, right: vec4f, up: vec4f, strip: vec4u }
@group(2) @binding(0) var<uniform> plane: Plane;
@group(2) @binding(1) var shadow: texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn throw_shadow(@builtin(global_invocation_id) id: vec3u) {
  let cell = vec2u(id.x,id.y+plane.strip.x);
  let xy = ((vec2f(cell)+0.5)/${SHADE.size}.0-0.5)*${SHADE.span}.0;
  let origin = plane.centre.xyz+plane.right.xyz*xy.x+plane.up.xyz*xy.y;
  let key = vec3f(plane.centre.w,plane.right.w,plane.up.w);
  let land = landing_near(origin,key);
  var begin = land;
  var top = 1e9;
  if (key.y>0.012) {
    begin = max(begin,climb(key.y,sky.slab.x-40.0-origin.y));
    top = climb(key.y,sky.slab.y-origin.y);
  }
  let foot = max(land,-origin.y/max(key.y,0.012));
  let c = meet(origin,key,${SHADE.span/SHADE.size}.0,begin,min(top,${REACH}.0),foot,0.0);
  var rest = 1.0;
  if ((c.s<top)||(key.y<${LOW[1]})) {
    var q = c.p;
    if ((c.depth>0.004)||(c.s<${REACH}.0)) { q = beyond_it(c,key); }
    // A light from under the horizon sinks on its way and rises again. The
    // volumes let it come in at the same angle everywhere, so they know how
    // deep it went from the height of whoever asks.
    if (key.y<0.0) { q.y = height_on(origin,key,select(0.0,land,land>-${REACH}.0),0.0); }
    rest = sun_on(q).y;
  }
  var ends = vec2f(c.low,c.high);
  if (c.depth<=0.004) { ends = vec2f(0.0,1.0)+min((6000.0-origin.y)/max(key.y,0.012),${2*REACH}.0); }
  // The thin layers above count with the clouds behind the first one, so
  // that they also dim a peak that stands above that cloud.
  let thin = exp(-thin_shade(origin));
  textureStore(shadow,cell,vec4f(comes_through(c.depth),ends*0.001,rest*thin));
}
`
const farShader=/* wgsl */`
${cloudsWgsl}
${column}
${keptWgsl}
// The way of a low sun through the clouds is longer than these pictures are
// wide, and it bends. What arrives in the end is known to the volumes. So the
// lower the light, the more upright a column stands, and it keeps what they
// say. The foot is where the land's shadow ends, or that of the planet.
// A picture holds one step of light: below it all is as dark, and from there
// on up the light grows. A low sun may also shine in under a cloud. So the
// step is put where it fits best what sixteen places in the open air over
// each other get. Of what stands inside a cloud nobody sees the light.
fn upright(origin: vec3f, tilt: vec2f) -> vec4f {
  let under = min(sky.key.y,0.0);
  let dip = 0.5*PLANET*under*under;
  let land = landing(origin,tilt);
  let foot = max(land,dip);
  let deep = max(sky.slab.y+dip-foot,300.0);
  var y: array<f32,16>;
  var lost: array<f32,16>;
  var open: array<f32,16>;
  for (var i = 0; i < 16; i++) {
    let up = (f32(i)+0.1)/15.5;
    y[i] = foot+deep*up*sqrt(up);
    let p = vec3f(origin.xz+tilt*(y[i]-origin.y),y[i]).xzy;
    lost[i] = 1.0-sun_on(p).y;
    // Most that stands there stands on the land, if anybody knows where.
    open[i] = (0.02+smoothstep(60.0,-120.0,body(p).x))*select(1.0,4.0,i==0&&land>=dip);
  }
  var best = 1e9;
  var c = vec4f(1.0,foot,foot+150.0,1.0);
  for (var k = 0; k < 16; k++) {
    var low = vec3f(0);
    var high = vec3f(0);
    for (var i = 0; i < 16; i++) {
      if (i<k) { low += open[i]*vec3f(lost[i]*lost[i],lost[i],1.0); }
      else {
        // How much of it the reader leaves there, see "through".
        let behind = (foot+deep-y[i])/(foot+deep-y[k]);
        let much = behind*behind;
        high += open[i]*vec3f(lost[i]*lost[i],lost[i]*much,much*much);
      }
    }
    let a = clamp(high.y/max(high.z,1e-5),0.0,1.0);
    let b = clamp(low.y/max(low.z,1e-5),a,1.0);
    let off = low.x-2.0*b*low.y+b*b*low.z+high.x-2.0*a*high.y+a*a*high.z;
    if (off<best) {
      best = off;
      let above = max(1.0-a,1e-4);
      c = vec4f(1.0,foot,foot+150.0,above);
      // It grows between two of the places, where it passes the middle of
      // what is below and above. They are up to a kilometre apart.
      if (k>0) {
        let edge = mix(y[k-1],y[k],clamp((lost[k-1]-0.5*(a+b))/max(lost[k-1]-lost[k],1e-3),0.0,1.0));
        c = vec4f((1.0-b)/above,edge-150.0,edge,above);
      }
    }
  }
  return c;
}
// The first row, where the picture begins in the texture, how wide it is in
// metres, and the height of the datum. Then the middle and how much of the
// light's slope the columns follow.
@group(2) @binding(0) var<uniform> strip: vec4f;
@group(2) @binding(1) var shadow: texture_storage_2d<rgba16float,write>;
@group(2) @binding(2) var<uniform> middle: vec4f;
@group(2) @binding(3) var<storage,read_write> gets: array<f32>;
@compute @workgroup_size(8,8)
fn throw_far(@builtin(global_invocation_id) id: vec3u) {
  let cell = vec2u(id.x,id.y+u32(strip.x));
  // Each cell stands for the copy that is nearest to the middle.
  let away = wrap((vec2f(cell)+0.5)*strip.z/${SHADE.size}.0-middle.xy,strip.z);
  let origin = vec3f(middle.x+away.x,${FAR.base}.0,middle.y+away.y);
  // A low sun shines through the layer from far away, where the round
  // planet lies lower.
  let key = vec3f(sky.key.x,max(sky.key.y,0.012),sky.key.z);
  var c: vec4f;
  if (middle.z<1.0) { c = upright(origin,key.xz/key.y*middle.z); }
  else {
    // The map of the land is coarse, and fog may lie on a slope.
    let land = landing(origin,key.xz/key.y)-60.0-0.5/max(sky.ridge.z,1e-5);
    let foot = -origin.y/key.y;
    let top = foot+climb(key.y,sky.slab.y);
    let m = meet(origin,key,strip.z/${SHADE.size}.0,foot+climb(key.y,max(sky.slab.x-40.0,max(land,0.0))),top,foot,foot);
    c = vec4f(comes_through(m.depth),height_on(origin,key,m.low,foot),height_on(origin,key,m.high,foot),1.0);
    if (m.s<top) { c.w = sun_on(beyond_it(m,key)).y; }
    // Where the search has ended on its long way, places above that are past
    // some of the clouds that it has not seen.
    if (m.depth<=0.004) { c.y = select(6000.0,m.p.y,m.s<top); c.z = c.y+1.0; }
  }
  // The thin layers drift on their own and do not repeat with the square.
  // Where it starts anew they dim the light by what they do on average.
  let has = thin_at(origin);
  let even = 0.5*(has.y*0.19+has.x*0.04+has.z*0.0033*sky.mid.z)/max(0.06,sky.key.y);
  let own = smoothstep(${.48*GRID.tile},${.4*GRID.tile},max(abs(away.x),abs(away.y)));
  let thin = exp(-mix(even,thin_shade(origin),own));
  let row = cell.y+u32(strip.y);
  textureStore(shadow,vec2u(cell.x,row),vec4f(c.x,(c.yz+strip.w)*0.001,c.w*thin));
  gets[(row-${SHADE.size}u)*${SHADE.size}u+cell.x] = kept(pressed(vec4f(c.x*c.w*thin),${CRISP[1]}).x,c.y+strip.w<${HIGH*1000-100}.0);
}
`
// The short pictures of a strip that was just drawn, and of the rows beside
// it that look into it.
const shortShader=/* wgsl */`${shortWgsl}
@group(0) @binding(0) var<uniform> strip: vec4f;
@group(0) @binding(1) var shadow: texture_storage_2d<rgba16float,write>;
@group(0) @binding(3) var<storage,read> gets: array<f32>;
@compute @workgroup_size(64)
fn shorten(@builtin(global_invocation_id) id: vec3u) {
  let start = u32(strip.y)-${SHADE.size}u;
  let y = u32(strip.x)+${SHADE.size-2}u+id.y;
  let x = (vec4u(0u,1u,2u,3u)+id.x+${SHADE.size-1}u)&vec4u(${SHADE.size-1}u);
  var v: mat4x4f;
  for (var j = 0u; j < 4u; j++) {
    let row = (start+((y+j+${SHADE.size-1}u)&${SHADE.size-1}u))*${SHADE.size}u;
    v[j] = vec4f(gets[row+x.x],gets[row+x.y],gets[row+x.z],gets[row+x.w]);
  }
  textureStore(shadow,vec2u(id.x,${SHORT+SHADE.size}u+start+(y&${SHADE.size-1}u)),four_of(v));
}
`

// Each cell looks up the older picture where its own column of light meets
// the clouds. The third number moves the depths along the light.
const turning=/* wgsl */`
// "lift" is the height in kilometres where the first cell's light meets the
// plane of the picture, how much higher that is a row further down, and how
// much each kilometre along the light adds.
struct Turn { at: vec4f, across: vec4f, down: vec4f, lift: vec4f }
${keptWgsl}
${shortWgsl}
@group(0) @binding(0) var<uniform> turn: Turn;
@group(0) @binding(1) var older: texture_2d<f32>;
@group(0) @binding(2) var newer: texture_2d<f32>;
@group(0) @binding(3) var front: texture_storage_2d<rgba16float,write>;
// What gets through all clouds in the cell that was looked up last, as the
// short picture keeps it. In that form the rims stay steep between the cells
// of the older picture and move over to where the newer has them.
var<private> gets_through: f32;
fn turned(cell: vec2u) -> vec4f {
  let b = textureLoad(newer,cell,0);
  let m = turn.at.xyz+turn.across.xyz*f32(cell.x)+turn.down.xyz*f32(cell.y);
  let at = clamp(m.xy,vec2f(0.0),vec2f(${SHADE.size-1}.0));
  let i = min(vec2i(at),vec2i(${SHADE.size-2}));
  let f = at-vec2f(i);
  let four = mat4x4f(textureLoad(older,i,0),textureLoad(older,i+vec2i(1,0),0),
    textureLoad(older,i+vec2i(0,1),0),textureLoad(older,i+vec2i(1,1),0));
  let a = mix(mix(four[0],four[1],f.x),mix(four[2],four[3],f.x),f.y);
  let each = transpose(four);
  let old = pressed(each[0]*each[3],${CRISP[0]});
  gets_through = mix(mix(mix(old.x,old.y,f.x),mix(old.z,old.w,f.x),f.y),pressed(vec4f(b.x*b.w),${CRISP[0]}).x,turn.at.w);
  // Where one of them has no cloud, the other says how high it lies.
  let wa = (1.0001-a.x)*(1.0-turn.at.w);
  let wb = (1.0001-b.x)*turn.at.w;
  return vec4f(mix(a.x,b.x,turn.at.w),((a.yz+m.z)*wa+b.yz*wb)/max(wa+wb,1e-6),mix(a.w,b.w,turn.at.w));
}
// What gets through all clouds in these cells, in one row and column before
// them and in two behind.
var<workgroup> gets: array<f32,121>;
fn through_all(v: vec4f, row: u32) -> f32 {
  let low = turn.lift.x+turn.lift.y*f32(row)+turn.lift.z*v.y<${HIGH-.1};
  return kept(gets_through,low&&v.x<0.995);
}
@compute @workgroup_size(8,8)
fn turn_into(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) own: vec3u, @builtin(local_invocation_index) index: u32) {
  let v = turned(id.xy);
  let i = own.y*11u+own.x;
  gets[i+12u] = through_all(v,id.y);
  if (index<57u) {
    let beside = vec3u(0u,9u,10u);
    var c = vec2u(beside[index%3u],index/3u-10u);
    if (index<33u) { c = vec2u(index%11u,beside[index/11u]); }
    let there = vec2u(clamp(vec2i(group.xy*8u+c)-1,vec2i(0),vec2i(${SHADE.size-1})));
    gets[c.y*11u+c.x] = through_all(turned(there),there.y);
  }
  textureStore(front,id.xy,v);
  workgroupBarrier();
  var four: mat4x4f;
  for (var j = 0u; j < 4u; j++) {
    let row = i+j*11u;
    four[j] = vec4f(gets[row],gets[row+1u],gets[row+2u],gets[row+3u]);
  }
  textureStore(front,id.xy+vec2u(0u,${SHORT}u),four_of(four));
}
`

export function cloudShade(device,{space,air,datum=0}){
  const {size,span,strips}=SHADE,C=GPUShaderStage.COMPUTE,V=GPUTextureUsage
  const entries=[{binding:0,visibility:C,buffer:{hasDynamicOffset:true}},{binding:1,visibility:C,storageTexture:{format:'rgba16float'}}]
  const own=device.createBindGroupLayout({entries}),ownWide=device.createBindGroupLayout({entries:[...entries,{binding:2,visibility:C,buffer:{}},{binding:3,visibility:C,buffer:{type:'storage'}}]})
  const ownShort=device.createBindGroupLayout({entries:[...entries,{binding:3,visibility:C,buffer:{type:'read-only-storage'}}]})
  const [layout,layoutWide]=[own,ownWide].map(v=>device.createPipelineLayout({bindGroupLayouts:[space.layout,air.layout,v]}))
  const pipe=(label,layout,code,entryPoint)=>device.createComputePipelineAsync({label,layout,compute:{module:device.createShaderModule({label,code}),entryPoint}})
  let pipeline,wide,turner,shorter,pairs
  const ready=Promise.all([pipe('Cloud shadow',layout,shader,'throw_shadow'),pipe('Cloud shadow far',layoutWide,farShader,'throw_far'),
    pipe('Cloud shadow turn','auto',turning,'turn_into'),
    pipe('Cloud shadow short',device.createPipelineLayout({bindGroupLayouts:[ownShort]}),shortShader,'shorten')]).then(v=>{
    [pipeline,wide,turner,shorter]=v
    pairs=[0,1,2,3].map(k=>device.createBindGroup({layout:turner.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:turned}},
      {binding:1,resource:kept[k&1].createView()},{binding:2,resource:kept[k>>1].createView()},{binding:3,resource:front.createView()}]}))
  })
  const make=(label,usage,rows=1)=>device.createTexture({label,size:[size,size*rows],format:'rgba16float',usage})
  const work=make('Cloud shadow draft',V.STORAGE_BINDING|V.COPY_SRC)
  const kept=[0,1].map(i=>make('Cloud shadow '+i,V.TEXTURE_BINDING|V.COPY_DST))
  const front=make('Cloud shadow',V.TEXTURE_BINDING|V.STORAGE_BINDING|V.COPY_SRC,PICTURES)
  const all=device.createBuffer({label:'Cloud shadow far shares',size:8*size*size,usage:GPUBufferUsage.STORAGE})
  const places=device.createBuffer({label:'Cloud shadow far strips',size:256*FAR.strips*2,usage:GPUBufferUsage.UNIFORM,mappedAtCreation:true})
  const first=new Float32Array(places.getMappedRange())
  FAR.spans.forEach((wide,k)=>{for(let i=0;i<FAR.strips;i++)first.set([i*size/FAR.strips,(k+1)*size,wide,datum],(k*FAR.strips+i)*64)})
  places.unmap()
  const window=device.createBuffer({label:'Cloud shadow middle',size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const wideGroup=device.createBindGroup({layout:ownWide,entries:[{binding:0,resource:{buffer:places,size:64}},{binding:1,resource:front.createView()},{binding:2,resource:{buffer:window}},{binding:3,resource:{buffer:all}}]})
  const shortGroup=device.createBindGroup({layout:ownShort,entries:[{binding:0,resource:{buffer:places,size:64}},{binding:1,resource:front.createView()},{binding:3,resource:{buffer:all}}]})
  const state=device.createBuffer({label:'Cloud shadow plane',size:256*strips,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const group=device.createBindGroup({layout:own,entries:[{binding:0,resource:{buffer:state,size:64}},{binding:1,resource:work.createView()}]})
  const turned=device.createBuffer({label:'Cloud shadow turn',size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  let strip=strips,plan=null,shown=null,older=0,newer=0,share=1,middle=[0,0]
  const next=[0,0]
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
  // A shadow stays with its cloud when the light turns, so places are kept
  // where the light meets "base", a height within the clouds. A sun on the
  // horizon meets it nowhere near, and then they are kept where they are.
  const steady=key=>{const u=Math.max(0,Math.min(1,(key[1]-.012)/.04));return u*u*(3-2*u)/Math.max(key[1],.012)}
  // How far the columns of the wide pictures follow the light's slope, and
  // how far they lean then for each metre up.
  const follows=key=>{const u=Math.max(0,Math.min(1,(key[1]-LOW[0])/(LOW[1]-LOW[0])));return u*u*(3-2*u)}
  const sloped=key=>follows(key)/Math.max(key[1],.012)
  // How well a picture serves a light that has turned since. A day that runs
  // in seconds turns it by many degrees while the next one is drawn.
  const serves=(then,key)=>{const u=Math.max(0,Math.min(1,(dot(then,key)-.74)/.12));return u*u*(3-2*u)}
  // Begin a picture around a place on the weather square.
  function aim({centre,key,base=0}){
    const h=Math.hypot(key[0],key[2])
    const right=h<1e-9?[1,0,0]:[key[2]/h,0,-key[0]/h]
    const up=[key[1]*right[2],key[2]*right[0]-key[0]*right[2],-key[1]*right[0]]
    plan={centre:[...centre],key:[...key],right,up,base}
    const data=new ArrayBuffer(256*strips),f=new Float32Array(data),u=new Uint32Array(data)
    for(let i=0;i<strips;i++){
      f.set([...centre,key[0],...right,key[1],...up,key[2]],i*64)
      u.set([i*size/strips],i*64+12)
    }
    device.queue.writeBuffer(state,0,data)
    strip=0
  }
  // Draw the next strips. True once the whole picture is there.
  function draw(pass,count=1){
    if(strip>=strips||!count)return false
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,space.group);pass.setBindGroup(1,air.group)
    // The card waits between two pieces, and longer than one strip takes. So
    // strips that follow each other are one piece.
    const n=Math.min(count,strips-strip)
    pass.setBindGroup(2,group,[strip*256])
    pass.dispatchWorkgroups(size/8,n*size/strips/8)
    strip+=n
    return strip>=strips
  }
  // So many strips of each of the two wide pictures, in bands of FAR.band
  // that come in a scattered order.
  // "eye" is on the weather square, "low" the altitude of the land around.
  // Their middle is where the light of that land comes through the clouds,
  // but no farther off than the pictures can follow a setting sun.
  function drawFar(pass,counts,{eye,key,low=0}){
    const lean=(FAR.base-low)*sloped(key),far=Math.hypot(key[0],key[2])*Math.abs(lean),k=lean*Math.min(1,12000/Math.max(1,far))
    middle=[eye[0]+key[0]*k,eye[2]+key[2]*k]
    if(!(counts[0]>0||counts[1]>0))return
    device.queue.writeBuffer(window,0,new Float32Array([...middle,follows(key),0]))
    const drawn=counts.flatMap((count,k)=>{
      if(count>=FAR.strips)return [[k*FAR.strips*256,FAR.strips]]
      const pieces=[],bands=FAR.strips/FAR.band
      for(let left=count;left>0;){
        const within=next[k]%FAR.band,n=Math.min(left,FAR.band-within)
        pieces.push([(k*FAR.strips+Math.floor(next[k]/FAR.band)*7%bands*FAR.band+within)*256,n])
        next[k]=(next[k]+n)%FAR.strips;left-=n
      }
      return pieces
    })
    pass.setPipeline(wide)
    pass.setBindGroup(0,space.group);pass.setBindGroup(1,air.group)
    for(const [at,n] of drawn){
      pass.setBindGroup(2,wideGroup,[at])
      pass.dispatchWorkgroups(size/8,n*size/FAR.strips/8)
    }
    pass.setPipeline(shorter)
    for(const [at,n] of drawn){
      pass.setBindGroup(0,shortGroup,[at])
      pass.dispatchWorkgroups(size/64,Math.min(size,n*size/FAR.strips+3))
    }
  }
  // The finished picture is the next to turn into. "cut" shows it at once.
  const way=new Float32Array(16)
  function publish(encoder,cut=false){
    const then=shown
    older=newer;newer^=1;shown=plan;share=-1
    encoder.copyTextureToTexture({texture:work},{texture:kept[newer]},[size,size])
    const {centre,key,right,up,base}=shown,g=span/size,lean=steady(key)
    way.fill(0)
    way.set([(centre[1]+datum+up[1]*(g-span)/2)*.001,up[1]*g*.001,key[1]],12)
    if(cut||!then||serves(then.key,shown.key)<1){older=newer;return}
    const nearest=v=>v-GRID.tile*Math.round(v/GRID.tile)
    // Where a column of light meets the base, seen from both centres.
    const reach=(base-centre[1])*lean,down=up.map((v,i)=>v-key[i]*up[1]*lean)
    const here=key.map(v=>v*reach),there=[here[0]+nearest(centre[0]-then.centre[0]),here[1]+centre[1]-then.centre[1],here[2]+nearest(centre[2]-then.centre[2])]
    const first=.5*g-span/2
    for(const [i,axis] of [then.right,then.up].entries()){
      const x=dot(right,axis)/g,y=dot(down,axis)/g
      way[4+i]=x*g;way[8+i]=y*g
      way[i]=dot(there,axis)/g+(x+y)*first+size/2-.5
    }
    way[6]=(dot(right,key)-dot(right,then.key))*g*.001;way[10]=(dot(down,key)-dot(down,then.key))*g*.001
    way[2]=(dot(here,key)-dot(there,then.key)+((dot(right,key)-dot(right,then.key))+(dot(down,key)-dot(down,then.key)))*first)*.001
  }
  // Moves on as far as the next picture has come, or to a given share of the
  // way. True when it shows.
  function turn(encoder,given=strip<strips?strip/strips:0){
    const now=older===newer?1:given
    if(now===share)return false
    const seen=Math.floor(now*4)!==Math.floor(share*4)
    share=way[3]=now
    device.queue.writeBuffer(turned,0,way)
    const pass=encoder.beginComputePass({label:'Cloud shadow turn'})
    pass.setPipeline(turner);pass.setBindGroup(0,pairs[older|newer<<1])
    pass.dispatchWorkgroups(size/8,size/8)
    pass.end()
    return seen
  }
  // World position to picture. "world" is where the picture's centre is now
  // and "key" the light as it is now: a place looks up along it to the
  // clouds and takes what the picture has there. "drift" is where the
  // square of weather begins and "top" where the clouds end. These heights
  // count from the datum, while whoever reads the picture asks with heights
  // of the world. "low" is the height of the land around, for which the
  // depth along the light is right as well.
  function rows(world,key,{drift=[0,0],top=0,low=0,out=new Float32Array(16)}={}){
    const then=shown.key,good=serves(then,key)
    const lean=v=>dot(v,key)*steady(key)*good
    const deeper=(lean(then)-steady(then)*good)*(shown.base-low)*.001
    const row=(v,k,add,l=0)=>[v[0]*k,(v[1]-l)*k,v[2]*k,add+k*(l*shown.base-dot(v,world)-(v[1]-l)*datum)]
    const tilt=[key[0],key[2]].map(v=>v*sloped(key)),begin=v=>v-GRID.tile*Math.round(v/GRID.tile)
    out.set([...row(shown.right,1/span,.5,lean(shown.right)),...row(shown.up,1/span,.5,lean(shown.up)),...row(then,.001,deeper),
      ...tilt,...tilt.map((v,i)=>begin(v*(FAR.base+datum)-drift[i]))])
    // What else follows from the rest, see shade-read.js. Light that comes
    // from under the horizon has dipped so much deeper on its way.
    out[9]=top+datum+(key[1]<0?.5*GRID.radius*key[1]**2:0)+(then[1]<0?BELOW:0)
    out[4]=middle[0];out[6]=middle[1]
    return out
  }
  return {ready,texture:front,aim,draw,drawFar,publish,turn,rows,get drawing(){return strip<strips},get shown(){return shown},bytes:9*size*size*8+all.size,
    dispose(){for(const v of [work,front,...kept,state,turned,places,window,all])v.destroy()}}
}
