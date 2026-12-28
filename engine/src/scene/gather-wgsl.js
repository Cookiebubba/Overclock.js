import {world} from './light-wgsl.js'
import {mirrorSky} from './sky-uniform.js'

export const GATHER_BYTES=272
export const gatherStruct=/* wgsl */`
struct Gather {
  toPixel: mat3x3f,       // camera-relative world to homogeneous pixels
  fromPixel: mat3x3f,
  prevView: mat4x4f,      // this frame's offsets to the previous eye space
  eye: vec3f,
  frame: u32,
  size: vec2f,            // pixels of the depth and colour
  jitter: vec2f,          // this frame's probe position inside its tile, pixels
  half: vec2f,            // pixels of one resolved layer
  prevOffset: vec2f,      // previous projection [2][0] and [2][1]
  prevLens: vec2f,
  depthA: f32,            // view depth = depthB / (z + depthA)
  depthB: f32,
  blend: f32,             // least share of the new gather in the history
  thick: f32,             // a screen hit lies at most this share of its depth behind the depth buffer
  march: f32,             // screen trace length as a share of the distance to the eye
  most: f32,              // radiance a screen hit may return
  far: f32,               // beyond this view depth nothing is resolved (the volume serves)
  history: f32,           // 1: the other texture holds the previous frame
  spread: f32,            // weight of a neighbour in the probe filter (0: none)
  mirrorReach: f32,       // metres a mirror ray marches the frame before the field takes over
  mirrorUp: f32,          // only surfaces whose normal has at least this much y are traced (-1: all)
  mirrorSteps: f32,       // screen steps of a mirror ray (0: no mirror layer)
  steps: u32,             // screen steps per ray
  spike: f32,             // most a ray may return, in means of its probe
}`

// Tap weights shared by the resolve's history lookup and the materials.
// t: the stacked image; at: position in pixels of one layer; pv, nv: the
// point and its normal in the eye space of the image; dims: pixels of a
// layer; rows: texels from one layer to the next down the stack; lens: projection scale. A tap counts by its
// bilinear share, by how far it lies off the point's plane, and by its
// own validity.
const taps=/* wgsl */`
  let g = at - 0.5;
  let c = vec2<i32>(floor(g));
  let f = g - floor(g);
  let range = max(-pv.z, 0.01);
  var total = 0.0;
  for (var k = 0; k < 4; k++) {
    let o = vec2<i32>(k & 1, k >> 1);
    let q = clamp(c + o, vec2<i32>(0), dims - 1);
    let data = textureLoad(t, q + vec2<i32>(0, 3 * rows), 0);
    let ndc = (vec2<f32>(q) + 0.5) / vec2<f32>(dims) * vec2<f32>(2.0, -2.0) + vec2<f32>(-1.0, 1.0);
    let tap = vec3<f32>((ndc + lens.zw) * data.x / lens.xy, -data.x);
    let off = dot(tap - pv, nv) / (0.02 * range + 0.05);
    let share = mix(1.0 - f.x, f.x, f32(o.x)) * mix(1.0 - f.y, f.y, f32(o.y));
    let w = (share + 0.01) * exp(-off * off) * data.y;`

// For Three's wgslFn: irradiance through `basis` (the cosine lobe about
// the shading normal) in rgb, and in a how far to trust it.
export const gatherFetch=/* wgsl */`fn gatherFetch(t: texture_2d<f32>, at: vec2<f32>, pv: vec3<f32>, nv: vec3<f32>, dims: vec2<i32>, rows: i32, lens: vec4<f32>, basis: vec4<f32>) -> vec4<f32> {
  var sum = vec3<f32>(0.0);${taps}
    sum += w * vec3<f32>(dot(textureLoad(t, q, 0), basis), dot(textureLoad(t, q + vec2<i32>(0, rows), 0), basis), dot(textureLoad(t, q + vec2<i32>(0, 2 * rows), 0), basis));
    total += w;
  }
  return vec4<f32>(max(sum / max(total, 1e-5), vec3<f32>(0.0)), smoothstep(0.02, 0.2, total));
}`

// For Three's wgslFn: what the mirror layer holds for a point, and
// whether it holds anything. Taps on the point's plane first; where none
// is (an edge uncovered this frame), any tap with a surface.
export const gatherMirror=/* wgsl */`fn gatherMirror(t: texture_2d<f32>, at: vec2<f32>, pv: vec3<f32>, nv: vec3<f32>, dims: vec2<i32>, rows: i32, lens: vec4<f32>) -> vec4<f32> {
  let g = at - 0.5;
  let c = vec2<i32>(floor(g));
  let f = g - floor(g);
  let range = max(-pv.z, 0.01);
  var fit = vec4<f32>(0.0);
  var loose = vec4<f32>(0.0);
  for (var k = 0; k < 4; k++) {
    let o = vec2<i32>(k & 1, k >> 1);
    let q = clamp(c + o, vec2<i32>(0), dims - 1);
    let data = textureLoad(t, q + vec2<i32>(0, 4 * rows), 0);
    if (data.a <= 0.0) { continue; }
    let ndc = (vec2<f32>(q) + 0.5) / vec2<f32>(dims) * vec2<f32>(2.0, -2.0) + vec2<f32>(-1.0, 1.0);
    let tap = vec3<f32>((ndc + lens.zw) * data.a / lens.xy, -data.a);
    let off = dot(tap - pv, nv) / (0.02 * range + 0.05);
    let share = mix(1.0 - f.x, f.x, f32(o.x)) * mix(1.0 - f.y, f.y, f32(o.y)) + 0.01;
    fit += vec4<f32>(data.rgb, 1.0) * share * exp(-off * off);
    loose += vec4<f32>(data.rgb, 1.0) * share;
  }
  if (fit.a > 0.02) { return vec4<f32>(fit.rgb / fit.a, 1.0); }
  if (loose.a > 0.0) { return vec4<f32>(loose.rgb / loose.a, 1.0); }
  return vec4<f32>(0.0);
}`

// The same two for a material that has a linear sampler which clamps. What
// says how much each tap counts comes with one read for all four of them, and
// what they hold with two reads a layer, one for each row: between two texels
// the filter hands back the mix of both that the place asks for. Eight reads, one
// after two, in place of sixteen that a card asks for at once and of which every
// pixel then has to keep all 64 numbers.
//
// Texels in the order of textureGather: below left, below right, above right,
// above left. layer: how many layers down their depth lies, and in which channel.
const corners=(layer,channel)=>/* wgsl */`
  let size = vec2<f32>(dims);
  let texel = 1.0 / vec2<f32>(textureDimensions(t));
  let place = at - 0.5;
  let g = clamp(place, vec2<f32>(0.0), size - 1.0);
  let c = min(floor(g), size - 2.0);
  let f = g - c;
  let down = f32(rows) * texel.y;
  let corner = (c + 1.0) * texel + vec2<f32>(0.0, ${layer}.0 * down);
  let z = textureGather(${channel}, t, linearSampler, corner);
  // Past an edge both taps of a row or a column are the same texel.
  let n = vec2<f32>(1.0) + vec2<f32>(place < vec2<f32>(0.0)) - vec2<f32>(place >= size - 1.0);
  let share = vec4<f32>(1.0 - f.x, f.x, f.x, 1.0 - f.x) * vec4<f32>(f.y, f.y, 1.0 - f.y, 1.0 - f.y)
    + 0.01 * vec4<f32>(n.x, 2.0 - n.x, 2.0 - n.x, n.x) * vec4<f32>(2.0 - n.y, 2.0 - n.y, n.y, n.y);
  // How far each lies off the point's plane: linear in its depth, and in where it is.
  let along = vec2<f32>(2.0, -2.0) / (size * lens.xy) * nv.xy;
  let start = dot(((c + 0.5) * vec2<f32>(2.0, -2.0) / size + vec2<f32>(-1.0, 1.0) + lens.zw) / lens.xy, nv.xy) - nv.z;
  let off = (z * (start + vec4<f32>(along.y, along.x + along.y, along.x, 0.0)) - dot(pv, nv)) / (0.02 * max(-pv.z, 0.01) + 0.05);`
const rowsOf=/* wgsl */`
  let above = w.w + w.z;
  let below = w.x + w.y;
  let total = above + below;
  let p = (c.x + 0.5 + vec2<f32>(w.z / max(above, 1e-9), w.y / max(below, 1e-9))) * texel.x;
  let v = (c.y + vec2<f32>(0.5, 1.5)) * texel.y;`
const mixOf=layer=>`above * textureSampleLevel(t, linearSampler, vec2<f32>(p.x, v.x + ${layer}.0 * down), 0.0) + below * textureSampleLevel(t, linearSampler, vec2<f32>(p.y, v.y + ${layer}.0 * down), 0.0)`
export const gatherFetchLinear=/* wgsl */`fn gatherFetchLinear(t: texture_2d<f32>, linearSampler: sampler, at: vec2<f32>, pv: vec3<f32>, nv: vec3<f32>, dims: vec2<i32>, rows: i32, lens: vec4<f32>, basis: vec4<f32>) -> vec4<f32> {${corners(3,0)}
  let w = share * exp(-off * off) * textureGather(1, t, linearSampler, corner);${rowsOf}
  let sum = vec3<f32>(dot(${mixOf(0)}, basis),
    dot(${mixOf(1)}, basis),
    dot(${mixOf(2)}, basis));
  return vec4<f32>(max(sum / max(total, 1e-5), vec3<f32>(0.0)), smoothstep(0.02, 0.2, total));
}`
export const gatherMirrorLinear=/* wgsl */`fn gatherMirrorLinear(t: texture_2d<f32>, linearSampler: sampler, at: vec2<f32>, pv: vec3<f32>, nv: vec3<f32>, dims: vec2<i32>, rows: i32, lens: vec4<f32>) -> vec4<f32> {${corners(4,3)}
  let loose = select(vec4<f32>(0.0), share, z > vec4<f32>(0.0));
  let fit = loose * exp(-off * off);
  let w = select(loose, fit, dot(fit, vec4<f32>(1.0)) > 0.02);${rowsOf}
  if (total <= 0.0) { return vec4<f32>(0.0); }
  return vec4<f32>((${mixOf(4)}).rgb / total, 1.0);
}`

const screen=group=>/* wgsl */`
${gatherStruct}
@group(${group}) @binding(0) var<uniform> view: Gather;
@group(${group}) @binding(1) var depth: texture_depth_2d;
@group(${group}) @binding(2) var colour: texture_2d<f32>;
fn view_depth(z: f32) -> f32 { return view.depthB / (z + view.depthA); }
fn relative_at(pixel: vec2f, z: f32) -> vec3f {
  return (view.fromPixel * vec3f(pixel, 1.0)) * view_depth(z);
}
// A clamped neighbour equals the centre at a border and always wins
// the gradient fit. Use the other side of the stencil there.
fn depth_at(pixel: vec2i) -> f32 {
  if (any(vec2u(pixel) >= vec2u(view.size))) { return 1.0; }
  return textureLoad(depth, pixel, 0);
}
fn probe_pixel(tile: vec2u) -> vec2u {
  return min(tile * @TILE@u + vec2u(view.jitter), vec2u(view.size) - 1u);
}
// A plane gives an affine function of screen position in the depth
// buffer. Fit its gradient using the nearer neighbour on each axis.
// For camera-relative p, dot(plane, toPixel * p) = (z + A) * depth = B.
// This gives the world normal directly. Subtracting reconstructed world
// positions first can collapse a submillimetre step to zero on a big map
// and send a NaN through every pixel touched by the probe's history.
fn depth_step(lo: f32, z: f32, hi: f32) -> f32 {
  if (lo >= 1.0) { return select(hi - z, 0.0, hi >= 1.0); }
  return select(hi - z, z - lo, hi >= 1.0 || abs(lo - z) < abs(hi - z));
}
fn depth_normal(pixel: vec2i, z: f32) -> vec3f {
  let span = 1 + i32(view_depth(z) / 40.0);
  let x = vec2i(span, 0);
  let y = vec2i(0, span);
  let g = vec2f(depth_step(depth_at(pixel - x), z, depth_at(pixel + x)),
                depth_step(depth_at(pixel - y), z, depth_at(pixel + y))) / f32(span);
  let plane = vec3f(g, z + view.depthA - dot(g, vec2f(pixel) + 0.5));
  return normalize(plane * view.toPixel);
}`

// Direction of ray `ray` of a probe on a surface facing n: uniform over
// the hemisphere, stratified 8 by 8 (the lab's screen probes,
// light-wgsl.js). Leaves the seed where the next draw continues. The
// trace and the reduce both call it and must get the same answer.
const rayDirection=/* wgsl */`
fn ray_seed(tile: vec2u, ray: u32) -> u32 { return (tile.y * 4099u + tile.x) * 64u + ray + view.frame * 9781u; }
fn ray_direction(n: vec3f, ray: u32, seed: ptr<function, u32>) -> vec3f {
  let u = (vec2f(f32(ray % 8u), f32(ray / 8u)) + vec2f(rand(seed), rand(seed))) / 8.0;
  let side = normalize(cross(n, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.9)));
  let ring = sqrt(max(1.0 - u.x * u.x, 0.0));
  return (side * cos(2.0 * 3.14159265 * u.y) + cross(n, side) * sin(2.0 * 3.14159265 * u.y)) * ring + n * u.x;
}`

// One workgroup per probe, one thread per ray; each writes what its ray
// returns into the probe's 8 by 8 block of the radiance atlas. No thread
// waits for another: with a workgroupBarrier after the trace (the 64 rays
// summed pairwise in workgroup memory) the D3D12 device hung on one
// frame of one view, when some rays of a group had ended on screen and
// skipped the field trace while the others ran it. Tracing every ray
// through the field regardless did not hang, nor does this.
export const gatherProbeShader=/* wgsl */`
${world}
${screen(1)}
${rayDirection}
@group(1) @binding(3) var radiance: texture_storage_2d<rgba16float, write>;
// A ray over the frame it starts in. Returns the lit pixel it lands on
// with a 1, or a 0 with the distance up to which the frame showed the ray
// to be clear in rgb.x: steps that leave the image, pass behind something
// thicker than a hit allows, or run out, end the march there.
fn screen_ray(p: vec3f, dir: vec3f, range: f32, shake: f32) -> vec4f {
  let reach = max(view.march * range, 0.25);
  var clear = 0.0;
  var found = vec4f(0.0);
  let start = view.toPixel * p;
  let travel = view.toPixel * dir;
  for (var i = 0u; i < view.steps; i++) {
    // Steps grow with the square: dense where contact detail is.
    let s = (f32(i) + shake) / f32(view.steps);
    let t = reach * s * s;
    let c = start + travel * t;
    if (c.z < 0.06) { break; }
    let at = c.xy / c.z;
    if (any(at < vec2f(0.0)) || any(at >= view.size)) { break; }
    let z = textureLoad(depth, vec2u(at), 0);
    let behind = c.z - view_depth(z);
    if (behind > 0.0) {
      if (z < 1.0 && behind < view.thick * c.z + 0.03) {
        // The frame feeds the gather that lights the next frame: one pixel
        // that is not a number (any material can make one) would be every
        // pixel within a second. Such a pixel returns no light.
        let lit = textureLoad(colour, vec2u(at), 0).rgb;
        let sound = all(lit >= vec3f(0.0)) && all(lit <= vec3f(1e6));
        found = vec4f(select(vec3f(0.0), min(lit, vec3f(view.most)), sound), 1.0);
      }
      break;
    }
    clear = t;
  }
  if (found.a > 0.5) { return found; }
  return vec4f(clear, 0.0, 0.0, 0.0);
}
@compute @workgroup_size(64) fn trace_probe(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_index) ray: u32) {
  let pixel = probe_pixel(tile.xy);
  let z = textureLoad(depth, pixel, 0);
  var got = vec4f(0.0);
  if (z < 1.0 && view_depth(z) < view.far) {
    let p = relative_at(vec2f(pixel) + 0.5, z);
    let n = depth_normal(vec2i(pixel), z);
    var seed = ray_seed(tile.xy, ray);
    let dir = ray_direction(n, ray, &seed);
    let range = length(p);
    if (view.steps > 0u) { got = screen_ray(p + n * (0.004 * range + 0.01), dir, range, rand(&seed)); }
    if (got.a < 0.5) {
      // On through the field from where the frame stopped vouching for the
      // ray. The field's surface is fat: stay a voxel off it at the start.
      let l = min(field_level(view.eye + p), clip.levels - 1u);
      let voxel = clip.origin[l].w;
      got = vec4f(gather(view.eye + (p + n * voxel * 1.2), dir, max(voxel * 0.6, got.x - voxel * 1.2), @REACH@), 0.0);
    }
  }
  textureStore(radiance, tile.xy * 8u + vec2u(ray % 8u, ray / 8u), got);
}`

// The 64 rays of each probe to SH L1 per channel, one thread a probe.
export const gatherReduceShader=/* wgsl */`
${screen(0)}
fn hash(x: u32) -> u32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return (h >> 22u) ^ h;
}
fn rand(seed: ptr<function, u32>) -> f32 {
  *seed = hash(*seed);
  return f32(*seed >> 8u) / 16777216.0;
}
${rayDirection}
@group(0) @binding(3) var radiance: texture_2d<f32>;
@group(0) @binding(4) var outR: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var outG: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var outB: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var outN: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn reduce_probe(@builtin(global_invocation_id) id: vec3u) {
  let grid = textureDimensions(radiance) / 8u;
  if (id.x >= grid.x || id.y >= grid.y) { return; }
  let pixel = probe_pixel(id.xy);
  let z = textureLoad(depth, pixel, 0);
  var r = vec4f(0.0);
  var g = vec4f(0.0);
  var b = vec4f(0.0);
  var n = vec4f(0.0);
  if (z < 1.0 && view_depth(z) < view.far) {
    n = vec4f(depth_normal(vec2i(pixel), z), 1.0);
    // A ray that lands beside a lamp returns many times what its
    // neighbours do and takes seconds of history to average out: no ray
    // counts for more than view.spike times the probe's mean.
    var mean = 0.0;
    for (var i = 0u; i < 64u; i++) {
      mean += dot(textureLoad(radiance, id.xy * 8u + vec2u(i % 8u, i / 8u), 0).rgb, vec3f(0.2126, 0.7152, 0.0722));
    }
    let cap = mean / 64.0 * view.spike + 1e-4;
    for (var i = 0u; i < 64u; i++) {
      var seed = ray_seed(id.xy, i);
      let w = ray_direction(n.xyz, i, &seed);
      let got = textureLoad(radiance, id.xy * 8u + vec2u(i % 8u, i / 8u), 0).rgb;
      let c = got * min(1.0, cap / max(dot(got, vec3f(0.2126, 0.7152, 0.0722)), 1e-6));
      let basis = vec4f(0.282095, 0.488603 * w.y, 0.488603 * w.z, 0.488603 * w.x) * (2.0 * 3.14159265 / 64.0);
      r += basis * c.r; g += basis * c.g; b += basis * c.b;
    }
  }
  textureStore(outR, id.xy, r); textureStore(outG, id.xy, g); textureStore(outB, id.xy, b);
  textureStore(outN, id.xy, n);
}`

// Each probe takes its eight neighbours in, as far as they lie on its
// plane and face its way: a third of the noise for a blur that stays on
// the surface.
export const gatherFilterShader=/* wgsl */`
${screen(0)}
@group(0) @binding(3) var probeR: texture_2d<f32>;
@group(0) @binding(4) var probeG: texture_2d<f32>;
@group(0) @binding(5) var probeB: texture_2d<f32>;
@group(0) @binding(6) var probeN: texture_2d<f32>;
@group(0) @binding(7) var outR: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var outG: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var outB: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn filter_probes(@builtin(global_invocation_id) id: vec3u) {
  let grid = vec2i(textureDimensions(probeR));
  let tile = vec2i(id.xy);
  if (tile.x >= grid.x || tile.y >= grid.y) { return; }
  var r = textureLoad(probeR, tile, 0);
  var g = textureLoad(probeG, tile, 0);
  var b = textureLoad(probeB, tile, 0);
  let n = textureLoad(probeN, tile, 0);
  if (n.a > 0.5) {
    let pixel = probe_pixel(id.xy);
    let z = textureLoad(depth, pixel, 0);
    let p = relative_at(vec2f(pixel) + 0.5, z);
    let range = view_depth(z);
    var total = 1.0;
    for (var k = 0; k < 9; k++) {
      let o = vec2i(k % 3, k / 3) - 1;
      let other = tile + o;
      if (k == 4 || any(other < vec2i(0)) || any(other >= grid)) { continue; }
      let qn = textureLoad(probeN, other, 0);
      if (qn.a < 0.5) { continue; }
      let q = probe_pixel(vec2u(other));
      let qp = relative_at(vec2f(q) + 0.5, textureLoad(depth, q, 0));
      let plane = dot(qp - p, n.xyz) / (0.02 * range + 0.05);
      let w = select(1.0, 0.5, o.x != 0 && o.y != 0) * view.spread * exp(-plane * plane) * pow(max(dot(n.xyz, qn.xyz), 0.0), 8.0);
      r += textureLoad(probeR, other, 0) * w; g += textureLoad(probeG, other, 0) * w; b += textureLoad(probeB, other, 0) * w;
      total += w;
    }
    r /= total; g /= total; b /= total;
  }
  textureStore(outR, id.xy, r); textureStore(outG, id.xy, g); textureStore(outB, id.xy, b);
}`

// One mirror ray per pixel of the half-size image, for surfaces that face
// up enough (wet ground, water). The march is longer than a probe ray's
// and ends in a bisection, so that the reflected edge of a roof lands
// where it is; what the frame cannot show comes from the field, lit as
// every traced hit is (shade_hit), or from the sky. No history: a mirror
// ray has no noise to average, and a reflection reprojected with its
// surface would trail behind the camera.
export const gatherMirrorShader=/* wgsl */`
${world}
${screen(1)}
@group(1) @binding(3) var after: texture_storage_2d<rgba16float, write>;
// Three's physical materials already sample their filtered environment
// about the perturbed surface normal. The mirror light adds local hits
// to that result. Adding another copy from the coarse diffuse sky table
// produces bands and twice the light over open water.
${mirrorSky}
override materialSky: bool = false;
fn reflected_field(origin: vec3f, dir: vec3f, t0: f32, reach: f32) -> vec3f {
  let h = field_trace(origin, dir, t0, reach, 0.02);
  if (h.hit) { return shade_hit(origin + dir * h.t, h.level); }
  return mirror_sky(dir, materialSky);
}
fn behind_at(c: vec3f) -> vec3f {
  if (c.z < 0.06) { return vec3f(0.0, 0.0, -1.0); }
  let at = c.xy / c.z;
  if (any(at < vec2f(0.0)) || any(at >= view.size)) { return vec3f(0.0, 0.0, -1.0); }
  return vec3f(at, c.z);
}
@compute @workgroup_size(8, 8) fn trace_mirror(@builtin(global_invocation_id) id: vec3u) {
  let rows = u32(view.half.y);
  if (id.x >= u32(view.half.x) || id.y >= rows) { return; }
  let cell = id.xy + vec2u(0u, rows * 4u);
  let pixel = min(id.xy * 2u + vec2u(view.frame & 1u, (view.frame >> 1u) & 1u), vec2u(view.size) - 1u);
  let z = textureLoad(depth, pixel, 0);
  if (z >= 1.0) { textureStore(after, cell, vec4f(0.0)); return; }
  let p = relative_at(vec2f(pixel) + 0.5, z);
  let n = depth_normal(vec2i(pixel), z);
  let range = view_depth(z);
  if (n.y < view.mirrorUp) { textureStore(after, cell, vec4f(0.0)); return; }
  let dir = reflect(normalize(p), n);
  let start = view.toPixel * (p + n * (0.004 * range + 0.01));
  let travel = view.toPixel * dir;
  // Interleaved gradient noise moves the steps from pixel to pixel.
  let shake = fract(52.9829189 * fract(dot(vec2f(pixel), vec2f(0.06711056, 0.00583715))));
  let steps = u32(view.mirrorSteps);
  var clear = 0.0;
  var seen = vec4f(0.0);
  for (var i = 0u; i < steps; i++) {
    let s = (f32(i) + shake) / f32(steps);
    var t = view.mirrorReach * s * s;
    var at = behind_at(start + travel * t);
    if (at.z < 0.0) { break; }
    var back = at.z - view_depth(textureLoad(depth, vec2u(at.xy), 0));
    if (back > 0.0) {
      // Between the last clear step and this one the ray went behind the
      // depth buffer: close in on where.
      var lo = clear;
      for (var k = 0u; k < 5u; k++) {
        let mid = 0.5 * (lo + t);
        let m = behind_at(start + travel * mid);
        let d = m.z - view_depth(textureLoad(depth, vec2u(m.xy), 0));
        if (m.z > 0.0 && d > 0.0) { t = mid; at = m; back = d; } else { lo = mid; }
      }
      if (textureLoad(depth, vec2u(at.xy), 0) < 1.0 && back < view.thick * at.z + 0.03) {
        let lit = textureLoad(colour, vec2u(at.xy), 0).rgb;
        let sound = all(lit >= vec3f(0.0)) && all(lit <= vec3f(1e6));
        seen = vec4f(select(vec3f(0.0), min(lit, vec3f(view.most)), sound), 1.0);
      }
      clear = lo;
      break;
    }
    clear = t;
  }
  if (seen.a < 0.5) {
    let l = min(field_level(view.eye + p), clip.levels - 1u);
    let voxel = clip.origin[l].w;
    seen = vec4f(reflected_field(view.eye + (p + n * voxel * 1.2), dir, max(voxel * 0.6, clear - voxel * 1.2), @REACH@ * 1.5), 1.0);
  }
  textureStore(after, cell, vec4f(seen.rgb, range));
}`

export const gatherResolveShader=/* wgsl */`
${screen(0)}
@group(0) @binding(3) var probeR: texture_2d<f32>;
@group(0) @binding(4) var probeG: texture_2d<f32>;
@group(0) @binding(5) var probeB: texture_2d<f32>;
@group(0) @binding(6) var probeN: texture_2d<f32>;
@group(0) @binding(7) var before: texture_2d<f32>;
@group(0) @binding(8) var after: texture_storage_2d<rgba16float, write>;
struct Held { r: vec4f, g: vec4f, b: vec4f, trust: f32, samples: f32 }
// What the history holds for a point: gatherFetch with the SH kept whole.
fn held(t: texture_2d<f32>, at: vec2<f32>, pv: vec3<f32>, nv: vec3<f32>, dims: vec2<i32>, rows: i32, lens: vec4<f32>) -> Held {
  var r = vec4f(0.0);
  var gg = vec4f(0.0);
  var b = vec4f(0.0);
  var samples = 0.0;${taps}
    r += w * textureLoad(t, q, 0); gg += w * textureLoad(t, q + vec2<i32>(0, rows), 0); b += w * textureLoad(t, q + vec2<i32>(0, 2 * rows), 0);
    samples += w * data.z;
    total += w;
  }
  let k = 1.0 / max(total, 1e-5);
  return Held(r * k, gg * k, b * k, smoothstep(0.02, 0.2, total), samples * k);
}
@compute @workgroup_size(8, 8) fn resolve(@builtin(global_invocation_id) id: vec3u) {
  let rows = u32(view.half.y);
  if (id.x >= u32(view.half.x) || id.y >= rows) { return; }
  let below = vec2u(0u, rows);
  // The full-size pixel this one stands for moves through its 2 by 2 block
  // with the frame, so the history sees all four.
  let pixel = min(id.xy * 2u + vec2u(view.frame & 1u, (view.frame >> 1u) & 1u), vec2u(view.size) - 1u);
  let z = textureLoad(depth, pixel, 0);
  let range = view_depth(z);
  if (z >= 1.0 || range >= view.far) {
    for (var k = 0u; k < 4u; k++) { textureStore(after, id.xy + below * k, vec4f(0.0)); }
    return;
  }
  let p = relative_at(vec2f(pixel) + 0.5, z);
  let n = depth_normal(vec2i(pixel), z);
  // Four probes around the pixel, by distance in the image, by how far
  // the probe lies off this pixel's plane, and by facing.
  let grid = vec2i(textureDimensions(probeR));
  let f = (vec2f(pixel) - view.jitter) / @TILE@.0;
  let base = vec2i(floor(f));
  let frac = f - floor(f);
  var r = vec4f(0.0);
  var g = vec4f(0.0);
  var b = vec4f(0.0);
  var total = 0.0;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1);
    let tile = vec2u(clamp(base + o, vec2i(0), grid - 1));
    let qn = textureLoad(probeN, tile, 0);
    if (qn.a < 0.5) { continue; }
    let q = probe_pixel(tile);
    let qp = relative_at(vec2f(q) + 0.5, textureLoad(depth, q, 0));
    let plane = dot(qp - p, n) / (0.02 * range + 0.05);
    var w = mix(1.0 - frac.x, frac.x, f32(o.x)) * mix(1.0 - frac.y, frac.y, f32(o.y));
    w = (w + 0.01) * exp(-plane * plane) * pow(max(dot(n, qn.xyz), 0.0), 4.0);
    r += textureLoad(probeR, tile, 0) * w; g += textureLoad(probeG, tile, 0) * w; b += textureLoad(probeB, tile, 0) * w;
    total += w;
  }
  let k = 1.0 / max(total, 1e-5);
  r *= k; g *= k; b *= k;
  // Trust fades out over the last fifth of the range, where the volume takes over.
  var trust = smoothstep(0.01, 0.1, total) * (1.0 - smoothstep(0.8 * view.far, view.far, range));
  var samples = trust;
  // The same point in the history.
  let pv = (view.prevView * vec4f(p, 1.0)).xyz;
  let at = ((pv.xy * view.prevLens / max(-pv.z, 1e-3) - view.prevOffset) * vec2f(0.5, -0.5) + 0.5) * view.half;
  if (view.history > 0.5 && pv.z < -0.06 && all(at >= vec2f(0.0)) && all(at < view.half)) {
    let old = held(before, at, pv, (view.prevView * vec4f(n, 0.0)).xyz, vec2i(view.half), i32(rows), vec4f(view.prevLens, view.prevOffset));
    if (old.trust > 0.0) {
      // A young history takes the mean of what it has seen; an old one
      // moves by blend. Probes that say nothing of this pixel leave it be.
      let count = old.samples * old.trust;
      let share = trust * max(view.blend, 1.0 / (count + 1.0));
      r = mix(old.r, r, share); g = mix(old.g, g, share); b = mix(old.b, b, share);
      samples = min(count + trust, 1.0 / view.blend);
      trust = max(trust, old.trust - 0.02);
    }
  }
  textureStore(after, id.xy, r); textureStore(after, id.xy + below, g); textureStore(after, id.xy + below * 2u, b);
  textureStore(after, id.xy + below * 3u, vec4f(range, trust, samples, 0.0));
}`
