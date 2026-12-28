import {CLUSTER_WORDS,GROUP_WORDS,LAMP_SHARE,LAMP_LEAST} from './mesh.js'
import {markCode} from '../render/shadow-marks.js'

// What a choice came to, in the words of `counts` from RESULTS on, and the
// most of each since they were last read, from MOST on; at SHORT whether any
// of those choices had no room for all it asked (1), and whether one was left
// like that, with holes in it (2, or 4 if it is the last). The first two words
// count while the choice is made.
export const COUNTS=16,RESULTS=2,SHORT=8,MOST=10,TOTALS=['items','clusters','triangles','indices','objects','yielding']
// The list of bins begins with two counters of its own, far enough from the
// others that they do not wait for each other. Between them lie the marks of
// the tiles of a kept shadow map (shadow-marks.js).
export const HEAD=64
export const PLANES=16,LAMPS=256,VIEW_WORDS=PLANES*4+76,AT_ONCE=16,LAMPS_AT=4,VIEWS_AT=LAMPS_AT+LAMPS*4,ALL_WORDS=VIEWS_AT+VIEW_WORDS*AT_ONCE,INSTANCE_WORDS=24,BONE_WORDS=12,MESH_WORDS=8,ITEM_GROUPS=8,ROW=32768,SHELVES=8,KINDS=11,BLOCKS=7,EXPANDS=2
// Where the numbers lie that an object has for itself: where its pose would be,
// and in the record after its own behind its place a frame ago. Not where the
// flags of an object are.
export const OWN_WORDS=[20,21,22,23,40,41,42,43,44,45,46,47,36,37,39]
// Kinds of bins: seen from the front, casting no shadow, one with the faces
// that Three picks, or one with those that are seen; seen from both sides and
// casting one, or none; and whether an eye can have them from a record with a
// depth of its own (render/surface-light.js). And all others, whose depth
// depends on their material. What is drawn as one lies side by side in this
// order (arrange).
export const FRONT_RECORDED=0,FRONT_CASTS_RECORDED=1,FRONT_CASTS=2,FRONT=3,FACES_CAST=4,FACES_CAST_RECORDED=5,BOTH_RECORDED=6,BOTH_CAST_RECORDED=7,BOTH_CAST=8,BOTH=9,OTHER=10
// The draws of many bins at once, by who draws them: an eye all of them, a
// shadow map those that cast, and an eye beside its record what is not in that.
// Of each first those that are seen from the front, then those from both sides;
// of a shadow map at last those that cast with the faces that are seen.
export const DRAW_EYE=0,DRAW_SUN=2,DRAW_FACES=4,DRAW_BESIDE=5
// Of the word that holds how far a material can move a vertex, which is never
// less than nothing: this one is a mirror image of its mesh, as Three takes an
// object with a negative scale. Its triangles go the other way round.
export const TURNED=0x80000000
// Instance flags: in use, casts no shadow, has parts that stand still, has
// parts that move, has its place a frame ago in the record after it, and
// takes a pose: then all of it is as fine as its own sphere asks, which
// follows the pose, and in place of its matrix it names where its bones
// are now and where they were a frame ago. The upper five bits number the set it belongs to, which
// a view can leave out as a whole.
export const LIVE=1,NO_SHADOW=2,STILL=4,MOVING=8,PAIRED=16,POSED=32,SETS=27
// View flags: leave out what casts no shadow, and what lies in the part
// of the map that is kept; a camera with a vanishing point; only what
// stands still, or only what moves; mark the tiles of the map it touches;
// and write no list for the bins whose clusters are looked at part by part:
// who does that writes one of what can be seen (hidden-parts.js).
export const CASTERS=1,RETAINED=2,DEEP=4,ONLY_STILL=8,ONLY_MOVING=16,TOUCHES=32,PARTED=64

const forEach=code=>code.replaceAll('view.','all.view[v].')
const scene=/* wgsl */`
struct View {
  planes: array<vec4f, ${PLANES}>,
  kept: array<vec4f, 4>,
  front: vec4f,
  eye: vec3f, scale: f32,
  focus: vec3f, full: f32,
  light: vec3f, lightScale: f32,
  still: f32, near: f32, room: f32, least: f32,
  instances: u32, items: u32, visible: u32, indices: u32,
  flags: u32, bins: u32, sides: u32, without: u32,
  lamps: u32, texel: f32, anew: u32, soft: f32,
  sight: array<vec4f, 4>,
  // Where its own part of each list begins, and which workgroups of the
  // second and the last step are its own.
  itemsAt: u32, visibleAt: u32, indicesAt: u32, binsAt: u32,
  drawsAt: u32, countsAt: u32, cutFrom: u32, expandFrom: u32,
  // As many triangles as it can show (zero: do not ask), and how much
  // coarser it may get for that. How far from \`eye\` those are that look
  // through it, if they are several.
  enough: f32, coarsest: f32, spread: f32, pad: f32,
}
// many: how many views, and how many workgroups lie side by side in a dispatch
// of the second and of the last step.
struct All { many: vec4u, lamp: array<vec4f, ${LAMPS}>, view: array<View, ${AT_ONCE}> }
struct Instance { r0: vec4f, r1: vec4f, r2: vec4f, mesh: u32, model: u32, flags: u32, scale: f32, reach: f32, tint: u32, more: u32, last: u32, own: vec4f }
struct Mesh { sphere: vec4f, first: u32, levels: u32, groups: u32, many: u32 }
struct Level { first: u32, count: u32, own: f32, up: f32 }
struct Group { sphere: vec4f, err: f32, child: f32, least: f32, members: u32 }
@group(0) @binding(0) var<uniform> all: All;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
// The view this thread works for. Below, \`view.\` is that one.
var<private> v: u32;
fn place(n: Instance, p: vec3f) -> vec3f {
  let q = vec4f(p, 1.0);
  return vec3f(dot(n.r0, q), dot(n.r1, q), dot(n.r2, q));
}
// How far its material can move a vertex, in metres.
fn slack(n: Instance) -> f32 { return abs(unpack2x16float(n.more).y); }
// How far from the eye it is drawn in full.
fn full(n: Instance) -> f32 { return unpack2x16float(n.last).x; }
fn outside(centre: vec3f, radius: f32) -> bool {
  for (var k = 0u; k < view.sides; k++) {
    if (dot(view.planes[k].xyz, centre) + view.planes[k].w < -radius) { return true; }
  }
  return false;
}
// Wholly inside a part of a shadow map that is still there from before.
fn kept(centre: vec3f, radius: f32) -> bool {
  if ((view.flags & ${RETAINED}u) == 0u) { return false; }
  for (var k = 0u; k < 4u; k++) {
    if (dot(view.kept[k].xyz, centre) + view.kept[k].w < radius) { return false; }
  }
  return true;
}
// The error allowed on the near side of a sphere: what the eye may be
// shown there, less if a lamp is near, and at least a texel of the map or
// of a lamp's map. A scale of zero stands for a view whose pixels are the
// same size everywhere. The sun is no point: what stands outside of what the
// eye sees throws a shadow into it that is the softer the further it stands
// from there, and does not show more than that.
// loosen: more than that, when the lists have no room for so much. lit: it
// has a lamp so near that less is allowed. A negative radius asks for the
// most that is allowed anywhere in the sphere.
var<private> loosen: f32 = 1.0;
var<private> lit: bool = false;
fn loosened(bits: u32) -> f32 { return select(bitcast<f32>(bits), 1.0, bits == 0u); }
fn allowed(centre: vec3f, radius: f32) -> f32 {
  var e = view.still;
  if (view.scale > 0.0) { e = max(e, max(distance(centre, view.eye) - radius - view.spread, view.near) / view.scale); }
  e *= loosen;
  if (lit && radius >= 0.0) {
    let far = e;
    for (var k = 0u; k < view.lamps; k++) {
      let d = max(distance(centre, all.lamp[k].xyz) - radius, 0.0);
      e = min(e, max(d * ${LAMP_SHARE}, far * all.lamp[k].w));
    }
  }
  e = max(e, view.texel * loosen);
  if (view.lightScale > 0.0) { e = max(e, max(distance(centre, view.light) - radius, view.near) / view.lightScale * loosen); }
  if (view.soft > 0.0) {
    var away = 0.0;
    for (var k = 0u; k < 4u; k++) { away = max(away, -dot(view.sight[k].xyz, centre) - view.sight[k].w - radius); }
    e = max(e, away * view.soft);
  }
  return e;
}
const LIT = 0x80000000u;
`

// An atomic read costs as much as a write, and all of a card's threads
// would queue for one address. So what one step has counted the next reads
// as plain words, and counts elsewhere itself.
//
// again: the first three steps can run once more, if the lists had no room
// for all that was asked. A view that leaves something out has holes; one
// that is a little coarse for the few frames until its lists have grown
// looks like any other. Or if a piece of a map that is kept has more
// triangles than it can show. items[0] says whether to, and by how much the
// error allowed is loosened then (zero for not at all). Items begin at 1.
const redo='override again: bool = false;'

export const spreadShader=forEach(/* wgsl */`
${redo}
${scene}
@group(0) @binding(2) var<storage, read_write> counts: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read> meshes: array<Mesh>;
@group(0) @binding(4) var<storage, read> levels: array<Level>;
@group(0) @binding(5) var<storage, read_write> items: array<vec2u>;
@compute @workgroup_size(64) fn spread(@builtin(global_invocation_id) at: vec3u, @builtin(workgroup_id) group: vec3u) {
  let id = vec3u(at.x, group.y, group.z);
  v = id.z;
  let who = id.x + id.y * ${ROW*64}u;
  if (who >= view.instances) { return; }
  if (again) {
    if (items[view.itemsAt].x == 0u) { return; }
    loosen = loosened(items[view.itemsAt].y);
  }
  let n = instances[who];
  if ((n.flags & ${LIVE}u) == 0u || ((view.flags & ${CASTERS}u) != 0u && (n.flags & ${NO_SHADOW}u) != 0u)) { return; }
  if ((view.flags & ${ONLY_STILL}u) != 0u && (n.flags & ${STILL}u) == 0u) { return; }
  if ((view.flags & ${ONLY_MOVING}u) != 0u && (n.flags & ${MOVING}u) == 0u) { return; }
  if ((view.without & (1u << (n.flags >> 27u))) != 0u) { return; }
  // A negative reach ends at once, for what hands over to a picture of itself.
  if (n.reach != 0.0 && distance(vec3f(n.r0.w, n.r1.w, n.r2.w), view.focus) >= abs(n.reach)) { return; }
  let m = meshes[n.mesh];
  let posed = (n.flags & ${POSED}u) != 0u;
  let centre = select(place(n, m.sphere.xyz), n.own.xyz, posed);
  let radius = select(m.sphere.w * n.scale, n.own.w, posed);
  if (outside(centre, radius + slack(n)) || kept(centre, radius + slack(n))) { return; }
  // Between these the error allowed lies for all of the object, in the mesh's own units.
  let most = allowed(centre, -radius);
  for (var k = 0u; k < view.lamps; k++) {
    if ((distance(centre, all.lamp[k].xyz) - radius) * ${LAMP_SHARE} < most) { lit = true; break; }
  }
  var fine = allowed(centre, radius) / n.scale;
  let loose = select(most / n.scale, fine, posed);
  let whole = max(view.full, full(n));
  if (whole > 0.0 && distance(centre, view.focus) <= whole + radius) { fine = 0.0; }
  else if (radius * 2.0 < view.least * allowed(centre, 0.0)) { return; }
  atomicAdd(&counts[view.countsAt + 1u], 1u);
  // Bounded, whatever a record holds: a card that does not answer for two
  // seconds is taken from every page. No mesh has more than 49 levels.
  for (var l = 0u; l < min(m.levels, 64u); l++) {
    let level = levels[m.first + l];
    if (level.own > loose || level.up <= fine) { continue; }
    let many = min((level.count + ${ITEM_GROUPS-1}u) / ${ITEM_GROUPS}u, view.items);
    let at = atomicAdd(&counts[view.countsAt], many) + 1u;
    if (at + many > view.items) { return; }
    for (var k = 0u; k < many; k++) {
      let first = k * ${ITEM_GROUPS}u;
      items[view.itemsAt + at + k] = vec2u(select(who, who | LIT, lit), (level.first + first) | ((min(level.count - first, ${ITEM_GROUPS}u) - 1u) << 28u));
    }
  }
}`)

// A workgroup takes eight items.
export const cutShader=forEach(/* wgsl */`
${redo}
${scene}
@group(0) @binding(2) var<storage, read> counts: array<u32>;
@group(0) @binding(3) var<storage, read> clusters: array<u32>;
@group(0) @binding(4) var<storage, read> groups: array<Group>;
@group(0) @binding(5) var<storage, read> items: array<vec2u>;
@group(0) @binding(6) var<storage, read_write> visible: array<vec4u>;
@group(0) @binding(7) var<storage, read_write> bins: array<atomic<u32>>;
// The bin of every part of every model: its place in \`order\`, below.
@group(0) @binding(8) var<storage, read> parts: array<u32>;
// Nearer or further, in steps that double; a camera without a vanishing
// point has one step for each part of its depth.
fn shelfOf(p: vec3f) -> u32 {
  let along = dot(view.front.xyz, p) + view.front.w;
  return u32(clamp(select(along * ${SHELVES}.0, log2(max(along, 1.0)) + 1.0, (view.flags & ${DEEP}u) != 0u), 0.0, ${SHELVES-1}.0));
}
fn word(c: u32, i: u32) -> u32 { return clusters[c * ${CLUSTER_WORDS}u + i]; }
${markCode('view.planes','bins',{first:'view.binsAt'})}// A group's error over what is allowed where it stands: over one, too coarse.
fn excess(n: Instance, g: Group) -> f32 {
  let posed = (n.flags & ${POSED}u) != 0u;
  let centre = select(place(n, g.sphere.xyz), n.own.xyz, posed);
  let radius = select(g.sphere.w * n.scale, n.own.w, posed);
  let whole = max(view.full, full(n));
  if (whole > 0.0 && distance(centre, view.focus) <= whole + radius) { return 1e30; }
  return g.err * n.scale / allowed(centre, radius);
}
@compute @workgroup_size(64) fn cut(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let mine = group.x + group.y * all.many.y;
  while (v + 1u < all.many.x && mine >= all.view[v + 1u].cutFrom) { v++; }
  let index = (mine - view.cutFrom) * ${64/ITEM_GROUPS}u + local / ${ITEM_GROUPS}u;
  if (index >= min(counts[view.countsAt], view.items - 1u)) { return; }
  if (again) { loosen = loosened(items[view.itemsAt].y); }
  let item = items[view.itemsAt + index + 1u];
  let member = local % ${ITEM_GROUPS}u;
  if (member > (item.y >> 28u)) { return; }
  let who = item.x & ~LIT;
  lit = who != item.x;
  let n = instances[who];
  let g = groups[(item.y & 0x0fffffffu) + member];
  let posed = (n.flags & ${POSED}u) != 0u;
  let centre = select(place(n, g.sphere.xyz), n.own.xyz, posed);
  let radius = select(g.sphere.w * n.scale, n.own.w, posed);
  if (outside(centre, radius + slack(n)) || kept(centre, radius + slack(n))) { return; }
  let whole = max(view.full, full(n));
  let forced = whole > 0.0 && distance(centre, view.focus) <= whole + radius;
  let limit = allowed(centre, radius) / n.scale;
  // Good enough here: what it replaces is not drawn. And when not even the
  // finest of that can be good enough, something finer is. What is replaced
  // decides by its own spheres, anywhere within this one.
  if (!forced && (g.err <= limit || g.least * n.scale > allowed(centre, -radius))) { return; }
  // It starts to slide where the finest part of what is replaced was
  // itself switched in, at the latest.
  var slide = 0.0;
  if (!forced) {
    var room = view.room;
    if (g.child > 0.0) { room = clamp(g.err / g.child, 1.0001, view.room); }
    slide = clamp(1.0 - log(g.err / limit) / log(room), 0.0, 1.0);
  }
  let entry = who | (u32(slide * 255.0 + 0.5) << 24u);
  let first = g.members & 0xffffffu;
  var here = 0u;
  for (var c = first; c < first + (g.members >> 24u); c++) {
    let own = word(c, 8u);
    if (own != 0xffffffffu) { if (excess(n, groups[own]) > 1.0) { continue; } }
    let sphere = vec4f(bitcast<f32>(word(c, 0u)), bitcast<f32>(word(c, 1u)), bitcast<f32>(word(c, 2u)), bitcast<f32>(word(c, 3u)));
    let middle = select(place(n, sphere.xyz), n.own.xyz, posed);
    let reach = sphere.w * n.scale + slack(n);
    if (!posed && (outside(middle, reach) || kept(middle, reach))) { continue; }
    let slot = atomicAdd(&bins[view.binsAt], 1u);
    if (slot >= view.visible) { continue; }
    let triangles = word(c, 6u) >> 16u;
    let bin = min(parts[n.model + (word(c, 6u) & 0xffffu)], view.bins - 1u);
    let shelf = view.binsAt + ${HEAD}u + bin * ${SHELVES*2}u + shelfOf(middle);
    let at = atomicAdd(&bins[shelf], triangles);
    visible[view.visibleAt + slot] = vec4u(entry, c, at | (n.more & ${TURNED}u), shelf);
    if ((view.flags & ${TOUCHES}u) != 0u) { touch(middle, select(reach, n.own.w + slack(n), posed)); }
    here += triangles;
  }
  // Those that would be fewer if more were allowed. The last version of an
  // object only ever goes as a whole, once it is far smaller than a pixel.
  if (here > 0u && g.err < g.sphere.w * 3.0) { atomicAdd(&bins[view.binsAt + 1u], here); }
}`)

const eight=line=>Array.from({length:8},(_,j)=>line(j)).join('\n    ')
export const arrangeShader=forEach(/* wgsl */`
${redo}
${scene}
@group(0) @binding(2) var<storage, read_write> counts: array<u32>;
@group(0) @binding(3) var<storage, read_write> bins: array<vec4u>;
@group(0) @binding(4) var<storage, read_write> draws: array<u32>;
@group(0) @binding(5) var<storage, read_write> items: array<vec2u>;
// The bins in the order of their kinds: which draw is its own | kind << 24,
// and the last bit for those that are looked at part by part.
@group(0) @binding(6) var<storage, read> order: array<vec4u>;
fn drawn(which: u32, first: u32, end: u32) {
  let at = (view.drawsAt + which) * 5u;
  draws[at] = select(0u, min(end, view.indices) - first, first < min(end, view.indices));
  draws[at + 1u] = 1u;
  draws[at + 2u] = view.indicesAt + first;
  draws[at + 3u] = 0u;
  draws[at + 4u] = 0u;
}
// Puts the shelves of a bin one behind the other. near, far: how many
// triangles are on the first four of them and on the others.
fn laid(at: u32, near: vec4u, far: vec4u, which: u32, first: u32) -> u32 {
  let half = near.x + near.y + near.z + near.w;
  let next = first + (half + far.x + far.y + far.z + far.w) * 3u;
  bins[at] = vec4u(0u);
  bins[at + 1u] = vec4u(0u);
  let left = vec4u(select(0u, 0xffffffffu, (which >> 31u) != 0u && (view.flags & ${PARTED}u) != 0u));
  bins[at + 2u] = left | (first + vec4u(0u, near.x, near.x + near.y, near.x + near.y + near.z) * 3u);
  bins[at + 3u] = left | (first + (half + vec4u(0u, far.x, far.x + far.y, far.x + far.y + far.z)) * 3u);
  drawn((which & 0xffffffu) + ${BLOCKS}u, first, next);
  return next;
}
// One thread a view, that reads what lies in eight bins before it writes to
// any of them. Each wait for something that has been read takes some tenths
// of a microsecond, and there can be hundreds of bins.
@compute @workgroup_size(1) fn arrange(@builtin(workgroup_id) group: vec3u) {
  v = group.x;
  let redone = view.itemsAt;
  if (again && items[redone].x == 0u) { return; }
  // How many clusters there are to see, and how many triangles give way.
  let own = view.binsAt / 4u;
  let head = bins[own];
  let many = view.bins;
  var start = 0u;
  var edge: array<u32, ${KINDS+1}>;
  var kind = 0u;
  for (var i = 0u; i < many; i += 8u) {
    let at = own + ${HEAD/4}u + i * ${SHELVES/2}u;
    let which = array<vec4u, 2>(order[i / 4u], order[i / 4u + 1u]);
    ${eight(j=>`let near${j} = bins[at + ${j*SHELVES/2}u];
    let far${j} = bins[at + ${j*SHELVES/2+1}u];`)}
    ${eight(j=>`if (i + ${j}u >= many) { break; }
    for (; kind <= ((which[${j>>2}].${'xyzw'[j%4]} >> 24u) & 127u); kind++) { edge[kind] = start; }
    start = laid(at + ${j*SHELVES/2}u, near${j}, far${j}, which[${j>>2}].${'xyzw'[j%4]}, start);`)}
  }
  for (; kind <= ${KINDS}u; kind++) { edge[kind] = start; }
  // Bins whose depth is their shape and nothing else, drawn as one: from
  // the front or from both sides.
  drawn(${DRAW_EYE}u, edge[${FRONT_RECORDED}], edge[${BOTH_RECORDED}]);
  drawn(${DRAW_EYE+1}u, edge[${BOTH_RECORDED}], edge[${OTHER}]);
  drawn(${DRAW_SUN}u, edge[${FRONT_CASTS_RECORDED}], edge[${FRONT}]);
  drawn(${DRAW_SUN+1}u, edge[${BOTH_CAST_RECORDED}], edge[${BOTH}]);
  drawn(${DRAW_FACES}u, edge[${FACES_CAST}], edge[${BOTH_RECORDED}]);
  drawn(${DRAW_BESIDE}u, edge[${FRONT_CASTS}], edge[${FACES_CAST_RECORDED}]);
  drawn(${DRAW_BESIDE+1}u, edge[${BOTH_CAST}], edge[${OTHER}]);
  // Groups without room were not looked at, and clusters without were not
  // counted into any bin: there are more of what follows by as much.
  let count = view.countsAt;
  let groups = f32(counts[count] + 1u) / f32(view.items);
  let clusters = f32(head.x) * max(groups, 1.0) / f32(view.visible);
  let uncounted = max(groups, 1.0) * max(f32(head.x) / f32(view.visible), 1.0);
  // A piece with more triangles than it can show gives way at once, by the
  // rule that a view follows over time (yieldTo in scene.js): nobody has seen
  // it yet.
  var give = 1.0;
  if (!again && view.enough > 0.0) { give = clamp(pow(f32(head.y) * uncounted / view.enough, 0.42), 1.0, view.coarsest); }
  let fewer = pow(give, -1.36);
  // Was there room for all of it, or is there then? If not, what comes next
  // is coarser by as much as it takes.
  let asked = max(max(groups, clusters), f32(start) * uncounted / f32(view.indices)) * fewer;
  let now = select(0u, items[redone].y, again);
  let more = select(1.0, max(1.3, 1.25 * pow(asked, 0.8)), asked > 1.0) * give;
  items[redone] = select(vec2u(0u, now), vec2u(1u, bitcast<u32>(loosened(now) * more)), more > 1.03);
  // The most any choice asked for since the counts were last read, and if one
  // did not fit, so that none of those goes unnoticed. What gives way needs
  // no room: if a list ends before all of that is in it, the rest is known
  // from what was left out.
  let first = view.anew != 0u && !again;
  var came = array<u32, 6>(counts[count], head.x, start / 3u, start, counts[count + 1u], head.y);
  for (var k = 0u; k < 6u; k++) {
    counts[count + ${RESULTS}u + k] = came[k];
    if (k > 0u && k < 4u) { came[k] = u32(f32(came[k]) * fewer * select(uncounted, max(groups, 1.0), k == 1u)); }
    counts[count + ${MOST}u + k] = max(came[k], select(counts[count + ${MOST}u + k], 0u, first));
  }
  let was = select(counts[count + ${SHORT}u], 0u, first);
  counts[count + ${SHORT}u] = (was & 3u) | select((was & 4u) >> 1u, 0u, again) | select(0u, 5u, asked > 1.0);
  counts[count] = 0u;
  counts[count + 1u] = 0u;
  bins[own] = vec4u(0u);
}`)

export const expandShader=forEach(/* wgsl */`
${scene}@group(0) @binding(2) var<storage, read> counts: array<u32>;
@group(0) @binding(3) var<storage, read> clusters: array<u32>;
@group(0) @binding(4) var<storage, read> triangles: array<u32>;
@group(0) @binding(5) var<storage, read> visible: array<vec4u>;
@group(0) @binding(6) var<storage, read> bins: array<u32>;
@group(0) @binding(7) var<storage, read_write> indices: array<u32>;
// A workgroup takes two clusters: fewer threads to start, also for those
// that are not there.
@compute @workgroup_size(64) fn expand(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let mine = group.x + group.y * all.many.z;
  while (v + 1u < all.many.x && mine >= all.view[v + 1u].expandFrom) { v++; }
  let one = (mine - view.expandFrom) * ${EXPANDS}u + local % ${EXPANDS}u;
  if (one >= min(counts[view.countsAt + ${RESULTS+1}u], view.visible)) { return; }
  let slot = view.visibleAt + one;
  let entry = visible[slot];
  let shelf = bins[entry.w + ${SHELVES}u];
  if (shelf == 0xffffffffu) { return; }
  let c = entry.y * ${CLUSTER_WORDS}u;
  let count = clusters[c + 6u] >> 16u;
  let begin = clusters[c + 5u];
  let start = shelf + (entry.z & ~${TURNED}u) * 3u;
  // Of a mirror image the second corner and the third change places.
  let turned = entry.z >> 31u;
  let second = 8u << turned;
  let third = 16u >> turned;
  for (var t = local / ${EXPANDS}u; t < count; t += ${64/EXPANDS}u) {
    let w = triangles[begin + t];
    if (start + t * 3u + 2u >= view.indices) { return; }
    let at = view.indicesAt + start + t * 3u;
    indices[at] = (slot << 8u) | (w & 255u);
    indices[at + 1u] = (slot << 8u) | ((w >> second) & 255u);
    indices[at + 2u] = (slot << 8u) | ((w >> third) & 255u);
  }
}`)
