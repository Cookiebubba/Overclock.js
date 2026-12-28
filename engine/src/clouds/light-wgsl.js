// Cloud in a valley waits for the sun behind the same ridge as the land.
// The share of the light that passes the ridges. "x" leads from the eye to
// the place, along the land.
export const ridgeWgsl=/* wgsl */`
// Wandering light is kept as its root, so that deep shade has fine steps.
fn wandered(s: f32) -> f32 { return s*s/2.25; }
fn past_ridges(p: vec3f, x: vec2f) -> f32 {
  if (sky.ridge.z<=0.0||p.y>6000.0) { return 1.0; }
  let size = vec2f(textureDimensions(ridges));
  let uv = ((x+sky.ridge.xy)*sky.ridge.z+0.5)/size;
  let rim_ = min(uv,1.0-uv)*size;
  let inside = smoothstep(0.0,8.0,min(rim_.x,rim_.y))*smoothstep(6000.0,3500.0,p.y);
  if (inside<=0.0) { return 1.0; }
  let q = textureSampleLevel(ridges,repeating,uv,0.0);
  return mix(1.0,smoothstep(-q.y,q.y,p.y+sky.ridge.w-q.x),inside);
}
`
// How much light a place inside a cloud sends towards the eye.
//
// Sunlight that has been scattered once keeps the droplets' strong glow
// around the sun. After a few more turns it has spread out. After many it
// has forgotten its direction. Water droplets absorb almost nothing, so
// all of that light leaves again, most of it where the least cloud is in
// the way. Followed backwards, the same shares say how much a place gets
// from the sun, from the sky and from the land.
export const lightWgsl=/* wgsl */`
${ridgeWgsl}// Cloud between a place and the sun, in optical depths, and the share of
// the sunlight that arrives. Last what clouds beyond some twelve kilometres
// leave of a low sun: these are not in the first number.
fn sun_on(p: vec3f) -> vec3f {
  let layer = to_layer(p.y);
  let e = levels(p.xz);
  var s = vec3f(0);
  if (e.x<1.0) { s = textureSampleLevel(suns,repeating,vec3f(p.xz/NEAR,lit_stacked(layer,0.0)),0.0).rgb*(1.0-e.x); }
  if (e.x>0.0&&e.y<1.0) { s += textureSampleLevel(suns,repeating,vec3f(p.xz/MIDDLE,lit_stacked(layer,1.0)),0.0).rgb*e.x*(1.0-e.y); }
  if (e.y>0.0) { s += textureSampleLevel(sunsFar,repeating,vec3f(p.xz/TILE,lit_far_layer(layer)),0.0).rgb*e.y; }
  return vec3f(10.0*(1.0/max(s.x,0.004)-1.0),s.yz);
}
// Of all ways out of the cloud, the shares that lead up, level towards the
// light and level away from it. Then how much wandering sunlight gets in.
struct Around { high: f32, bright: f32, faint: f32, facing: f32 }
fn around_of(s: vec4f) -> Around { return Around(s.x,s.y,s.z,wandered(s.w)); }
// The same without the near level.
fn wide_glow(p: vec3f) -> vec4f {
  let layer = to_layer(p.y);
  let e = light_levels(p.xz).y;
  var s = vec4f(0);
  if (e<1.0) { s = textureSampleLevel(glows,repeating,vec3f(p.xz/MIDDLE,lit_stacked(layer,1.0)),0.0)*(1.0-e); }
  if (e>0.0) { s += textureSampleLevel(glowsFar,repeating,vec3f(p.xz/TILE,lit_far_layer(layer)),0.0)*e; }
  return s;
}
fn around(p: vec3f) -> Around {
  let e = light_levels(p.xz).x;
  var s = vec4f(0);
  if (e<1.0) { s = textureSampleLevel(glows,repeating,vec3f(p.xz/NEAR,lit_stacked(to_layer(p.y),0.0)),0.0)*(1.0-e); }
  if (e>0.0) { s += wide_glow(p)*e; }
  return around_of(s);
}
fn hg(mu: f32, g: f32) -> f32 { return 0.0795775*(1.0-g*g)/pow(max(1.0+g*g-2.0*g*mu,1e-4),1.5); }
// Droplets of about ten micrometres. A narrow peak, a broad forward lobe
// and a little light sent back.
fn droplets(mu: f32) -> f32 { return hg(mu,0.97)*0.5+hg(mu,0.8)*0.47+hg(mu,-0.4)*0.03; }
// How much deeper than its surroundings a pit can be, in optical depths.
const HOLLOW = 16.0;
// Sunlight per steradian, for light that travels along the view ray at
// an angle mu from the sun: what still knows where it came from, and what
// has wandered here. "on" is what sun_depth in march-wgsl.js says of the way
// to the sun, "full" how much of what lies behind the cloud it hides.
fn sunlit(mu: f32, on: vec3f, a: Around, full: f32) -> vec2f {
  let L = sky.look[3];
  let F = sky.look[10];
  let front = on.x;
  let once = droplets(mu)*exp(-front);
  let some = hg(mu,0.55)*L.x*exp(-front*L.z);
  // After a few more turns it goes nearly every way alike. The volume knows
  // light that has come a long way, and a small cloud holds hardly any of
  // that: this is most of what it shows. On a large one it is there on every
  // face that the sun reaches, so its lumps have softer shades. A veil has
  // too little cloud for so many turns.
  let few = hg(mu,F.z)*F.x*exp(-front*F.y)*full;
  // The volume is too coarse for small lumps. The way to the sun that was
  // measured with their detail stands in for them: the longer it is, the less
  // light has wandered here, and the more so where it is longer than the way
  // that the volume knows. But the walls of a hollow light it, so it is
  // never much darker than what is around it.
  let fade = sky.look[2].y;
  let deeper = max(front-on.z,0.0);
  let way = front-deeper+HOLLOW*(1.0-exp(-deeper/HOLLOW));
  let close = sky.look[4].w+sky.look[5].y*(1.42+0.42*fade*on.z)/(1.0+fade*way);
  // Where the sun shines straight on a lump it takes in far more light than
  // where it grazes it. So lumps have dark creases between them even with the
  // sun behind the eye. Deeper in, the light has forgotten where it came in.
  let lump = 1.0+sky.look[8].w*(on.y-sky.look[9].x)/(1.0+0.1*front);
  return vec2f(once+some+few,0.3*pow(a.facing/0.3,F.w)*close*lump);
}
`
