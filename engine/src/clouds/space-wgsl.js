// The space the clouds live in, shared by every shader that reads them.
// Metres. Horizontal positions are on the square of weather, which drifts
// with the wind and repeats. The vertical coordinate is the altitude above
// the scene's datum on a round planet. Layers are thin near the ground and
// thicken with height, so fair weather and a storm share one grid. Where a
// storm's towers boil they have to stay thin enough all the same: with the
// first ones, 350 m high at 8 km, every knob up there ran down like wax.
//
// Three levels hold it. The near and the middle one follow the eye, and as
// a texture is dear in WebGPU both lie in one, the middle one on top. The
// far one is the whole square, as coarse as clouds beyond 25 km may be.
export const GRID={
  size:256,layers:96,      // distance field of the two levels around the eye
  far:512,farLayers:36,    // and of the one that holds the whole square
  light:128,lightLayers:64,       // light volumes of the first two
  lightFar:256,lightFarLayers:32, // and of the far one
  top:13000,bend:1/2500,
  near:16384,middle:65536,tile:262144,bins:64, // widths of the levels
  reachNear:256,reachMiddle:768,reachFar:1024, // largest exact distances
  openMiddle:4096,openFar:16384,               // farthest open air they know
  map:128,                 // places across in the maps of the weather
  radius:6360000
}
// Extinction per metre where a cloud holds the most water, high in a tower.
// The core says how much of that each part of a cloud has.
export const DENSE=.3
// Rows of LOOK in light.js, four numbers each.
export const LOOKS=11
// The hardest rain there is. 1 is a good shower.
export const HARDEST=4
const scale=1/Math.log(1+GRID.top*GRID.bend)
export const layerAltitude=w=>(Math.exp(w/scale)-1)/GRID.bend

export const spaceWgsl=/* wgsl */`
const TILE = ${GRID.tile}.0;
const MIDDLE = ${GRID.middle}.0;
const NEAR = ${GRID.near}.0;
// Patterns that fit into the square come round after so many metres.
const WAVES = 65536.0;
// The largest exact distance that each level holds. The middle and the far
// one also know how far the air is open beyond that. The last quarter of
// their numbers stands for it. A mean of such numbers is never farther than
// the mean of the distances, so mixing is safe.
const REACH = vec3f(${GRID.reachNear}.0,${GRID.reachMiddle}.0,${GRID.reachFar}.0);
const WIDER = vec3f(0.0,${((GRID.openMiddle/GRID.reachMiddle-1)/.25).toFixed(4)},${((GRID.openFar/GRID.reachFar-1)/.25).toFixed(4)});
fn wide_out(r: f32, level: u32) -> f32 { let v = r*2.0-1.0; return (v+min(v+0.75,0.0)*WIDER[level])*REACH[level]; }
const PLANET = ${GRID.radius}.0;
// How hard it rains at a place under cloud that is deep enough, and that
// times the root of the depth it takes in shares of 8000 m. The map of the
// weather has two bytes for each, in shares of the hardest rain.
fn rain_of(weathers: texture_2d_array<f32>, repeating: sampler, q: vec2f) -> vec2f {
  let v = textureSampleLevel(weathers,repeating,q/TILE,1,0.0);
  return (v.rg+v.ba/255.0)*${HARDEST}.0;
}
// A level hands over to the next one a little before its parts, an eighth
// of its width each, begin to stand for another place.
const EDGE = vec2f(0.365,0.42);
struct Sky {
  eye: vec4f,      // tile x, altitude, tile z of the eye, exposure free
  key: vec4f,      // towards the light, w lunar share
  centre: vec4f,   // tile xz of the near window, detail rise, time
  slab: vec4f,     // lowest base, highest top, extinction, and how high damp
                   // air reaches before it thins out
  above: vec4f,    // mean light of the open sky but for its lowest band,
                   // w the share of open sky far away
  land: vec4f,     // the same leaving the land, by its share of the sun,
                   // w the most small cells that any place has
  landSky: vec4f,  // and by its share of the sky, w the same of ice
  march: vec4f,    // finest step, most steps, step per metre, farthest cloud
  mid: vec4f,      // small cells: altitude and thickness in y and z. x and w
                   // add to what the map of the weather says of them
  high: vec4f,     // ice: x and y add to that map, z altitude, w the lowest
                   // torn cloud under the bases
  aloft: vec4f,    // the eye along and across those two layers' winds
  breeze: vec4f,   // directions of the high wind and the middle wind
  ridge: vec4f,    // the eye on the map of ridges, its scale, the datum
  bright: vec4f,   // that band on the light's side, w the most rain anywhere
  faint: vec4f,    // and on the other side, w one if lightning reaches the ground
  under: vec4f,    // air light under closed cloud against the open sky's,
                   // w the height over which rain is snow
  dim: vec4f,      // that light itself, w the murk of damp air per metre
  low: array<vec4f,3>, // the band as wide under the horizon on both sides, and
                   // what lies under that, over open land
  lofty: array<vec4f,6>, // light of these six parts higher up, see open_at
  arc: vec4f,      // where it runs on to from there, w how far its light goes
  flash: vec4f,    // where lightning is inside a cloud, w one while it matters,
                   // and two or more if its light is known, see flash-light.js
  look: array<vec4f,${LOOKS}>,
}
fn to_layer(h: f32) -> f32 { return log(1.0+max(h,0.0)*${GRID.bend})*${scale}; }
fn to_altitude(w: f32) -> f32 { return (exp(w*${1/scale})-1.0)*${1/GRID.bend}; }
fn wrap(v: vec2f, size: f32) -> vec2f { return v-size*round(v/size); }
// How much of what is known of a place comes from the middle level instead
// of the near one, and from the far one instead of the middle one.
fn levels(p: vec2f) -> vec2f {
  let off = abs(wrap(p-sky.centre.xy,TILE));
  return smoothstep(vec2f(EDGE.x),vec2f(EDGE.y),max(off.x,off.y)/vec2f(NEAR,MIDDLE));
}
// Light that wanders in clouds is known a little differently in each level.
// It spreads far, so there the one goes over into the other on a long way,
// and nobody sees where.
fn light_levels(p: vec2f) -> vec2f {
  let off = abs(wrap(p-sky.centre.xy,TILE));
  return smoothstep(vec2f(0.4*EDGE.x),vec2f(EDGE.y),max(off.x,off.y)/vec2f(NEAR,MIDDLE));
}
// Where a height lies in a volume that holds the near level below the
// middle one, and in one of the far level. Light has layers of its own.
fn layer_in(layer: f32, count: f32) -> f32 { return clamp(layer,0.5/count,1.0-0.5/count); }
fn stacked(layer: f32, level: f32) -> f32 { return (layer_in(layer,${GRID.layers}.0)+level)*0.5; }
fn far_layer(layer: f32) -> f32 { return layer_in(layer,${GRID.farLayers}.0); }
fn lit_stacked(layer: f32, level: f32) -> f32 { return (layer_in(layer,${GRID.lightLayers}.0)+level)*0.5; }
fn lit_far_layer(layer: f32) -> f32 { return layer_in(layer,${GRID.lightFarLayers}.0); }
`

export const bodyWgsl=/* wgsl */`
fn middle_at(p: vec3f, layer: f32) -> vec4f {
  let q = textureSampleLevel(bodies,repeating,vec3f(p.xz/MIDDLE,stacked(layer,1.0)),0.0);
  return vec4f(wide_out(q.r,1u),q.gba);
}
fn far_at(p: vec3f, layer: f32) -> vec4f {
  let q = textureSampleLevel(bodiesFar,repeating,vec3f(p.xz/TILE,far_layer(layer)),0.0);
  return vec4f(wide_out(q.r,2u),q.gba);
}
// Rising air condenses more water the higher it gets. The first metres
// over the base hold little, so a base is a haze that thickens.
fn body_of(q: vec4f) -> vec4f {
  let high = q.w*${(4/3).toFixed(4)};
  let wet = q.z*q.z;
  return vec4f(q.xy,wet*wet*min(1.0,high*1.12/(high+0.12)),high);
}
// Distance inside the cloud's rounded body in metres, negative outside,
// then softness, water, and the height over the cloud's own base in units
// of 512 m, up to one. More than that marks smooth clouds: lenses and the
// ice of a storm.
fn body(p: vec3f) -> vec4f {
  let layer = to_layer(p.y);
  let e = levels(p.xz);
  var s = vec4f(0);
  if (e.x<1.0) {
    let q = textureSampleLevel(bodies,repeating,vec3f(p.xz/NEAR,stacked(layer,0.0)),0.0);
    s = vec4f(wide_out(q.r,0u),q.gba)*(1.0-e.x);
  }
  if (e.x>0.0&&e.y<1.0) { s += middle_at(p,layer)*e.x*(1.0-e.y); }
  if (e.y>0.0) { s += far_at(p,layer)*e.y; }
  return body_of(s);
}
// Without the near level: what light needs that comes from far away.
fn wide_place(p: vec3f) -> vec4f {
  let layer = to_layer(p.y);
  let e = levels(p.xz).y;
  var s = vec4f(0);
  if (e<1.0) { s = middle_at(p,layer)*(1.0-e); }
  if (e>0.0) { s += far_at(p,layer)*e; }
  return s;
}
// Its distance alone, to see farther than the near one can say.
fn wide_body(p: vec3f) -> f32 { return wide_place(p).x; }
`
// Bindings of the passes that fill the volumes.
export const fieldWgsl=/* wgsl */`
@group(0) @binding(0) var<uniform> sky: Sky;
@group(0) @binding(1) var repeating: sampler;
@group(0) @binding(2) var bodies: texture_3d<f32>;
@group(0) @binding(3) var bodiesFar: texture_3d<f32>;
@group(0) @binding(4) var detail: texture_3d<f32>;
${bodyWgsl}
`

// The detail that a grid of tens of metres cannot hold. A lump moves the
// surface out, a crease moves it in, by an amount in metres.
export const densityWgsl=/* wgsl */`
struct Drop { water: f32, inside: f32, soft: f32 }
// How far out of a cloud's body its lumps reach, and half as far again
// where it is soft. One ray in a thousand meets water farther out.
fn shell() -> f32 { return sky.look[0].z*0.37+sky.look[0].w*0.33; }
// Heads of half a kilometre come from the detail as well. The far level has
// no room for them and the middle one little, and near the eye a tower would
// need thousands of bubbles to be covered with them. This is how far they
// move the surface. Up to the far level only what is wet has them: the
// towers, and not each small heap.
fn far_heads(p: vec3f) -> f32 {
  let e = levels(p.xz);
  return max(e.y,mix(NEAR_HEADS,MIDDLE_HEADS,e.x))*sky.look[7].w;
}
const NEAR_HEADS = 0.6;
const MIDDLE_HEADS = 0.8;
// Lumps grow on a body. None stands alone beside it, so they fade out over
// this many metres. From the middle distance on they may stand out farther:
// a crumb is hard to see there, and the outline of a tower is not.
fn held(far: f32) -> f32 { return max(130.0,0.4*far+2.0*clamp(far-300.0,0.0,100.0)); }
// How far a cloud may reach out of its body then, if where it is soft it is
// torn as far as "torn".
fn outreach(p: vec3f, torn: f32) -> f32 { return max(torn,0.7*held(far_heads(p))); }
// How far the air is open around a place with the body "b", up to where
// lumps may begin. Negative among them.
fn free_air(p: vec3f, b: vec4f, shell: f32) -> f32 {
  let near = -b.x-outreach(p,shell*(1.0+0.5*b.y));
  // Nothing on the fine level. The wide one may know more, unless this
  // number is from there already.
  if (b.x<-REACH.x*0.97&&b.x>=(-REACH.x)) { return max(near,-wide_body(p)-shell*1.5-120.0); }
  return near;
}
// Lumps grow out of a body. So a place takes them from a point nearer to the
// body's surface, by half of the way. Read where it is, some would hang in the
// air beside the cloud like crumbs. This is the way there for each metre that
// the place lies off the surface. It stays zero where nobody would see them:
// far away, where they are smaller than a pixel, and in shadows on the land.
var<private> lean: vec3f;
fn slope_of(p: vec3f, wide: f32, level: u32, o: f32) -> vec3f {
  let layer = to_layer(p.y);
  let c = vec3f(p.xz/wide,stacked(layer,f32(level)));
  let one = vec2f(1.0/${GRID.size}.0,0.0);
  let x = textureSampleLevel(bodies,repeating,c+one.xyy,0.0).r;
  let z = textureSampleLevel(bodies,repeating,c+one.yxy,0.0).r;
  let y = textureSampleLevel(bodies,repeating,c+vec3f(0.0,0.0,0.5/${GRID.layers}.0),0.0).r;
  return (vec3f(wide_out(x,level),wide_out(y,level),wide_out(z,level))-o)
    /vec3f(wide/${GRID.size}.0,to_altitude(layer+1.0/${GRID.layers}.0)-p.y,wide/${GRID.size}.0);
}
fn leaning(p: vec3f, inside: f32, footprint: f32) -> vec3f {
  let e = levels(p.xz);
  let share = 0.5*(1.0-smoothstep(7.0,14.0,footprint))*(1.0-e.y);
  if (share<=0.0||abs(inside)>240.0) { return vec3f(0); }
  var way = vec3f(0);
  if (e.x<1.0) { way = slope_of(p,NEAR,0u,inside)*(1.0-e.x); }
  if (e.x>0.0) { way += slope_of(p,MIDDLE,1u,inside)*e.x; }
  return way*share;
}
fn cloud(p: vec3f, b: vec4f, footprint: f32) -> Drop {
  let rise = vec3f(0.0,sky.centre.z,0.0);
  let grows = (1.0-smoothstep(150.0,240.0,abs(b.x)))*(1.0-smoothstep(1.0,1.17,b.w))*(1.0-smoothstep(0.1,0.45,b.y));
  let root = p-lean*b.x*grows;
  let q = (root-rise).xzy;
  let T = sky.look[0];   // large tile, small tile, large depth, small depth
  let U = sky.look[1];   // edge crisp, edge soft, core depth, lump centre
  let lod = log2(max(1.0,footprint*${(128).toFixed(1)}/T.x));
  let big = textureSampleLevel(detail,repeating,q/T.x,lod);
  // How far a place belongs to a cloud that even wind keeps smooth. Lumps
  // flatten out towards it, and its own pattern begins from nothing. The ice
  // over a storm is smooth too, but where it is young it still boils.
  let calm = clamp(b.w*3.0-3.0,0.0,1.0);
  let ice = smoothstep(0.2,0.42,b.y);
  let rough = max(0.0,1.0-2.0*calm*(1.0-ice));
  // Lumps grow with height. The base stays level where air condenses. The
  // more water, the harder a cloud boils: towers are all knobs, and a thin
  // layer has soft swells.
  let strength = mix(0.72,1.3,big.a)*(0.04+0.18*smoothstep(0.0,0.02,b.w)+0.78*smoothstep(0.03,0.62,b.w))*rough
    *mix(0.5,1.1,smoothstep(0.1,0.7,b.z));
  let round = big.r-U.w;
  let torn = big.b-0.55;
  let far = far_heads(p)*mix(smoothstep(0.4,0.85,b.z),1.0,levels(p.xz).y);
  // What is left of a tower that sinks back is torn in shreds as large.
  let shreds = far_heads(p)*smoothstep(0.5,0.95,b.w)*smoothstep(0.2,0.55,b.y)*rough;
  var heads = 0.0;
  var tears = 0.0;
  if (far+shreds>0.0) {
    let wide = textureSampleLevel(detail,repeating,q*(24.0/WAVES),max(0.0,lod-1.6));
    heads = (wide.r-U.w)*far;
    tears = min((wide.b-0.6)*2.2,0.0)*shreds;
  }
  // The layers of air that rise over a mountain show in a lens as thin
  // plates, and on those as fine lines.
  if (calm>0.5) {
    let own = 2.0*calm-1.0;
    let wet = min(1.0,b.z*2.5);
    let lens_ = 1.0-smoothstep(0.13,0.16,b.y);
    let lines = lens_*0.8*(textureSampleLevel(detail,repeating,vec3f(q.xy*(1.0/WAVES),p.y/150.0),0.0).a-0.5);
    let plates = (textureSampleLevel(detail,repeating,vec3f(0.37,0.61,p.y/520.0),0.0).a-0.5+lines)*own;
    // The wind that blows through draws its ends out into streaks, and a
    // thin one altogether. They run in a direction and at distances that
    // fit the repeating square. Slim ones show within the broad ones and not
    // between them, and bend with them: threads of one width side by side
    // look like a comb from below. The numbers in front keep the middle and
    // the spread that the cuts below are made for, .5 and .1.
    let g = sky.breeze.xy*(8.0/(sky.breeze.x*WAVES));
    let u = vec2f(dot(q.xy,g),dot(q.xy,vec2f(-g.y,g.x)));
    let broad = textureSampleLevel(detail,repeating,vec3f(u.x,u.y*3.0,p.y/1700.0),0.0).a;
    let slim = textureSampleLevel(detail,repeating,vec3f(u.x+u.y+0.31,u.y*7.0+0.6*(broad-0.5),p.y/900.0),0.5).a;
    let streak = 0.095+0.85*mix(broad,slim,0.5*smoothstep(0.3,0.6,broad));
    // The ice of a storm is thick over its tower and wet there. The streaks
    // cut deep into its rim, and farther out only make it fainter. The cap
    // over a tower that climbs is as smooth as silk.
    let silk = smoothstep(0.0,0.06,b.y);
    let cut = mix(T.z*mix(0.9,0.25,lens_),70.0+630.0*wet+170.0*smoothstep(0.75,1.0,b.y),smoothstep(0.15,0.28,b.y))*own*silk;
    let young = ice*(1.0-own*smoothstep(0.6,0.95,b.y));
    // The bank that runs before a storm's rain, see shelf() in weather.rs.
    // Air that is lifted all along it leaves grooves, and behind its lip it
    // tumbles.
    let bank = smoothstep(0.135,0.15,b.y)*(1.0-smoothstep(0.2,0.22,b.y));
    let mouth = smoothstep(0.163,0.182,b.y);
    let knob = textureSampleLevel(detail,repeating,q*(24.0/WAVES),max(0.0,lod-1.6)).r-U.w;
    let boil = (min(knob,0.15)*400.0+mix(round*T.z*strength,torn*T.z*1.4,b.y))*young;
    var more = (plates*T.z*0.75+torn*T.z*mix(0.12,0.03,lens_))*silk+boil+min((streak-0.55)*cut,T.z*0.3);
    if (bank>0.0) {
      let level = textureSampleLevel(detail,repeating,vec3f(q.xy*(4.0/WAVES),(p.y+70.0*(big.a-0.5))/320.0),0.0).a-0.5;
      let groove = 1.0-smoothstep(0.0,0.05,abs(level));
      more = mix(more,mix(-42.0*groove+torn*T.z*0.12,(round*0.9+torn*0.9)*T.z,mouth)*own,bank);
    }
    // Close to the eye even the smoothest cloud has threads. The rim of a
    // lens hardly shows them: the air that rises there is even.
    let near = (1.0-smoothstep(2.0,6.5,footprint))*(1.0-bank);
    var thread = 0.0;
    if (near>0.0) {
      thread = near*(textureSampleLevel(detail,repeating,vec3f(u.x*8.0+0.17,u.y*32.0,p.y/110.0),log2(max(1.0,footprint*1.5))).a-0.5);
      more += thread*mix(mix(70.0,45.0,ice),14.0,lens_);
    }
    // Detail grows on a body. None stands alone beside it.
    let lens = b.x+min(more,0.0)+max(more,0.0)*smoothstep(-90.0,20.0,b.x);
    let edge = max(mix(mix(U.x,U.y,b.y)*(2.0-1.5*young),16.0,bank)*(1.0-0.55*near*(1.0-ice)),footprint*0.7);
    let thin = 1.0-clamp(wet*1.3,0.0,1.0);
    return Drop(min(1.0,smoothstep(0.0,1.0,lens/edge)*mix(0.45,1.0,clamp(lens/U.z,0.0,1.0))*b.z*(0.9+0.2*big.a)*mix(1.0,1.9*smoothstep(0.25,0.8,streak),thin)*(1.0+1.8*thread)),lens,b.y);
  }
  // Right where the air begins to condense a cloud is frayed, whatever its
  // top is like.
  let soft = max(b.y,0.5-0.5*smoothstep(0.0,0.3,b.w));
  let grown = (round*T.z+heads)*strength;
  let hold = min(grown,0.0)+max(grown,0.0)*(1.0-smoothstep(10.0,held(far),-b.x));
  var inside = b.x+mix(hold,torn*T.z*2.2*rough,soft)+tears;
  // Thicker and thinner air also within. Seen from inside, it moves past.
  var grain = 0.62+0.76*big.a;
  if (footprint<T.y*0.11&&inside>-T.w*1.5&&inside<T.w*4.0) {
    let o = (p-rise).xzy;
    let turn = vec3f(o.x*0.8-o.y*0.6,o.x*0.6+o.y*0.8,o.z);
    let fine = textureSampleLevel(detail,repeating,turn/T.y,log2(max(1.0,footprint*128.0/T.y)));
    let fade = 1.0-smoothstep(T.y*0.05,T.y*0.11,footprint);
    inside += mix((fine.g-U.w)*T.w*strength,(fine.b-0.55)*T.w*1.4,soft)*fade;
    grain *= mix(1.0,0.45+1.0*fine.g,fade);
  }
  let edge = max(mix(U.x,U.y,soft),footprint*0.7);
  let rim = smoothstep(0.0,1.0,inside/edge);
  let core = mix(mix(sky.look[3].y,0.45,soft),1.0,clamp(inside/U.z,0.0,1.0));
  return Drop(min(1.0,rim*core*b.z*grain),inside,soft);
}
`
