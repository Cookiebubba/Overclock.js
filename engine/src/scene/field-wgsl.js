export const DIST_LO=-2,DIST_SPAN=16

export const clipStruct=/* wgsl */`
struct Clip {
  origin: array<vec4f, 4>,   // xyz: world position of the level's min corner, w: voxel size
  size: u32,                 // samples per side
  levels: u32,
  pad0: u32,
  pad1: u32,
}`

// The shaders for a field as this card has it. bytes: a byte a voxel, or both
// numbers side by side in four of them. open: rays go by the open blocks.
export const fieldText=(code,{bytes=true,open=true}={})=>{
  if(!bytes)code=code.replaceAll('const STACKS = 2u;','const STACKS = 1u;').replaceAll('texture_storage_3d<r8unorm, write>','texture_storage_3d<rgba8unorm, write>')
  return open?code:code.replaceAll('const OPEN_BLOCKS = true;','const OPEN_BLOCKS = false;')
}
// Where the slot of a voxel of level l lies.
const slotAt=/* wgsl */`
const STACKS = 2u;
fn slot_at(voxel: vec3u, l: u32) -> u32 {
  let t = textureLoad(field, voxel + vec3u(0u, 0u, (l + (STACKS - 1u) * clip.levels) * clip.size), 0);
  return u32(select(t.g, t.r, STACKS == 2u) * 255.0 + 0.5);
}`

// The part of a level a pass works on: all of it for a build, the slab
// that came in (and a margin) when the level scrolls, what is around a
// change (field-levels.js, partOf). `moved`: how far the level goes, in voxels.
export const regionStruct=/* wgsl */`
struct Region { base: vec3u, level: u32, count: vec3u, pad0: u32, moved: vec3i, pad1: u32 }`

// Build, one level at a time into a scratch buffer of size^3 words
// (distance in 1/4096 voxel | material << 24), then relaxed, then
// published to the texture.
export const splatShader=/* wgsl */`
${clipStruct}
struct Splat {
  r0: vec4f, r1: vec4f, r2: vec4f,   // world to mesh, rows
  origin: vec3f, voxel: f32,          // mesh field: min corner and sample spacing
  atlas: vec3f, scale: f32,           // field's first texel in the atlas; mesh-to-world scale
  dims: vec3f, range: f32,            // field samples per side; its stored range in voxels
  base: vec3u, level: u32,            // first clip voxel of the region; level
  count: vec3u, flags: u32,           // region size
}
@group(0) @binding(0) var<uniform> clip: Clip;
@group(0) @binding(2) var atlas: texture_3d<f32>;
@group(0) @binding(3) var bilinear: sampler;
@group(0) @binding(4) var<storage, read_write> scratch: array<u32>;
const FAR = 14.0;
fn pack(d: f32, slot: u32) -> u32 { return u32(clamp(d + 2.0, 0.0, 16.0) * 4095.0) | (slot << 24u); }
fn splat_cell(splat: Splat, cell: vec3u) {
  let level = clip.origin[splat.level];
  let world = level.xyz + (vec3f(cell) + 0.5) * level.w;
  // A level coarser than the mesh field's band would step over surfaces:
  // take the nearest of several samples inside the voxel, which keeps a
  // thin wall present (and a little fat) at every level. A saturated
  // sample knows nothing; relaxation fills those voxels from neighbours.
  let reach = splat.range * splat.voxel * splat.scale;
  let k = clamp(u32(ceil(level.w / (reach * 0.6))), 1u, 4u);
  var best = FAR;
  var slot = 255u;
  for (var i = 0u; i < k * k * k; i++) {
    let o = (vec3f(vec3u(i % k, (i / k) % k, i / (k * k))) + 0.5) / f32(k) - 0.5;
    let q = vec4f(world + o * level.w, 1.0);
    let local = vec3f(dot(splat.r0, q), dot(splat.r1, q), dot(splat.r2, q));
    let s = (local - splat.origin) / splat.voxel;
    let inside = clamp(s, vec3f(0.5), splat.dims - 0.5);
    let stored = textureSampleLevel(atlas, bilinear, (splat.atlas + inside) / vec3f(textureDimensions(atlas)), 0.0).r * 255.0;
    if (stored >= 254.0) { continue; }
    let d = ((stored - 128.0) / 127.0 * reach + length(s - inside) * splat.voxel * splat.scale) / level.w;
    if (d < best) {
      best = d;
      slot = u32(textureLoad(atlas, vec3u(splat.atlas + inside), 0).g * 255.0 + 0.5);
    }
  }
  let index = (cell.z * clip.size + cell.y) * clip.size + cell.x;
  if (best < f32(scratch[index] & 0xffffffu) / 4095.0 - 2.0) { scratch[index] = pack(best, slot); }
}`

// Shapes that need no cooked field, one dispatch per level over every
// voxel: a height grid (terrain) and oriented boxes or upright cylinders
// (a kit of parts), the boxes binned by the caller into cells of `span`
// voxels. A box is five vec4: three rows taking a world point to its
// own axes in metres, then half extents (w: 1 for the inscribed cylinder
// about its second axis), then the material slot. Thin shapes are fattened
// to a voxel of the level so that a coarse level cannot be stepped through.
export const analyticShader=/* wgsl */`
${clipStruct}
${regionStruct}
struct Analytic {
  level: u32, grid: u32, span: u32, slot: u32,   // cells per side, voxels per cell, terrain's material
  terrain: vec4f,                                 // x and z of the first height, spacing, 1 for one colour or 2 for a grid
  dims: vec2u, mip: u32, pad: u32,                // heights along x and z; level of the ranges to read
}
@group(0) @binding(0) var<uniform> clip: Clip;
@group(0) @binding(1) var<uniform> job: Analytic;
@group(0) @binding(2) var<storage, read> boxes: array<vec4f>;
@group(0) @binding(3) var<storage, read> cells: array<u32>;
@group(0) @binding(4) var<storage, read> list: array<u32>;
@group(0) @binding(5) var heights: texture_2d<f32>;
@group(0) @binding(6) var<storage, read_write> scratch: array<u32>;
fn pack(d: f32, slot: u32) -> u32 { return u32(clamp(d + 2.0, 0.0, 16.0) * 4095.0) | (slot << 24u); }
// Lowest and highest ground over a tile of 2^mip heights and the tiles around it.
@group(0) @binding(7) var ranges: texture_2d<f32>;
@group(0) @binding(8) var<uniform> region: Region;
@group(0) @binding(9) var groundColours: texture_2d<u32>;
fn height(c: vec2i) -> f32 { return textureLoad(heights, clamp(c, vec2i(0), vec2i(job.dims) - 1), 0).r; }
// Ground height at g (in heights), then its slope along x and z.
fn height_at(g: vec2f) -> vec3f {
  let c = vec2i(floor(g));
  let f = g - floor(g);
  let h00 = height(c);
  let h10 = height(c + vec2i(1, 0));
  let h01 = height(c + vec2i(0, 1));
  let h11 = height(c + vec2i(1, 1));
  return vec3f(mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y),
    vec2f(mix(h10 - h00, h11 - h01, f.y), mix(h01 - h00, h11 - h10, f.x)) / job.terrain.z);
}
@compute @workgroup_size(4, 4, 4) fn analytic(@builtin(global_invocation_id) invocation: vec3u) {
  if (any(invocation >= region.count)) { return; }
  let id = region.base + invocation;
  let level = clip.origin[job.level];
  let world = level.xyz + (vec3f(id) + 0.5) * level.w;
  let index = (id.z * clip.size + id.y) * clip.size + id.x;
  var best = f32(scratch[index] & 0xffffffu) / 4095.0 - 2.0;
  var slot = scratch[index] >> 24u;
  if (job.terrain.w > 0.0) {
    let g = (world.xz - job.terrain.xy) / job.terrain.z;
    // Lowest and highest ground anywhere the search below can reach.
    let tiles = vec2i(textureDimensions(ranges, job.mip));
    let range = textureLoad(ranges, clamp(vec2i(floor(g)) >> vec2u(job.mip), vec2i(0), tiles - 1), job.mip).rg;
    let band = 2.5 * level.w;
    if (world.y < range.x - 2.0 * level.w) {
      best = -2.0;
      slot = job.slot;
    } else if (world.y <= range.y + band) {
      let h = height_at(g);
      var d = band;
      if (world.y < h.x) {
        // Under the ground: depth times the cosine of the slope.
        d = (world.y - h.x) * inverseSqrt(1.0 + dot(h.yz, h.yz));
      } else {
        // Over it: the nearest of the ground's points around, a column
        // counting as solid all the way down (a quay wall is as near as
        // its face, not as far as the water under it).
        var d2 = band * band;
        let s = level.w * 0.5;
        for (var j = -5; j <= 5; j++) {
          for (var i = -5; i <= 5; i++) {
            let o = vec2f(f32(i), f32(j)) * s;
            let rise = max(world.y - height_at(g + o / job.terrain.z).x, 0.0);
            d2 = min(d2, dot(o, o) + rise * rise);
          }
        }
        d = sqrt(d2);
      }
      // Nothing within the band: relaxation carries the distance here.
      if (d < band && d / level.w < best) { best = d / level.w; slot = job.slot; }
    }
    // The palette reserves the first terrain slot exclusively for
    // ground. Apply its local offset only if terrain won this voxel.
    if (slot == job.slot && job.terrain.w > 1.0) {
      let site = clamp(vec2i(floor(g + 0.5)), vec2i(0), vec2i(job.dims) - 1);
      slot += textureLoad(groundColours, site, 0).r;
    }
  }
  let cell = id / job.span;
  let entry = ((cell.z * job.grid + cell.y) * job.grid + cell.x) * 2u;
  let first = cells[entry];
  let fat = 0.5 * level.w;
  let q4 = vec4f(world, 1.0);
  for (var i = 0u; i < cells[entry + 1u]; i++) {
    let b = list[first + i] * 5u;
    let local = vec3f(dot(boxes[b], q4), dot(boxes[b + 1u], q4), dot(boxes[b + 2u], q4));
    let half = max(boxes[b + 3u].xyz, vec3f(fat));
    var d: f32;
    if (boxes[b + 3u].w > 0.5) {
      let q = vec2f(length(local.xz) - half.x, abs(local.y) - half.y);
      d = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0);
    } else {
      let q = abs(local) - half;
      d = length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
    }
    d /= level.w;
    if (d < best) { best = d; slot = u32(boxes[b + 4u].x); }
  }
  scratch[index] = pack(best, slot);
}`

// Chamfer relaxation: a voxel is no farther than a neighbour plus the
// step between them. Extends the mesh fields' narrow band to the range
// the level stores.
export const relaxShader=/* wgsl */`
${clipStruct}
${regionStruct}
@group(0) @binding(0) var<uniform> clip: Clip;
@group(0) @binding(1) var<storage, read> source: array<u32>;
@group(0) @binding(2) var<storage, read_write> result: array<u32>;
fn at(p: vec3i) -> u32 {
  let n = i32(clip.size);
  let q = clamp(p, vec3i(0), vec3i(n - 1));
  return source[u32((q.z * n + q.y) * n + q.x)];
}
@group(0) @binding(5) var<uniform> region: Region;
@compute @workgroup_size(4, 4, 4) fn relax(@builtin(global_invocation_id) invocation: vec3u) {
  if (any(invocation >= region.count)) { return; }
  let id = region.base + invocation;
  let p = vec3i(id);
  var best = at(p);
  var d = best & 0xffffffu;
  for (var k = 0; k < 26; k++) {
    let j = k + i32(k >= 13);
    let o = vec3i(j % 3, (j / 3) % 3, j / 9) - 1;
    let n = at(p + o);
    let step = u32(length(vec3f(o)) * 4095.0);
    // Only positive distances travel; the inside stays as the fields gave it.
    if ((n & 0xffffffu) >= 8190u && (n & 0xffffffu) + step < d) {
      d = (n & 0xffffffu) + step;
      best = d | (n & 0xff000000u);
    }
  }
  result[(id.z * clip.size + id.y) * clip.size + id.x] = best;
}
// What the published level held where the part now stands, and far with no
// material where it held nothing. (A part that is written anew is loaded from
// where it held nothing at all.)
@group(0) @binding(6) var field: texture_3d<f32>;
${slotAt}
@compute @workgroup_size(4, 4, 4) fn load(@builtin(global_invocation_id) invocation: vec3u) {
  if (any(invocation >= region.count)) { return; }
  let id = region.base + invocation;
  let n = i32(clip.size);
  let origin = vec3i(id) + region.moved;
  var v = (16u * 4095u) | (255u << 24u);
  if (all(origin >= vec3i(0)) && all(origin < vec3i(n))) {
    let t = textureLoad(field, origin + vec3i(0, 0, i32(region.level) * n), 0);
    v = u32(t.r * 16.0 * 4095.0 + 0.5) | (slot_at(vec3u(origin), region.level) << 24u);
  }
  result[(id.z * clip.size + id.y) * clip.size + id.x] = v;
}
@group(0) @binding(3) var target_field: texture_storage_3d<r8unorm, write>;
@compute @workgroup_size(4, 4, 4) fn publish(@builtin(global_invocation_id) invocation: vec3u) {
  if (any(invocation >= region.count)) { return; }
  let id = region.base + invocation;
  let v = source[(id.z * clip.size + id.y) * clip.size + id.x];
  let d = f32(v & 0xffffffu) / 4095.0 / 16.0;
  let slot = f32(v >> 24u) / 255.0;
  let to = id + vec3u(0u, 0u, region.level * clip.size);
  textureStore(target_field, to, vec4f(d, slot, 0.0, 0.0));
  if (STACKS == 2u) { textureStore(target_field, to + vec3u(0u, 0u, clip.levels * clip.size), vec4f(slot, 0.0, 0.0, 0.0)); }
}
// Which blocks of the published level are open, for a region counted in blocks.
// A read inside of a block looks at its own voxels and at one more on each side.
@group(0) @binding(4) var<storage, read_write> marked: array<atomic<u32>>;
@compute @workgroup_size(4, 4, 4) fn mark_open(@builtin(global_invocation_id) invocation: vec3u) {
  if (any(invocation >= region.count)) { return; }
  let block = region.base + invocation;
  let first = vec3i(block * 4u) - 1;
  let end = vec3i(i32(clip.size) - 1);
  var open = true;
  for (var z = 0; z < 6 && open; z++) {
    for (var y = 0; y < 6 && open; y++) {
      for (var x = 0; x < 6 && open; x++) {
        let at = clamp(first + vec3i(x, y, z), vec3i(0), end);
        open = textureLoad(field, at + vec3i(0, 0, i32(region.level * clip.size)), 0).r == 1.0;
      }
    }
  }
  let blocks = clip.size / 4u;
  let row = (region.level * blocks + block.z) * blocks + block.y;
  if (open) { atomicOr(&marked[row], 1u << block.x); } else { atomicAnd(&marked[row], ~(1u << block.x)); }
}`

// Shared by every pass that traces. Expects `clip: Clip`, `field:
// texture_3d<f32>`, `bilinear: sampler` and `openBlocks: array<u32>` to be
// declared by the includer.
const reads=/* wgsl */`
const OPEN_BLOCKS = true;
${slotAt}
struct Hit { t: f32, hit: bool, steps: u32, level: u32 }
// Finest level that holds p with a margin of two voxels; clip.levels if none.
fn field_level(p: vec3f) -> u32 {
  for (var l = 0u; l < clip.levels; l++) {
    let o = clip.origin[l];
    let s = (p - o.xyz) / o.w;
    if (all(s >= vec3f(2.0)) && all(s <= vec3f(f32(clip.size) - 2.0))) { return l; }
  }
  return clip.levels;
}
// Distance at p in world units from level l.
fn field_distance(p: vec3f, l: u32) -> f32 {
  let o = clip.origin[l];
  let n = f32(clip.size);
  let s = clamp((p - o.xyz) / o.w, vec3f(0.5), vec3f(n - 0.5));
  let uvw = vec3f(s.xy / n, (s.z + f32(l) * n) / (n * f32(clip.levels * STACKS)));
  return (textureSampleLevel(field, bilinear, uvw, 0.0).r * 16.0 - 2.0) * o.w;
}
// Whether nothing is near anywhere in the block round a place in level l,
// given from 0 to 1 across it. A float that starts at 1.5 * 2^19 has its whole
// part four bits up. (That may round into the next block from an eighth of a
// voxel away; what a block looks at goes half a voxel beyond it.)
fn open_at(at: vec3f, l: u32) -> bool {
  let blocks = clip.size >> 2u;
  let b = (bitcast<vec3u>(fma(at, vec3f(f32(blocks)), vec3f(786432.0))) >> vec3u(4u)) & vec3u(0xffffu);
  return ((openBlocks[(l * blocks + b.z) * blocks + b.y] >> (b.x & 31u)) & 1u) != 0u;
}
// What field_distance() says at p, two voxels or more inside of level l, for a
// ray that goes on from there.
fn field_ahead(p: vec3f, l: u32) -> f32 {
  let o = clip.origin[l];
  if (OPEN_BLOCKS && open_at((p - o.xyz) / (o.w * f32(clip.size)), l)) { return 14.0 * o.w; }
  return field_distance(p, l);
}
fn field_slot(p: vec3f, l: u32) -> u32 {
  let o = clip.origin[l];
  return slot_at(vec3u(clamp((p - o.xyz) / o.w, vec3f(0.0), vec3f(f32(clip.size) - 1.0))), l);
}
fn field_normal(p: vec3f, l: u32) -> vec3f {
  let e = clip.origin[l].w * 0.5;
  let g = vec3f(field_distance(p + vec3f(e, 0.0, 0.0), l) - field_distance(p - vec3f(e, 0.0, 0.0), l),
    field_distance(p + vec3f(0.0, e, 0.0), l) - field_distance(p - vec3f(0.0, e, 0.0), l),
    field_distance(p + vec3f(0.0, 0.0, e), l) - field_distance(p - vec3f(0.0, 0.0, e), l));
  return g / max(length(g), 1e-6);
}
`
// Sphere trace from t0 to t1. A hit is a distance under a fraction of
// the level's voxel that grows with the ray's footprint.
//
// Where a ray enters and leaves each level is worked out before it sets
// off, so a step finds its level by comparing, for all rays of a group in
// one go: no search with a way out for each. And a level is only read two
// voxels inside its edge, so its coordinates need no clamp. A step in an open
// block has the greatest length there is and reads nothing: that is close to a
// third of the reads, and the ones that lie farthest apart in memory. A step
// asks for that only after one of the greatest length: two of three others
// would ask in vain, and a group of rays would wait for each of them.
const straight=/* wgsl */`fn field_trace(origin: vec3f, dir: vec3f, t0: f32, t1: f32, cone: f32) -> Hit {
  let size = f32(clip.size);
  let back = 1.0 / select(dir, vec3f(1e-20), abs(dir) < vec3f(1e-20));
  var enter = vec4f(1e30);
  var leave = vec4f(-1e30);
${[...'xyzw'].map((axis,l)=>`  if (clip.levels > ${l}u) {
    let o = clip.origin[${l}];
    let a = (o.xyz + 2.0 * o.w - origin) * back;
    let b = (o.xyz + (size - 2.0) * o.w - origin) * back;
    let lo = min(a, b);
    let hi = max(a, b);
    enter.${axis} = max(lo.x, max(lo.y, lo.z));
    leave.${axis} = min(hi.x, min(hi.y, hi.z));
  }
`).join('')}  var t = t0;
  var steps = 0u;
  var wide = false;
  var l = clip.levels;
  for (; steps < 96u && t < t1; steps++) {
    let inside = (vec4f(t) >= enter) & (vec4f(t) <= leave);
    l = select(select(select(select(clip.levels, 3u, inside.w), 2u, inside.z), 1u, inside.y), 0u, inside.x);
    if (l >= clip.levels) {
      // Outside every level: step to the coarsest box or leave.
      let o = clip.origin[clip.levels - 1u];
      let lo = (o.xyz - origin) * back;
      let hi = (o.xyz + vec3f(size * o.w) - origin) * back;
      let near = max(max(min(lo.x, hi.x), min(lo.y, hi.y)), min(lo.z, hi.z));
      let far = min(min(max(lo.x, hi.x), max(lo.y, hi.y)), max(lo.z, hi.z));
      if (near > far || far <= t) { return Hit(t1, false, steps, clip.levels); }
      t = max(t, near) + 2.5 * o.w;
      continue;
    }
    let o = clip.origin[l];
    let at = (origin + dir * t - o.xyz) * (1.0 / (o.w * size));
    var d = 14.0 * o.w;
    if (!(OPEN_BLOCKS && wide && open_at(at, l))) {
      let uvw = vec3f(at.xy, (at.z + f32(l)) / f32(clip.levels * STACKS));
      d = fma(textureSampleLevel(field, bilinear, uvw, 0.0).r, 16.0 * o.w, -2.0 * o.w);
    }
    if (d < fma(cone, t, o.w * 0.2)) { return Hit(t, true, steps, l); }
    wide = d == 14.0 * o.w;
    t += max(d, o.w * 0.25);
  }
  return Hit(t1, false, steps, l);
}`
// The same with the level searched anew at each step, as it was: the same
// hits for several times the arithmetic. For comparison.
const searching=/* wgsl */`fn field_trace(origin: vec3f, dir: vec3f, t0: f32, t1: f32, cone: f32) -> Hit {
  var t = t0;
  var steps = 0u;
  var last = clip.levels;
  for (; steps < 96u && t < t1; steps++) {
    let p = origin + dir * t;
    let l = field_level(p);
    if (l >= clip.levels) {
      // Outside every level: step to the coarsest box or leave.
      let o = clip.origin[clip.levels - 1u];
      let lo = (o.xyz - origin) / dir;
      let hi = (o.xyz + vec3f(f32(clip.size) * o.w) - origin) / dir;
      let near = max(max(min(lo.x, hi.x), min(lo.y, hi.y)), min(lo.z, hi.z));
      let far = min(min(max(lo.x, hi.x), max(lo.y, hi.y)), max(lo.z, hi.z));
      if (near > far || far <= t) { return Hit(t1, false, steps, clip.levels); }
      t = max(t, near) + 2.5 * o.w;
      continue;
    }
    last = l;
    let voxel = clip.origin[l].w;
    let d = field_distance(p, l);
    if (d < voxel * 0.2 + cone * t) { return Hit(t, true, steps, l); }
    t += max(d, voxel * 0.25);
  }
  return Hit(t1, false, steps, last);
}`
export const traceLib=reads+straight
export const searchingRays=code=>code.replace(straight,()=>searching)

// Debug view: trace the camera ray of every pixel.
export const fieldViewShader=/* wgsl */`
${clipStruct}
struct View { invViewProj: mat4x4f, eye: vec3f, mode: u32, size: vec2f, pad: vec2f }
@group(0) @binding(0) var<uniform> clip: Clip;
@group(0) @binding(1) var field: texture_3d<f32>;
@group(0) @binding(2) var bilinear: sampler;
@group(0) @binding(3) var<uniform> view: View;
@group(0) @binding(4) var<storage, read> materials: array<vec4f>;
@group(0) @binding(5) var<storage, read> openBlocks: array<u32>;
${traceLib}
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
// Distance along the pixel's ray to the field's surface, -1 for none.
@fragment fn reach(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let ndc = vec2f(at.x / view.size.x * 2.0 - 1.0, 1.0 - at.y / view.size.y * 2.0);
  let far = view.invViewProj * vec4f(ndc, 1.0, 1.0);
  let h = field_trace(view.eye, normalize(far.xyz / far.w - view.eye), 0.1, 600.0, 0.0005);
  return vec4f(select(-1.0, h.t, h.hit), f32(h.steps), f32(h.level), 0.0);
}
@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let ndc = vec2f(at.x / view.size.x * 2.0 - 1.0, 1.0 - at.y / view.size.y * 2.0);
  let far = view.invViewProj * vec4f(ndc, 1.0, 1.0);
  let dir = normalize(far.xyz / far.w - view.eye);
  let h = field_trace(view.eye, dir, 0.1, 600.0, 0.0005);
  if (view.mode == 2u) { return vec4f(vec3f(f32(h.steps) / 96.0), 1.0); }
  if (!h.hit) {
    return vec4f(mix(vec3f(0.62, 0.66, 0.7), vec3f(0.18, 0.32, 0.58), clamp(dir.y * 1.4 + 0.1, 0.0, 1.0)), 1.0);
  }
  let p = view.eye + dir * h.t;
  let normal = field_normal(p, h.level);
  if (view.mode == 1u) { return vec4f(normal * 0.5 + 0.5, 1.0); }
  if (view.mode == 3u) { return vec4f(vec3f(f32(h.level) / 3.0, 1.0 - f32(h.level) / 3.0, 0.2), 1.0); }
  let slot = field_slot(p - dir * clip.origin[h.level].w * 0.5, h.level);
  var albedo = vec3f(0.8);
  if (slot * 2u < arrayLength(&materials)) { albedo = materials[slot * 2u].rgb; }
  let sun = normalize(vec3f(0.45, 0.75, 0.35));
  let sky = mix(vec3f(0.16, 0.14, 0.12), vec3f(0.34, 0.4, 0.5), normal.y * 0.5 + 0.5);
  let lit = albedo * (sky + vec3f(1.0, 0.93, 0.82) * max(dot(normal, sun), 0.0));
  return vec4f(pow(lit / (lit + 0.6) * 1.35, vec3f(1.0 / 2.2)), 1.0);
}`
