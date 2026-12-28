export const CLUSTER_VERTICES=384
// The small size class (frame flag 16): a cluster of at most this many
// triangles goes on its own list and is drawn with a quarter of the
// vertices, so that a twelve-triangle box does not cost 384 of them.
// Clusters to a chunk of the cut's candidate list; sixteen chunks to a workgroup of 64.
export const CHUNK_CLUSTERS=4
export const SMALL_TRIANGLES=32,SMALL_VERTICES=SMALL_TRIANGLES*3
// Size classes of a binned view: a cluster is drawn with the vertices of
// the smallest class that holds its triangles, so a two-triangle card costs
// six vertex invocations and a box thirty-six, not 384. A bin may fold a
// class into a larger one (its class map), so that a host draws only the
// classes a bin really has. The last class is the whole cluster.
export const SIZE_CLASSES=[2,12,SMALL_TRIANGLES,CLUSTER_VERTICES/3],CLASS_VERTICES=SIZE_CLASSES.map(t=>t*3),CLASSES=SIZE_CLASSES.length
export const CLASS_MAP=SIZE_CLASSES.reduce((w,_,i)=>w|i<<i*4,0)
// Instance flag: not drawn in a caster view (frame flag 32), for what casts no shadow.
export const NO_SHADOW=4,CASTER_VIEW=32
// Frame flag: the error is measured at a constant scale, not by distance.
export const FLAT_DETAIL=64

export const FRAME_WORDS=88
export const frameStruct=/* wgsl */`
struct Frame {
  viewProj: mat4x4f,
  prevViewProj: mat4x4f,
  invViewProj: mat4x4f,
  planes: array<vec4f, 5>,
  eye: vec3f,
  scale: f32,        // pixels per unit at distance one
  size: vec2f,       // viewport in pixels
  hiz: vec2f,        // pyramid base in texels
  tau: f32,
  near: f32,
  capacity: u32,     // entries in the visible list
  flags: u32,        // 1 frustum, 2 occlusion, 4 cones, 8 keep the last level, 16 small clusters on their own list, 32 a caster view (instances flagged 4 are left out), 64 detail by a constant scale (an orthographic view: scale is pixels per unit)
  mode: u32,
  instances: u32,
  chunks: u32,       // entries in the chunk list
  soft: u32,         // clusters under this many pixels of radius are rasterized in compute; 0: none
  detail: vec4f,     // observer xyz and radius in metres for a full-detail shot, 0 disables
}`

// Instance: three rows of the world matrix, then cluster count, first
// cluster, flags | mesh << 8 | bin << 24, largest axis scale.
const scene=/* wgsl */`
${frameStruct}
struct Instance { r0: vec4f, r1: vec4f, r2: vec4f, count: u32, first: u32, flags: u32, scale: f32 }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> clusters: array<u32>;
@group(0) @binding(2) var<storage, read> instances: array<Instance>;
fn word(c: u32, i: u32) -> u32 { return clusters[c * 32u + i]; }
fn real(c: u32, i: u32) -> f32 { return bitcast<f32>(clusters[c * 32u + i]); }
// The distance an error is seen from; an orthographic view (flag 64) has none.
fn range(d: f32) -> f32 {
  if ((frame.flags & 64u) != 0u) { return 1.0; }
  return max(d, frame.near);
}
// A group sphere encloses its children. Both sides of a border use
// the same sphere. Hold every intersecting group open all the way down.
fn full_detail(centre: vec3f, radius: f32) -> bool {
  return frame.detail.w > 0.0 && distance(centre, frame.detail.xyz) <= frame.detail.w + radius;
}
fn place(n: Instance, p: vec3f) -> vec3f {
  let q = vec4f(p, 1.0);
  return vec3f(dot(n.r0, q), dot(n.r1, q), dot(n.r2, q));
}
fn turn(n: Instance, d: vec3f) -> vec3f {
  return vec3f(dot(n.r0.xyz, d), dot(n.r1.xyz, d), dot(n.r2.xyz, d));
}
// Whether the compute rasterizer takes a cluster: its bounding sphere is
// wholly in front of the near plane and under frame.soft pixels of radius
// (so no triangle of it spans more than twice that). The cull asks once
// and puts the cluster on one list or the other.
fn soft_cluster(n: Instance, c: u32) -> bool {
  if (frame.soft == 0u) { return false; }
  let centre = place(n, vec3f(real(c, 0u), real(c, 1u), real(c, 2u)));
  let r = real(c, 3u) * n.scale;
  let w = dot(vec4f(frame.viewProj[0][3], frame.viewProj[1][3], frame.viewProj[2][3], frame.viewProj[3][3]), vec4f(centre, 1.0));
  return w - r > frame.near * 2.0 && r * frame.scale < f32(frame.soft) * (w - r);
}`

// Stage one, one invocation per instance: frustum and size, then 64
// clusters at a time onto the chunk list. Stage two is dispatched
// indirectly over that list, so its cost follows what is in view.
// Mesh: bounding sphere, then the error at which all of it is dropped and
// its reach: an instance whose origin is farther than that from the view's
// eye is not drawn (0: no limit). A host that draws something else far
// away (a card, nothing) hands over at exactly that distance.
export const instanceShader=/* wgsl */`
${scene}
struct Mesh { sphere: vec4f, top: f32, reach: f32, pad1: f32, pad2: f32, uv: vec4f }
@group(0) @binding(3) var<storage, read> meshes: array<Mesh>;
@group(0) @binding(4) var<storage, read_write> chunks: array<vec2u>;
@group(0) @binding(5) var<storage, read_write> dispatch: array<atomic<u32>, 8>;
@compute @workgroup_size(64) fn spread(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= frame.instances) { return; }
  let n = instances[id.x];
  let m = meshes[(n.flags >> 8u) & 0xffffu];
  if ((frame.flags & 32u) != 0u && (n.flags & 4u) != 0u) { return; }
  if (m.reach > 0.0 && distance(vec3f(n.r0.w, n.r1.w, n.r2.w), frame.eye) >= m.reach) { return; }
  let centre = place(n, m.sphere.xyz);
  let radius = m.sphere.w * n.scale;
  if ((frame.flags & 1u) != 0u) {
    for (var k = 0u; k < 5u; k++) {
      if (dot(frame.planes[k].xyz, centre) + frame.planes[k].w < -radius) { return; }
    }
  }
  // The top group of every mesh is empty: under its error nothing is drawn.
  if ((frame.flags & 8u) == 0u && frame.tau >= 0.0 &&
    m.top * n.scale * frame.scale <= frame.tau * range(distance(centre, frame.eye) - radius) && !full_detail(centre, radius)) { return; }
  atomicAdd(&dispatch[4], 1u);
  // A chunk is ${CHUNK_CLUSTERS} clusters of one instance, and a workgroup of the cut
  // takes sixteen chunks: a mesh of three clusters then costs four
  // invocations, not a workgroup of its own (a town of small parts is
  // tens of thousands of such instances).
  let most = (n.count + ${CHUNK_CLUSTERS-1}u) / ${CHUNK_CLUSTERS}u;
  let first = atomicAdd(&dispatch[0], most);
  if (first >= frame.chunks) { return; }
  let held = min(most, frame.chunks - first);
  for (var k = 0u; k < held; k++) { chunks[first + k] = vec2u(id.x, k * ${CHUNK_CLUSTERS}u); }
}
// One dispatch dimension holds 65,535 groups; fold the chunk count in two.
@group(0) @binding(6) var<storage, read_write> counts: array<atomic<u32>, 24>;
@compute @workgroup_size(1) fn shape() {
  let n = min(atomicLoad(&dispatch[0]), frame.chunks);
  atomicStore(&counts[13], n);
  let groups = (n + 15u) / 16u;
  atomicStore(&dispatch[0], min(groups, 32768u));
  atomicStore(&dispatch[1], (groups + 32767u) / 32768u);
}`

// One invocation per (instance, cluster) candidate. Both sides of every
// group evaluate projected() on the same four floats and one error, so
// neighbours agree bit for bit and the cut has no cracks. groupErr holds
// (true error, error clamped to what is resident): the second draws, the
// first tells the streamer which pages the view is missing.
export const cullShader=/* wgsl */`
${scene}
@group(0) @binding(3) var<storage, read> chunks: array<vec2u>;
@group(0) @binding(4) var<storage, read> groupErr: array<vec2f>;
@group(0) @binding(5) var<storage, read_write> visible: array<vec2u>;
@group(0) @binding(6) var<storage, read_write> later: array<vec2u>;
@group(0) @binding(7) var<storage, read_write> counts: array<atomic<u32>, 24>;
@group(0) @binding(8) var pyramid: texture_2d<f32>;
@group(0) @binding(9) var<storage, read_write> want: array<atomic<u32>>;
@group(0) @binding(10) var<storage, read_write> dispatch: array<u32, 12>;

fn projected(n: Instance, c: u32, at: u32, err: f32) -> f32 {
  if (err < 0.0) { return -1.0; }
  let centre = place(n, vec3f(real(c, at), real(c, at + 1u), real(c, at + 2u)));
  let radius = real(c, at + 3u) * n.scale;
  if (full_detail(centre, radius)) { return 1e30; }
  let d = distance(centre, frame.eye) - radius;
  return err * n.scale * frame.scale / range(d);
}

// Farthest depth the pyramid holds under a world-space sphere, compared
// with the sphere's nearest depth. Anything touching the near plane passes.
fn hidden(m: mat4x4f, centre: vec3f, radius: f32) -> bool {
  var lo = vec3f(1e9);
  var hi = vec3f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let corner = centre + radius * (vec3f(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u)) * 2.0 - 1.0);
    let clip = m * vec4f(corner, 1.0);
    if (clip.w < frame.near) { return false; }
    let ndc = clip.xyz / clip.w;
    lo = min(lo, ndc);
    hi = max(hi, ndc);
  }
  if (lo.x > 1.0 || hi.x < -1.0 || lo.y > 1.0 || hi.y < -1.0) { return false; }
  let a = clamp(vec2f(lo.x, -hi.y) * 0.5 + 0.5, vec2f(0.0), vec2f(1.0)) * frame.hiz;
  let b = clamp(vec2f(hi.x, -lo.y) * 0.5 + 0.5, vec2f(0.0), vec2f(1.0)) * frame.hiz;
  let span = max(b.x - a.x, b.y - a.y);
  let level = u32(clamp(ceil(log2(max(span, 1.0))), 0.0, f32(textureNumLevels(pyramid) - 1u)));
  let top = vec2i(textureDimensions(pyramid, level)) - 1;
  let p = clamp(vec2i(a) >> vec2u(level), vec2i(0), top);
  let q = clamp(vec2i(b) >> vec2u(level), vec2i(0), top);
  let far = max(max(textureLoad(pyramid, p, level).r, textureLoad(pyramid, vec2i(q.x, p.y), level).r),
    max(textureLoad(pyramid, vec2i(p.x, q.y), level).r, textureLoad(pyramid, q, level).r));
  return lo.z > far;
}

@compute @workgroup_size(64) fn early(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let index = (group.x + group.y * 32768u) * 16u + local / ${CHUNK_CLUSTERS}u;
  if (index >= atomicLoad(&counts[13])) { return; }
  let chunk = chunks[index];
  let n = instances[chunk.x];
  let member = chunk.y + local % ${CHUNK_CLUSTERS}u;
  if (member >= n.count) { return; }
  let c = n.first + member;
  let own = word(c, 19u);
  let up = word(c, 27u);
  var e = vec2f(-1.0);
  if (own != 0xffffffffu) { e = groupErr[own]; }
  var p = vec2f(1e30);
  if (up != 0xffffffffu) {
    let g = groupErr[up];
    p = vec2f(projected(n, c, 8u, g.x), projected(n, c, 8u, g.y));
    if ((frame.flags & 8u) != 0u && word(c, 30u) != 0u) { p = vec2f(1e30); }
  }
  let fine = vec2f(projected(n, c, 4u, e.x), projected(n, c, 4u, e.y)) <= vec2f(frame.tau);
  let wanted = fine.x && p.x > frame.tau;
  let drawn = fine.y && p.y > frame.tau;
  if (!wanted && !drawn) { return; }
  let centre = place(n, vec3f(real(c, 0u), real(c, 1u), real(c, 2u)));
  let radius = real(c, 3u) * n.scale;
  if ((frame.flags & 1u) != 0u) {
    for (var k = 0u; k < 5u; k++) {
      if (dot(frame.planes[k].xyz, centre) + frame.planes[k].w < -radius) { return; }
    }
  }
  let covered = (frame.flags & 2u) != 0u && hidden(frame.prevViewProj, centre, radius);
  // Ask for what the view would draw with everything loaded, by how many
  // sixteenths of a pixel the stand-in is off. What is hidden asks at a
  // sixteenth of that: it must still ask, because a coarse stand-in can
  // hide what the real surface in front of it would show.
  if (wanted) { atomicMax(&want[word(c, 28u)], u32(clamp(p.x * select(16.0, 1.0, covered), 1.0, 4e9))); }
  if (!drawn) { return; }
  atomicAdd(&counts[10], 1u);
  if ((frame.flags & 4u) != 0u && (n.flags & 2u) == 0u) {
    let axis = normalize(turn(n, vec3f(real(c, 16u), real(c, 17u), real(c, 18u))));
    let to = centre - frame.eye;
    if (dot(to, axis) >= real(c, 14u) * length(to) + radius) { return; }
  }
  atomicAdd(&counts[11], 1u);
  let entry = vec2u(chunk.x, c);
  if (covered) {
    let slot = atomicAdd(&counts[8], 1u);
    if (slot < frame.capacity) { later[slot] = entry; }
    return;
  }
  // Small clusters go to the compute rasterizer's list, which is the
  // second half of the visible list: an id's slot finds either alike.
  if (soft_cluster(n, c)) {
    let slot = atomicAdd(&counts[14], 1u);
    if (slot < frame.capacity) { visible[frame.capacity + slot] = entry; }
    atomicAdd(&counts[15], word(c, 21u));
    return;
  }
  // Short clusters fill the second half of the list from its far end
  // (the compute rasterizer's fill it from its near end).
  if ((frame.flags & 16u) != 0u && word(c, 21u) <= ${SMALL_TRIANGLES}u) {
    let slot = atomicAdd(&counts[17], 1u);
    if (slot < frame.capacity) { visible[2u * frame.capacity - 1u - slot] = entry; }
    atomicAdd(&counts[20], word(c, 21u));
    return;
  }
  let slot = atomicAdd(&counts[1], 1u);
  if (slot < frame.capacity) { visible[slot] = entry; }
  atomicAdd(&counts[9], word(c, 21u));
}

// Between the passes: clamp what overflowed and size the second dispatch.
@compute @workgroup_size(1) fn settle() {
  let first = min(atomicLoad(&counts[1]), frame.capacity);
  atomicStore(&counts[1], first);
  let deferred = min(atomicLoad(&counts[8]), frame.capacity - first);
  atomicStore(&counts[8], deferred);
  dispatch[0] = (deferred + 63u) / 64u;
  dispatch[1] = 1u;
  dispatch[2] = 1u;
  // The compute rasterizer's: a workgroup per cluster of its list, 256 a row.
  let small = min(atomicLoad(&counts[14]), frame.capacity);
  atomicStore(&counts[14], small);
  atomicStore(&counts[17], min(atomicLoad(&counts[17]), frame.capacity - small));
  dispatch[4] = 256u;
  dispatch[5] = (small + 255u) / 256u;
  dispatch[6] = 1u;
  // The bins' passes: an invocation an entry of the first pass's two lists.
  dispatch[8] = min((first + atomicLoad(&counts[17]) + 63u) / 64u, 65535u);
  dispatch[9] = 1u;
  dispatch[10] = 1u;
}

// What last frame's depth hid is tested again against this frame's
// depth, and the survivors fill the visible list from its far end.
@compute @workgroup_size(64) fn late(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= atomicLoad(&counts[8])) { return; }
  let entry = later[id.x];
  let n = instances[entry.x];
  let centre = place(n, vec3f(real(entry.y, 0u), real(entry.y, 1u), real(entry.y, 2u)));
  if (hidden(frame.viewProj, centre, real(entry.y, 3u) * n.scale)) { return; }
  let slot = atomicAdd(&counts[5], 1u);
  visible[frame.capacity - 1u - slot] = entry;
  atomicAdd(&counts[12], word(entry.y, 21u));
}`

// Vertices and triangles of every resident page share one pool of words;
// a cluster record holds the absolute word of its first of each.
const fetch=/* wgsl */`
@group(0) @binding(3) var<storage, read> visible: array<vec2u>;
@group(0) @binding(4) var<storage, read> geometry: array<u32>;
struct Corner { position: vec3f, normal: vec3f, uv: vec2f }
fn corner(c: u32, triangle: u32, k: u32) -> Corner {
  let local = (geometry[word(c, 20u) + triangle] >> (10u * k)) & 1023u;
  let v = word(c, 22u) + local * 3u;
  let a = geometry[v];
  let b = geometry[v + 1u];
  let st = geometry[v + 2u];
  let lattice = vec3i(vec3u(word(c, 24u), word(c, 25u), word(c, 26u))) + vec3i(vec3u(a & 0xffffu, a >> 16u, b & 0xffffu));
  var o = vec2f(vec2u((b >> 16u) & 0xffu, b >> 24u)) / 127.5 - 1.0;
  var normal = vec3f(o, 1.0 - abs(o.x) - abs(o.y));
  let fold = max(-normal.z, 0.0);
  normal = vec3f(normal.xy - sign(normal.xy) * fold, normal.z);
  return Corner(vec3f(lattice) * real(c, 29u), normalize(normal), vec2f(vec2u(st & 0xffffu, st >> 16u)));
}`

// One draw for every visible cluster: 384 vertices per instance, pulled
// from the page pools. Short clusters emit degenerate triangles.
// Bins: the first pass's visible clusters sorted by the bin their instance
// names (a material, for a host that draws each with its own shader) and
// by size class (SIZE_CLASSES, by the cluster's triangle count, then
// through the bin's class map: four bits a class, the class to draw it
// as). A bin and class is slot k = bin * CLASSES + class, four words in the
// bins buffer: count, start in the binned list, cursor, spare; and four
// draw arguments. The late pass's clusters are not binned: bins are
// for views that draw the cut themselves, which have no occlusion pass.
export const binShader=/* wgsl */`
${scene}
@group(0) @binding(3) var<storage, read> visible: array<vec2u>;
@group(0) @binding(4) var<storage, read> counts: array<u32, 24>;
@group(0) @binding(5) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> binned: array<vec2u>;
@group(0) @binding(7) var<storage, read_write> draws: array<u32>;
@group(0) @binding(8) var<storage, read> classMap: array<u32>;

struct Listed { entry: vec2u, slot: u32, there: bool }
fn listed(i: u32) -> Listed {
  let large = counts[1];
  var entry = vec2u(0u);
  if (i < large) { entry = visible[i]; }
  else if (i - large < counts[17]) { entry = visible[2u * frame.capacity - 1u - (i - large)]; }
  else { return Listed(entry, 0u, false); }
  // The bin's low eight bits are the word's top byte, its high four sit above the flags (gpu-scene.js instanceWord).
  let named = instances[entry.x].flags;
  let bin = min((named >> 24u) | (((named >> 4u) & 15u) << 8u), arrayLength(&bins) / ${CLASSES*4}u - 1u);
  let triangles = word(entry.y, 21u);
  var size = ${CLASSES-1}u;
  ${SIZE_CLASSES.slice(0,-1).map((t,i)=>`if (triangles <= ${t}u) { size = ${i}u; }`).reverse().join(' ')}
  size = (classMap[bin] >> (size * 4u)) & 15u;
  return Listed(entry, bin * ${CLASSES}u + size, true);
}
@compute @workgroup_size(64) fn tally(@builtin(global_invocation_id) id: vec3u) {
  let l = listed(id.x);
  if (l.there) { atomicAdd(&bins[l.slot * 4u], 1u); }
}
@compute @workgroup_size(1) fn starts() {
  var sum = 0u;
  var sizes = array<u32, ${CLASSES}>(${CLASS_VERTICES.map(v=>v+'u').join(', ')});
  for (var k = 0u; k < arrayLength(&bins) / 4u; k++) {
    let n = atomicLoad(&bins[k * 4u]);
    atomicStore(&bins[k * 4u + 1u], sum);
    draws[k * 4u] = sizes[k % ${CLASSES}u];
    draws[k * 4u + 1u] = n;
    draws[k * 4u + 2u] = 0u;
    draws[k * 4u + 3u] = 0u;
    sum += n;
  }
}
@compute @workgroup_size(64) fn scatter(@builtin(global_invocation_id) id: vec3u) {
  let l = listed(id.x);
  if (!l.there) { return; }
  let at = atomicLoad(&bins[l.slot * 4u + 1u]) + atomicAdd(&bins[l.slot * 4u + 2u], 1u);
  binned[at] = l.entry;
}`

export const drawShader=/* wgsl */`
${scene}
${fetch}
@group(1) @binding(0) var<uniform> which: vec4u;
struct Out { @builtin(position) position: vec4f, @location(0) @interpolate(flat) id: u32 }
@vertex fn vertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Out {
  // which.x: 0 the first pass's list, 1 the second pass's, 2 the small clusters'.
  var slot = index;
  if (which.x == 1u) { slot = frame.capacity - 1u - index; }
  if (which.x == 2u) { slot = 2u * frame.capacity - 1u - index; }
  let entry = visible[slot];
  let triangle = vertex / 3u;
  if (triangle >= word(entry.y, 21u)) { return Out(vec4f(0.0, 0.0, 2.0, 1.0), 0u); }
  let p = corner(entry.y, triangle, vertex % 3u).position;
  return Out(frame.viewProj * vec4f(place(instances[entry.x], p), 1.0), ((slot << 7u) | triangle) + 1u);
}
@fragment fn fragment(in: Out) -> @location(0) u32 { return in.id; }`

export const softShader=/* wgsl */`
${scene}
${fetch}
@group(1) @binding(0) var<storage, read_write> depths: array<atomic<u32>>;
@group(1) @binding(1) var<storage, read_write> owners: array<atomic<u32>>;
@group(1) @binding(2) var<storage, read> counts: array<u32, 24>;
@group(1) @binding(3) var<uniform> which: vec4u;
fn edge(a: vec2i, b: vec2i, p: vec2i) -> i32 { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
// 0 for a top or left edge of a triangle wound clockwise on screen, whose pixels on the edge are in; -1 otherwise.
fn bias(a: vec2i, b: vec2i) -> i32 {
  let d = b - a;
  return select(-1, 0, d.y < 0 || (d.y == 0 && d.x > 0));
}
// A vertex of a cluster in pixels, with its depth (the position corner() decodes).
fn spot(n: Instance, c: u32, local: u32) -> vec3f {
  let v = word(c, 22u) + local * 3u;
  let a = geometry[v];
  let b = geometry[v + 1u];
  let lattice = vec3i(vec3u(word(c, 24u), word(c, 25u), word(c, 26u))) + vec3i(vec3u(a & 0xffffu, a >> 16u, b & 0xffffu));
  let h = frame.viewProj * vec4f(place(n, vec3f(lattice) * real(c, 29u)), 1.0);
  let q = h.xyz / h.w;
  return vec3f((q.x * 0.5 + 0.5) * frame.size.x, (0.5 - q.y * 0.5) * frame.size.y, q.z);
}
// The cluster's vertices are transformed once, by whichever invocations
// come first, and its triangles then read them: about a third of the
// transforms a draw of three corners a triangle makes.
var<workgroup> spots: array<vec3f, 384>;
@compute @workgroup_size(128) fn cover(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) triangle: u32) {
  if (group.y * 256u + group.x >= counts[14]) { return; }
  let slot = frame.capacity + group.y * 256u + group.x;
  let entry = visible[slot];
  let c = entry.y;
  let n = instances[entry.x];
  let held = min(word(c, 23u), 384u);
  for (var v = triangle; v < held; v += 128u) { spots[v] = spot(n, c, v); }
  workgroupBarrier();
  if (triangle >= word(c, 21u)) { return; }
  let corners = geometry[word(c, 20u) + triangle];
  var s: array<vec3f, 3>;
  for (var k = 0u; k < 3u; k++) {
    let local = (corners >> (10u * k)) & 1023u;
    if (local < 384u) { s[k] = spots[local]; } else { s[k] = spot(n, c, local); }
  }
  let p0 = vec2i(round(s[0].xy * 256.0));
  var p1 = vec2i(round(s[1].xy * 256.0));
  var p2 = vec2i(round(s[2].xy * 256.0));
  var z1 = s[1].z;
  var z2 = s[2].z;
  // Front faces are counter-clockwise on screen, where this edge function
  // is negative inside: swap two corners so that inside is positive.
  let area = -edge(p0, p1, p2);
  if (area <= 0) { return; }
  let t = p1; p1 = p2; p2 = t;
  let tz = z1; z1 = z2; z2 = tz;
  let lo = max(vec2i(0), (min(p0, min(p1, p2)) + 127) >> vec2u(8u));
  let hi = min(vec2i(frame.size) - 1, (max(p0, max(p1, p2)) - 128) >> vec2u(8u));
  // Cannot happen for a cluster soft_cluster lets through at 30 pixels or
  // under; it keeps the products below in 32 bits whatever comes.
  if (any(hi - lo > vec2i(80))) { return; }
  let b0 = bias(p1, p2);
  let b1 = bias(p2, p0);
  let b2 = bias(p0, p1);
  let width = u32(frame.size.x);
  for (var y = lo.y; y <= hi.y; y++) {
    for (var x = lo.x; x <= hi.x; x++) {
      let p = vec2i(x, y) * 256 + 128;
      let e0 = edge(p1, p2, p);
      let e1 = edge(p2, p0, p);
      let e2 = edge(p0, p1, p);
      if (((e0 + b0) | (e1 + b1) | (e2 + b2)) < 0) { continue; }
      let z = (f32(e0) * s[0].z + f32(e1) * z1 + f32(e2) * z2) / f32(area);
      if (!(z >= 0.0 && z <= 1.0)) { continue; }
      let key = ~bitcast<u32>(z);
      let i = u32(y) * width + u32(x);
      if (which.x == 0u) { atomicMax(&depths[i], key); }
      else if (atomicLoad(&depths[i]) == key) { atomicStore(&owners[i], ((slot << 7u) | triangle) + 1u); }
    }
  }
}`

// What the compute passes kept goes into the id and depth targets under
// the usual depth test, so both rasterizers share one visibility buffer.
export const mergeShader=/* wgsl */`
${frameStruct}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> depths: array<u32>;
@group(0) @binding(2) var<storage, read> owners: array<u32>;
struct Merged { @location(0) id: u32, @builtin(frag_depth) depth: f32 }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0);
}
@fragment fn fragment(@builtin(position) at: vec4f) -> Merged {
  let i = u32(at.y) * u32(frame.size.x) + u32(at.x);
  let key = depths[i];
  if (key == 0u) { discard; }
  return Merged(owners[i], bitcast<f32>(~key));
}`

export const pyramidShader=/* wgsl */`
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var base: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8, 8) fn reduce(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(base);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let extent = textureDimensions(depth);
  let a = id.xy * extent / size;
  let b = min(((id.xy + 1u) * extent + size - 1u) / size, extent);
  var far = 0.0;
  for (var y = a.y; y < b.y; y++) { for (var x = a.x; x < b.x; x++) { far = max(far, textureLoad(depth, vec2u(x, y), 0)); } }
  textureStore(base, id.xy, vec4f(far));
}`
export const mipShader=/* wgsl */`
@group(0) @binding(0) var upper: texture_2d<f32>;
@group(0) @binding(1) var lower: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8, 8) fn reduce(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(lower);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let top = vec2u(textureDimensions(upper)) - 1u;
  let p = id.xy * 2u;
  let far = max(max(textureLoad(upper, min(p, top), 0).r, textureLoad(upper, min(p + vec2u(1u, 0u), top), 0).r),
    max(textureLoad(upper, min(p + vec2u(0u, 1u), top), 0).r, textureLoad(upper, min(p + 1u, top), 0).r));
  textureStore(lower, id.xy, vec4f(far));
}`

// Deferred material evaluation from ids alone: rebuild the triangle, find
// perspective-correct barycentrics at the pixel centre, interpolate.
export const resolveShader=/* wgsl */`
${scene}
${fetch}
@group(0) @binding(5) var ids: texture_2d<u32>;
@group(0) @binding(6) var<storage, read> materials: array<vec4f>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
fn tint(i: u32) -> vec3f {
  var h = i * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  h = (h >> 22u) ^ h;
  return vec3f(vec3u(h & 255u, (h >> 8u) & 255u, (h >> 16u) & 255u)) / 255.0 * 0.8 + 0.15;
}
struct Pixel { hit: bool, world: vec3f, normal: vec3f, face: vec3f, cluster: u32, triangle: u32, instance: u32, view: vec3f }
// The triangle under a pixel from its id alone, with perspective-correct
// barycentrics at the pixel centre.
fn pixel_at(at: vec4f) -> Pixel {
  let id = textureLoad(ids, vec2u(at.xy), 0).r;
  let ndc = vec2f(at.x / frame.size.x * 2.0 - 1.0, 1.0 - at.y / frame.size.y * 2.0);
  var out: Pixel;
  out.hit = id != 0u;
  if (!out.hit) {
    let far = frame.invViewProj * vec4f(ndc, 1.0, 1.0);
    out.view = normalize(far.xyz / far.w - frame.eye);
    return out;
  }
  let slot = (id - 1u) >> 7u;
  let triangle = (id - 1u) & 127u;
  let entry = visible[slot];
  let n = instances[entry.x];
  let c = entry.y;
  let v0 = corner(c, triangle, 0u);
  let v1 = corner(c, triangle, 1u);
  let v2 = corner(c, triangle, 2u);
  let p0 = frame.viewProj * vec4f(place(n, v0.position), 1.0);
  let p1 = frame.viewProj * vec4f(place(n, v1.position), 1.0);
  let p2 = frame.viewProj * vec4f(place(n, v2.position), 1.0);
  let s0 = p0.xy / p0.w;
  let s1 = p1.xy / p1.w;
  let s2 = p2.xy / p2.w;
  let area = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y);
  var l = vec3f(((s1.x - ndc.x) * (s2.y - ndc.y) - (s2.x - ndc.x) * (s1.y - ndc.y)),
    ((s2.x - ndc.x) * (s0.y - ndc.y) - (s0.x - ndc.x) * (s2.y - ndc.y)),
    ((s0.x - ndc.x) * (s1.y - ndc.y) - (s1.x - ndc.x) * (s0.y - ndc.y))) / area;
  l = l / vec3f(p0.w, p1.w, p2.w);
  l = l / (l.x + l.y + l.z);
  out.world = place(n, v0.position * l.x + v1.position * l.y + v2.position * l.z);
  out.normal = normalize(turn(n, v0.normal * l.x + v1.normal * l.y + v2.normal * l.z));
  out.face = normalize(turn(n, cross(v1.position - v0.position, v2.position - v0.position)));
  out.cluster = c;
  out.triangle = triangle;
  out.instance = entry.x;
  out.view = normalize(frame.eye - out.world);
  return out;
}
// Deferred surface for the lighting passes: world normal (two-sided
// surfaces turned to the viewer) and flat albedo with the slot in alpha.
struct Surface { @location(0) normal: vec4f, @location(1) albedo: vec4f }
@fragment fn surface(@builtin(position) at: vec4f) -> Surface {
  let px = pixel_at(at);
  if (!px.hit) { return Surface(vec4f(0.0), vec4f(0.0)); }
  var normal = px.normal;
  if (dot(px.face, px.view) < 0.0) { normal = -normal; }
  let slot = word(px.cluster, 15u) & 0xffffu;
  return Surface(vec4f(normal, materials[slot * 2u].a), vec4f(materials[slot * 2u].rgb, f32(slot) / 255.0));
}
@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let px = pixel_at(at);
  if (!px.hit) {
    return vec4f(mix(vec3f(0.62, 0.66, 0.7), vec3f(0.18, 0.32, 0.58), clamp(px.view.y * 1.4 + 0.1, 0.0, 1.0)), 1.0);
  }
  let c = px.cluster;
  let triangle = px.triangle;
  var normal = px.normal;
  if (frame.mode == 5u) { normal = px.face; }
  let slotId = word(c, 15u) & 0xffffu;
  var albedo = materials[slotId * 2u].rgb;
  if (frame.mode == 1u) { albedo = tint(c); }
  if (frame.mode == 2u) { albedo = tint(c * 131u + triangle); }
  if (frame.mode == 3u) { albedo = mix(vec3f(0.1, 0.8, 0.2), vec3f(0.9, 0.1, 0.1), f32(word(c, 15u) >> 16u) / 8.0); }
  if (frame.mode == 4u) { return vec4f(normal * 0.5 + 0.5, 1.0); }
  if (frame.mode == 6u) { albedo = tint(px.instance); }
  let sun = normalize(vec3f(0.45, 0.75, 0.35));
  let sky = mix(vec3f(0.16, 0.14, 0.12), vec3f(0.34, 0.4, 0.5), normal.y * 0.5 + 0.5);
  let rim = pow(1.0 - max(dot(normal, px.view), 0.0), 3.0) * 0.08;
  let lit = albedo * (sky + vec3f(1.0, 0.93, 0.82) * max(dot(normal, sun), 0.0)) + rim;
  return vec4f(pow(lit / (lit + 0.6) * 1.35, vec3f(1.0 / 2.2)), 1.0);
}`
