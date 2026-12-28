import {mediaDetail} from './media-detail.js'
import {world,PROBE_STEP} from './light-wgsl.js'

export const MEDIA_SLOTS=4
export const MEDIA_UPDATES=256+64*MEDIA_SLOTS
export const MEDIA_BYTES=MEDIA_UPDATES+16
// Each trailing plane holds four slice moments per column. The
// radiance and transmittance slices keep their indices.
export function mediaExtent([w,h,d],moments=false){
  return [w,h,d+(moments?Math.ceil(d/4):0)]
}

export const mediaLib=/* wgsl */`
struct MediaVolume {
  origin: vec3f,     // low corner, metres
  cell: f32,
  dims: vec3f,       // cells
  sigma: f32,        // extinction per metre of a full cell
  albedo: vec3f,
  g: f32,            // forward scattering towards the sun
  emission: vec3f,   // radiance a full cell gives off by itself
  noise: f32,        // 0..1: how far the drawn density is broken up (not replicated)
}
struct Media {
  invViewProj: mat4x4f,
  prevViewProj: mat4x4f,
  eye: vec3f,
  near: f32,
  prevEye: vec3f,
  reach: f32,
  dims: vec3u,
  frame: u32,
  sun: vec3f,        // direction to the sun
  keep: f32,
  sunColor: vec3f,
  time: f32,         // seconds, for the drawn noise only
  ambient: vec3f,
  count: u32,
  fog: vec4f,        // density, falloff, base, g of the air everywhere
  fogAlbedo: vec3f,
  slot: f32,         // texels of a volume's place in the atlas along x
  volumes: array<MediaVolume, ${MEDIA_SLOTS}>,
  changed: u32,      // bit per slot uploaded for this draw
}
const TOP = 2.0;     // a texel of 1 is this many full cells (mediaBytes)
fn slice_distance(z: f32) -> f32 { return media.near * pow(media.reach / media.near, z / f32(media.dims.z)); }
fn slice_index(d: f32) -> f32 { return log(max(d, media.near) / media.near) / log(media.reach / media.near) * f32(media.dims.z); }`
const mediaSample=/* wgsl */`
// Density in full cells at a place in volume i, in cell units; 0 outside.
fn grid_density(t: texture_3d<f32>, i: u32, q: vec3f) -> f32 {
  let v = media.volumes[i];
  if (any(q < vec3f(0.0)) || any(q > v.dims)) { return 0.0; }
  let size = vec3f(textureDimensions(t));
  let c = clamp(q, vec3f(0.5), v.dims - 0.5);
  return textureSampleLevel(t, bilinear, (c + vec3f(f32(i) * media.slot, 0.0, 0.0)) / size, 0.0).r * TOP;
}
fn media_density(i: u32, q: vec3f) -> f32 { return grid_density(densityTex, i, q); }`

// The share of sunlight that reaches each cell through its own volume.
export const mediaShadowShader=/* wgsl */`
@group(0) @binding(0) var<uniform> media: Media;
@group(0) @binding(1) var densityTex: texture_3d<f32>;
@group(0) @binding(2) var bilinear: sampler;
@group(0) @binding(3) var through: texture_storage_3d<rgba8unorm, write>;
${mediaLib}
${mediaSample}
@compute @workgroup_size(4, 4, 4) fn media_shadow(@builtin(global_invocation_id) id: vec3u) {
  let width = u32(media.slot);
  let i = id.x / width;
  if (i >= media.count) { return; }
  let v = media.volumes[i];
  let cell = vec3f(f32(id.x % width), f32(id.y), f32(id.z)) + 0.5;
  if (any(cell > v.dims)) { return; }
  var depth = 0.0;
  for (var s = 1u; s <= 40u; s++) {
    let q = cell + media.sun * (f32(s) - 0.5);
    if (any(q < vec3f(0.0)) || any(q > v.dims)) { break; }
    depth += media_density(i, q);
  }
  textureStore(through, id, vec4f(exp(-depth * v.sigma * v.cell), 0.0, 0.0, 1.0));
}`

export const litWorld=/* wgsl */`
${world}
fn scene_shadow(p: vec3f) -> f32 {
  let l = field_level(p);
  if (l >= clip.levels) { return cloud_shadow(p); }
  return cloud_shadow(p) * sun_shadow(p, clip.origin[l].w * 1.5, 8.0);
}
// Mean radiance arriving at a point in the air: the volume's constant
// term, or the sky's beyond the volume.
fn visible_ambient(p: vec3f, open: vec4f) -> vec3f {
  let l = field_level(p);
  if (l >= clip.levels && environment_on()) {
    return max((skyLight.clear * vec4f(open.xyz * 1.5, open.w)).rgb, vec3f(0.0)) / PI;
  }
  if (l >= clip.levels) { return open.w * (sky(vec3f(0.0, 1.0, 0.0)) + sky(vec3f(0.0, -1.0, 0.0)) + 4.0 * sky(vec3f(1.0, 0.0, 0.0))) / 6.0; }
  let cell = clip.origin[l].w * ${PROBE_STEP}.0;
  let uvw = level_uvw(p, l, f32(light.probes), cell);
  let basis = vec4f(0.282095 * open.w, 0.488603 * open.yzx);
  return max(vec3f(dot(basis, textureSampleLevel(irrR, bilinear, uvw, 0.0)),
                   dot(basis, textureSampleLevel(irrG, bilinear, uvw, 0.0)),
                   dot(basis, textureSampleLevel(irrB, bilinear, uvw, 0.0))), vec3f(0.0));
}
fn visible_lamps(p: vec3f, open: vec4f) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0u; i < light.lamps; i++) {
    let to = lamps[i * 2u].xyz - p;
    let d2 = dot(to, to);
    let reach = lamps[i * 2u].w;
    if (d2 >= reach * reach) { continue; }
    let fade = 1.0 - d2 * d2 / (reach * reach * reach * reach);
    let visible = clamp(open.w + 3.0 * dot(open.xyz, to) * inverseSqrt(max(1e-6, d2)), 0.0, 1.0);
    sum += lamps[i * 2u + 1u].rgb * fade * fade / (d2 + 1.0) / (4.0 * PI) * visible;
  }
  return sum;
}
fn ambient_at(p: vec3f) -> vec3f { return visible_ambient(p, vec4f(0.0, 0.0, 0.0, 1.0)); }
fn lamps_at(p: vec3f) -> vec3f { return visible_lamps(p, vec4f(0.0, 0.0, 0.0, 1.0)); }`
const bareWorld=/* wgsl */`
@group(0) @binding(0) var bilinear: sampler;
const PI = 3.14159265;
fn scene_shadow(p: vec3f) -> f32 { return 1.0; }
fn visible_ambient(p: vec3f, open: vec4f) -> vec3f { return media.ambient * open.w; }
fn visible_lamps(p: vec3f, open: vec4f) -> vec3f { return vec3f(0.0); }`

// What each froxel scatters towards the eye [r, g, b] and its extinction.
export const mediaScatterShader=(lit,detail=false)=>/* wgsl */`
${lit?litWorld:bareWorld}
@group(1) @binding(0) var<uniform> media: Media;
@group(1) @binding(1) var densityTex: texture_3d<f32>;
@group(1) @binding(2) var throughTex: texture_3d<f32>;
@group(1) @binding(3) var before: texture_3d<f32>;
@group(1) @binding(4) var scattered: texture_storage_3d<rgba16float, write>;
@group(1) @binding(5) var priorDensity: texture_3d<f32>;
${mediaLib}
${mediaSample}
${detail?mediaDetail:''}
fn lattice(c: vec3f) -> f32 {
  let h = dot(c, vec3f(127.1, 311.7, 74.7));
  return fract(sin(h) * 43758.5453);
}
// Smooth noise in 0..1, for the drawn detail only.
fn grain(p: vec3f) -> f32 {
  let c = floor(p);
  let f = p - c;
  let w = f * f * (3.0 - 2.0 * f);
  let x0 = mix(mix(lattice(c), lattice(c + vec3f(1.0, 0.0, 0.0)), w.x), mix(lattice(c + vec3f(0.0, 1.0, 0.0)), lattice(c + vec3f(1.0, 1.0, 0.0)), w.x), w.y);
  let x1 = mix(mix(lattice(c + vec3f(0.0, 0.0, 1.0)), lattice(c + vec3f(1.0, 0.0, 1.0)), w.x), mix(lattice(c + vec3f(0.0, 1.0, 1.0)), lattice(c + vec3f(1.0, 1.0, 1.0)), w.x), w.y);
  return mix(x0, x1, w.z);
}
fn phase(g: f32, mu: f32) -> f32 { return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5)); }
@compute @workgroup_size(4, 4, 4) fn media_scatter(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= media.dims)) { return; }
  let jitter = fract(f32(media.frame % 1024u) * 0.61803399);
  let uv = (vec2f(id.xy) + 0.5) / vec2f(media.dims.xy);
  let far = media.invViewProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0);
  let ray = normalize(far.xyz / far.w - media.eye);
  let p = media.eye + ray * slice_distance(f32(id.z) + jitter);
  let mu = dot(ray, media.sun);
  // The air everywhere, then each volume the point is inside.
  var sigma = media.fog.x * exp(-max(p.y - media.fog.z, 0.0) * media.fog.y);
  var lit = media.fogAlbedo * sigma * phase(media.fog.w, mu);
  var soft = media.fogAlbedo * sigma;
  var glow = vec3f(0.0);
  var through = 1.0;
  var keep = media.keep;
  var open = vec4f(0.0, 0.0, 0.0, 1.0);
  for (var i = 0u; i < media.count; i++) {
    let v = media.volumes[i];
    if (v.cell <= 0.0) { continue; }
    let q = (p - v.origin) / v.cell;
    var d = media_density(i, q);
    // Compare at the same world sample before noise or lighting. A new
    // hole must reject old extinction even where the current cell is empty.
    // Keep the jitter average through slow diffusion and across other slots.
    if ((media.changed & (1u << i)) != 0u && keep > 0.0) {
      let old = grid_density(priorDensity, i, q);
      let change = abs(old - d);
      let abrupt = smoothstep(0.18, 0.68, change / max(0.02, max(old, d)));
      keep *= 1.0 - abrupt * smoothstep(0.004, 0.04, change);
    }
    if (d <= 0.0) { continue; }
    ${detail?/* wgsl */`
    let base = d;
    d = plume(p, base, v.noise);
    let visible = plume_open(i, p, q, d);
    open = vec4f(open.xyz * visible.w + visible.xyz * open.w, open.w * visible.w);
    // Replace the first metre of the low-resolution sun trace.
    let step = media.sun * 0.7;
    let coarse = media_density(i, q + step / v.cell);
    let fine = plume(p + step, coarse, v.noise);
    let correction = exp(clamp(v.sigma * (0.36 * (base - d) + 0.64 * (coarse - fine)), -8.0, 8.0));
    `:/* wgsl */`
    let correction = 1.0;
    if (v.noise > 0.0) {
      let drift = vec3f(0.0, media.time * 0.35, 0.0);
      let n = grain(p * 1.3 - drift) * 0.65 + grain(p * 3.1 + drift.yxy) * 0.35;
      d *= mix(1.0, smoothstep(0.2, 0.75, n) * 1.8, v.noise * (1.0 - smoothstep(0.0, 1.2, d)));
    }`}
    let s = d * v.sigma;
    let size = vec3f(textureDimensions(throughTex));
    let c = clamp(q, vec3f(0.5), v.dims - 0.5);
    let left = textureSampleLevel(throughTex, bilinear, (c + vec3f(f32(i) * media.slot, 0.0, 0.0)) / size, 0.0).r;
    through *= min(1.0, left * correction);
    sigma += s;
    lit += v.albedo * s * phase(v.g, mu);
    soft += v.albedo * s;
    glow += v.emission * d;
  }
  var now = vec4f(0.0);
  if (sigma > 0.0) {
    let sun = media.sunColor * scene_shadow(p) * through;
    now = vec4f(lit * sun + soft * (visible_ambient(p, open) + visible_lamps(p, open)) + glow, sigma);
  }
  let centre = media.eye + ray * slice_distance(f32(id.z) + 0.5);
  let was = media.prevViewProj * vec4f(centre, 1.0);
  let uvw = vec3f(was.x / was.w * 0.5 + 0.5, 0.5 - was.y / was.w * 0.5, slice_index(distance(centre, media.prevEye)) / f32(media.dims.z));
  if (keep > 0.0 && was.w > 0.0 && all(uvw >= vec3f(0.0)) && all(uvw <= vec3f(1.0))) {
    now = mix(now, textureSampleLevel(before, bilinear, uvw, 0.0), keep);
  }
  textureStore(scattered, id, now);
}`

// Front to back along each column: [r, g, b] scattered towards the eye up
// to the far side of each slice, and the share of what lies behind it that
// is left. Each slice is integrated analytically.
export const mediaSumShader=/* wgsl */`
@group(0) @binding(0) var<uniform> media: Media;
@group(0) @binding(1) var scattered: texture_3d<f32>;
@group(0) @binding(2) var summed: texture_storage_3d<rgba16float, write>;
${mediaLib}
@compute @workgroup_size(8, 8) fn media_sum(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= media.dims.xy)) { return; }
  var total = vec3f(0.0);
  var left = 1.0;
  let moments = textureDimensions(summed).z > media.dims.z;
  var first = 0.0;
  var packed = vec4f(0.0);
  for (var z = 0u; z < media.dims.z; z++) {
    let s = textureLoad(scattered, vec3u(id.xy, z), 0);
    let lo = slice_distance(f32(z));
    let width = slice_distance(f32(z) + 1.0) - lo;
    let tau = s.a * width;
    let kept = exp(-tau);
    if (s.a > 1e-6) { total += left * s.rgb / s.a * (1.0 - kept); }
    if (moments) {
      // First moment of extinguished light within each constant-density
      // interval. Use the thin limit near zero to avoid cancellation.
      let offset = select(width * (1.0 - kept * (1.0 + tau)) / max(tau, 1e-5),
                          width * tau * (0.5 - tau / 3.0), tau < 0.01);
      first += left * (lo * (1.0 - kept) + offset);
      packed[z % 4u] = first;
      if (z % 4u == 3u || z + 1u == media.dims.z) {
        textureStore(summed, vec3u(id.xy, media.dims.z + z / 4u), packed);
      }
    }
    left *= kept;
    textureStore(summed, vec3u(id.xy, z), vec4f(total, left));
  }
}`
