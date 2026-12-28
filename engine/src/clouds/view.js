import {spaceWgsl,bodyWgsl,densityWgsl} from './space-wgsl.js'
import {lightWgsl} from './light-wgsl.js'
import {readerWgsl,pathWgsl,shadeWgsl,seenWgsl} from './march-wgsl.js'
import {sheetWgsl} from './sheet-wgsl.js'
import {airWgsl,viewWgsl} from './air.js'

// The clouds in front of the camera. One ray for nine pixels of a picture
// three quarters as wide as the screen (on "high"), so one for sixteen
// screen pixels a frame. The rest comes from the last frames, moved to
// where it is seen now.
export const cloudsWgsl=/* wgsl */`
${spaceWgsl}
${readerWgsl}
${bodyWgsl}
${airWgsl(0,1)}
@group(1) @binding(4) var veil: texture_3d<f32>;
@group(1) @binding(5) var whole: texture_2d<f32>;
${viewWgsl}
${lightWgsl}
${densityWgsl}
${pathWgsl}
${shadeWgsl}
${sheetWgsl}
${seenWgsl}
`
const frameWgsl=/* wgsl */`
struct Frame {
  rays: mat4x4f,   // clip space to a direction from the eye
  lens: mat4x4f,   // clip space to view space, for the scene's depth
  prior: mat4x4f,  // direction from the eye before to clip space then
  moved: vec4f,    // how far the eye went, seen from the drifting clouds
  size: vec4f,     // picture width and height, screen width and height
  grid: vec4u,     // which pixel of a square, frame, clear depth is one
  tune: vec4f,     // footprint, share of a new sample, spread, air samples
  every: vec4u,    // one ray for so many pixels across and down, for how
                   // many frames a flash of lightning is followed, and how
                   // fast the weather itself runs, up to 1000
  lamp: vec4f,     // how much light there is against the last picture, in
                   // three colours, and how fast it changes, 0 to 1
  level: vec4f,    // how bright clouds are against those of a clear day, and
                   // how young the picture is, from 1 down to 0
}
@group(2) @binding(0) var<uniform> frame: Frame;
@group(2) @binding(1) var depth: texture_depth_2d;
// A ray is closed when no more than this gets past the clouds on its way.
const SHUT = 0.02;
fn direction(uv: vec2f) -> vec3f {
  let c = frame.rays*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,0.5,1.0);
  return normalize(c.xyz);
}
// Metres to the surface behind a pixel, or a very large number for sky.
fn reach(uv: vec2f) -> f32 {
  let q = min(vec2i(uv*frame.size.zw),vec2i(frame.size.zw)-1);
  let z = textureLoad(depth,q,0);
  let clear = select(0.0,1.0,frame.grid.w>0u);
  if (z==clear) { return 1e9; }
  let v = frame.lens*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,z,1.0);
  return length(v.xyz/v.w);
}
`
// The last bits of the distance to the backdrop hold how much of a flash
// of lightning reaches the eye past the clouds. A thousandth of the
// distance is lost.
export const sparkWgsl=/* wgsl */`
fn keep_spark(far: f32, spark: f32) -> f32 {
  return bitcast<f32>((bitcast<u32>(far)&0xffffe000u)|u32(sqrt(clamp(spark*0.5,0.0,1.0))*8191.0+0.5));
}
fn spark_of(kept: f32) -> f32 {
  let s = f32(bitcast<u32>(kept)&0x1fffu)/8191.0;
  return s*s*2.0;
}
`

export const traceShader=/* wgsl */`
${cloudsWgsl}
${frameWgsl}
@group(2) @binding(2) var colour: texture_storage_2d<rgba16float,write>;
@group(2) @binding(3) var far: texture_storage_2d<r32uint,write>;
// Where on its first step a ray begins: gradient noise after Jimenez. Each
// pixel moves on by the golden ratio whenever its turn comes round, so that
// few visits already share the step evenly. The pixels that take turns
// share it among themselves too.
fn roll(q: vec2u) -> f32 {
  let turns = frame.every.x*frame.every.x;
  let visit = (frame.grid.z/turns)%987u; // here the ratio comes full circle
  let turn = frame.grid.z%turns;
  return fract(52.9829189*fract(dot(vec2f(q),vec2f(0.06711056,0.00583715)))+0.61803399*f32(visit)+0.4444444*f32(turn));
}
@group(2) @binding(4) var ways: texture_2d<f32>;
@group(2) @binding(5) var spark: texture_storage_2d<r32float,write>;
@compute @workgroup_size(8,8)
fn trace(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(colour);
  if (any(id.xy>=size)) { return; }
  let q = min(id.xy*frame.every.x+frame.grid.xy,vec2u(frame.size.xy)-1u);
  let uv = (vec2f(q)+0.5)/frame.size.xy;
  let dir = direction(uv);
  let limit = reach(uv);
  let hit = seen(sky.eye.xyz,dir,limit,roll(id.xy),frame.tune.x,vec4f(sky.march.x,sky.march.z,sky.march.y,textureLoad(ways,id.xy/8u,0).r),i32(frame.tune.w));
  textureStore(colour,id.xy,vec4f(hit.rgb*air.ground.w,hit.left));
  // Where it ended. That is the backdrop, or where the clouds closed the way
  // to it: at the skin of a heap, but far behind the middle of what one sees
  // of rain. How the distances spread around their mean tells which.
  var ends = limit;
  if (1.0-hit.way.x<SHUT) {
    let l = hit.way.zw/hit.way.x;
    ends = min(limit,max(hit.far*1.1,exp2(l.x+2.0*sqrt(max(0.0,l.y-l.x*l.x)))));
  }
  // Kilometres to the cloud and to that end, a half float each. Their signs
  // say how much of it all is rain, in thirds.
  let wet = u32(rained*3.0+0.5);
  textureStore(far,id.xy,vec4u(pack2x16float(min(vec2f(hit.far,ends)*0.001,vec2f(60000.0)))|((wet&1u)<<15u)|((wet>>1u)<<31u)));
  if (frame.every.y>0u) { textureStore(spark,id.xy,vec4f(hit.flash)); }
}
`

// One beam for eight by eight rays finds where the first cloud could be.
const beamShader=/* wgsl */`
${cloudsWgsl}
${frameWgsl}
@group(2) @binding(2) var free: texture_storage_2d<r32float,write>;
@compute @workgroup_size(8,8)
fn beam(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy>=textureDimensions(free))) { return; }
  let half = 4.0*f32(frame.every.x);
  let uv = (vec2f(id.xy)*2.0+1.0)*half/frame.size.xy;
  let dir = direction(uv);
  let side = direction(uv+vec2f(half+0.5)/frame.size.xy);
  textureStore(free,id.xy,vec4f(free_way(sky.eye.xyz,dir,length(cross(dir,side))*1.05)));
}
`

const resolveShader=/* wgsl */`
${frameWgsl}
${sparkWgsl}
@group(2) @binding(2) var fresh: texture_2d<f32>;
@group(2) @binding(3) var freshFar: texture_2d<u32>;
@group(2) @binding(4) var old: texture_2d<f32>;
@group(2) @binding(5) var oldLimit: texture_2d<f32>;
@group(2) @binding(6) var soft: sampler;
@group(2) @binding(7) var result: texture_storage_2d<rgba16float,write>;
@group(2) @binding(8) var limits: texture_storage_2d<r32float,write>;
@group(2) @binding(9) var spark: texture_2d<f32>;
@group(2) @binding(10) var pick: sampler;
// Two places on one surface, or both open sky. By the logarithm of their
// distances.
const SKY = 17.2; // of 30000 km
const STILL = 3.0;
fn alike(a: f32, b: f32) -> f32 { return select(exp(-8.0*abs(a-b)),1.0,a>SKY&&b>SKY); }
// The last picture between its pixels, as sharp as it was: a cubic after
// Catmull and Rom in five fetches. Plain blending would soften the clouds
// a little in every frame of a turn.
fn history(uv: vec2f) -> vec4f {
  let size = frame.size.xy;
  let p = uv*size;
  let c = floor(p-0.5)+0.5;
  let f = p-c;
  let w0 = f*(-0.5+f*(1.0-0.5*f));
  let w1 = 1.0+f*f*(-2.5+1.5*f);
  let w2 = f*(0.5+f*(2.0-1.5*f));
  let w3 = f*f*(-0.5+0.5*f);
  let m = w1+w2;
  let a = (c-1.0)/size;
  let b = (c+w2/m)/size;
  let d = (c+2.0)/size;
  let s = textureSampleLevel(old,soft,b,0.0)*(m.x*m.y)
    +textureSampleLevel(old,soft,vec2f(b.x,a.y),0.0)*(m.x*w0.y)+textureSampleLevel(old,soft,vec2f(b.x,d.y),0.0)*(m.x*w3.y)
    +textureSampleLevel(old,soft,vec2f(a.x,b.y),0.0)*(w0.x*m.y)+textureSampleLevel(old,soft,vec2f(d.x,b.y),0.0)*(w3.x*m.y);
  let sharp = s/(m.x*m.y+m.x*(w0.y+w3.y)+m.y*(w0.x+w3.x));
  // Beside an edge it swings past both sides. A picture that is moved in every
  // frame would add one ripple to the next, so it stays between the four
  // pixels around.
  let i = vec2i(c);
  let n = array<vec4f,4>(textureLoad(old,i,0),textureLoad(old,i+vec2i(1,0),0),textureLoad(old,i+vec2i(0,1),0),textureLoad(old,i+1,0));
  return clamp(sharp,min(min(n[0],n[1]),min(n[2],n[3])),max(max(n[0],n[1]),max(n[2],n[3])));
}
// A cloud that lets nothing through looks the same whatever stands behind
// it. Otherwise the edge of a mountain would show on the clouds before it,
// and the more so when either moves. So a closed ray speaks for all pixels
// whose backdrop lies behind its end. The end counts and not the middle of
// what it saw: rain seen past a ridge closes the view far behind that ridge,
// and before the ridge itself it is thin.
fn speaks(way: vec4f, place: f32) -> f32 { return max(alike(place,way.y),select(0.0,way.z,way.y<=place+0.02)); }
// Eight by eight pixels look at the same few rays, up to ten each way.
// They are fetched once: what a ray saw, how far off that is, the logarithm
// of the way to its end, whether it is closed and how much of it is rain,
// and lightning.
var<workgroup> rays: array<vec4f,100>;
var<workgroup> ways: array<vec4f,100>;
var<workgroup> sparks: array<f32,100>;
var<workgroup> some: atomic<u32>;
fn ray_for(p: vec2u) -> vec2i { return vec2i(floor((vec2f(p)-vec2f(frame.grid.xy))/f32(frame.every.x)+0.5)); }
@compute @workgroup_size(8,8)
fn resolve(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) index: u32) {
  let first = ray_for(group.xy*8u)-1;
  let across = vec2u(ray_for(group.xy*8u+7u)+2-first);
  let last = vec2i(textureDimensions(fresh))-1;
  for (var k = index; k < across.x*across.y; k += 64u) {
    let c = clamp(first+vec2i(vec2u(k%across.x,k/across.x)),vec2i(0),last);
    let s = textureLoad(fresh,c,0);
    let kept = textureLoad(freshFar,c,0).r;
    let f = unpack2x16float(kept&0x7fff7fffu)*1000.0;
    rays[k] = s;
    ways[k] = vec4f(f.x,log(max(f.y,1.0)),select(0.0,1.0,s.a<SHUT),f32(((kept>>15u)&1u)+2u*(kept>>31u))/3.0);
    var one = 0.0;
    if (frame.every.y>0u) { one = textureLoad(spark,c,0).r; sparks[k] = one; }
    if (any(s!=vec4f(0,0,0,1))||one>0.0) { atomicStore(&some,1u); }
  }
  workgroupBarrier();
  let size = vec2u(frame.size.xy);
  if (any(id.xy>=size)) { return; }
  let uv = (vec2f(id.xy)+0.5)/frame.size.xy;
  let limit = reach(uv);
  let place = log(max(limit,1.0));
  let every = f32(frame.every.x);
  let near = ray_for(id.xy);
  let corner = vec2u(near-1-first);
  if (atomicLoad(&some)==0u) {
    // Land in front of all clouds, or an empty sky. A gap in that land is
    // neither, when no ray around it went as far as one can see there.
    var farthest = 0.0;
    for (var k = 0u; k < 9u; k++) { farthest = max(farthest,ways[corner.x+k%3u+(corner.y+k/3u)*across.x].y); }
    if (min(place,SKY)<farthest+0.25) {
      textureStore(result,id.xy,vec4f(0,0,0,1));
      textureStore(limits,id.xy,vec4f(keep_spark(limit,0.0)));
      return;
    }
  }
  let begin = vec2f(near-1)*every+vec2f(frame.grid.xy)-vec2f(id.xy);
  let dx = vec3f(begin.x,begin.x+every,begin.x+2.0*every);
  let dy = vec3f(begin.y,begin.y+every,begin.y+2.0*every);
  let narrow = -1.52/(every*every);
  let nx = exp(narrow*dx*dx);
  let ny = exp(narrow*dy*dy);
  // Wider, and down to nothing where the next ray takes over. Otherwise the
  // raster of the rays would show in grainy air.
  let bx = max(vec3f(0),1.0-dx*dx/(2.25*every*every));
  let by = max(vec3f(0),1.0-dy*dy/(2.25*every*every));
  var sum = vec4f(0);
  var square = vec4f(0);
  var joint = vec3f(0);
  var least = vec4f(1e9);
  var most = vec4f(-1e9);
  var total = 0.0;
  var wide = vec4f(0);
  var breadth = 0.0;
  var soaked = 0.0;
  var air_ = vec4f(0);
  var clear_ = 0.0;
  var far = 0.0;
  var share = 0.0;
  var exact = false;
  var new_ = vec4f(0);
  var flash = vec2f(0);
  var best = 0.0;
  // The farthest end of these rays.
  var shut = 0.0;
  var weights: array<f32,9>;
  for (var j = 0u; j < 3u; j++) { for (var i = 0u; i < 3u; i++) {
    let k = corner.x+i+(corner.y+j)*across.x;
    let s = rays[k];
    let f = ways[k];
    let same = speaks(f,place)+0.0005;
    best = max(best,same);
    let w = nx[i]*ny[j]*same;
    if (w>0.02) { shut = max(shut,f.y); }
    sum += s*w; square += s*s*w; joint += s.rgb*(s.a*w); total += w;
    if (same>0.1) { least = min(least,s); most = max(most,s); }
    let b = bx[i]*by[j]*same;
    weights[i+j*3u] = b;
    wide += s*b; breadth += b; soaked += f.w*b;
    let open_ = b*max(0.0,1.0-select(0.0,(1.0-s.a)*25.0,f.x<3e7));
    air_ += s*open_; clear_ += open_;
    let part = w*(1.0-s.a);
    if (f.x<3e7) { far += f.x*part; share += part; }
    let own = dx[i]==0.0&&dy[j]==0.0;
    if (own) { exact = true; new_ = s; }
    if (frame.every.y>0u) {
      flash.x += sparks[k]*w;
      if (own) { flash.y = sparks[k]; }
    }
  }}
  // Through a small gap in a tree none of the nine rays may have looked. Then
  // those farther off count that saw the same behind their clouds. Where there
  // are none either, the past has to do, or else this pixel only knows what
  // is before the tree, and says so.
  let blind = best<0.1;
  var lost = false;
  var shown = corner.x+1u+(corner.y+1u)*across.x;
  flash.x /= total;
  if (blind) {
    var found = array<vec4f,2>(vec4f(0),vec4f(0));
    var both_ = vec3f(0);
    var count = 0.0;
    var way = vec2f(0);
    var miss = 1e9;
    for (var k = 0u; k < across.x*across.y; k++) {
      let o = vec2f(first+vec2i(vec2u(k%across.x,k/across.x)))+(vec2f(frame.grid.xy)-vec2f(id.xy))/every;
      let beside = abs(ways[k].y-place)+0.1*length(o);
      if (beside<miss) { miss = beside; shown = k; }
      let near_by = speaks(ways[k],place);
      if (near_by<0.1) { continue; }
      shut = max(shut,ways[k].y);
      let w = near_by/(1.0+dot(o,o)*dot(o,o));
      let s = rays[k];
      found[0] += s*w; found[1] += s*s*w; both_ += s.rgb*(s.a*w); count += w;
      least = min(least,s); most = max(most,s);
      if (ways[k].x<3e7) { way += vec2f(ways[k].x,1.0)*(w*(1.0-s.a)); }
    }
    lost = count<=0.0;
    clear_ = 0.0;
    if (!lost) {
      sum = found[0]; square = found[1]; joint = both_; total = count;
      wide = sum; breadth = total;
      far = way.x; share = way.y;
    } else {
      // Then it shows one ray and names the end of that same ray: the one
      // that went about as far. A mean of all of them, near and far, under
      // the end of a single one passed for clouds seen through to there, and
      // left white dashes over the horizon of a sea in the rain.
      sum = rays[shown]; square = sum*sum; joint = sum.rgb*sum.a; total = 1.0;
      wide = sum; breadth = 1.0;
      least = sum; most = sum;
      far = 0.0; share = 0.0;
      if (ways[shown].x<3e7) { share = 1.0-sum.a; far = ways[shown].x*share; }
    }
  }
  let middle = sum/total;
  if (!exact) { flash.y = flash.x; }
  let apart = max(square/total-middle*middle,vec4f(0));
  let dev = sqrt(apart)+vec4f(select(0.0,100.0,lost));
  // Without a past a single sample is grainy, its neighbourhood is not.
  let calm = wide/breadth;
  // The same where the rays around only met lit and shaded air. It has no
  // detail to lose, and one ray catches its shafts by chance. A ray that did
  // hit a cloud is left out, or every rim would get a faint seam beside it.
  let airy = select(0.0,1.0-smoothstep(0.0,0.12,share/total),clear_>1e-4);
  // In a time-lapse the new rays have to count for more, and where they agree,
  // as in a veil of ice, their raster would stand out of an old picture. There
  // too all pixels take what the rays around have in gentle.
  // So they do in a picture that has hardly begun, or mist would show a
  // weave. Rain most of all: a ray meets its lit and shaded curtains by
  // chance, and what differs from one ray to the next is that and no detail.
  let haste = f32(frame.every.z)*0.001;
  let uneven = dev/(abs(middle)+vec4f(vec3f(0.01*frame.level.x),1.0));
  let plain = 1.0-smoothstep(0.04,0.12,max(max(uneven.x,uneven.y),max(uneven.z,uneven.w)));
  let rainy = select(smoothstep(0.75,0.95,soaked/max(breadth,1e-4)),0.0,blind);
  let even = max(airy,max(max(haste,frame.level.y)*plain,min(1.0,max(haste,frame.level.y*5.0))*rainy));
  let gentle = mix(calm,air_/max(clear_,1e-4),airy);
  let mean = mix(middle,gentle,even);
  // At the rims of clouds single rays would show as dots at first.
  new_ = mix(mix(middle,new_,select(0.0,1.0-0.8*min(1.0,frame.level.y*1.2),exact)),gentle,even);
  // Where was this piece of cloud, or of clear sky, in the last picture?
  let dir = direction(uv);
  let t = select(1e7,far/max(share,1e-6),share>1e-5);
  let clip = frame.prior*vec4f(dir*t+frame.moved.xyz,1.0);
  let was = clip.xy/clip.w*vec2f(0.5,-0.5)+0.5;
  // What a turn brings into view has no past. The wide mean of the rays
  // shows it a little softer, and without their raster.
  var out = mix(new_,gentle,select(1.0,max(plain,rainy),frame.moved.w<=0.0));
  var glow = flash.x;
  var known = !lost;
  if (frame.moved.w>0.0&&clip.w>0.0&&all(was>vec2f(0))&&all(was<vec2f(1))) {
    // The backdrops of the pixels around there, four by four. Between two
    // that differ, as beside a ridge, only those count that look at the same
    // as this one, or drifting clouds would take on some of the clear air
    // before the rock in every frame, and the sky would shine through.
    let spot = was*frame.size.xy-0.5;
    let first_ = floor(spot);
    let inner = spot-first_;
    let nw = textureGather(0,oldLimit,pick,first_/frame.size.xy);
    let ne = textureGather(0,oldLimit,pick,(first_+vec2f(2.0,0.0))/frame.size.xy);
    let sw = textureGather(0,oldLimit,pick,(first_+vec2f(0.0,2.0))/frame.size.xy);
    let se = textureGather(0,oldLimit,pick,(first_+2.0)/frame.size.xy);
    let around = vec4f(nw.y,ne.x,sw.z,se.w);
    let nearest = min(min(nw,ne),min(sw,se));
    let farthest = max(max(nw,ne),max(sw,se));
    let closest = min(min(nearest.x,nearest.y),min(nearest.z,nearest.w));
    let there = around[select(0u,1u,inner.x>0.5)+select(0u,2u,inner.y>0.5)];
    let hidden = smoothstep(0.98,0.998,1.0-mean.a);
    // Clouds that close the view before either backdrop are the same clouds.
    let close = exp(shut)*1.05;
    let one = (all(farthest<vec4f(limit*1.12))&&closest>limit*0.89)||(hidden>0.99&&close<min(limit,closest));
    let equal = max(exp(-8.0*abs(log(max(around,vec4f(1.0)))-place)),select(vec4f(0),vec4f(hidden),vec4f(close)<min(vec4f(limit),around)));
    let shares = equal*vec4f((1.0-inner.x)*(1.0-inner.y),inner.x*(1.0-inner.y),(1.0-inner.x)*inner.y,inner.x*inner.y);
    if (one||(max(max(equal.x,equal.y),max(equal.z,equal.w))>0.2&&dot(shares,vec4f(1))>1e-4)) {
      // At dusk the light changes by up to a hundredth in a frame of a quick
      // day. The past is seen in the light of now, or it would stay behind
      // as a bright or a dark seam along every cloud.
      var h = vec4f(0);
      if (one) { h = history(was); } else {
        for (var j = 0u; j < 4u; j++) {
          h += textureLoad(old,clamp(vec2i(first_)+vec2i(vec2u(j&1u,j>>1u)),vec2i(0),vec2i(size)-1),0)*shares[j];
        }
        h /= dot(shares,vec4f(1));
      }
      h *= vec4f(frame.lamp.rgb,1.0);
      let hurry = max(frame.lamp.w,haste);
      if (hurry>0.0&&!blind) {
        // What the last picture showed where the rays around went now, and
        // what has become of it there. The past keeps its detail, but goes
        // the way of those places that looked like this one: the shaded
        // side of a cloud keeps its light while the lit one beside it
        // reddens. When only the light changes, a place takes part as far
        // as it has that light, and clear sky has nothing to lose.
        // Beside land the last picture may show the land itself, because
        // the edge moves by a part of a pixel from frame to frame.
        let rim = breadth<0.999*(bx.x+bx.y+bx.z)*(by.x+by.y+by.z);
        let dim = 0.01*frame.level.x;
        // Not too strict about what looks alike, or grain in thin mist
        // draws together into flat patches with an edge.
        let range = vec4f(vec3f(dim),0.4)+vec4f(0.3*abs(h.rgb),0.0);
        var behind = vec4f(0);
        var now = vec4f(0);
        var full = 1e-3;
        for (var j = 0u; j < 3u; j++) { for (var i = 0u; i < 3u; i++) {
          let at = was+vec2f(dx[i],dy[j])/frame.size.xy;
          var w = weights[i+j*3u];
          if (rim) { w *= alike(place,log(max(1.0,textureLoad(oldLimit,clamp(vec2i(at*frame.size.xy),vec2i(0),vec2i(size)-1),0).r))); }
          let low = textureSampleLevel(old,soft,at,0.0)*vec4f(frame.lamp.rgb,1.0);
          let s = rays[corner.x+i+(corner.y+j)*across.x];
          let unlike = abs(low-h)/(range+vec4f(0.3*abs(low.rgb),0.0));
          w /= 1.0+pow(max(max(unlike.x,unlike.y),max(unlike.z,unlike.w)),4.0);
          let has = mix(clamp(h.rgb/max(low.rgb,vec3f(0.2*dim)),vec3f(0.0),vec3f(1.0)),vec3f(1.0),haste/hurry);
          behind += (s-low)*vec4f(has,1.0)*w;
          now += s*w;
          full += w;
        }}
        behind /= full;
        now /= full;
        // Where the shadow of other clouds climbs a tower that is far more
        // than the light itself changes, and has to go faster.
        let much = abs(behind.rgb)/(abs(now.rgb)+dim);
        let pace = hurry*mix(0.1,0.6,smoothstep(0.03,0.15,max(much.r,max(much.g,much.b)))*(1.0-airy));
        // Never past what the rays around saw.
        h = clamp(h+behind*pace,min(h,least),max(h,most));
      }
      // Which colour goes with how much shows through, by a line through what
      // the rays around saw. At the edge of a cloud anything between cloud and
      // sky is possible, but nothing darker than both: that is left over from
      // mist that hung there a moment ago, and would draw a line round every
      // cloud.
      let both = joint/total-middle.rgb*middle.a;
      let slope = both/(apart.a+4e-4);
      let due = mean.rgb+slope*(h.a-mean.a);
      let loose = sqrt(max(apart.rgb-slope*(2.0*both-slope*apart.a),vec3f(0)));
      let least_ = vec4f(vec3f(0.004*frame.level.x),0.006);
      let near_ = loose*frame.tune.z+least_.rgb+abs(due)*0.06;
      // A turn only moves the last picture. Sliding past a cloud also
      // changes it.
      let turned = frame.prior*vec4f(dir,0.0);
      let slide = length((was-turned.xy/max(turned.w,1e-6)*vec2f(0.5,-0.5)-0.5)*frame.size.xy);
      // Where nothing slides, the past shows this very place and may differ
      // from the rays around it: a streak as thin as a pixel is met by one
      // row of rays in three. Held to the others it would turn into dots.
      // Soon after a turn they are still needed to settle it.
      let steady = smoothstep(20.0,80.0,f32(frame.every.w))*(1.0-smoothstep(0.15,0.8,slide))*(1.0-min(1.0,haste*4.0));
      // Smooth mist that thins out as the eye flies through it does not
      // slide. It shows as a past that lies outside its surroundings. At
      // rest the same is only fine detail.
      let fast = smoothstep(0.5,2.5,length(frame.moved.xyz));
      let off = abs(h-mean)/(dev+vec4f(least_.rgb*0.75,0.003)+abs(mean)*0.004)*fast;
      // When it slides new samples count for more, and the pixels between
      // them follow at the same pace, or their raster would show.
      let odd = abs(h.rgb-due)*fast;
      let gone = odd/near_;
      let quick = max(clamp(slide*0.3-0.1,0.0,1.0),smoothstep(1.2,3.0,max(max(max(off.x,off.y),max(off.z,off.w)),max(gone.x,max(gone.y,gone.z)))));
      let calm_ = steady*(1.0-quick);
      let rest = calm_*(1.0-hurry);
      let room = (dev*frame.tune.z+least_+abs(mean)*0.02)*(1.0+STILL*rest)+rest*rest*0.5;
      // Colour and what shows through belong together. Held back one by one
      // a gap between two clouds would close and stay dark.
      let far_ = abs(h-mean)/room;
      let odd_ = odd/(near_*(1.0+STILL*rest)+rest*rest*0.5);
      let free = h;
      h = mean+(h-mean)/max(1.0,max(max(max(far_.x,far_.y),max(far_.z,far_.w)),max(odd_.x,max(odd_.y,odd_.z))));
      // To move a picture and keep it sharp overshoots beside an edge. The
      // sky would turn darker than it is along every cloud.
      // In clear air there is no edge, only the raster of those limits.
      let more = rest*rest*0.5+even*1e3;
      if (!lost) { h = clamp(h,min(least,mean)-more,max(most,mean)+more); }
      // While only the light changes, what the rays around do not show may
      // still be there, met by one of them in nine frames. It goes slowly.
      h = mix(h,free,calm_*0.93);
      // Beside a bright edge the past passes for true whatever it shows.
      // In a time-lapse it must go sooner, and all at one pace where there
      // is nothing to be seen but the raster.
      let own = mix(select(0.08*(1.0-0.85*rest)/(every*every),frame.tune.y*(1.0-0.4*rest)*(1.0+0.5*hurry),exact),0.05,airy);
      let gain = select(max(haste*mix(select(0.07,0.3,exact),0.2,even),mix(own,frame.tune.y,quick)*(1.0+2.0*quick)),0.0,lost);
      known = true;
      out = mix(h,mix(mix(new_,mean,haste*0.6),calm,quick),min(gain,1.0));
      // What that lets through still never goes below no light at all.
      out = vec4f(max(out.rgb,vec3f(0)),clamp(out.a,0.0,1.0));
      if (frame.every.y>1u) {
        // This began with the flash and is gathered on its own.
        let age = f32(frame.every.y-1u)/(every*every);
        glow = mix(spark_of(there),flash.y,max(quick,select(clamp(0.25-0.25*age,0.0,1.0),1.0/(1.0+age),exact)));
      }
    }
  }
  textureStore(result,id.xy,out);
  textureStore(limits,id.xy,vec4f(keep_spark(select(exp(ways[shown].y),limit,known),glow)));
}
`
export const FRAME_BYTES=3*64+7*16

// From 0 to 1: how far the weather or the sun outruns real life. "passed"
// are the seconds of its life in this frame, "bent" how far the light turned. A
// time-lapse of 90 times stays at 0 at 60 frames a second. Nightfall, when
// the moon takes over, is no haste.
export function hasteOf(passed,bent=0){
  const t=Math.max(0,Math.min(1,Math.max(passed-1.5,bent<.05?bent/.0002-4:0)/11))
  return t*t*(3-2*t)
}

export function cloudView(device,{space,air}){
  const U=GPUBufferUsage,V=GPUTextureUsage,C=GPUShaderStage.COMPUTE
  const state=device.createBuffer({label:'Cloud frame',size:FRAME_BYTES,usage:U.UNIFORM|U.COPY_DST})
  const own=device.createBindGroupLayout({label:'Cloud trace',entries:[{binding:0,visibility:C,buffer:{}},
    {binding:1,visibility:C,texture:{sampleType:'depth'}},
    {binding:2,visibility:C,storageTexture:{format:'rgba16float'}},{binding:3,visibility:C,storageTexture:{format:'r32uint'}},
    {binding:4,visibility:C,texture:{sampleType:'unfilterable-float'}},{binding:5,visibility:C,storageTexture:{format:'r32float'}}]})
  const ahead=device.createBindGroupLayout({label:'Cloud beams',entries:[{binding:0,visibility:C,buffer:{}},{binding:2,visibility:C,storageTexture:{format:'r32float'}}]})
  const settle=device.createBindGroupLayout({label:'Cloud resolve',entries:[{binding:0,visibility:C,buffer:{}},
    {binding:1,visibility:C,texture:{sampleType:'depth'}},{binding:2,visibility:C,texture:{}},
    {binding:3,visibility:C,texture:{sampleType:'uint'}},{binding:4,visibility:C,texture:{}},
    {binding:5,visibility:C,texture:{sampleType:'unfilterable-float'}},{binding:6,visibility:C,sampler:{}},
    {binding:7,visibility:C,storageTexture:{format:'rgba16float'}},{binding:8,visibility:C,storageTexture:{format:'r32float'}},
    {binding:9,visibility:C,texture:{sampleType:'unfilterable-float'}},{binding:10,visibility:C,sampler:{type:'non-filtering'}}]})
  const empty=device.createBindGroupLayout({entries:[]}),nothing=device.createBindGroup({layout:empty,entries:[]})
  const pipe=(label,groups,code,entryPoint)=>device.createComputePipelineAsync({label,layout:device.createPipelineLayout({bindGroupLayouts:groups}),
    compute:{module:device.createShaderModule({label,code}),entryPoint}})
  let beam,trace,resolve
  const ready=Promise.all([pipe('Cloud beams',[space.layout,air.layout,ahead],beamShader,'beam'),
    pipe('Cloud trace',[space.layout,air.layout,own],traceShader,'trace'),pipe('Cloud resolve',[empty,empty,settle],resolveShader,'resolve')])
    .then(v=>{[beam,trace,resolve]=v})
  const soft=device.createSampler({minFilter:'linear',magFilter:'linear'}),pick=device.createSampler()
  const values=new ArrayBuffer(FRAME_BYTES),f=new Float32Array(values),u=new Uint32Array(values)
  let fresh,freshFar,spark,free_,pictures,limits,width=0,height=0,every=2,frame=0,turn=0,seen=0,named=null,flashed=0,rested=0,last=[1e9]
  const make=(label,format,w,h)=>device.createTexture({label,size:[w,h],format,usage:V.STORAGE_BINDING|V.TEXTURE_BINDING|V.COPY_SRC|V.COPY_DST})
  // One ray in each square of n by n pixels a frame.
  function resize(w,h,n=2,own){
    if(w===width&&h===height&&n===every)return false
    free();width=w;height=h;every=n
    const tw=Math.ceil(w/n),th=Math.ceil(h/n)
    fresh=make('Cloud rays','rgba16float',tw,th);freshFar=make('Cloud ray distance','r32uint',tw,th);spark=make('Cloud ray flash','r32float',tw,th)
    free_=make('Cloud free way','r32float',Math.ceil(tw/8),Math.ceil(th/8))
    pictures=own?.pictures??[0,1].map(i=>make('Clouds '+i,'rgba16float',w,h))
    limits=own?.limits??[0,1].map(i=>make('Cloud backdrop '+i,'r32float',w,h))
    seen=0
    return true
  }
  function free(){for(const t of [fresh,freshFar,spark,free_,...pictures??[],...limits??[]])t?.destroy()}
  // Draw into the passes of "encoder". depth is the scene's own.
  const orders={1:[[0,0]],2:[[0,0],[1,1],[1,0],[0,1]],3:[[1,1],[2,0],[0,2],[0,0],[2,2],[1,0],[1,2],[0,1],[2,1]]}
  function draw(pass,{rays,lens,prior,moved,screen,depth,clear=1,footprint,share=.16,spread=1.25,air:samples=6,flash=null,haste=0,lamp=[1,1,1,0],level=1}){
    const order=orders[every],[px,py]=order[frame%order.length]
    // Soon after a cut every sample counts for more.
    const young=1/(1+Math.floor(seen/order.length)),least=share
    share=Math.max(share,young)
    f.set(rays,0);f.set(lens,16);f.set(prior,32)
    f.set([...moved,seen?1:0,width,height,...screen],48)
    u.set([px,py,frame,clear],56)
    // In a time-lapse few frames share the grain of shafts in the air.
    f.set([footprint,share,spread,Math.round(samples*(1+haste))],60)
    // "flash" names the lightning that lights the clouds, or is about to.
    flashed=flash==null?0:flash===named?flashed+1:1
    named=flash
    // For how many frames the eye has looked the same way. That it moves on
    // is seen for each pixel, clouds far away stand still all the same.
    rested=last.every((v,i)=>Math.abs(v-rays[i])<2e-5)?rested+1:0
    last=[...rays]
    u[64]=every;u[65]=flashed;u[66]=haste*1000;u[67]=rested
    f.set(lamp,68);f[72]=level;f[73]=(share-least)/(1-least)
    device.queue.writeBuffer(state,0,values)
    const next=1-turn,d=depth.createView(depth.format.includes('stencil')?{aspect:'depth-only'}:{})
    pass.setBindGroup(0,space.group);pass.setBindGroup(1,air.group)
    pass.setPipeline(beam)
    pass.setBindGroup(2,device.createBindGroup({layout:ahead,entries:[{binding:0,resource:{buffer:state}},{binding:2,resource:free_.createView()}]}))
    pass.dispatchWorkgroups(Math.ceil(free_.width/8),Math.ceil(free_.height/8))
    pass.setPipeline(trace)
    pass.setBindGroup(2,device.createBindGroup({layout:own,entries:[{binding:0,resource:{buffer:state}},{binding:1,resource:d},
      {binding:2,resource:fresh.createView()},{binding:3,resource:freshFar.createView()},{binding:4,resource:free_.createView()},
      {binding:5,resource:spark.createView()}]}))
    pass.dispatchWorkgroups(Math.ceil(fresh.width/8),Math.ceil(fresh.height/8))
    pass.setPipeline(resolve)
    pass.setBindGroup(0,nothing);pass.setBindGroup(1,nothing)
    pass.setBindGroup(2,device.createBindGroup({layout:settle,entries:[{binding:0,resource:{buffer:state}},{binding:1,resource:d},
      {binding:2,resource:fresh.createView()},{binding:3,resource:freshFar.createView()},{binding:4,resource:pictures[turn].createView()},
      {binding:5,resource:limits[turn].createView()},{binding:6,resource:soft},{binding:7,resource:pictures[next].createView()},{binding:8,resource:limits[next].createView()},
      {binding:9,resource:spark.createView()},{binding:10,resource:pick}]}))
    pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8))
    turn=next;frame++;seen++
    return turn
  }
  return {ready,resize,draw,reset(){seen=0},get pictures(){return pictures},get limits(){return limits},get picture(){return pictures?.[turn]},get limit(){return limits?.[turn]},get size(){return [width,height]},
    get frame(){return frame},get rested(){return rested},get bytes(){return width*height*12*2+fresh.width*fresh.height*16},dispose(){free();state.destroy()}}
}
