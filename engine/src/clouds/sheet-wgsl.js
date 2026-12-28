import {GRID} from './space-wgsl.js'

// Clouds that are too thin or too finely cut for the volumes: small cells
// at middle height and ice far above. They are laid out on a
// repeating square that lies along their own steady winds, and are lit by the same
// sun, so the high ice glows after the low clouds have gone dark.
// They repeat after as many metres as the weather does.
//
// How much of each there is differs from place to place: a map that goes
// with the weather says so.
const BROAD=GRID.tile
// Where a place of the world is over the small cells and over the ice, along
// and across their winds. "now" is a moment of the weather.
export function placeAloft({breeze,aloft},x,z){
  const wide=v=>v-BROAD*Math.floor(v/BROAD)
  return [[breeze[2],breeze[3]],[breeze[0],breeze[1]]].flatMap(([a,b],i)=>[wide(x*a+z*b-aloft[i][0]),wide(z*a-x*b-aloft[i][1])])
}
const tile=n=>(n*4/BROAD).toPrecision(9),wide=n=>(n/BROAD).toPrecision(9)
export const sheetWgsl=/* wgsl */`
// How much a place has of what is not in the volumes: feathers of ice, an
// even veil, small cells, and how many of these trail ice. The map is a few
// seconds old. What has changed everywhere since then is added.
fn thin_at(p: vec3f) -> vec4f {
  return max(textureSampleLevel(weathers,repeating,p.xz/TILE,0,0.0)+vec4f(sky.high.xy,sky.mid.xw),vec4f(0.0));
}
// Ice sends light forward strongly. Crystals that are even enough bend it as
// prisms do, by no less than 22 degrees: that makes a ring around the sun,
// dark inside, with a sharp red edge, and fading outwards. Flat ones that
// float level make a bright spot on either side at the height of the sun.
// "even" is how much of each there is.
fn prism(over: vec3f, fade: f32) -> vec3f {
  let x = max(over,vec3f(0.0))*fade;
  return smoothstep(vec3f(-0.42),vec3f(0.42),over)*(0.65*exp(-0.35*x)+0.35*exp(-0.09*x));
}
fn crystals(dir: vec3f, even: vec2f) -> vec3f {
  let mu = clamp(dot(dir,sky.key.xyz),-1.0,1.0);
  var light = vec3f(hg(mu,0.93)*0.24+hg(mu,0.62)*0.5+hg(mu,0.0)*0.26);
  if (even.x+even.y<0.01||mu>0.945||mu<0.6) { return light; }
  let colours = vec3f(-0.3,0.0,0.45);
  light += prism(degrees(acos(mu))-21.9-colours,1.0)*even.x;
  // The higher the sun, the farther out the spots, and over 60 degrees
  // there are none.
  let flat = sqrt(max(1.0-sky.key.y*sky.key.y,1e-4));
  let bend = 0.5*sqrt(1.7161-sky.key.y*sky.key.y)/flat;
  let level = sqrt(max(1.0-dir.y*dir.y,1e-4));
  let tall = degrees(asin(clamp(dir.y,-1.0,1.0))-asin(clamp(sky.key.y,-1.0,1.0)))/1.5;
  if (even.y>0.0&&bend<0.98&&abs(tall)<3.0) {
    let aside = degrees(acos(clamp(dot(dir.xz,sky.key.xz)/(flat*level),-1.0,1.0)));
    light += prism(aside-(degrees(asin(bend))*2.0-60.0)-colours*1.3,1.8)*exp(-tall*tall)*even.y*(1.0-smoothstep(0.75,0.98,bend));
  }
  return light;
}
fn over_first(a: Hit, b: Hit) -> Hit {
  var h = a;
  let wa = 1.0-a.left;
  let wb = a.left*(1.0-b.left);
  h.rgb = a.rgb+b.rgb*a.left;
  h.flash = a.flash+b.flash*a.left;
  h.left = a.left*b.left;
  h.far = (a.far*wa+b.far*wb)/max(wa+wb,1e-5);
  h.logs = (a.logs*wa+b.logs*wb)/max(wa+wb,1e-5);
  return h;
}
fn blend(a: Hit, b: Hit) -> Hit {
  if (b.left>=1.0) { return a; }
  if (a.left>=1.0) { return b; }
  if (b.far<a.far) { return over_first(b,a); }
  return over_first(a,b);
}
// Where a point lies on a high layer's own square, along and across the
// steady wind up there.
fn aboard(p: vec3f, eye: vec2f, w: vec2f) -> vec2f {
  let o = p.xz-sky.eye.xz;
  return eye+vec2f(dot(o,w),dot(o,vec2f(-w.y,w.x)));
}
fn chance(c: vec2i, n: vec2i, seed: u32) -> vec4f {
  let q = ((c%n)+n)%n;
  var h = (u32(q.x)*0x8da6b343u)^(u32(q.y)*0xd8163841u)^(seed*0xcb1ab31fu);
  var o = vec4f(0);
  for (var i = 0; i < 4; i++) {
    h = (h^(h>>15u))*0x2c1b3c6du; h = (h^(h>>12u))*0x297a2d39u; h ^= h>>15u;
    o[i] = f32(h>>8u)/16777216.0;
  }
  return o;
}
// The wind up there bends over tens of kilometres: how far it has carried
// a strand aside, and how much that changes along and across. Whole waves
// only, so the square still repeats.
fn swayed(u: vec2f) -> vec3f {
  let q = u*${(Math.PI*2/BROAD).toPrecision(9)};
  let x = q.x*vec4f(5,3,9,14)+q.y*vec4f(2,-6,5,-9)+vec4f(1.3,4.1,0.7,2.2);
  let much = vec4f(1500,1300,650,330);
  let c = much*cos(x)*${(Math.PI*2/BROAD).toPrecision(9)};
  return vec3f(dot(much,sin(x)),dot(c,vec4f(5,3,9,14)),dot(c,vec4f(2,-6,5,-9)));
}
// How much ice a place far above has, from 0 to 1. Patches are drawn out
// along the wind. "u" as in "aboard".
fn patches(u: vec2f) -> f32 {
  let slow = sky.centre.w*0.00001;
  let broad = textureSampleLevel(detail,repeating,vec3f(u.x*${wide(5)},u.y*${wide(15)},0.21+slow),2.6).a*0.6
    +textureSampleLevel(detail,repeating,vec3f(u.yx*${wide(5)},0.55),1.6).a*0.4;
  return broad;
}
// From nothing to plenty over a wide way, so that ice thins out strand by
// strand and does not end at an edge.
fn iced(broad: f32, high: f32) -> f32 { return smoothstep(0.86-high*0.5,1.36-high*0.5,broad*1.4); }
// Threads across a bundle of ice, from broad ones to hairs. Each comes from
// one spot of the head and keeps its strength, so along "x" they hardly
// change. A few are strong and many are weak, about 1 on the whole.
fn strands(x: f32, y: f32, seed: f32, lod: f32) -> f32 {
  let a = textureSampleLevel(detail,repeating,vec3f(x,y,seed),max(lod,0.0));
  let b = textureSampleLevel(detail,repeating,vec3f(x*1.7+0.3,y*3.1,seed+0.37),max(lod+1.6,0.0));
  return exp2(dot(vec4f(a.a,a.b,b.b,b.a)-vec4f(0.5,0.55,0.55,0.5),STRAND));
}
const STRAND = vec4f(3.4,2.6,2.2,1.8);
// How far a tail sinks behind its head, and how soon, in metres.
const HANG = 800.0;
// How deep a tail is, as a share of the distance between two of them.
const DEEP = 0.055;
// Mares' tails. Ice forms in a ragged head and falls into slower air, which
// draws every thread of it out into a long bent tail behind. The threads
// dry up on the way, the weak ones first. "ray" is what one metre along the
// line of sight is along the wind, across it and up, "foot" how many metres
// a pixel covers up there. The optical depth along the ray.
fn tails(v: vec2f, sway: f32, n: vec2i, share: f32, high: f32, seed: u32, foot: f32, ray: vec3f) -> f32 {
  let size = vec2f(${BROAD}.0)/vec2f(n);
  // Close to the horizon a deep tail would reach over too many places.
  let hang = min(HANG,0.7*size.y*abs(ray.z)/max(abs(ray.y),0.05));
  let g = (v-vec2f(0.0,0.5*hang*ray.y/ray.z))/size;
  let c = vec2i(floor(g));
  // Ice is deep, too. A slanting ray crosses it over a long way, so what
  // lies across that way is spread out and thin, not a sharp line.
  let wide_ = DEEP*size.y*0.5*abs(ray.xy/ray.z);
  var sum = 0.0;
  for (var j = -2; j <= 2; j++) { for (var i = -1; i <= 2; i++) {
    let h = chance(c+vec2i(i,j),n,seed);
    if (h.w>share) { continue; }
    let k = chance(c+vec2i(i,j),n,seed+17u);
    let head = (vec2f(f32(c.x+i)+h.x,f32(c.y+j)+h.y))*size;
    let long = size.x*(0.45+0.65*k.x*k.x);
    // The ray meets a tail where it has sunk to, not where its head is.
    let soon = long*0.22;
    var x = 0.0;
    var steep = ray.z;
    for (var m = 0; m < 2; m++) {
      let e = exp(-max(head.x-v.x-ray.x*x,0.0)/soon);
      steep = ray.z*max(0.6,1.0-hang/soon*e*ray.x/ray.z);
      x -= (ray.z*x+hang*(1.0-e))/steep;
    }
    let at_ = v+ray.xy*x;
    let d = head.x-at_.x; // behind the head
    if (d<-size.y*0.3||d>long) { continue; }
    let s = max(d,0.0)/long;
    // It also turns a little, as the wind does further down.
    let bend = size.y*(0.4*(k.y-0.5)*(1.0-exp(-s*4.0))+0.5*(k.z-0.5)*s*s);
    let narrow = size.y*(0.08+0.07*h.z+0.14*sqrt(s));
    let half = length(vec2f(narrow,wide_.y));
    let off = (at_.y-head.y-bend)/half;
    if (abs(off)>2.0) { continue; }
    // A tail is as strong as the ice at its head, over its whole length.
    let much = 0.3+0.7*iced(patches(head-vec2f(0.0,sway)),high);
    if (h.w>share*much) { continue; }
    let f = strands(d/90000.0+h.x,off*half/narrow*0.2+h.y,h.z,log2((foot+0.1*wide_.y)*128.0*0.2/narrow));
    let rich = f*(exp(-off*off*1.15)-0.01);
    // Every thread has its own end, and begins where the head is ragged.
    let left = clamp(1.0-s/(0.2+0.8*clamp(rich*0.7,0.0,1.0)),0.0,1.0);
    let begin = smoothstep(-0.12-wide_.x/size.y,0.22+wide_.x/size.y,d/size.y+(min(f,2.0)-1.0)*0.09);
    sum += narrow/half*rich*left*left*begin*(0.6+0.5*exp(-s*7.0))*smoothstep(0.0,0.2,share*much-h.w+0.04)/abs(steep);
  }}
  return sum;
}
// Ice far above: tails, fields of long strands, and an even veil. The
// optical depth along the ray, see above. "pixel" is how wide a pixel is
// out there, "own" how much ice the weather there has, see thin_at.
fn ice_depth(u: vec2f, own: vec2f, pixel: f32, ray: vec3f) -> f32 {
  let broad = patches(u);
  let bent = swayed(u);
  let sway = bent.x;
  // Seen at a slant a pixel is long, but only strands that lie across it
  // are blurred by that.
  let slant = abs((ray.y*(1.0+bent.z)+ray.x*bent.y)/ray.z);
  let foot = pixel*length(vec2f(1.0,slant));
  let v = vec2f(u.x,u.y+sway);
  var feathers = tails(v,sway,vec2i(13,61),0.85*own.x,own.x,3u,foot,ray)*0.42;
  // Small ones are only seen well above the horizon.
  let near = select(0.0,smoothstep(0.12,0.32,abs(ray.z)),pixel<200.0);
  if (near>0.0) { feathers += tails(v+vec2f(3100,900),sway,vec2i(23,137),0.7*own.x,own.x,5u,foot,ray)*0.33*near; }
  // On an ordinary day there are only single tails.
  let much = iced(broad,own.x)*smoothstep(0.25,0.65,own.x);
  var even = 0.0;
  if (much>0.0) {
    // Fields of fine strands. Where they thin out the weak ones end first.
    let q = v*${(Math.PI*2/BROAD).toPrecision(9)};
    let small = 85.0*sin(dot(q,vec2f(31,13))+0.8)+50.0*sin(dot(q,vec2f(53,-37))+3.9);
    let f = strands(v.x*${wide(4)},(v.y+small)*${wide(41)},0.4,log2((foot+40.0*slant)*128.0*${wide(41)}));
    let g = textureSampleLevel(detail,repeating,vec3f((v.x+min(f,2.5)*6000.0)*${wide(9)},v.y*${wide(29)},0.11),3.0).a;
    even += max(0.0,much*smoothstep(0.2,0.9,g*0.6+broad*0.45)*(0.15+f)-0.22)*0.55;
  }
  even += own.y*smoothstep(0.05,0.75,broad+own.y*0.5-0.1)*(0.95+sway*0.00004)*0.61;
  return (feathers+even/abs(ray.z))*0.38;
}
fn ice(eye: vec3f, dir: vec3f, limit: f32, footprint: f32) -> Hit {
  var out = Hit(vec3f(0),1.0,0.0,vec2f(0),0.0,0.0,0.0);
  let height = sky.high.z;
  if (sky.landSky.w<=0.0) { return out; }
  let c = crossing(eye.y,dir.y,height);
  let t = select(c.y,c.x,c.x>0.0&&c.x<c.y);
  if (t<=0.0||t>=min(limit,330000.0)||c.x>c.y) { return out; }
  let p = along(eye,dir,t);
  let own = thin_at(p).xy;
  if (own.x+own.y<0.004) { return out; }
  let u = aboard(p,sky.aloft.zw,sky.breeze.xy);
  let up = max(0.09,abs(dir.y+t/PLANET));
  // Every second pixel is drawn, and a slant makes it longer.
  let w = sky.breeze.xy;
  let depth = ice_depth(u,own,t*footprint*1.5,vec3f(dot(dir.xz,w),dot(dir.xz,vec2f(-w.y,w.x)),select(up,-up,eye.y>height)));
  if (depth<0.002) { return out; }
  let alpha = 1.0-exp(-depth);
  // A low sun has to cross much of the layer first.
  let sun = sun_here(p,dir.xz*t)*(crystals(dir,vec2f(0.22*min(own.y,1.0),0.6*min(own.x*0.4+own.y,1.0)))+0.035*alpha)/(1.0+depth*up*0.4/max(sky.key.y,0.05));
  // Crystals throw most light forwards, so what glows behind them stays.
  out.rgb = (sun+clear_sky(dir)*0.6+open_sky(p.y)*0.2+open_land(p)*0.2)*alpha;
  out.left = 1.0-alpha;
  out.far = t;
  out.logs = logs_of(t);
  return out;
}
// Small cells at middle height, half a kilometre apart and thin between,
// in fields with ragged edges. A slow wave of the air lays them in rows
// across the wind. "u" as in "aboard". First how full a place is, where the
// weather has "mid" of them.
fn cells_much(u: vec2f, mid: f32) -> f32 {
  let field = textureSampleLevel(detail,repeating,vec3f(u*${wide(17)},0.83),0.0).a*0.6+textureSampleLevel(detail,repeating,vec3f(u.yx*${wide(7)},0.37),0.0).a*0.4;
  return select(-9.0,min((field-0.5)*3.0+mid*1.3-0.78,0.1),mid>0.004);
}
// How the rows bend, in metres along and across, and how much they show.
// Whole waves: a texture would crease the cells where its texels meet.
fn cells_bend(u: vec2f) -> vec3f {
  let q = u*${(Math.PI*2/BROAD).toPrecision(9)};
  return vec3f(170.0*sin(dot(q,vec2f(41,17))+0.4)+130.0*sin(dot(q,vec2f(-23,47))+2.1)+80.0*sin(dot(q,vec2f(71,-58))+5.0),
    150.0*sin(dot(q,vec2f(37,-29))+1.7)+110.0*sin(dot(q,vec2f(19,53))+3.3)+60.0*sin(dot(q,vec2f(-83,61))+0.9),
    0.05+0.17*smoothstep(-0.3,1.1,0.6*sin(dot(q,vec2f(11,-7))+0.6)+0.6*sin(dot(q,vec2f(-5,13))+2.9)));
}
// The cells themselves: 0 at their edge, about 1 in the middle of a thick
// one, negative between them. "torn" tears the thin rims into threads.
fn cells_near(u: vec2f, much: f32, bend: vec3f, lod: f32, torn: f32) -> f32 {
  let z = 0.5+sky.centre.w*0.00004;
  let q = u+bend.xy;
  let head = textureSampleLevel(detail,repeating,vec3f(q.x*${tile(25)},q.y*${tile(19)},z),max(lod,0.0)).r;
  let x = much+(head-0.43)*1.45+cos(q.x*${(2*Math.PI*331/BROAD).toPrecision(9)})*bend.z;
  if (torn<=0.0||x<-0.25||x>0.45) { return x; }
  let thread = textureSampleLevel(detail,repeating,vec3f(q.yx*${tile(59)},z*1.7),lod+0.6).b;
  return x+(thread-0.5)*0.5*max(1.0-max(x,0.0)*2.2,0.0)*torn;
}
fn cells_at(u: vec2f, much: f32, bend: vec3f, lod: f32, torn: f32) -> f32 {
  return clamp(cells_near(u,much,bend,lod,torn),0.0,1.0);
}
// Optical depth of a whole cell from top to base.
fn cell_depth(x: f32) -> f32 { return 22.0*x*x+1.0*x; }
// The small knobs a cell is made of, around 0. They well up inside it.
fn knobs(q: vec2f, high: f32, lod: f32) -> f32 {
  let k = textureSampleLevel(detail,repeating,vec3f(q.x,high-sky.centre.w*0.4,q.y)*${tile(73)},lod);
  return k.r-0.42;
}
// Right beside the eye the knobs have knobs of their own.
fn crumbs(q: vec2f, high: f32, lod: f32) -> vec2f {
  let k = textureSampleLevel(detail,repeating,vec3f(q.y,high-sky.centre.w*0.6,-q.x)*${tile(401)},max(lod+2.45,0.0));
  return k.rb-vec2f(0.42,0.55);
}
fn flock(eye: vec3f, dir: vec3f, limit: f32, roll: f32, footprint: f32) -> Hit {
  var out = Hit(vec3f(0),1.0,0.0,vec2f(0),0.0,0.0,0.0);
  if (sky.land.w<=0.0) { return out; }
  let half = sky.mid.z*0.5;
  // Knobs stand out by up to 110 metres.
  let span = slab(eye,dir,sky.mid.y-half*0.75-110.0,sky.mid.y+half+110.0);
  // At this height a cell stands above the horizon for some 230 km.
  let end = min(span.y,min(limit,230000.0));
  if (end<=span.x) { return out; }
  let mu = clamp(dot(dir,sky.key.xyz),-1.0,1.0);
  let w = sky.breeze.zw;
  let sunny = vec2f(dot(sky.key.xz,w),dot(sky.key.xz,vec2f(-w.y,w.x)));
  let steep = max(sky.key.y,0.0);
  let lift = min(3.0,1.0/max(sky.key.y,0.1));
  // The fields are wide. Unless the ray stays among them for long, their
  // two ends along it say enough. The change must not show as a line.
  let from_ = along(eye,dir,span.x);
  let to_ = along(eye,dir,end);
  let much0 = cells_much(aboard(from_,sky.aloft.xy,w),thin_at(from_).z);
  let much1 = cells_much(aboard(to_,sky.aloft.xy,w),thin_at(to_).z);
  let long = smoothstep(4000.0,9000.0,end-span.x);
  if (long<=0.0&&max(much0,much1)<-1.0) { return out; }
  // As in the big clouds, water changes evenly from one sample to the next.
  var weight = 0.0;
  var before = 0.0;
  var light = vec3f(0);
  // The thinnest cells are some 70 metres deep. No step may jump them.
  let deep = max(9.0,26.0/max(abs(dir.y),0.03));
  var t = span.x+min(max(9.0,span.x*0.008),deep)*roll;
  var last = t;
  // As in the big clouds: leaps end at the same place before a cell.
  var fresh = false;
  for (var i = 0; i < 56; i++) {
    if (t>=end||out.left<0.01) { break; }
    let least = min(max(9.0,t*0.008),deep);
    // Strides of uneven length. Even ones draw contour lines on the cells.
    let chance_ = fract(roll+f32(i)*0.618034);
    let p = along(eye,dir,t);
    let q = aboard(p,sky.aloft.xy,w);
    var much = mix(much0,much1,(t-span.x)/(end-span.x));
    if (long>0.0) { much = mix(much,cells_much(q,thin_at(p).z),long); }
    let lod = clamp(log2(max(1.0,t*footprint*128.0/2600.0)),0.0,5.0);
    let bend = cells_bend(q);
    let x = cells_near(q,much,bend,lod,1.0);
    let c = clamp(x,0.0,1.0);
    // Each cell is a low dome over a flatter base.
    let tall = half*(0.18+0.82*c);
    let high = p.y-sky.mid.y;
    // Near enough, its knobs can be told apart.
    let fine = smoothstep(30.0,9.0,t*footprint);
    let rough = fine*min(tall*1.5,210.0);
    // Its rim lies at the height of its middle.
    let round = clamp(high/(tall+30.0),-1.0,1.0);
    var room = min(min(tall-high,high+tall*0.75),(x-0.2*round*round)*220.0+12.0);
    let gap = -room-rough*0.4;
    if (gap>0.0&&before<=0.0) {
      let skip = min(gap*(0.6+0.35*chance_),max(700.0,t*0.06));
      last = t+skip;
      t += max(skip,least);
      fresh = true;
      continue;
    }
    let grain = log2(max(1.0,t*footprint*128.0/900.0));
    var knob = 0.0;
    var big = 0.0;
    var solid = 1.0;
    // Deep inside a cell they no longer matter.
    let skin = rough>0.0&&room<rough*0.42+30.0;
    let close = smoothstep(4.5,2.0,t*footprint);
    if (skin) {
      big = knobs(q,high,grain);
      knob = big;
      if (close>0.0&&abs(room+knob*rough)<90.0) {
        let crumb = crumbs(q,high,grain);
        knob += close*mix(0.45*crumb.x,0.5*crumb.y,smoothstep(0.35,0.0,c));
        solid = mix(1.0,2.0*smoothstep(-0.2,0.25,crumb.x*0.7+crumb.y*0.5),close);
      }
      room += knob*rough;
    }
    let soft = mix(tall*0.7,mix(clamp(t*0.012,9.0,26.0),13.0,close),fine);
    let whole = cell_depth(c)+0.35*fine;
    let dense = solid*max(whole/max(tall*1.75-soft,20.0),close*0.1);
    let sigma = dense*smoothstep(0.0,soft,room);
    if (sigma>1e-5&&(out.left>0.25||before<=0.0)) {
      // Cloud between here and the sun: the rest of this cell, then the next.
      let below = clamp((tall+knob*rough-high)/max(tall*1.75,1.0),0.0,1.0);
      let c1 = cells_at(q+sunny*half*0.8*lift,much,bend,lod+0.4,0.0);
      let c2 = cells_at(q+sunny*half*2.0*lift,much,bend,lod+0.8,0.0);
      var front = (whole*0.5+cell_depth(c1)*0.5)*lift*below*0.7+cell_depth(c2)*0.35*below;
      if (skin) {
        // And the knobs right beside it.
        let near1 = tall-high-sky.key.y*35.0+knobs(q+sunny*35.0,high+sky.key.y*35.0,grain)*rough;
        let near2 = tall-high-sky.key.y*100.0+knobs(q+sunny*100.0,high+sky.key.y*100.0,grain+1.0)*rough;
        front += fine*dense*(smoothstep(0.0,soft,near1)*50.0+smoothstep(0.0,soft,near2)*90.0);
        if (close>0.0) {
          let near0 = min(tall-high,(x-0.2*round*round)*220.0+12.0)-sky.key.y*16.0+(big+close*0.45*crumbs(q+sunny*16.0,high+sky.key.y*16.0,grain).x)*rough;
          front += close*dense*smoothstep(0.0,12.0,near0)*30.0;
        }
      } else { front += fine*dense*140.0; }
      // The light that has wandered through the cell. It weakens from its top
      // to its base, the more the thicker the cell.
      let wander = (0.08+0.92*steep)*(1.0-exp(-0.6*whole))*mix(1.0,1.0/(1.0+0.2*whole),below)*0.2;
      let some = hg(mu,0.55)*0.84*exp(-front*0.12)+hg(mu,0.2)*0.17*exp(-front*0.22);
      let side = 0.09*sqrt(1.0-steep*steep)*exp(-front*0.3)*(1.0-exp(-whole));
      let sun = sun_here(p,dir.xz*t)*(droplets(mu)*exp(-front)+some*0.45+wander+side);
      light = sun+mix(open_land(p),open_sky(p.y),clamp(0.75-0.55*below,0.1,0.8))/(1.0+0.1*whole);
    }
    if (sigma+before>0.0) {
      let keep = exp(-0.5*(sigma+before)*(t-last));
      let share = out.left*(1.0-keep);
      out.rgb += light*share;
      let s = mix(last,t,0.5);
      out.far += s*share;
      out.logs += logs_of(s)*share;
      weight += share;
      out.left *= keep;
    }
    before = sigma;
    last = t;
    t += least*(1.0+1.6*(1.0-out.left))*(0.65+0.7*chance_)*select(1.0,0.1+0.9*roll,fresh);
    fresh = false;
  }
  out.far /= max(weight,1e-5);
  out.logs /= max(weight,1e-5);
  // The last of them fade, or the field would end in a straight line.
  let near = 1.0-smoothstep(130000.0,225000.0,out.far);
  out.rgb *= near;
  out.left = 1.0-(1.0-out.left)*near;
  return out;
}
// Streaks of ice under the small cells. The air is slower down there, so
// crystals that sink out of a cell stay behind it, all on the same bent
// curve. Seen from afar they hang from it like a tail, in threads that dry
// up on the way, some sooner than others.
const SINK = 1500.0;
fn falls(eye: vec3f, dir: vec3f, limit: f32, roll: f32, footprint: f32) -> Hit {
  var out = Hit(vec3f(0),1.0,0.0,vec2f(0),0.0,0.0,0.0);
  if (sky.land.w<=0.0) { return out; }
  let from_ = sky.mid.y-sky.mid.z*0.2;
  let span = slab(eye,dir,from_-SINK,from_);
  let end = min(span.y,min(limit,60000.0));
  if (end<=span.x) { return out; }
  let step = (end-span.x)/20.0;
  var weight = 0.0;
  var light = vec3f(-1.0);
  for (var i = 0; i < 20; i++) {
    let s = span.x+(f32(i)+roll)*step;
    let p = along(eye,dir,s);
    let d = from_-p.y;
    if (d<0.0||d>SINK) { continue; }
    // The place in the layer that this ice came from.
    let lag = d*0.3+d*d*0.001;
    let q = aboard(p,sky.aloft.xy,sky.breeze.zw)+vec2f(lag,lag*0.3);
    let area = textureSampleLevel(detail,repeating,vec3f(q*${wide(23)},0.13),1.0).a;
    let own = thin_at(p);
    let few = 0.42*own.w;
    let shed = smoothstep(0.7-few,0.82-few,area)*smoothstep(0.0,0.1,own.w);
    if (shed<=0.0) { continue; }
    let much = cells_much(q,own.z);
    if (much<-0.9) { continue; }
    let lod = clamp(log2(max(1.0,s*footprint*128.0/2600.0)),0.0,5.0);
    let thick = smoothstep(0.0,0.45,cells_near(q,much,cells_bend(q),lod,0.0));
    if (thick<=0.0) { continue; }
    let thread = smoothstep(0.5,0.95,textureSampleLevel(detail,repeating,vec3f(q*${tile(67)},0.77),lod+1.4).b);
    let left = 1.0-d/(SINK*min(1.0,0.35+0.4*thick*shed+0.45*thread));
    if (left<=0.0) { continue; }
    let sigma = 0.0065*shed*thick*(0.12+1.4*thread)*left*left*(1.0-smoothstep(35000.0,58000.0,s));
    if (light.x<0.0) {
      light = sun_here(p,dir.xz*s)*(crystals(dir,vec2f(0.0))*0.75+0.02)
        +clear_sky(dir)*0.6+open_sky(p.y)*0.2+open_land(p)*0.2;
    }
    let keep = exp(-sigma*step);
    let share = out.left*(1.0-keep);
    out.rgb += light*share;
    out.far += s*share;
    out.logs += logs_of(s)*share;
    weight += share;
    out.left *= keep;
  }
  out.far /= max(weight,1e-5);
  out.logs /= max(weight,1e-5);
  return out;
}
// Drops send sunlight back in two coloured rings around the shadow of the
// viewer's head, with a darker band between them.
fn bow(mu: f32) -> vec3f {
  let a = degrees(acos(clamp(-mu,-1.0,1.0)));
  if (a>58.0) { return vec3f(0); }
  let one = (vec3f(a)-vec3f(42.2,41.3,40.4))/0.62;
  let two = (vec3f(a)-vec3f(50.6,51.8,53.4))/1.0;
  return exp(-one*one)*0.085+exp(-two*two)*0.026+0.012*smoothstep(41.2,39.0,a);
}
// How thick the rain is that stands behind a place on a ray, by four looks.
fn rain_beyond(eye: vec3f, dir: vec3f, t: f32, roll: f32) -> f32 {
  if (sky.bright.w<=0.0) { return 0.0; }
  var sum = 0.0;
  var ahead = 300.0*(1.0+2.0*roll);
  for (var k = 0; k < 4; k++) {
    let p = along(eye,dir,t+ahead);
    let l = textureSampleLevel(landLight,repeating,p.xz/TILE,0.0);
    let fallen = sky.slab.x+l.a*2000.0+380.0-p.y;
    if (l.b>0.004&&fallen>0.0&&p.y> -60.0) {
      sum += rain_of(weathers,repeating,p.xz).x*smoothstep(0.0,0.75,l.b*1.5-0.25)*smoothstep(0.0,650.0,fallen)*0.0006*1.155*ahead;
    }
    ahead *= 3.0;
  }
  return sum;
}
// Rain under deep cloud: curtains with streaks that lean with the wind. Over
// the height where it melts it is snow, which hides more, hangs in softer
// veils and trails farther behind. No rainbow stands in it.
fn shafts(eye: vec3f, dir: vec3f, limit: f32, roll: f32, footprint: f32) -> Hit {
  var out = Hit(vec3f(0),1.0,0.0,vec2f(0),0.0,0.0,0.0);
  if (sky.bright.w<=0.0) { return out; }
  let span = slab(eye,dir,-60.0,max(sky.slab.x+1510.0,3000.0));
  let end = min(span.y,min(limit,48000.0));
  if (end<=span.x) { return out; }
  let mu = clamp(dot(dir,sky.key.xyz),-1.0,1.0);
  let least = clamp((end-span.x)*0.2,40.0,230.0);
  var weight = 0.0;
  var t = span.x;
  var beam = vec3f(-1.0);
  var glow = vec3f(0);
  var arc = vec3f(0);
  let melts = sky.under.w;
  for (var i = 0; i < 60; i++) {
    // Short strides where land is near, and the last one ends on it. Rain
    // in front of trees would be grainy otherwise.
    let step = min(max(least,t*0.055),end-t);
    if (step<=0.1||out.left<0.02) { break; }
    let s = t+step*roll;
    t += step;
    let p = along(eye,dir,s);
    // A drop falls while the cloud it left moves on ahead.
    let way = max(0.0,sky.slab.x-p.y);
    let snow = smoothstep(melts-150.0,melts+150.0,p.y);
    let q = p.xz+sky.breeze.zw*(way*0.2+min(way,max(0.0,sky.slab.x-melts))*0.3);
    let l = textureSampleLevel(landLight,repeating,q/TILE,0.0);
    let fallen = sky.slab.x+l.a*2000.0+380.0-p.y;
    if (l.b<=0.004||fallen<=0.0) { continue; }
    let hard = rain_of(weathers,repeating,q).x;
    let lod = clamp(log2(max(1.0,s*footprint*0.16)),0.0,4.0);
    let wide_ = textureSampleLevel(detail,repeating,vec3f(q*${tile(17)},fallen*0.00003+sky.centre.w*0.0006),lod).a;
    let fine = textureSampleLevel(detail,repeating,vec3f(q*${tile(71)},fallen*0.00006+sky.centre.w*0.0011),lod).b;
    // Curtains stand where the wide noise is high, and hang in threads. It
    // also says where between wet and dry the last of them ends.
    let curtain = smoothstep(0.0,0.75,l.b*1.5+(wide_-0.5)*2.2*min(l.b*3.0,1.0)-0.25);
    let thread = smoothstep(0.3,0.95,fine*0.8+wide_*0.35);
    let sigma = hard*curtain*mix(0.15+1.6*thread*thread,1.4+2.6*thread,snow)*0.00075*smoothstep(0.0,650.0,fallen)
      // The thin edges dry up on their way down.
      *mix(exp(-max(0.0,fallen-500.0)/500.0),1.0,smoothstep(0.1,0.7,curtain));
    if (sigma*step<0.0004) { continue; }
    if (beam.x<0.0) {
      beam = sun_over(p,dir.xz*s);
      let open = beam*past_ridges(p,dir.xz*s);
      glow = open*(hg(mu,0.75)*0.55+0.036);
      arc = open*bow(mu);
    }
    let low = max(p.y,sky.slab.x-40.0);
    let over = p.xz+sky.key.xz*climb(sky.key.y,low-p.y);
    let front = sun_on(vec3f(over.x,low,over.y));
    // The same ways to the sky, the land and the clouds around that light
    // the base, so rain is as dark as the cloud it falls from.
    let a = wide_glow(vec3f(p.x,max(p.y,sky.slab.x-600.0),p.z));
    let light = (glow+arc*(1.0-snow))*front.y+beam*sunlit(mu,vec3f(front.x+40.0,sky.look[9].x,front.x+40.0),Around(a.x,a.y,a.z,wandered(a.w)),0.0).y+dome_at(p,a.x,a.y,a.z);
    let keep = exp(-sigma*step);
    let share = out.left*(1.0-keep);
    out.rgb += light*share;
    if (sky.flash.w>0.0) { out.flash += flash_light(p)*share; }
    out.far += s*share;
    out.logs += logs_of(s)*share;
    weight += share;
    out.left *= keep;
  }
  out.far /= max(weight,1e-5);
  out.logs /= max(weight,1e-5);
  return out;
}
// What the thin layers keep of the sunlight on its way to a place far
// below them, in optical depths. Half of what they scatter still goes on
// in nearly the same direction.
fn thin_shade(p: vec3f) -> f32 {
  let rise = max(sky.key.y,0.06);
  var depth = 0.0;
  if (sky.landSky.w>0.0) {
    let q = p+sky.key.xyz*(sky.high.z-p.y)/rise;
    let w = sky.breeze.xy;
    // Wide enough to leave the small tails out.
    depth += ice_depth(aboard(q,sky.aloft.zw,w),thin_at(q).xy,260.0,vec3f(dot(sky.key.xz,w),dot(sky.key.xz,vec2f(-w.y,w.x)),rise))*0.5;
  }
  if (sky.land.w>0.0) {
    let q = p+sky.key.xyz*(sky.mid.y-p.y)/rise;
    let u = aboard(q,sky.aloft.xy,sky.breeze.zw);
    let whole = cell_depth(cells_at(u,cells_much(u,thin_at(q).z),cells_bend(u),1.0,0.0));
    depth += min(whole/rise*0.25,2.5);
  }
  return depth;
}
// How much of what a ray met is rain or snow on its way down, from 0 to 1.
var<private> rained: f32;
fn all_clouds(eye: vec3f, dir: vec3f, limit: f32, roll: f32, footprint: f32, pace: vec4f) -> Hit {
  var h = march(eye,dir,limit,roll,footprint,pace);
  if (h.left>0.01||eye.y>sky.mid.y-sky.mid.z) { h = blend(h,flock(eye,dir,limit,roll,footprint)); }
  if (h.left>0.01||eye.y>sky.mid.y-sky.mid.z-SINK) { h = blend(h,falls(eye,dir,limit,roll,footprint)); }
  if (h.left>0.01||eye.y>sky.high.z) { h = blend(h,ice(eye,dir,limit,footprint)); }
  // Rain behind a cloud that nothing shines through is not seen.
  let r = shafts(eye,dir,select(limit,min(limit,h.far),h.left<0.01),roll,footprint);
  rained = min(1.0,(1.0-r.left)/max(1e-4,1.0-h.left*r.left));
  return blend(h,r);
}
`
