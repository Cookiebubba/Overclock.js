import {GRID} from './space-wgsl.js'
import {earth} from '../lighting/scattering.js'
import {VEIL} from './air.js'
import {DAMP,HEIGHTS} from './light.js'
import {flashWgsl} from './flash-wgsl.js'

// What is left of the air at the two altitudes whose light the clouds get.
const THIN=HEIGHTS.map(km=>Math.exp(-km/earth.gasHeight))

// Bindings shared by everything that looks at the clouds. Group 0 is the
// cloud space, group 1 the air. A pass keeps its own things in group 2.
export const readerWgsl=/* wgsl */`
@group(0) @binding(0) var<uniform> sky: Sky;
@group(0) @binding(1) var repeating: sampler;
@group(0) @binding(2) var bodies: texture_3d<f32>;
@group(0) @binding(3) var bodiesFar: texture_3d<f32>;
@group(0) @binding(4) var detail: texture_3d<f32>;
@group(0) @binding(5) var suns: texture_3d<f32>;
@group(0) @binding(6) var sunsFar: texture_3d<f32>;
@group(0) @binding(7) var glows: texture_3d<f32>;
@group(0) @binding(8) var glowsFar: texture_3d<f32>;
@group(0) @binding(9) var landLight: texture_2d<f32>;
@group(0) @binding(10) var ridges: texture_2d<f32>;
@group(0) @binding(11) var weathers: texture_2d_array<f32>;
@group(0) @binding(12) var<storage,read> spread: array<u32>;
`

// Straight paths on a round planet. Altitude follows a parabola, which is
// exact to centimetres over the distances clouds are seen from.
export const pathWgsl=/* wgsl */`
fn along(eye: vec3f, dir: vec3f, t: f32) -> vec3f {
  let q = eye+dir*t;
  return vec3f(q.x,eye.y+dir.y*t+t*t*(1.0-dir.y*dir.y)/(2.0*PLANET),q.z);
}
fn crossing(h0: f32, dy: f32, h: f32) -> vec2f {
  let a = (1.0-dy*dy)/(2.0*PLANET);
  let c = h0-h;
  if (a<1e-12) { let t = -c/select(dy,1e-6,abs(dy)<1e-6); return vec2f(t,t); }
  let k = dy*dy-4.0*a*c;
  if (k<0.0) { return vec2f(1e9,-1e9); }
  let r = sqrt(k);
  let q = -0.5*(dy+select(-r,r,dy>=0.0));
  let x = q/a;
  let y = select(c/q,0.0,abs(q)<1e-12);
  return vec2f(min(x,y),max(x,y));
}
// Metres along a rising ray until it is so much higher.
fn climb(dy: f32, h: f32) -> f32 {
  let r = max(dy,0.012);
  return 2.0*h/(r+sqrt(r*r+2.0*max(h,0.0)*(1.0-r*r)/PLANET));
}
// The stretch of a ray between two altitudes, the first one if there are two.
fn slab(eye: vec3f, dir: vec3f, low: f32, high: f32) -> vec2f {
  let bottom = crossing(eye.y,dir.y,low);
  let top = crossing(eye.y,dir.y,high);
  var a = 0.0;
  var b = 0.0;
  if (eye.y<low) {
    a = max(bottom.y,0.0); b = max(top.y,0.0);
    if (bottom.x>bottom.y) { a = 0.0; }
  } else if (eye.y>high) {
    if (top.x>top.y||top.x<0.0) { return vec2f(0,-1); }
    a = top.x;
    b = select(top.y,bottom.x,bottom.x<bottom.y&&bottom.x>0.0);
  } else {
    b = max(top.y,0.0);
    if (bottom.x<bottom.y&&bottom.x>0.0) { b = min(b,bottom.x); }
  }
  return vec2f(a,b);
}
`

// Light and air as the clouds see them. The light's height over the round
// horizon changes from cloud to cloud and with altitude: at dusk the high
// and the western ones keep the sun longest, and it reaches them red.
export const shadeWgsl=/* wgsl */`
fn sun_over(p: vec3f, x: vec2f) -> vec3f {
  let r = normalize(vec3f(x.x,PLANET,x.y));
  return sun_at(p.y*0.001,dot(sky.key.xyz,r))*select(vec3f(1),air.lunar.rgb,sky.key.w>0.0);
}
fn sun_here(p: vec3f, x: vec2f) -> vec3f { return sun_over(p,x)*past_ridges(p,x); }
fn land_glow(p: vec3f) -> vec3f {
  let l = textureSampleLevel(landLight,repeating,p.xz/TILE,0.0).rg;
  return sky.land.rgb*l.x+sky.landSky.rgb*l.y;
}
// Open sky and open land as a place at a height sees them. Little sky is left
// over a high cloud, and the air under it shines up. The two "low" ones are
// the band under the horizon on the light's side and on the other, "below"
// is what lies under that.
struct Open { above: vec3f, bright: vec3f, faint: vec3f, low_bright: vec3f, low_faint: vec3f, below: vec3f }
// Where a height lies between the two that the light is known for.
fn climbed(y: f32) -> f32 { return max(${(THIN[0]/(THIN[0]-THIN[1])).toFixed(4)}-${(1/(THIN[0]-THIN[1])).toFixed(4)}*exp(-y/${earth.gasHeight}000.0),-0.3); }
fn open_at(y: f32) -> Open {
  let k = climbed(y);
  let u = sky.lofty;
  return Open(mix(sky.above.rgb,u[0].rgb,k),mix(sky.bright.rgb,u[1].rgb,k),mix(sky.faint.rgb,u[2].rgb,k),
    max(mix(sky.low[0].rgb,u[3].rgb,k),vec3f(0)),max(mix(sky.low[1].rgb,u[4].rgb,k),vec3f(0)),max(mix(sky.low[2].rgb,u[5].rgb,k),vec3f(0)));
}
// The share of the light from below that is left in the shade of clouds.
fn land_share(p: vec3f) -> vec3f { return land_glow(p)/max(sky.land.rgb+sky.landSky.rgb,vec3f(1e-9)); }
// The means over the whole sky and over all below, for thin clouds that see
// all of it.
fn open_sky(y: f32) -> vec3f { let o = open_at(y); return o.above*0.8+(o.bright+o.faint)*0.1; }
fn open_land(p: vec3f) -> vec3f { let o = open_at(p.y); return (o.below*0.8+(o.low_bright+o.low_faint)*0.1)*land_share(p); }
// Share of the air's own light that a closed layer keeps out, here and as
// far as one can see. The land's haze only knows the second number.
fn closed_sky(q: vec2f) -> f32 {
  return mix(1.0-sky.above.w,1.0-smoothstep(0.05,0.65,textureSampleLevel(landLight,repeating,q/TILE,0.0).g),0.4);
}
// How much of the damp air that lies under the clouds there is at a height.
fn damp_at(y: f32) -> f32 {
  return exp(-max(y,0.0)/1200.0)*(1.0-smoothstep(sky.slab.w,sky.slab.w+${DAMP}.0,y));
}
// How damp air scatters sunlight, the same curve as in the land's haze.
fn damp_phase(mu: f32) -> f32 {
  const g = ${earth.g};
  return ${3/(8*Math.PI)}*(1.0+mu*mu)*(1.0-g*g)/((2.0+g*g)*pow(1.0+g*g-2.0*g*mu,1.5));
}
// What clouds return of the sunlight comes from all sides. So the air in
// their shade does not glow round the sun: this share of its glow is left.
fn evenly(mu: f32) -> f32 {
  const g = ${earth.forward};
  let peak = ${3/(8*Math.PI)}*(1.0+mu*mu)*(1.0-g*g)/((2.0+g*g)*pow(1.0+g*g-2.0*g*mu,1.5));
  return min(1.0,0.22/mix(damp_phase(mu),peak,air.lunar.w));
}
fn through_air(h0: f32, h1: f32, km: f32) -> vec3f {
  let a = max(h0,0.0)*0.001;
  let b = max(h1,0.0)*0.001;
  let s = vec2f(${1/earth.gasHeight},${1/earth.dustHeight});
  let e = exp(-min(a,b)*s);
  let d = abs(a-b)*s;
  let m = select((1.0-exp(-d))/max(d,vec2f(1e-4)),1.0-d*0.5,d<vec2f(1e-3))*e;
  return exp(-(GAS*m.x+air.solar.w*m.y)*km);
}
fn veil_at(uv: vec2f, km: f32) -> vec4f {
  return textureSampleLevel(veil,smooth_,vec3f(uv,(veil_slice(km)*${VEIL.depth-1}.0+0.5)/${VEIL.depth}.0),0.0);
}
const HIDDEN = vec2f(8,20);
const AWAY = vec2f(600,800);
// Light has cells of 128 metres near the eye and of half a kilometre and more
// farther out. Asked for a little beside the place, here to one side and there
// to the other, the shadow of another cloud has a ragged edge and not a square.
fn aside(p: vec3f, e: vec2f) -> vec3f {
  let n = textureSampleLevel(detail,repeating,p.xzy*(32.0/WAVES),1.5).rab-vec3f(0.5,0.5,0.55);
  return n*vec3f(1.6,0.5,1.6)*mix(mix(${GRID.near/GRID.light}.0,${GRID.middle/GRID.light}.0,e.x),${GRID.tile/GRID.lightFar}.0,e.y);
}
// Cloud between a place and the sun, in optical depths. Then how squarely the
// sun shines on the lump there: how fast it gets to the open towards the sun,
// from 1 straight on to 0 past it. Then the cloud on that way as the volume
// alone has it, and last what far clouds leave of a low sun. "inside" is how
// deep the place lies.
fn sun_depth(p: vec3f, inside: f32, footprint: f32, less: i32) -> vec4f {
  // Behind this much cloud the last lumps on the way no longer show. Most
  // of what is seen from below lies as deep, and is spared all the rest. The
  // place beside must not lie deeper in the same cloud, or its bright side
  // gets dark spots. So it never lies farther from the sun, and in the far
  // level, with cells of a kilometre, always a little nearer.
  let e = levels(p.xz);
  var shift = aside(p,e);
  shift -= sky.key.xyz*min(dot(shift,sky.key.xyz),0.0);
  let mid = e.x*(1.0-e.y);
  let on = sun_on(p+shift+sky.key.xyz*(300.0*mid+500.0*e.y));
  let deep = on.x;
  if (deep>HIDDEN.y||on.z<0.002) { return vec4f(deep,0.0,deep,on.z); }
  // The closest stretch gives each small lump its light and dark side.
  // Measure it with the detail, then read the rest from the volume.
  var sum = 0.0;
  var t = 0.0;
  var slope = vec2f(0);
  // One look at how the cloud lies does for all of them.
  lean = leaning(p,body(p).x,footprint);
  var step = sky.look[4].x;
  var n = i32(sky.look[4].y)-less;
  // Far away the first ones are smaller than a pixel. Begin with a larger.
  for (var k = 0; k < 3; k++) { if (footprint*sky.look[7].z>step*1.45&&n>1) { step *= 2.1; n -= 1; } }
  for (var i = 0; i < n; i++) {
    let s = t+step*0.5;
    let q = p+sky.key.xyz*s;
    let b = body(q);
    var under = b.x;
    if (b.x>-outreach(q,sky.look[0].z*1.2)) {
      let c = cloud(q,b,max(footprint,step*0.5));
      sum += c.water*step;
      under = c.inside;
    }
    // Light that wanders evens out what is smaller than some 30 metres.
    if (s>30.0&&s<130.0) { slope += vec2f(clamp((inside-under)/s,-1.0,1.0),1.0); }
    t += step;
    step *= 2.1;
  }
  // The light's cells are half a kilometre wide in the middle level and one
  // in the far. Next to a cloud they mix its shade with the open air, so get
  // away from it first: a gap between two domes had a dark crease where the
  // sun shines right in. A low sun skims the top of a flat cloud all the way,
  // and a cloud a little under its rays is none before it.
  let away = dot(AWAY,vec2f(mid,e.y));
  if (away>0.0) {
    let b = body(p+sky.key.xyz*(t+away*0.5));
    sum += smoothstep(-min(100.0,0.5*away*sky.key.y),mix(60.0,150.0,e.y),b.x)*b.z*away;
    t += away;
  }
  return vec4f(mix(sum*sky.slab.z+sun_on(p+shift+sky.key.xyz*t).x,deep,smoothstep(HIDDEN.x,HIDDEN.y,deep)),max(0.0,slope.x/max(slope.y,1.0)),deep,on.z);
}
${flashWgsl}
// Light of the sky, the land and the air between, for a place in or under a
// cloud from which so many ways lead up, out level on the light's side and on
// the other. The rest lead down.
fn dome_at(p: vec3f, high: f32, bright: f32, faint: f32) -> vec3f {
  let o = open_at(p.y);
  let rest = max(0.0,1.0-high-bright-faint);
  // Light from above comes in at the top of the cloud. The fewer ways lead
  // up, the more cloud lies over the place, and the less of the pale sky low
  // down gets through it: both make this light bluer.
  let deep = max(0.0,1.0-2.0*high);
  let above = mix(sky.above.rgb,sky.lofty[0].rgb,climbed(p.y+6000.0*deep*deep));
  // What leaves level sees the pale band over the horizon from the top of a
  // cloud and the one under it from the base. Under a deck the air before
  // the first lies in the shade. The land that counts lies on the open side:
  // behind a large cloud that is the land in the cloud's own shadow.
  let top = 2.0*high/(high+rest+0.001);
  let q = p.xz+normalize(sky.key.xz+vec2f(1e-6,0.0))*(bright-faint)*3.0*p.y;
  let l = textureSampleLevel(landLight,repeating,q/TILE,0.0).rg;
  let open = (sky.land.rgb*l.x+sky.landSky.rgb*l.y)/max(sky.land.rgb+sky.landSky.rgb,vec3f(1e-9));
  return above*high*sky.look[9].y
    +0.5*sky.look[9].z*((o.bright*bright+o.faint*faint)*top*l.y+(o.low_bright*bright+o.low_faint*faint)*(2.0-top))
    +o.below*open*rest*sky.look[5].x;
}
// Clouds and land light each other through the air as well, and the air turns
// blue light back more often than red. So much of the light that wanders is
// added by that.
const BACK = vec3f(0.027,0.062,0.154);
// All light that a place inside a cloud sends towards the eye, for a ray
// that has come t metres. "less" leaves out the last strides to the sun, and
// "full" is how much the cloud hides of what lies behind it.
fn lit_at(p: vec3f, inside: f32, dir: vec3f, t: f32, mu: f32, foot: f32, less: i32, full: f32) -> vec3f {
  let a = around(p);
  let x = dir.xz*t;
  let on = sun_depth(p,inside,foot,less);
  let lit = sunlit(mu,on.xyz,a,full);
  let sun = sun_over(p,x)*(lit.x*on.w*past_ridges(p,x)+lit.y*(1.0+BACK));
  let dome = dome_at(p,a.high,a.bright,a.faint);
  var light = sun+dome;
  return light;
}
// The shortest stride at a distance. Close to the eye a rim as thin as a
// stride fills much of the picture, and every ray would meet it differently.
fn stride_at(t: f32, pace: vec4f) -> f32 { return max(min(pace.x,max(pace.x*0.25,t*0.05)),t*pace.y); }
// "far" is the mean distance of what is seen, and "logs" the mean of its
// logarithm and of the square of that, which tell how it is spread along the
// ray, see cloudsBefore in paint.js.
struct Hit { rgb: vec3f, left: f32, far: f32, logs: vec2f, steps: f32, lit: f32, flash: f32 }
fn logs_of(s: f32) -> vec2f {
  let l = log2(max(s,1.0));
  return vec2f(l,l*l);
}
// So many places on a ray get their light worked out at most. The last one
// stands for all that comes after it.
const PLACES = 8;
// Where on a stride the light is taken, and how deep in the cloud that is.
// Near the eye the end of the stride serves well: light that wanders evens out
// what is finer than some metres. Thirty kilometres away a stride is a hundred
// metres long, and its end lies in the dark, far behind what is seen. So the
// place is never farther behind the surface than it can be near the eye, unless
// the cloud is so thin that one sees deeper into it. A stride goes from "start"
// to "end". "inner" and "inside" say how deep in the cloud these are, and
// "before" and "sigma" how dense it is there.
const UNKNOWN = -1e6;
fn seen_at(start: f32, end: f32, inner: f32, inside: f32, before: f32, sigma: f32) -> vec2f {
  let most = max(20.0,2.0/max(sigma,1e-4));
  var open = start;
  var deep = max(inner,0.0);
  if (before<=0.0) {
    // The cloud begins somewhere on the way. Where nobody looked at the start,
    // its surface is at least as far back as this place is deep.
    open = mix(start,end,select(clamp(-inner/max(inside-inner,1.0),0.0,1.0),clamp(1.0-inside/max(end-start,1.0),0.0,1.0),inner==UNKNOWN));
    deep = min(inside,0.0);
  }
  let share = min(1.0,most/max(end-open,1e-3));
  return vec2f(mix(open,end,share),mix(deep,inside,share));
}
// March a ray through the clouds up to "limit" metres. "roll" shifts the
// samples, "footprint" is the width of a pixel per metre of distance.
// "pace" holds the finest step, the step per metre, the most steps and a
// distance that is known to be free of heaped cloud.
fn march(eye: vec3f, dir: vec3f, limit: f32, roll: f32, footprint: f32, pace: vec4f) -> Hit {
  var out = Hit(vec3f(0),1.0,0.0,vec2f(0),0.0,0.0,0.0);
  let span = slab(eye,dir,sky.high.w-120.0,sky.slab.y);
  var t = max(span.x,pace.w);
  let end = min(span.y,min(limit,sky.march.w));
  if (end<=t) { return out; }
  let mu = clamp(dot(dir,sky.key.xyz),-1.0,1.0);
  let margin = shell();
  var weight = 0.0;
  // Water changes evenly from one sample to the next. That makes a soft edge
  // smooth with few samples, where steps of one value each would be grainy.
  var before = 0.0;
  // How deep in the cloud that sample was, if anybody looked.
  var inner = UNKNOWN;
  // How much of the picture has gathered since the last place that gets its
  // light worked out. One place stands for all until that matters, which
  // spares most of the work in mist and thin ice.
  var due = 0.0;
  // Its distance, how deep in the cloud it is, how much of the picture has
  // its light, and how many strides to the sun may be left out. The light
  // itself waits until the ray has ended. It is more than half of all work,
  // and a graphics card goes through many rays in step: with light in this
  // loop all of them would wait each time that one of them needs some.
  var places: array<vec4f,PLACES>;
  var place = vec4f(0);
  var n = 0;
  if (t<1.0) {
    // The eye may be inside a cloud. Then its first stretch counts too.
    let b = body(eye);
    if (b.x>-margin) {
      lean = leaning(eye,b.x,0.0);
      let c = cloud(eye,b,0.0);
      before = select(0.0,c.water*sky.slab.z,c.water>0.002);
      inner = c.inside;
      if (before>0.0) { place = vec4f(0.0,c.inside,0.0,2.0); n = 1; }
    }
  }
  var last = t;
  // The leaps through open air all end at the same place before a cloud,
  // whatever place they began from. So the first stride from there is the
  // one that differs from picture to picture. Otherwise a soft rim shows
  // the samples as rings.
  var fresh = true;
  // Where one free stretch ends and the next begins before that, nothing
  // stands between. So a leap goes on past the end of its own, as far as
  // the change from the last one makes likely, and is taken back when the
  // two turn out not to meet.
  var past = 0.0;
  var room = 0.0;
  var went = 0.0;
  // The air that pulls a cloud out of true can fold it, and there its
  // surface is nearer than the volume says. A leap that lands deeper among
  // lumps than a stride goes back half of its way and on in smaller ones.
  // Without that all rays began at one depth, and the cloud showed rings.
  var hop = 0.0;
  var most = 1e9;
  t += roll*stride_at(t,pace);
  if (before<=0.0) { last = t; }
  let count = i32(pace.z);
  for (var i = 0; i < count; i++) {
    if (t>=end&&past>0.0) { t -= past; hop -= past; past = 0.0; went = 0.0; }
    if (t>=end||out.left<0.006) { break; }
    out.steps += 1.0;
    let p = along(eye,dir,t);
    let b = body(p);
    let foot = t*footprint;
    // A ray along the side of a cloud can spend most of its strides there.
    // The rest get longer and longer, so that it still arrives at what
    // stands behind.
    let least = stride_at(t,pace)*(1.0+4.0*max(0.0,2.0*f32(i)/pace.z-1.0));
    // An eye at the height of the anvils looks along their ice, and through
    // it, for tens of kilometres. A ray that has used many of its strides on
    // that takes no shorter ones than it needs to get to the end with those
    // it has left, or else the whole world behind is missing.
    let hurry = t*log(max(end/max(t,1.0),1.0))/(pace.z-f32(i))*smoothstep(0.1,0.35,f32(i)/pace.z);
    // Stop a little before the edge, so that the edge itself is sampled.
    let free = free_air(p,b,margin)*0.92;
    if (past>0.0&&free<past) {
      t -= past;
      hop -= past;
      past = 0.0;
      went = 0.0;
      continue;
    }
    past = 0.0;
    if (hop>2.0*least&&free<-least-0.4*margin) {
      hop *= 0.5;
      t -= hop;
      last = min(last,t);
      most = hop*0.5;
      went = 0.0;
      continue;
    }
    if (free>0.0&&before<=0.0) {
      last = t+min(free,most);
      let leap = max(min(free,most),max(least,hurry));
      most *= 2.0;
      if (went>0.0&&free>40.0) {
        let closer = clamp((free-room)/went,-1.0,0.0);
        past = free*0.6*(1.0+closer)/(1.0-closer);
      }
      room = free;
      went = leap+past;
      hop = went;
      t += went;
      fresh = true;
      inner = UNKNOWN;
      continue;
    }
    went = 0.0;
    hop = 0.0;
    lean = leaning(p,b.x,foot);
    let c = cloud(p,b,foot);
    // Too little to be seen, over the way to the last sample.
    let sigma = select(0.0,c.water*sky.slab.z,c.water*sky.slab.z*(t-last)>0.0004);
    let keep = exp(-0.5*(sigma+before)*(t-last));
    let w = out.left*(1.0-keep);
    due += w;
    if (sigma>0.0&&(before<=0.0||due>sky.look[7].x)) {
      due = 0.0;
      // A place that hardly shows hands its share on to this one.
      var share = place.z;
      if (n==0) { n = 1; } else if (share>0.02&&n<PLACES) {
        places[n-1] = place;
        share = 0.0;
        n++;
      }
      place = vec4f(seen_at(last,t,inner,c.inside,before,sigma),share,select(0.0,2.0,out.left<0.6));
    }
    if (sigma+before>0.0) {
      place.z += w;
      weight += w;
      let s = mix(last,t,0.5);
      out.far += s*w;
      out.logs += logs_of(s)*w;
      out.left *= keep;
    }
    before = sigma;
    last = t;
    inner = c.inside;
    // Deeper in, less of what is seen comes from here. Outside, the lumpy
    // surface is about as far away as this place lies outside of it.
    let stride = max(max(1.0,least*mix(1.0,2.5,c.soft)*(1.0+1.6*(1.0-out.left))),-c.inside*0.6);
    // Farther where soft cloud holds little water.
    let thin = c.soft*(1.0-min(1.0,sigma*stride*3.0));
    t += (stride*(1.0+sky.look[2].w*thin)+hurry*thin)*select(0.6+0.8*fract(roll+0.618034*f32(i)),0.1+0.9*roll,fresh);
    fresh = false;
  }
  if (before>0.0&&t>=end&&limit<span.y) {
    // Land stands in this cloud. The rest of the way to it counts too.
    let w = out.left*(1.0-exp(-before*(end-last)));
    place.z += w;
    weight += w;
    let s = mix(last,end,0.5);
    out.far += s*w;
    out.logs += logs_of(s)*w;
    out.left -= w;
  }
  if (n>0) { places[n-1] = place; }
  for (var k = 0; k < n; k++) {
    let at = places[k];
    let p = along(eye,dir,at.x);
    let foot = at.x*footprint;
    out.lit += 1.0;
    out.rgb += at.z*lit_at(p,at.y,dir,at.x,mu,foot,i32(at.w),1.0-out.left);
    if (sky.flash.w>0.0) { out.flash += at.z*flash_in(p,dir,foot,at.z); }
  }
  if (weight>0.0&&limit>1e8) {
    // Droplets throw most light nearly straight on. So the sky behind a
    // cloud shines through its thin places long after its shape is lost.
    // One look ahead tells a rim from a cloud that goes on, and a few more
    // whether others stand between it and the sky.
    var depth = -log(max(out.left,1e-6));
    if (t<end) {
      depth += sky.slab.z*400.0*smoothstep(-40.0,40.0,body(along(eye,dir,t+100.0)).x);
      var ahead = 300.0*(1.0+2.0*roll);
      for (var k = 0; k < 4&&depth<25.0&&t+ahead<end; k++) {
        depth += sky.slab.z*400.0*smoothstep(-150.0,100.0,wide_body(along(eye,dir,t+ahead)));
        ahead *= 3.0;
      }
    }
    // Rain behind it takes that light as well.
    if (depth<25.0) { depth += 5.0*rain_beyond(eye,dir,out.far/weight,roll); }
    out.rgb += clear_sky(dir)*sky.look[9].w*max(0.0,exp(-0.2*depth)-out.left);
  }
  out.far /= max(weight,1e-5);
  out.logs /= max(weight,1e-5);
  out.left = max(0.0,(out.left-0.006)/0.994);
  return out;
}
`

export const seenWgsl=/* wgsl */`
// How far a widening beam gets before a cloud could touch it.
fn free_way(eye: vec3f, dir: vec3f, widen: f32) -> f32 {
  // Along the horizon some of its rays meet the layer and others do not,
  // so it goes on until all of them are past it.
  var t = 0.0;
  let end = sky.march.w;
  let margin = shell();
  var before = 0.0;
  for (var i = 0; i < 80; i++) {
    if (t>=end) { return 1e9; }
    let p = along(eye,dir,t);
    let wide = t*widen+outreach(p,margin*1.5)+20.0;
    // Room up to the layer counts as well as room between the clouds.
    let above = max(p.y-sky.slab.y,sky.high.w-120.0-p.y);
    var room = above;
    if (above<wide+60.0) {
      room = -body(p).x;
      if (room>REACH.x*0.97&&room<=REACH.x) { room = max(room,-wide_body(p)-120.0); }
      room = max(room,above);
    }
    // It never lands closer than that, unless the volume promised too much.
    if (room<wide+15.0) { return select(t,before,room<wide-10.0); }
    before = t;
    t += (room-wide)/(1.0+widen)*0.95;
  }
  return t;
}
fn clear_sky(dir: vec3f) -> vec3f {
  return textureSampleLevel(whole,smooth_,view_uv(dir,air.solar.xyz,air.dark.w,WHOLE_SIZE),0.0).rgb;
}
// Metres to the level ground of the planet, for a scene that ends before
// the horizon does.
fn level_ground(eye: vec3f, dir: vec3f) -> f32 {
  let c = crossing(max(eye.y,1.0),dir.y,0.0);
  return select(1e9,c.x,c.x<=c.y&&c.x>0.0);
}
// The air before that ground is the air that lies before it from a hill, see
// "from_hill": a way of that length from the eye, and its length.
fn before_ground(dir: vec3f, ends: f32) -> vec4f {
  let h = air.dark.w;
  let hill = from_hill(h,dir.y);
  if (hill.x<=h) { return vec4f(dir,ends); }
  let far = clamp(crossing(hill.x*1000.0,hill.y,0.0).x,ends,1000.0*sqrt(2.0*R_*hill.x));
  let km = far*0.001;
  let y = select(rim(h)+0.0001,-h/km-km/(2.0*R_),km*km<2.0*R_*h);
  let level = normalize(dir.xz+vec2f(1e-7,0.0))*sqrt(1.0-y*y);
  return vec4f(level.x,y,level.y,far);
}
// Metres to where a ray that ends on low land may stop. A game's land is
// flat, but the clouds follow the round planet and lie lower far away, so
// the ray goes on to the same height over the round one. Otherwise distant
// clouds would sink into the land.
fn low_land(eye: vec3f, dir: vec3f, limit: f32) -> f32 {
  let foot = eye.y+dir.y*limit;
  if (limit<12000.0||foot>sky.high.w) { return limit; }
  let c = crossing(eye.y,dir.y,max(foot,0.0));
  return select(limit,c.x,c.x<=c.y&&c.x>limit);
}
// What the clouds along a ray add to the picture and how much of the
// backdrop they leave. Includes the air between the eye and the cloud, and
// takes back the light that clouds keep from the air. A ray that ends on
// land brings its own haze, so there only the air before a cloud counts.
// "way" is how much of the ray the clouds alone keep, and that times their
// distance and its logarithms, see Hit.
struct Seen { rgb: vec3f, left: f32, far: f32, flash: f32, way: vec4f }
fn seen(eye: vec3f, dir: vec3f, limit: f32, roll: f32, footprint: f32, pace: vec4f, count: i32) -> Seen {
  let open = limit>1e8;
  let ends = select(low_land(eye,dir,limit),level_ground(eye,dir),open);
  let hit = all_clouds(eye,dir,ends,roll,footprint,pace);
  let alpha = 1.0-hit.left;
  var way = vec4f(dir,ends);
  if (open&&ends<1e8) { way = before_ground(dir,ends); }
  let v = view_uv(way.xyz,air.solar.xyz,air.dark.w,VEIL_SIZE);
  // Follow the air to the cloud and, where open sky shows through it, on to
  // the end. What lies in front of the cloud is counted apart.
  let front = select(way.w,hit.far,alpha>0.0);
  let stop = select(min(front,60000.0),min(way.w,60000.0),open&&hit.left>0.02);
  var lost = vec3f(0);
  var lost0 = vec3f(0);
  var damp = vec3f(0);
  var damp0 = vec3f(0);
  var clear = 1.0;
  var clear0 = 1.0;
  var flash = 0.0;
  var from_ = 0.0;
  let mu = clamp(dot(dir,sky.key.xyz),-1.0,1.0);
  let even = evenly(mu);
  if (alpha>0.0||open) {
    var before = vec3f(0);
    var soft = vec3f(0);
    for (var i = 0; i < count; i++) {
      let w1 = (f32(i)+1.0)/f32(count);
      let wr = (f32(i)+roll)/f32(count);
      let part = clamp((front-from_)/max(w1*w1*stop-from_,1.0),0.0,1.0);
      let a = veil_at(v,w1*w1*stop*0.001);
      let direct = a.rgb*a.a;
      let p = along(eye,way.xyz,wr*wr*stop);
      if (p.y<sky.slab.y) {
        // Below the clouds, look where the light crosses their base.
        let low = max(p.y,sky.slab.x-40.0);
        let s = p.xz+sky.key.xz*climb(sky.key.y,low-p.y);
        let on = sun_on(vec3f(s.x,low,s.y));
        // What a cloud takes from the beam it partly returns as a dim glow.
        // A closed layer also keeps out the light of the blue sky, and what
        // comes through it is told by "under", as for the land's haze.
        let kept = on.y;
        let closed = closed_sky(p.xz);
        let grey = (1.0-kept)*(1.0-closed)*0.6*on.z/(1.0+0.12*on.x)*even;
        let rest = a.rgb-direct;
        let shut = closed*smoothstep(sky.slab.x+300.0,sky.slab.x-200.0,p.y);
        if (sky.dim.w>0.0) {
          let own = sky.dim.rgb/max(sky.under.rgb,vec3f(1e-6));
          let light = sun_here(p,dir.xz*wr*wr*stop)*damp_phase(mu)*(kept+grey*0.3)+mix(own,sky.dim.rgb,closed);
          let keep = exp(-sky.dim.w*damp_at(p.y)*(w1*w1*stop-from_));
          damp += light*clear*(1.0-keep);
          damp0 += light*clear*(1.0-keep)*part;
          if (sky.flash.w>0.0) { flash += flash_light(p)*clear*(1.0-keep)*select(part,1.0,open); }
          clear0 = mix(clear0,clear*keep,part);
          clear *= keep;
        }
        let less = max(direct-before,vec3f(0))*(1.0-kept-grey)+max(rest-soft,vec3f(0))*shut*(1.0-sky.under.rgb);
        lost += less;
        lost0 += less*part;
      }
      before = direct;
      soft = a.rgb-direct;
      from_ = w1*w1*stop;
    }
  }
  var rgb = vec3f(0);
  if (alpha>0.0) {
    let p = along(eye,dir,hit.far);
    let through = through_air(eye.y,p.y,hit.far*0.001);
    flash += hit.flash*through.g*clear0;
    rgb = (hit.rgb*through+max(veil_at(v,hit.far*0.001).rgb-lost0,vec3f(0))*alpha)*clear0;
  }
  var left = hit.left;
  if (open) {
    if (ends<1e8) {
      // The clear picture shows level ground in full light. Take what the
      // clouds keep from it, and leave it the grey light under them.
      let l = textureSampleLevel(landLight,repeating,along(eye,dir,ends).xz/TILE,0.0).rg;
      let grey = air.ground.rgb*sky.dim.rgb;
      lost += max(sky.land.rgb*(1.0-l.x)+(sky.landSky.rgb-grey)*(1.0-l.y),vec3f(0))*through_air(max(eye.y,1000.0*HILL),0.0,way.w*0.001);
    }
    let behind = clear_sky(dir);
    rgb += damp0+(damp-damp0-min(lost,behind*0.9)*clear)*hit.left;
    // Air in the shadow of clouds is darker than the clear sky. A picture
    // that only adds light cannot show that, so less of the sky behind it
    // comes through. Without that a thin cloud would be the only place that
    // is dark, and look like a smudge.
    let gone = max(-rgb/max(behind,vec3f(1e-9)),vec3f(0));
    let less = min(max(gone.r,max(gone.g,gone.b)),hit.left*clear);
    rgb = max(rgb+behind*less,vec3f(0));
    left = hit.left*clear-less;
  } else { rgb += damp0*alpha; }
  return Seen(rgb,left,select(1e9,hit.far,alpha>0.004),flash,alpha*vec4f(1.0,hit.far,hit.logs));
}
`
