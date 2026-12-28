import {viewWgsl,WHOLE} from './air.js'
import {NEAR,TWICE,WIDE,behindWgsl} from './paint.js'

// How to look at the picture of a sky that stands still, see paint.js.
//
// The eye goes on while the picture stays the one from where it was drawn, and
// near clouds should then move past far ones. What it sees in a direction now
// stood in another one from there: somewhere on an arc from where the nearest
// clouds were to the direction itself, where anything endlessly far away stays.
// The picture knows how far its clouds are, so some looks along the arc find
// those that fit their place on it. In the gap that a cloud has left shows what
// stood behind it, which the picture holds as well.

// Where a direction is in such a picture, whose lowest row has the elevation
// "low", and how much of it shows there. Under it is the dome.
const uvWgsl=/* wgsl */`
fn stillUv(dir: vec3f, low: f32) -> vec2f {
  return vec2f(atan2(dir.z,dir.x)/6.2831853+0.5,(asin(clamp(dir.y,-1.0,1.0))-low)/(1.5707963-low));
}
`
export const stillShown=/* wgsl */`
fn stillShown(dir: vec3f, low: f32) -> f32 {
  return select(smoothstep(0.002,0.03,asin(clamp(dir.y,-1.0,1.0))-low),1.0,low< -1.57);
}
`
const NAMES='sky,gaps,ways,smooth_,behind,clear,soft'
const PICTURES=NAMES.split(',').map(n=>n==='soft'?n+': sampler':n+': texture_2d<f32>').join(', ')
//   dir    what the eye looks at now, "gone" is how far it has gone since
//   away   metres to the land there, or more than 1e8 for open sky
//   shape  elevation of the lowest row, the lowest place that counts for
//          land, brightness, and one over the kilometres before which there
//          are no clouds around there
//   solar  towards the sun, and the kilometres that the eye is high
// Open sky comes back whole, with the share of what is behind it that shows.
// For land it is the light of the clouds before it and how much of it shows.
export const lookWgsl=/* wgsl */`
fn stillLook(${PICTURES}, dir: vec3f, away: f32, gone: vec3f, shape: vec4f, solar: vec4f) -> vec4f {
  let land = away<1e8;
  let span = dot(gone,gone);
  if (span<1.0) {
    if (land) { return still_part(${NAMES},dir,false,vec3f(away,0.0,0.0),shape,solar,vec3f(0.0)); }
    let uv = stillUv(dir,shape.x);
    return vec4f(textureSampleLevel(sky,soft,uv,0.0).rgb*shape.z,textureSampleLevel(gaps,soft,uv,0.0).r);
  }
  // How far the land is from there, how far the eye has gone, and by how much
  // of that the land has become farther.
  let from_ = length(gone+dir*away);
  let way = select(vec3f(1e9,0.0,0.0),vec3f(from_,sqrt(span),(away-from_)/sqrt(span)),land);
  let along = dot(gone,dir);
  // Radians that something a kilometre away has moved. Places on the arc are
  // told by one over the distance as well.
  let turn = length(gone-dir*along)*0.001;
  let steps = clamp(ceil(turn*shape.w/0.02),1.0,16.0);
  let wide = shape.w/steps;
  let blue = select(still_clear(clear,soft,dir,solar),vec3f(0.0),land);
  // Up to three clouds one behind the other: how each looks with what stood
  // behind it, that alone, and how much of it shows.
  var clouds: array<vec4f,3>;
  var others: array<vec4f,3>;
  var shows: array<f32,3>;
  var count = 0;
  var rest_ = vec4f(0.0);
  var left = 1.0;
  // Whether open sky is all that is left, and whether that is it.
  var open = true;
  var over = false;
  var met = 1e9;
  var last = vec2f(shape.w+wide,-1e3);
  for (var k = 0.0; k <= steps; k += 1.0) {
    let here = shape.w-k*wide;
    let to = still_from(dir,gone,here);
    let there = textureSampleLevel(smooth_,soft,still_row(stillUv(to,shape.x),land,shape.y),0.0).rg;
    open = there.x<0.004;
    if (open) { last = vec2f(here,-1e3); continue; }
    let off = still_place(there,span,along)-here;
    let was = last;
    last = vec2f(here,off);
    // The way went into a cloud since the last look, or this one is close.
    let into = was.y<0.0&&off>0.0;
    if (!into&&abs(off)>0.75*wide) { continue; }
    var near = vec2f(here-wide,here+wide);
    var place = here+off;
    if (into) {
      near = vec2f(here,was.x);
      place = select(mix(here,was.x,off/(off-was.y)),min(place,0.5*(here+was.x)),was.y< -900.0);
    }
    // Closer and closer to where the cloud and its place agree.
    var at = to;
    var rest = vec4f(0.0);
    var before = vec2f(here,off);
    var miss = 1.0;
    var slope = -1.0;
    for (var i = 0; i < 6; i++) {
      at = still_from(dir,gone,place);
      rest = textureSampleLevel(smooth_,soft,still_row(stillUv(at,shape.x),land,shape.y),0.0);
      var now = vec2f(place,-1e3);
      if (rest.r>=0.004) { now.y = still_place(rest.rg,span,along)-place; }
      miss = abs(now.y)*turn;
      if (abs(now.x-before.x)*turn>0.0004) { slope = (now.y-before.y)/(now.x-before.x); }
      if (miss<0.0004) { break; }
      if (now.y>0.0) { near.x = max(near.x,place); } else { near.y = min(near.y,place); }
      place += select(now.y,-now.y/slope,slope< -0.2);
      if (place<=near.x||place>=near.y) { place = 0.5*(near.x+near.y); }
      before = now;
    }
    // The slope says how many times as wide a bit of the picture gets here.
    // Between a rim and what is far behind it, where there is nothing, it
    // would be drawn out into streaks.
    if (miss>0.004||slope< -3.0||met-place<0.5*wide) { continue; }
    let own = still_way(ways,still_row(stillUv(at,shape.x),land,shape.y));
    if (own.z<0.03) { continue; }
    // Nothing else stands behind that, or it is one and the same.
    over = rest.b>0.01&&rest.b*rest.g<1.6*rest.r*rest.a;
    let share = select(still_share(own,rest),1.0,over);
    if (share<0.03) { continue; }
    let part = still_part(${NAMES},at,false,way,shape,solar,blue);
    if (over) { rest_ = part; break; }
    met = place;
    let through = max(part.a,1.0-share);
    clouds[count] = part;
    shows[count] = through;
    if (through>0.02) { others[count] = still_part(${NAMES},at,true,way,shape,solar,blue); }
    count++;
    left *= through;
    if (left<0.02||count==3) { over = true; rest_ = part; break; }
  }
  if (!over) {
    var place = 0.0;
    for (var i = 0; i < 3&&!open; i++) {
      let next = textureSampleLevel(smooth_,soft,still_row(stillUv(still_from(dir,gone,place),shape.x),land,shape.y),0.0).ba;
      place = select(0.0,still_place(next,span,along),next.x>0.004);
    }
    // Where the picture itself shows that alone, it is sharper. Rain, from
    // near to far, is all around and leaves no gap.
    let at = still_from(dir,gone,place);
    let uv = still_row(stillUv(at,shape.x),land,shape.y);
    let own = still_way(ways,uv);
    let rest = textureSampleLevel(smooth_,soft,uv,0.0);
    let share = still_share(own,rest);
    let bare = open||(rest.b>0.01&&rest.b*rest.g<1.1*rest.r*rest.a)||(own.z>0.03&&(share<0.05||(share==1.0&&own.y>0.43*own.z)));
    rest_ = still_part(${NAMES},at,!bare,way,shape,solar,blue);
  }
  // From the last to the first. What stood behind a cloud then is exchanged
  // for what does so now, and no rim gets darker or brighter than both.
  for (var i = count-1; i >= 0; i--) {
    let one = clouds[i];
    rest_ = clamp(one+(rest_-others[i])*shows[i],min(one,rest_),max(one,rest_));
  }
  return rest_;
}
${uvWgsl}
fn still_clear(clear: texture_2d<f32>, soft: sampler, dir: vec3f, solar: vec4f) -> vec3f {
  return textureSampleLevel(clear,soft,still_view_uv(dir,solar.xyz,solar.w,vec2f(${WHOLE.across}.0,${WHOLE.rows}.0)),0.0).rgb;
}
// Below the horizon hangs nothing but rain, and that is alike farther down.
fn still_row(uv: vec2f, land: bool, floor_: f32) -> vec2f { return vec2f(uv.x,select(uv.y,max(uv.y,floor_),land)); }
fn still_way(ways: texture_2d<f32>, uv: vec2f) -> vec4f {
  let size = vec2i(textureDimensions(ways));
  return textureLoad(ways,vec2i(i32(floor(fract(uv.x)*f32(size.x))),clamp(i32(uv.y*f32(size.y)),0,size.y-1)),0);
}
// The smooth distance is that of the nearest cloud around. At its rim the
// picture itself shows it together with what is behind it, or that alone. How
// far away both are tells the share of the nearest.
fn still_share(own: vec4f, rest: vec4f) -> f32 {
  let first = rest.r/max(rest.g,1e-6);
  // The mean distance is farther than that of the mean logarithm.
  let wide = own.y/max(own.z,1e-3)*${WIDE};
  let far = ${NEAR/1000}*exp2(own.x/max(own.z,1e-3)*${TWICE}.0+wide*wide*(0.316-0.0387*wide));
  let y = max(0.0,far-1.3*first);
  let x = rest.b*max(0.0,rest.b/max(rest.a,1e-6)-far);
  return select(x/(x+y),1.0,y<=0.0);
}
// Where something was seen from there that is seen in a direction from here.
fn still_from(dir: vec3f, gone: vec3f, place: f32) -> vec3f { return normalize(dir+gone*(0.001*place)); }
// Where a cloud seen from there is on the way from here.
fn still_place(there: vec2f, span: f32, along: f32) -> f32 {
  let far = 1000.0*there.x/max(there.y,1e-6);
  return 1000.0/max(1.0,sqrt(max(1.0,far*far-span+along*along))-along);
}
// One place of the picture before another piece of sky, and how much of that
// shows, for the sky does not move with the clouds. "second" is what stands
// behind the nearest ones. For land that is "way" metres off it is the light
// of the clouds before it. Damp air is grey as well and counts with them.
fn still_part(${PICTURES}, to: vec3f, second: bool, way: vec3f, shape: vec4f, solar: vec4f, blue: vec3f) -> vec4f {
  let land = way.x<1e8;
  let uv = still_row(stillUv(to,shape.x),land,shape.y);
  let up = shape.x+uv.y*(1.5707963-shape.x);
  let at = select(to,vec3f(normalize(to.xz+vec2f(1e-6,0.0))*cos(up),sin(up)).xzy,land&&uv.y<=shape.y);
  var all: vec4f;
  if (second) { all = textureSampleLevel(behind,soft,uv,0.0); }
  else { all = vec4f(textureSampleLevel(sky,soft,uv,0.0).rgb,textureSampleLevel(gaps,soft,uv,0.0).r); }
  let light = all.rgb*shape.z-still_clear(clear,soft,at,solar)*all.a;
  if (!land) { return vec4f(max(light+blue*all.a,vec3f(0.0)),all.a); }
  var share = 0.0;
  if (second) {
    let there = textureSampleLevel(smooth_,soft,uv,0.0);
    share = there.b*(1.0-exp(-max(0.0,way.x*there.a/max(1000.0*there.b,1.0)-0.9)*10.0));
  } else {
    let clouds = textureSampleLevel(ways,soft,uv,0.0);
    share = cloudsBefore(clouds,way.x);
    // Rain falls around the eye as well. What was between there and here is
    // no longer in between, or it has come to that.
    if (way.y>0.0) { share = 1.0-(1.0-share)*pow(max(1e-3,1.0-cloudsBefore(clouds,way.y)),way.z); }
  }
  // The pictures are not equally sharp.
  let most = max(1.0-all.a,0.004);
  share = clamp(share,0.0,most);
  return vec4f(max(light,vec3f(0.0))*(share/most),1.0-share);
}
${behindWgsl}
${viewWgsl.slice(viewWgsl.indexOf('fn view_uv'),viewWgsl.indexOf('const VEIL_SIZE')).replace('fn view_uv','fn still_view_uv')}
`
