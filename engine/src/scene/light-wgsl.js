import {skyUniform} from './sky-uniform.js'
import {clipStruct,traceLib} from './field-wgsl.js'

export const PROBE_STEP=4   // field voxels between irradiance probes
// Screen passes carry two tokens the host replaces when it compiles them
// (gpu-light.js): @TILE@, pixels between screen probes, and @REACH@,
// metres a gather ray travels.
export const TILE=16        // the default for @TILE@

export const lightStruct=/* wgsl */`
struct Light {
  sun: vec4f,        // direction to the sun, w: cosine-free intensity scale
  sunColor: vec4f,   // radiance scale of the sun on a facing surface
  zenith: vec4f,
  horizon: vec4f,
  ground: vec4f,
  frame: u32,        // counts up; seeds every jitter
  probes: u32,       // irradiance probes per side of a level
  away: u32,         // probes outside the view take their turn this many times less often (0, 1: all alike)
  phases: u32,       // a probe near a surface updates on one of this many turns
  lamps: u32,        // point lights in use
  air: u32,         // 0: only probes near a surface update; n: the rest do too, every n-th turn
  airRays: u32,     // rays of an open-air probe: 16 or 64
  keep: f32,        // share of its old value an updated probe keeps
  shift: array<vec4i, 4>,   // per level: probes the level moved by since the last update; w: updates the level has had
  view: mat4x4f,    // the eye's view-projection, for away
}`

// Everything a traced hit needs, group 0 of every lighting pass. The field's
// `text` (gpu-fields.js) writes it for the form the field has.
export const world=/* wgsl */`
${clipStruct}
${lightStruct}
@group(0) @binding(0) var<uniform> clip: Clip;
@group(0) @binding(1) var field: texture_3d<f32>;
@group(0) @binding(2) var bilinear: sampler;
@group(0) @binding(3) var<uniform> light: Light;
@group(0) @binding(4) var<storage, read> materials: array<vec4f>;
@group(0) @binding(5) var sunvis: texture_3d<f32>;
@group(0) @binding(6) var irrR: texture_3d<f32>;
@group(0) @binding(7) var irrG: texture_3d<f32>;
@group(0) @binding(8) var irrB: texture_3d<f32>;
// Point lights (spells, lamps): position and reach, then colour.
@group(0) @binding(9) var<storage, read> lamps: array<vec4f>;
// What each probe sees of the cell on each of its eight sides
// (probe_free below): eight texels a probe, side by side in fours along x
// and in two stacks along z.
@group(0) @binding(10) var probeFree: texture_3d<f32>;
// Where the field is empty (field-wgsl.js).
@group(0) @binding(14) var<storage, read> openBlocks: array<u32>;
${traceLib}
${skyUniform}
const PI = 3.14159265;
fn sky(d: vec3f) -> vec3f {
  let up = mix(light.horizon.rgb, light.zenith.rgb, clamp(d.y * 1.4 + 0.1, 0.0, 1.0));
  let fill = mix(light.ground.rgb, up, smoothstep(-0.15, 0.0, d.y));
  if (environment_on()) { return fill + environment_ray(d); }
  return fill;
}
fn hash(x: u32) -> u32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return (h >> 22u) ^ h;
}
fn rand(seed: ptr<function, u32>) -> f32 {
  *seed = hash(*seed);
  return f32(*seed >> 8u) / 16777216.0;
}
// Unit square to unit sphere, equal area per cell (octahedral).
fn octa(u: vec2f) -> vec3f {
  let f = u * 2.0 - 1.0;
  var n = vec3f(f.x, 1.0 - abs(f.x) - abs(f.y), f.y);
  let t = max(-n.y, 0.0);
  n = vec3f(n.x - sign(n.x) * t, n.y, n.z - sign(n.z) * t);
  return normalize(n);
}
// Soft visibility towards the sun from the field alone.
fn sun_shadow(origin: vec3f, t0: f32, sharp: f32) -> f32 {
  var t = t0;
  var res = 1.0;
  for (var i = 0u; i < 64u && t < 300.0; i++) {
    let p = origin + light.sun.xyz * t;
    let l = field_level(p);
    if (l >= clip.levels) { break; }
    let voxel = clip.origin[l].w;
    let d = field_ahead(p, l);
    if (d < voxel * 0.1) { return 0.0; }
    res = min(res, sharp * d / t);
    t += max(d, voxel * 0.3);
  }
  return clamp(res, 0.0, 1.0);
}
// Coordinates of p in a texture laid out like the field (cells per side n).
fn level_uvw(p: vec3f, l: u32, cells: f32, cell: f32) -> vec3f {
  let s = clamp((p - clip.origin[l].xyz) / cell, vec3f(0.5), vec3f(cells - 0.5));
  return vec3f(s.xy / cells, (s.z + f32(l) * cells) / (cells * f32(clip.levels)));
}
// Whether the probe at texel q sees a point v cells from it.
// k names the side of the probe the point is on: bit a set, towards -a.
// Along each axis the point must be nearer than what the probe's ray met
// there. A ray along a diagonal that met something nearer than that (the
// corner of a building seen from outside it) shuts off everything beyond
// that point on all of the diagonal's axes. A quarter of a cell of give.
fn probe_open(q: vec3i, k: i32, v: vec3f) -> f32 {
  let n = i32(light.probes);
  let t = textureLoad(probeFree, q + vec3i((k & 3) * n, 0, (k >> 2) * n * i32(clip.levels)), 0);
  let u = vec3u(t.xyz + 0.5);
  let axis = vec3f(u & vec3u(63u)) / 32.0;
  let pair = vec3f(u >> vec3u(6u)) / 16.0;
  let a = abs(v);
  let m = clamp((axis - a) * 4.0 + 0.5, vec3f(0.0), vec3f(1.0));
  let xy = clamp((min(a.x, a.y) - pair.x) * 4.0 - 0.5, 0.0, 1.0);
  let yz = clamp((min(a.y, a.z) - pair.y) * 4.0 - 0.5, 0.0, 1.0);
  let zx = clamp((min(a.z, a.x) - pair.z) * 4.0 - 0.5, 0.0, 1.0);
  let all3 = clamp((min(a.x, min(a.y, a.z)) - t.a) * 4.0 - 0.5, 0.0, 1.0);
  return m.x * m.y * m.z * (1.0 - xy) * (1.0 - yz) * (1.0 - zx) * (1.0 - all3);
}
// The same read as irradiance() below with the eight probes taken one by
// one, each weighed by what light.ground.w asks for.
// 1 (gpu-51, facing): a probe behind the surface's plane has no say and
// one less than half a cell in front of it a partial one.
// 2 (gpu-58, seen): a probe has a say only if it sees the sample
// (probe_open), so what is on the far side of a wall thinner than a probe
// cell does not arrive on this side, round corners included.
// Where no probe is left the plain trilinear read stands.
fn irradiance_weighed(p: vec3f, n: vec3f, l: u32, cell: f32, mode: u32, shift: vec3i) -> vec3f {
  let cells = i32(light.probes);
  let g = clamp((p + n * cell * 0.5 - clip.origin[l].xyz) / cell, vec3f(0.5), vec3f(f32(cells) - 0.5)) - 0.5;
  let c = vec3i(floor(g));
  let f = g - floor(g);
  let basis = vec4f(0.886227, 1.023327 * n.y, 1.023327 * n.z, 1.023327 * n.x);
  var sum = vec3f(0.0);
  var total = 0.0;
  var plain = vec3f(0.0);
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1) & 1, k >> 2);
    let w3 = mix(1.0 - f, f, vec3f(o));
    let even = w3.x * w3.y * w3.z;
    let q = clamp(c + o, vec3i(0), vec3i(cells - 1)) + vec3i(0, 0, i32(l) * cells);
    var w = even;
    if ((mode & 1u) != 0u) { w *= clamp(dot(vec3f(o) - f + 0.5 * n, n) * 2.0, 0.0, 1.0); }
    if ((mode & 2u) != 0u) { w *= probe_open(q, k, f - vec3f(o)); }
    if (even <= 0.0) { continue; }
    // Visibility already follows the field. Only the light can be one move behind.
    let src = clamp(c + o + shift, vec3i(0), vec3i(cells - 1)) + vec3i(0, 0, i32(l) * cells);
    let held = vec3f(dot(textureLoad(irrR, src, 0), basis), dot(textureLoad(irrG, src, 0), basis), dot(textureLoad(irrB, src, 0), basis));
    plain += even * held;
    sum += w * held;
    total += w;
  }
  return max(select(plain, sum / max(total, 1e-5), total > 0.0005), vec3f(0.0));
}
// Each volume dispatch publishes one level, finest first. During a
// bounce this level and any coarser level still have their old origins.
// Other passes see the finished volume.
var<private> previousFrom: u32 = 0xffffffffu;
// Irradiance arriving at p on a surface facing n, from the volume.
// SH L1 per channel: x the constant term, yzw the linear ones (y, z, x).
fn irradiance(p: vec3f, n: vec3f) -> vec3f {
  var l = clip.levels;
  for (var k = 0u; k < clip.levels; k++) {
    let s = (p - clip.origin[k].xyz) / clip.origin[k].w;
    if (all(s >= vec3f(6.0)) && all(s <= vec3f(f32(clip.size) - 6.0))) { l = k; break; }
  }
  if (l >= clip.levels) {
    if (environment_on()) { return max((skyLight.clear * vec4f(n, 1.0)).xyz, vec3f(0.0)); }
    return sky(n) * PI;
  }
  let cell = clip.origin[l].w * ${PROBE_STEP}.0;
  let shift = select(vec3i(0), light.shift[l].xyz, l >= previousFrom);
  if (light.ground.w > 0.0) { return irradiance_weighed(p, n, l, cell, u32(light.ground.w), shift); }
  let uvw = level_uvw(p + n * cell * 0.5 + vec3f(shift) * cell, l, f32(light.probes), cell);
  let basis = vec4f(0.886227, 1.023327 * n.y, 1.023327 * n.z, 1.023327 * n.x);
  return max(vec3f(dot(textureSampleLevel(irrR, bilinear, uvw, 0.0), basis), dot(textureSampleLevel(irrG, bilinear, uvw, 0.0), basis),
    dot(textureSampleLevel(irrB, bilinear, uvw, 0.0), basis)), vec3f(0.0));
}
// Unshadowed irradiance from the point lights on a surface at p facing n,
// for traced hits. The lamp is treated as a metre across here: a ray that
// lands beside a point light would otherwise return a spike that 64 rays
// cannot average out.
fn lamp_light(p: vec3f, n: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0u; i < light.lamps; i++) {
    let to = lamps[i * 2u].xyz - p;
    let d2 = dot(to, to);
    let reach = lamps[i * 2u].w;
    if (d2 >= reach * reach) { continue; }
    let fade = 1.0 - d2 * d2 / (reach * reach * reach * reach);
    sum += lamps[i * 2u + 1u].rgb * max(dot(n, to) * inverseSqrt(d2), 0.0) * fade * fade / (d2 + 1.0);
  }
  return sum;
}
// Radiance leaving the field's surface at p back along the ray.
fn shade_hit(p: vec3f, l: u32) -> vec3f {
  let n = field_normal(p, l);
  let voxel = clip.origin[l].w;
  // A voxel that carries no slot (255) takes the first material.
  var slot = field_slot(p, l);
  if (slot * 2u + 1u >= arrayLength(&materials)) { slot = 0u; }
  let albedo = materials[slot * 2u].rgb;
  let emissive = materials[slot * 2u + 1u].rgb;
  let q = p + n * voxel;
  let vis = textureSampleLevel(sunvis, bilinear, level_uvw(q, l, f32(clip.size), voxel), 0.0).r;
  let direct = light.sunColor.rgb * cloud_shadow(p) * vis * max(dot(n, light.sun.xyz), 0.0) + lamp_light(q, n);
  return albedo * (direct + irradiance(q, n)) / PI + emissive;
}
// One ray of a gather: the field, then the sky.
fn gather(origin: vec3f, dir: vec3f, t0: f32, reach: f32) -> vec3f {
  let h = field_trace(origin, dir, t0, reach, 0.02);
  if (h.hit) { return shade_hit(origin + dir * h.t, h.level); }
  return sky(dir);
}`

// Sun visibility for the voxels near a surface, one level per dispatch.
export const sunShader=/* wgsl */`
${world}
@group(1) @binding(0) var out_vis: texture_storage_3d<r8unorm, write>;
@group(1) @binding(1) var<uniform> slab: vec4u;
@compute @workgroup_size(4, 4, 4) fn sun_visibility(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= vec3u(clip.size))) { return; }
  let l = slab.x;
  let o = clip.origin[l];
  let p = o.xyz + (vec3f(id) + 0.5) * o.w;
  var vis = 1.0;
  let d = field_distance(p, l);
  if (d < o.w * 3.0 && d > -o.w) { vis = sun_shadow(p, o.w * 1.5, 8.0); }
  textureStore(out_vis, id + vec3u(0u, 0u, l * clip.size), vec4f(vis, 0.0, 0.0, 0.0));
}`

// Where a probe in or against a wall traces from: out along the field's
// gradient to 0.4 of a cell off the surface. One step is what the volume
// has always done; in a corner it can leave the probe against the other
// wall, so with light.ground.w 2 (seen) the update and the boxes both take
// three and stand at the same place.
const place=/* wgsl */`
fn probe_place(grid: vec3f, l: u32, spacing: f32, steps: i32) -> vec3f {
  var p = grid;
  for (var i = 0; i < steps; i++) {
    let d = field_distance(p, l);
    if (d < spacing * 0.4) { p += field_normal(p, l) * (spacing * 0.4 - d); }
  }
  return p;
}`

// What each probe of a level sees round it: 26 short rays from
// where the probe traces from, along the axes and the diagonals of two
// and of three axes. Kept for each of the eight sides of the probe, as
// distances along the axes from its place in the grid, in cells: how far
// each of the side's three axis rays went, and how far along the axes the
// first thing on each diagonal lies. A probe moved out of a wall sees
// nothing on the side it was moved away from; a buried one nothing at all.
export const FREE_REACH=2   // cells a probe looks along an axis; more reads as open
export const freeShader=/* wgsl */`
${world}
${place}
@group(1) @binding(0) var outFree: texture_storage_3d<rgba16float, write>;
@group(1) @binding(1) var<uniform> slab: vec4u;
// Two distances in one half float: 0 to 63 thirty-seconds of a cell, and
// 0 to 31 sixteenths above them. Both round down: shut sooner, not later.
fn pack_free(axis: f32, pair: f32) -> f32 {
  return floor(clamp(axis * 32.0, 0.0, 63.0)) + 64.0 * floor(clamp(pair * 16.0, 0.0, 31.0));
}
@compute @workgroup_size(4, 4, 4) fn probe_free(@builtin(global_invocation_id) id: vec3u) {
  let n = light.probes;
  if (any(id >= vec3u(n))) { return; }
  let l = slab.x;
  let o = clip.origin[l];
  let spacing = o.w * ${PROBE_STEP}.0;
  let grid = o.xyz + (vec3f(id) + 0.5) * spacing;
  let buried = field_distance(grid, l) < -0.25 * spacing;
  let p = probe_place(grid, l, spacing, 3);
  let m = (p - grid) / spacing;
  let far = spacing * ${FREE_REACH}.0;
  let sign = array<f32, 2>(1.0, -1.0);
  var axis: array<f32, 6>;
  var pair: array<f32, 12>;
  var diag: array<f32, 8>;
  for (var a = 0; a < 3; a++) {
    let b = (a + 1) % 3;
    for (var s = 0; s < 2; s++) {
      var e = vec3f(0.0);
      e[a] = sign[s];
      let h = field_trace(p, e, 0.0, far, 0.0);
      axis[a * 2 + s] = select(8.0, max(sign[s] * m[a] + h.t / spacing, 0.0), h.hit);
      for (var r = 0; r < 2; r++) {
        var d = e;
        d[b] = sign[r];
        let g = field_trace(p, d * 0.70710678, 0.0, far * 1.5, 0.0);
        pair[a * 4 + s + r * 2] = select(8.0, max(min(sign[s] * m[a], sign[r] * m[b]) + g.t * 0.70710678 / spacing, 0.0), g.hit);
      }
    }
  }
  for (var k = 0; k < 8; k++) {
    let d = vec3f(sign[k & 1], sign[(k >> 1) & 1], sign[k >> 2]);
    let g = field_trace(p, d * 0.57735027, 0.0, far * 1.5, 0.0);
    let w = d * m;
    diag[k] = select(8.0, max(min(w.x, min(w.y, w.z)) + g.t * 0.57735027 / spacing, 0.0), g.hit);
  }
  for (var k = 0; k < 8; k++) {
    let x = k & 1;
    let y = (k >> 1) & 1;
    let z = k >> 2;
    var out = vec4f(pack_free(axis[x], pair[x + y * 2]), pack_free(axis[2 + y], pair[4 + y + z * 2]), pack_free(axis[4 + z], pair[8 + z + x * 2]), diag[k]);
    if (buried) { out = vec4f(0.0); }
    textureStore(outFree, id + vec3u(u32(k & 3) * n, 0u, (l + u32(k >> 2) * clip.levels) * n), out);
  }
}`

// Irradiance volume: one workgroup per probe, 64 rays, a share of the
// probes each frame, blended into the previous state.
export const volumeShader=/* wgsl */`
${world}
${place}
@group(1) @binding(0) var outR: texture_storage_3d<rgba16float, write>;
@group(1) @binding(1) var outG: texture_storage_3d<rgba16float, write>;
@group(1) @binding(2) var outB: texture_storage_3d<rgba16float, write>;
var<workgroup> rays: array<vec4f, 64>;
var<workgroup> dirs: array<vec3f, 64>;
// One level per dispatch. A nonzero y skips overlapping probes' rays.
@group(1) @binding(3) var<uniform> slab: vec4u;
@compute @workgroup_size(64) fn update_probe(@builtin(workgroup_id) cell: vec3u, @builtin(local_invocation_index) ray: u32) {
  let n = light.probes;
  let l = slab.x;
  let at = vec3i(cell) + vec3i(0, 0, i32(l * n));
  // A level that moved (the clipmap follows the camera) reads each probe's
  // state from where it was. Even on a carry pass, trace incoming
  // probes that have no history at this world position.
  let moved = light.shift[l].xyz;
  let origin = vec3i(cell) + moved;
  let kept = all(origin >= vec3i(0)) && all(origin < vec3i(i32(n)));
  let was = clamp(origin, vec3i(0), vec3i(i32(n) - 1)) + vec3i(0, 0, i32(l * n));
  if (slab.y == 1u && kept) {
    if (ray == 0u) {
      textureStore(outR, at, textureLoad(irrR, was, 0)); textureStore(outG, at, textureLoad(irrG, was, 0)); textureStore(outB, at, textureLoad(irrB, was, 0));
    }
    return;
  }
  let o = clip.origin[l];
  let spacing = o.w * ${PROBE_STEP}.0;
  var p = o.xyz + (vec3f(cell) + 0.5) * spacing;
  let d = field_distance(p, l);
  let index = ((l * n + cell.z) * n + cell.y) * n + cell.x;
  // A probe well inside a solid sees nothing. Left black it would darken
  // every surface it is interpolated onto, so it takes the mean of its
  // lit neighbours instead (which lets some light through thin walls).
  let buried = d < -0.25 * spacing;
  // Everything a surface sample can interpolate from must be kept up:
  // half a cell off the surface plus a cell's diagonal is under three cells.
  // A probe that has just come into this level traces now.
  let near = d < spacing * 3.0;
  // A probe the eye cannot see (four cells of margin) waits away times
  // longer for its turn: it still feeds the bounce and is there when the
  // eye turns, a little staler.
  let c = light.view * vec4f(p, 1.0);
  let m = spacing * 4.0;
  let seen = light.away <= 1u || (c.w > -m && abs(c.x) < c.w + m && abs(c.y) < c.w + m);
  let wait = light.phases * select(light.away, 1u, seen);
  let count = u32(light.shift[l].w);
  let turn = (near && hash(index) % wait == count % wait) ||
    (light.air > 0u && hash(index) % (wait * light.air) == count % (wait * light.air));
  let awake = !buried && (turn || (!kept && (near || light.air > 0u)));
  // Open air sees the same sky and far walls from one probe to the next:
  // a quarter of the rays, and the neighbours and history average the rest.
  let side = select(8u, 4u, !near && light.airRays == 16u);
  if (awake && ray < side * side) {
    // A probe in or against a wall moves out along the field's gradient.
    p = probe_place(p, l, spacing, select(1, 3, (u32(light.ground.w) & 2u) != 0u));
    var seed = index * 64u + ray + light.frame * 9781u;
    let dir = octa((vec2f(f32(ray % side), f32(ray / side)) + vec2f(rand(&seed), rand(&seed))) / f32(side));
    previousFrom = l;
    rays[ray] = vec4f(gather(p, dir, o.w * 0.5, o.w * 120.0), 1.0);
    dirs[ray] = dir;
  }
  workgroupBarrier();
  if (ray != 0u) { return; }
  let oldR = textureLoad(irrR, was, 0);
  let oldG = textureLoad(irrG, was, 0);
  let oldB = textureLoad(irrB, was, 0);
  if (buried) {
    var sr = vec4f(0.0);
    var sg = vec4f(0.0);
    var sb = vec4f(0.0);
    var count = 0.0;
    for (var k = 0u; k < 6u; k++) {
      var o = vec3i(0);
      o[k / 2u] = i32(k & 1u) * 2 - 1;
      let q = clamp(origin + o, vec3i(0), vec3i(i32(n) - 1)) + vec3i(0, 0, i32(l * n));
      let nr = textureLoad(irrR, q, 0);
      if (nr.x <= 0.0) { continue; }
      sr += nr; sg += textureLoad(irrG, q, 0); sb += textureLoad(irrB, q, 0);
      count += 1.0;
    }
    if (count > 0.0) {
      textureStore(outR, at, sr / count); textureStore(outG, at, sg / count); textureStore(outB, at, sb / count);
      return;
    }
  }
  if (!awake) {
    textureStore(outR, at, oldR); textureStore(outG, at, oldG); textureStore(outB, at, oldB);
    return;
  }
  var r = vec4f(0.0);
  var g = vec4f(0.0);
  var b = vec4f(0.0);
  for (var i = 0u; i < side * side; i++) {
    let w = dirs[i];
    let basis = vec4f(0.282095, 0.488603 * w.y, 0.488603 * w.z, 0.488603 * w.x) * (4.0 * PI / f32(side * side));
    r += basis * rays[i].r; g += basis * rays[i].g; b += basis * rays[i].b;
  }
  // The first update of a probe takes the new value whole.
  let keep = select(light.keep, 0.0, !kept || (oldR.x == 0.0 && oldG.x == 0.0 && oldB.x == 0.0));
  textureStore(outR, at, mix(r, oldR, keep)); textureStore(outG, at, mix(g, oldG, keep)); textureStore(outB, at, mix(b, oldB, keep));
}`

// What the screen passes read of the frame. Matches Frame in dag-wgsl.js
// only in spirit: this one is the lighting's own.
const screen=/* wgsl */`
struct View {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  eye: vec3f,
  mode: u32,
  size: vec2f,
  jitter: vec2f,     // this frame's probe position inside its tile, in pixels
  blend: f32,        // share of the new gather in the history
  mirror: f32,       // 1: smooth surfaces trace a mirror ray
  pad1: f32,
  pad2: f32,
}
@group(1) @binding(0) var<uniform> view: View;
@group(1) @binding(1) var depth: texture_depth_2d;
@group(1) @binding(2) var normals: texture_2d<f32>;
fn world_at(pixel: vec2f, z: f32) -> vec3f {
  let ndc = vec2f(pixel.x / view.size.x * 2.0 - 1.0, 1.0 - pixel.y / view.size.y * 2.0);
  let w = view.invViewProj * vec4f(ndc, z, 1.0);
  return w.xyz / w.w;
}
fn probe_pixel(tile: vec2u) -> vec2u {
  return min(tile * @TILE@u + vec2u(view.jitter), vec2u(view.size) - 1u);
}`

// Screen probes: one workgroup per tile, 8 by 8 rays over the surface's
// hemisphere, reduced to SH L1 per channel.
export const probeShader=/* wgsl */`
${world}
${screen}
@group(1) @binding(3) var outR: texture_storage_2d<rgba16float, write>;
@group(1) @binding(4) var outG: texture_storage_2d<rgba16float, write>;
@group(1) @binding(5) var outB: texture_storage_2d<rgba16float, write>;
var<workgroup> rays: array<vec4f, 64>;
var<workgroup> dirs: array<vec3f, 64>;
@compute @workgroup_size(64) fn trace_probe(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_index) ray: u32) {
  let pixel = probe_pixel(tile.xy);
  let z = textureLoad(depth, pixel, 0);
  let live = z < 1.0;
  if (live) {
    let p = world_at(vec2f(pixel) + 0.5, z);
    let n = textureLoad(normals, pixel, 0).xyz;
    var seed = (tile.y * 4099u + tile.x) * 64u + ray + light.frame * 9781u;
    // Uniform over the hemisphere of the surface, stratified 8 by 8. Light
    // from below the surface's horizon is not light on it: with rays over
    // the whole sphere a bright floor beside the probe turned the linear
    // SH term against the normal and left a black hole under a lamp.
    let u = (vec2f(f32(ray % 8u), f32(ray / 8u)) + vec2f(rand(&seed), rand(&seed))) / 8.0;
    let side = normalize(cross(n, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.9)));
    let ring = sqrt(max(1.0 - u.x * u.x, 0.0));
    let dir = (side * cos(2.0 * PI * u.y) + cross(n, side) * sin(2.0 * PI * u.y)) * ring + n * u.x;
    let l = min(field_level(p), clip.levels - 1u);
    let voxel = clip.origin[l].w;
    // Start outside the field's fat surface; the screen trace that would
    // cover the gap is not built yet.
    rays[ray] = vec4f(gather(p + n * voxel * 1.2, dir, voxel * 0.6, @REACH@), 1.0);
    dirs[ray] = dir;
  }
  workgroupBarrier();
  if (ray != 0u) { return; }
  var r = vec4f(0.0);
  var g = vec4f(0.0);
  var b = vec4f(0.0);
  if (live) {
    for (var i = 0u; i < 64u; i++) {
      let w = dirs[i];
      let basis = vec4f(0.282095, 0.488603 * w.y, 0.488603 * w.z, 0.488603 * w.x) * (2.0 * PI / 64.0);
      r += basis * rays[i].r; g += basis * rays[i].g; b += basis * rays[i].b;
    }
  }
  textureStore(outR, tile.xy, r); textureStore(outG, tile.xy, g); textureStore(outB, tile.xy, b);
}`

export const FOG_BYTES=144
const fogLib=/* wgsl */`
struct Fog {
  prevViewProj: mat4x4f,
  prevEye: vec3f,
  near: f32,         // distance of the first slice
  dims: vec3u,
  frame: u32,
  density: f32,      // extinction per metre at and below base; 0: no fog
  falloff: f32,      // per metre of height above base
  base: f32,
  reach: f32,        // distance of the last slice
  albedo: vec3f,
  g: f32,            // Henyey-Greenstein anisotropy towards the sun
  keep: f32,         // share of the reprojected history a froxel keeps
  pad0: f32,
  pad1: f32,
  pad2: f32,
}
fn slice_distance(fog: Fog, z: f32) -> f32 { return fog.near * pow(fog.reach / fog.near, z / f32(fog.dims.z)); }
fn slice_index(fog: Fog, d: f32) -> f32 { return log(max(d, fog.near) / fog.near) / log(fog.reach / fog.near) * f32(fog.dims.z); }`

export const fogShader=/* wgsl */`
${world}
${screen}
${fogLib}
@group(1) @binding(3) var<uniform> fog: Fog;
@group(1) @binding(4) var before: texture_3d<f32>;
@group(1) @binding(5) var scattered: texture_storage_3d<rgba16float, write>;
// Mean radiance arriving at a point in the air: the volume's constant
// term, or the sky's beyond the volume.
fn mean_radiance(p: vec3f, l: u32) -> vec3f {
  if (l >= clip.levels && environment_on()) { return skyLight.clear[3].rgb / PI; }
  let open = (sky(vec3f(0.0, 1.0, 0.0)) + sky(vec3f(0.0, -1.0, 0.0)) + 4.0 * sky(vec3f(1.0, 0.0, 0.0))) / 6.0;
  if (l >= clip.levels) { return open; }
  let cell = clip.origin[l].w * ${PROBE_STEP}.0;
  let uvw = level_uvw(p, l, f32(light.probes), cell);
  return max(vec3f(textureSampleLevel(irrR, bilinear, uvw, 0.0).x, textureSampleLevel(irrG, bilinear, uvw, 0.0).x, textureSampleLevel(irrB, bilinear, uvw, 0.0).x), vec3f(0.0)) * 0.282095;
}
@compute @workgroup_size(4, 4, 4) fn fog_scatter(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= fog.dims)) { return; }
  // One offset along the ray for the whole grid each frame (Hillaire
  // 2015): the history then averages a slice's depth without the grain
  // that an offset per froxel leaves in the picture.
  let jitter = fract(f32(fog.frame % 1024u) * 0.61803399);
  let pixel = (vec2f(id.xy) + 0.5) / vec2f(fog.dims.xy) * view.size;
  let ray = normalize(world_at(pixel, 1.0) - view.eye);
  let p = view.eye + ray * slice_distance(fog, f32(id.z) + jitter);
  let sigma = fog.density * exp(-max(p.y - fog.base, 0.0) * fog.falloff);
  let l = field_level(p);
  var vis = 1.0;
  if (l < clip.levels) { vis = sun_shadow(p, clip.origin[l].w * 1.5, 8.0); }
  let g = fog.g;
  let phase = (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * dot(ray, light.sun.xyz), 1e-4), 1.5));
  var radiance = light.sunColor.rgb * cloud_shadow(p) * vis * phase + mean_radiance(p, l);
  for (var i = 0u; i < light.lamps; i++) {
    let to = lamps[i * 2u].xyz - p;
    let d2 = dot(to, to);
    let reach = lamps[i * 2u].w;
    if (d2 >= reach * reach) { continue; }
    let fade = 1.0 - d2 * d2 / (reach * reach * reach * reach);
    radiance += lamps[i * 2u + 1u].rgb * fade * fade / (d2 + 1.0) / (4.0 * PI);
  }
  var now = vec4f(fog.albedo * sigma * radiance, sigma);
  // Where this froxel's centre was in the last frame's grid.
  let centre = view.eye + ray * slice_distance(fog, f32(id.z) + 0.5);
  let was = fog.prevViewProj * vec4f(centre, 1.0);
  let uvw = vec3f(was.x / was.w * 0.5 + 0.5, 0.5 - was.y / was.w * 0.5, slice_index(fog, distance(centre, fog.prevEye)) / f32(fog.dims.z));
  if (fog.keep > 0.0 && was.w > 0.0 && all(uvw >= vec3f(0.0)) && all(uvw <= vec3f(1.0))) {
    now = mix(now, textureSampleLevel(before, bilinear, uvw, 0.0), fog.keep);
  }
  textureStore(scattered, id, now);
}`

// Front to back along each column: light scattered towards the eye so
// far, and what is left of the light from behind (Hillaire 2015: a slice
// is integrated analytically, so thick fog neither gains nor loses energy).
export const fogSumShader=/* wgsl */`
${fogLib}
@group(0) @binding(0) var<uniform> fog: Fog;
@group(0) @binding(1) var scattered: texture_3d<f32>;
@group(0) @binding(2) var summed: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn fog_sum(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fog.dims.xy)) { return; }
  var sum = vec3f(0.0);
  var through = 1.0;
  for (var z = 0u; z < fog.dims.z; z++) {
    let s = textureLoad(scattered, vec3u(id.xy, z), 0);
    let kept = exp(-s.a * (slice_distance(fog, f32(z) + 1.0) - slice_distance(fog, f32(z))));
    sum += through * s.rgb * (1.0 - kept) / max(s.a, 1e-6);
    through *= kept;
    textureStore(summed, vec3u(id.xy, z), vec4f(sum, through));
  }
}`

// G-buffer from the visibility buffer is written by the lab's resolve;
// this pass lights it: direct sun with a field shadow, the gather from
// the four nearest screen probes, history, tone mapping.
export const compositeShader=/* wgsl */`
${world}
${screen}
${fogLib}
@group(1) @binding(3) var albedoTex: texture_2d<f32>;
@group(1) @binding(4) var probeR: texture_2d<f32>;
@group(1) @binding(5) var probeG: texture_2d<f32>;
@group(1) @binding(6) var probeB: texture_2d<f32>;
@group(1) @binding(7) var history: texture_2d<f32>;
@group(1) @binding(8) var<uniform> fog: Fog;
@group(1) @binding(9) var fogSum: texture_3d<f32>;
// Light scattered in over range metres of this pixel's ray, and the
// share of what lies behind that comes through. Texel z holds the sum to
// the far side of slice z.
fn fog_over(at: vec2f, range: f32) -> vec4f {
  if (fog.density <= 0.0) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let s = slice_index(fog, min(range, fog.reach));
  let v = textureSampleLevel(fogSum, bilinear, vec3f(at / view.size, (max(s, 1.0) - 0.5) / f32(fog.dims.z)), 0.0);
  return mix(vec4f(0.0, 0.0, 0.0, 1.0), v, min(s, 1.0));
}
struct Out { @location(0) colour: vec4f, @location(1) gather: vec4f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
fn tone(c: vec3f) -> vec3f { return pow(c / (c + 0.6) * 1.35, vec3f(1.0 / 2.2)); }
@fragment fn fragment(@builtin(position) at: vec4f) -> Out {
  let pixel = vec2u(at.xy);
  let z = textureLoad(depth, pixel, 0);
  if (z >= 1.0) {
    let far = world_at(at.xy, 1.0);
    let haze = fog_over(at.xy, fog.reach);
    return Out(vec4f(tone(sky(normalize(far - view.eye)) * haze.a + haze.rgb), 1.0), vec4f(0.0));
  }
  let p = world_at(at.xy, z);
  let n = textureLoad(normals, pixel, 0).xyz;
  let surface = textureLoad(albedoTex, pixel, 0);
  // Four probes around the pixel, weighted by distance in the image, by
  // how far the probe lies off this pixel's plane, and by facing.
  let grid = vec2u(textureDimensions(probeR));
  let f = (at.xy - view.jitter - 0.5) / @TILE@.0;
  let base = vec2i(floor(f));
  let frac = f - floor(f);
  var r = vec4f(0.0);
  var g = vec4f(0.0);
  var b = vec4f(0.0);
  var total = 0.0;
  let range = distance(p, view.eye);
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1);
    let tile = vec2u(clamp(base + o, vec2i(0), vec2i(grid) - 1));
    let q = probe_pixel(tile);
    let qz = textureLoad(depth, q, 0);
    if (qz >= 1.0) { continue; }
    let qp = world_at(vec2f(q) + 0.5, qz);
    let qn = textureLoad(normals, q, 0).xyz;
    let plane = abs(dot(qp - p, n)) / (0.02 * range + 0.05);
    var w = mix(1.0 - frac.x, frac.x, f32(o.x)) * mix(1.0 - frac.y, frac.y, f32(o.y));
    w = (w + 0.01) * exp(-plane * plane) * pow(max(dot(n, qn), 0.0), 4.0) + 1e-5;
    r += textureLoad(probeR, tile, 0) * w; g += textureLoad(probeG, tile, 0) * w; b += textureLoad(probeB, tile, 0) * w;
    total += w;
  }
  let basis = vec4f(0.886227, 1.023327 * n.y, 1.023327 * n.z, 1.023327 * n.x) / max(total, 1e-5);
  var bounce = max(vec3f(dot(r, basis), dot(g, basis), dot(b, basis)), vec3f(0.0));
  let old = textureLoad(history, pixel, 0);
  bounce = mix(old.rgb, bounce, select(view.blend, 1.0, old.a == 0.0));
  let l = min(field_level(p), clip.levels - 1u);
  let voxel = clip.origin[l].w;
  let facing = max(dot(n, light.sun.xyz), 0.0);
  var direct = vec3f(0.0);
  if (facing > 0.0) { direct = light.sunColor.rgb * cloud_shadow(p) * facing * sun_shadow(p + n * voxel * 1.2, voxel * 0.6, 12.0); }
  // Point lights, each with one field trace towards it.
  for (var i = 0u; i < light.lamps; i++) {
    let to = lamps[i * 2u].xyz - p;
    let far = length(to);
    let reach = lamps[i * 2u].w;
    let toward = dot(n, to) / far;
    if (far >= reach || toward <= 0.0) { continue; }
    if (field_trace(p + n * voxel * 1.2, to / far, voxel * 0.6, far - voxel, 0.0).hit) { continue; }
    let fade = 1.0 - pow(far / reach, 4.0);
    direct += lamps[i * 2u + 1u].rgb * toward * fade * fade / (far * far + 0.05);
  }
  let slot = u32(surface.a * 255.0 + 0.5);
  let extra = materials[slot * 2u + 1u];
  var lit = surface.rgb * (direct + bounce) / PI + extra.rgb;
  // Reflections. Smooth surfaces trace one mirror ray through the same
  // gather; rough ones take the screen probes' light from that direction.
  let rough = textureLoad(normals, pixel, 0).a;
  let toEye = normalize(view.eye - p);
  let mirror = reflect(-toEye, n);
  let f0 = mix(vec3f(0.04), surface.rgb, extra.a);
  let fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(n, toEye), 0.0), 5.0);
  var seen = vec3f(0.0);
  let traced = view.mirror > 0.5;
  if (rough < 0.5 && traced) {
    seen = gather(p + n * voxel * 1.2, mirror, voxel * 0.6, @REACH@ * 1.5);
  }
  if (rough > 0.3 || !traced) {
    let lobe = vec4f(0.282095, 0.488603 * mirror.y, 0.488603 * mirror.z, 0.488603 * mirror.x) / max(total, 1e-5);
    let soft = max(vec3f(dot(r, lobe), dot(g, lobe), dot(b, lobe)), vec3f(0.0));
    seen = mix(seen, soft, select(1.0, smoothstep(0.3, 0.5, rough), traced));
  }
  lit = lit * (1.0 - fresnel * (1.0 - rough)) + seen * fresnel * (1.0 - rough * 0.7);
  if (view.mode == 25u) { lit = seen; }
  if (view.mode == 21u) { lit = surface.rgb * direct / PI + surface.rgb * sky(n) * 0.0; }
  if (view.mode == 22u) { lit = bounce / PI; }
  if (view.mode == 23u) { lit = irradiance(p + n * voxel, n) / PI; }
  if (view.mode == 24u) { lit = vec3f(textureSampleLevel(sunvis, bilinear, level_uvw(p + n * voxel, l, f32(clip.size), voxel), 0.0).r) * 0.5; }
  let haze = fog_over(at.xy, range);
  lit = lit * haze.a + haze.rgb;
  if (view.mode == 26u) { lit = haze.rgb; }
  return Out(vec4f(tone(lit), 1.0), vec4f(bounce, 1.0));
}`
