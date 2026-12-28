// Of the clusters that have been chosen for the eye, draw only what can be
// seen. Leaves and needles are small and lie over each other by the dozen: of
// all triangles that reach the screen in a wood half lie behind others on every
// pixel they could touch. A cluster of 128 is too large to be left out for that.
// So it is looked at in parts, of so many triangles that follow each other in it.
//
//   measure  the box around each part, once, when a cluster comes
//   glance   every visible cluster, before anything is drawn: would it have been
//            seen at all in the picture before this one? If not, it is held back
//            as one question
//   sieve    the parts of all others. Those that would have been seen are drawn
//            at once. For each of the rest there is a question
//   answer   once those are drawn, and with them all that is not sieved: a
//            pyramid of the depth that is there by now, and what it does not
//            hide is drawn as well
//
// Whatever is left out lies behind something nearer on every pixel it could
// touch, or touches the middle of none. So the picture is the same. What was seen
// a frame ago decides only how much of it is drawn before the question and how
// much after. (The same in two steps for grass: landscape/cover-hidden.js.)
//
// Only for what stands where its record says, or bends and shrinks by a rule that is
// known here (render/placement-motion.js): no bones, no rules of a game's own.
import {LessEqualDepth,Matrix4,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {CLUSTER_WORDS,MAX_TRIANGLES} from './mesh.js'
import {BLOCKS,HEAD,INSTANCE_WORDS,RESULTS,SHELVES} from './shaders.js'
import {FINEST_GAP} from './layers.js'
import {depthPyramid,hiddenCode,pyramidPipeline} from '../render/depth-pyramid.js'
import {motionOf} from '../render/placement-motion.js'
import {stemRule,windCode} from '../render/wind.js'

// How many triangles are a part, how many parts a cluster has, and how many
// clusters a workgroup takes that looks at them.
export const PART=8,PARTS=MAX_TRIANGLES/PART
const TOGETHER=64/PARTS
// How many bins can be sieved, in how many ways they can move, and the words before
// what is said of each bin.
const BINS=4096,MOTIONS=16,MOTION_WORDS=20,MOVES=60,WORDS=MOVES+MOTIONS*MOTION_WORDS
export {BINS as MOST_BINS,MOTIONS as MOST_MOTIONS}
// What is said of a bin: that it is sieved, by which rule it moves (0: none), and
// above that its own number, by which it is drawn.
const SIEVED=1,MOVED=2,NUMBER=64
// Of what is made of this: not where something else than a known rule does more to
// its corners than to place them, or where something else than depth decides what
// shows.
export const canBeSieved=m=>!(m.positionNode&&!motionOf(m.positionNode)||m.displacementMap||m.vertexNode||m.polygonOffset||m.stencilWrite||m.clippingPlanes?.length||m.wireframe)&&
  m.depthTest&&m.depthWrite&&m.depthFunc===LessEqualDepth
// The box of a part goes by steps of a 255th of the ball its cluster is in, and
// that is taken a little wider than it is.
const WIDER=1.002,STEP=2*WIDER/255

// Two words a part: the least x, y, z and the most of its corners, eight bits
// each, in both forms between which a cluster can be (nodes.js). The last bit is
// set once that is known.
export const measureShader=/* wgsl */`
// How many clusters, and which.
@group(0) @binding(0) var<storage, read> todo: array<u32>;
@group(0) @binding(1) var<storage, read> clusters: array<vec4u>;
@group(0) @binding(2) var<storage, read> triangles: array<u32>;
@group(0) @binding(3) var<storage, read> vertices: array<vec2u>;
@group(0) @binding(4) var<storage, read> rows: array<vec4u>;
@group(0) @binding(5) var<storage, read_write> boxes: array<vec2u>;
fn placeOf(w: vec4u, box: vec4f) -> vec3f {
  return vec3f(vec3u(w.x & 0x1fffffu, (w.x >> 21u) | ((w.y & 1023u) << 11u), (w.y >> 10u) & 0x1fffffu)) * box.w + box.xyz;
}
@compute @workgroup_size(${PARTS})
fn measure(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) part: u32) {
  if (group.x >= todo[0]) { return; }
  let c = todo[group.x + 1u];
  let ball = bitcast<vec4f>(clusters[c * ${CLUSTER_WORDS/4}u]);
  let head = clusters[c * ${CLUSTER_WORDS/4}u + 1u];
  let box = bitcast<vec4f>(rows[head.w]);
  var lo = vec3f(1e30);
  var hi = vec3f(-1e30);
  for (var t = part * ${PART}u; t < min((part + 1u) * ${PART}u, head.z >> 16u); t++) {
    let w = triangles[head.y + t];
    for (var k = 0u; k < 24u; k += 8u) {
      let pair = vertices[head.x + ((w >> k) & 255u)];
      let p = placeOf(rows[pair.x], box);
      let q = placeOf(rows[pair.y], box);
      lo = min(lo, min(p, q));
      hi = max(hi, max(p, q));
    }
  }
  let step = max(ball.w * ${STEP}, 1e-20);
  let first = vec3u(clamp(floor((lo - ball.xyz) / step + 127.49), vec3f(0.0), vec3f(255.0)));
  let last = vec3u(clamp(ceil((hi - ball.xyz) / step + 127.51), vec3f(0.0), vec3f(255.0)));
  boxes[c * ${PARTS}u + part] = vec2u(first.x | (first.y << 8u) | (first.z << 16u) | (last.x << 24u), last.y | (last.z << 8u) | 0x80000000u);
}`

const shared=hiddenCode+windCode+stemRule+/* wgsl */`
// Where a place beside the eye is in a picture: its pixel is (across, down)
// over away, and away is how far off it is. depth: what turns that into the
// depth of the picture, a + b / away, and the size of it.
struct Lens { across: vec4f, down: vec4f, away: vec4f, depth: vec4f }
// How plants rule: the wind and its clock as wind.js has them. From where their
// distance counts. How high a stem is, how it gives way and how far at most, and
// whether it does. From which distance to which they shrink, towards a place how
// high above their foot, and whether they do.
struct Motion { wind: vec4f, air: vec4f, focus: vec4f, bend: vec4f, taper: vec4f }
struct Look {
  now: Lens, before: Lens,
  // Where the draws stand, and the share of its reach at which a thing begins
  // to shrink. From where that is counted, and the nearest that is drawn.
  home: vec4f, focus: vec4f,
  visibleAt: u32, countsAt: u32, binsAt: u32, most: u32,
  // Where the questions begin, how many workgroups stand beside each other in
  // the first step, and how many above each other in the two that follow.
  asksAt: u32, across: u32, tall: u32, high: u32,
  known: u32, bins: u32, spare1: u32, spare2: u32,
  // What the counts of those two begin with.
  looked: vec4u, asked: vec4u,
  moves: array<Motion, ${MOTIONS}>,
  how: array<vec4u, ${BINS/4}>,
}
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var<uniform> pyramid: DepthPyramid;
@group(0) @binding(2) var picture: texture_depth_2d;
@group(0) @binding(3) var<storage, read> farthest: array<f32>;
@group(0) @binding(4) var<storage, read> visible: array<vec4u>;
@group(0) @binding(5) var<storage, read> clusters: array<vec4u>;
@group(0) @binding(6) var<storage, read> instances: array<vec4u>;
fn depthOf(lens: Lens, away: f32) -> f32 { return lens.depth.x + lens.depth.y / away; }
// What is said of the bin whose shelf this is.
fn howOf(shelf: u32) -> u32 {
  let place = (shelf - look.binsAt - ${HEAD}u) / ${SHELVES*2}u;
  if (place >= ${BINS}u) { return 0u; }
  return look.how[place >> 2u][place & 3u];
}
fn moveOf(how: u32) -> u32 { return (how / ${MOVED}u) & 31u; }
// How much nearer to the eye than it is a thing may be drawn that lies on
// another one (layers.js, and \`nearer\` in nodes.js).
fn nearerBy(bits: u32) -> f32 {
  return select(0.0, exp2(f32((bits >> 9u) & 63u) * 0.5) * ${FINEST_GAP}, (bits & 1u) != 0u);
}
// What a thing makes of its mesh: the lines of its matrix and where it stands,
// from where the draws do. A thing with an end shrinks into its own foot before
// it is left out. small: to what share it shrinks once it is bent, lean: which way
// that is, and how hard it blows (cvStem in render/wind.js).
struct Stand { x: vec3f, left: f32, y: vec3f, nearer: f32, z: vec3f, scale: f32, at: vec3f, bent: u32, lean: vec3f, small: f32 }
fn standOf(who: u32, rule: u32) -> Stand {
  let at = (who & 0xffffffu) * ${INSTANCE_WORDS/4}u;
  let r0 = bitcast<vec4f>(instances[at]);
  let r1 = bitcast<vec4f>(instances[at + 1u]);
  let r2 = bitcast<vec4f>(instances[at + 2u]);
  let scale = bitcast<f32>(instances[at + 3u].w);
  let more = instances[at + 4u];
  let origin = vec3f(r0.w, r1.w, r2.w);
  let reach = bitcast<f32>(more.x);
  let part = unpack2x16float(more.w).x;
  let left = select(1.0, 1.0 - smoothstep(reach * select(look.home.w, -part, part < 0.0), reach, distance(origin, look.focus.xyz)), reach > 0.0);
  var s = Stand(r0.xyz, left, r1.xyz, nearerBy(more.w >> 16u), r2.xyz, scale, origin - look.home.xyz, 0u, vec3f(0.0), 1.0);
  if (rule == 0u) { return s; }
  let m = look.moves[rule - 1u];
  // (In this order, as its corners have it. A plant sways by where exactly it is.)
  let root = s.at + look.home.xyz;
  let gone = select(0.0, smoothstep(m.taper.x, m.taper.y, distance(root, m.focus.xyz)), m.taper.w > 0.0);
  if (m.bend.w > 0.0) {
    s.bent = rule;
    s.lean = cvStem(root, m.wind, m.air);
    s.small = 1.0 - gone;
    return s;
  }
  s.at += vec3f(s.x.y, s.y.y, s.z.y) * (s.left * m.taper.z * gone);
  s.left *= 1.0 - gone;
  return s;
}
// What bends does so more, the higher it is. A part of it is looked at as if all of
// it leant as its middle does, and taken as much wider as its ends can be away from
// there. off: its middle, from its foot. high: how much higher or lower any of it is.
// wide: how far any of it is from its middle.
struct Lean { turn: mat3x3f, more: f32 }
fn leanOf(s: Stand, off: vec3f, high: f32, wide: f32) -> Lean {
  let m = look.moves[s.bent - 1u].bend;
  let far = length(off);
  let least = cvLean(off.y - high, far + wide, s.lean.z, m.x, m.y, m.z);
  let most = cvLean(off.y + high, max(far - wide, 0.0), s.lean.z, m.x, m.y, m.z);
  // Its angle changes by no more than 1.1 times its sine, which is at most .41. (A tenth
  // of a millimetre in a metre for what is rounded.)
  return Lean(cvTurn(s.lean.xy * (0.5 * (least + most))), (0.55 * length(s.lean.xy) * (most - least) + 0.0001) * (far + wide) * s.small);
}
// The first and the last pixel whose middle can lie between these. A sample is
// in the middle of a pixel. The margin of 1/50 holds the grid of the
// rasteriser and what the vertex stage rounds in another way.
fn firstOf(lo: vec2f) -> vec2f { return ceil(max(lo, vec2f(0.0)) - 0.52); }
fn lastOf(hi: vec2f) -> vec2f { return floor(min(hi, look.now.depth.zw) - 0.48); }
// The pixels that something can touch, its middle and where that is in the
// picture, how far off that is, and how far off its nearest point.
struct Sight { first: vec2f, last: vec2f, middle: vec4f, spot: vec2f, away: f32, least: f32 }
// The ball a cluster is in.
fn ballSeen(ball: vec4f, s: Stand) -> Sight {
  var off = vec3f(dot(s.x, ball.xyz), dot(s.y, ball.xyz), dot(s.z, ball.xyz)) * s.left;
  var deep = ball.w * s.scale * s.left * 1.001;
  if (s.bent != 0u) {
    let l = leanOf(s, off, deep, deep);
    off = l.turn * off * s.small;
    deep = deep * s.small + l.more;
  }
  let middle = vec4f(off + s.at, 1.0);
  let away = dot(look.now.away, middle);
  let spot = vec2f(dot(look.now.across, middle), dot(look.now.down, middle)) / away;
  let wide = vec2f(length(look.now.across.xyz - spot.x * look.now.away.xyz), length(look.now.down.xyz - spot.y * look.now.away.xyz)) * deep / max(away - deep, 1e-9);
  return Sight(firstOf(spot - wide), lastOf(spot + wide), middle, spot, away, away - deep - s.nearer);
}
// The box of a part, in the space of its mesh: no point of it is further from its
// middle, on the screen, than its three sides together.
fn boxSeen(ball: vec4f, box: vec2u, s: Stand) -> Sight {
  let lo = vec3f(vec3u(box.x & 255u, (box.x >> 8u) & 255u, (box.x >> 16u) & 255u));
  let hi = vec3f(vec3u(box.x >> 24u, box.y & 255u, (box.y >> 8u) & 255u));
  let step = ball.w * ${STEP};
  let p = ball.xyz + ((lo + hi) * 0.5 - 127.5) * step;
  var half = (hi - lo) * (0.5 * step * s.left);
  var off = vec3f(dot(s.x, p), dot(s.y, p), dot(s.z, p)) * s.left;
  // (What bends turns with its sides, so the picture is turned back for them.)
  var turn = mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);
  var more = 0.0;
  if (s.bent != 0u) {
    let sides = vec3f(dot(abs(s.x), half), dot(abs(s.y), half), dot(abs(s.z), half));
    let l = leanOf(s, off, sides.y, length(sides));
    turn = l.turn;
    more = l.more;
    off = turn * off * s.small;
    half *= s.small;
  }
  let middle = vec4f(off + s.at, 1.0);
  let away = dot(look.now.away, middle);
  let spot = vec2f(dot(look.now.across, middle), dot(look.now.down, middle)) / away;
  let across = look.now.across.xyz - spot.x * look.now.away.xyz;
  let down = look.now.down.xyz - spot.y * look.now.away.xyz;
  let b = look.now.away.xyz * turn;
  let a = across * turn;
  let d = down * turn;
  let deep = dot(abs(b.x * s.x + b.y * s.y + b.z * s.z), half) + length(b) * more;
  let wide = (vec2f(dot(abs(a.x * s.x + a.y * s.y + a.z * s.z), half), dot(abs(d.x * s.x + d.y * s.y + d.z * s.z), half)) + vec2f(length(a), length(d)) * more) / max(away - deep, 1e-9);
  return Sight(firstOf(spot - wide), lastOf(spot + wide), middle, spot, away, away - deep - s.nearer);
}
`
const looking=/* wgsl */`
// 0: it touches no pixel. 1: it is to be drawn. 2: in the picture before this one
// it would have been hidden, so ask again once there is something of this one. It
// is looked for where its middle was, and where a part of that was outside nobody
// knows.
fn judge(s: Sight) -> u32 {
  let near = look.focus.w;
  if (!(s.least > near)) { return 1u; }
  if (any(s.last < s.first)) { return 0u; }
  let old = dot(look.before.away, s.middle);
  let least = s.least + old - s.away;
  if (look.known == 0u || !(old > near) || !(least > near)) { return 1u; }
  let shift = round(vec2f(dot(look.before.across, s.middle), dot(look.before.down, s.middle)) / old - s.spot);
  let c = s.first + shift;
  let d = s.last + shift;
  if (any(c < vec2f(0.0)) || any(d >= look.before.depth.zw)) { return 1u; }
  return select(1u, 2u, hiddenBehind(pyramidTexels(vec2u(c), vec2u(d)), depthOf(look.before, least)));
}
`

export const glanceShader=shared+looking+/* wgsl */`
@group(0) @binding(7) var<storage, read> counts: array<u32>;
// First the clusters whose parts are to be looked at, each by one more than its
// number. Then the questions.
@group(0) @binding(8) var<storage, read_write> asks: array<u32>;
// Workgroups for the next step, and how many there are of what it takes.
@group(0) @binding(9) var<storage, read_write> looked: array<atomic<u32>, 4>;
@group(0) @binding(10) var<storage, read_write> asked: array<atomic<u32>, 4>;
var<workgroup> looks: atomic<u32>;
var<workgroup> holds: atomic<u32>;
var<workgroup> begin: vec2u;
@compute @workgroup_size(64)
fn glance(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let one = (group.x + group.y * look.across) * 64u + local;
  var is = 0u;
  if (one < min(counts[look.countsAt + ${RESULTS+1}u], look.most)) {
    let entry = visible[look.visibleAt + one];
    let how = howOf(entry.w);
    if ((how & ${SIEVED}u) != 0u) {
      is = judge(ballSeen(bitcast<vec4f>(clusters[entry.y * ${CLUSTER_WORDS/4}u]), standOf(entry.x, moveOf(how))));
    }
  }
  var place = 0u;
  if (is == 1u) { place = atomicAdd(&looks, 1u); }
  if (is == 2u) { place = atomicAdd(&holds, 1u); }
  workgroupBarrier();
  if (local == 0u) {
    let a = atomicLoad(&looks);
    let b = atomicLoad(&holds);
    var at = vec2u(0u);
    if (a > 0u) {
      at.x = atomicAdd(&looked[3], a);
      atomicMax(&looked[0], (at.x + a + ${TOGETHER}u * look.tall - 1u) / (${TOGETHER}u * look.tall));
    }
    if (b > 0u) {
      at.y = atomicAdd(&asked[3], b);
      atomicMax(&asked[0], (at.y + b + 64u * look.high - 1u) / (64u * look.high));
    }
    begin = at;
  }
  workgroupBarrier();
  if (is == 1u) { asks[begin.x + place] = one + 1u; }
  if (is == 2u) { asks[look.asksAt + begin.y + place] = one | 0x80000000u; }
}`

const drawing=/* wgsl */`
@group(0) @binding(7) var<storage, read> boxes: array<vec2u>;
@group(0) @binding(8) var<storage, read> triangles: array<u32>;
@group(0) @binding(9) var<storage, read_write> indices: array<vec4u>;
// Five words a bin, three times: what is drawn at once, what later, and what the
// whole of it would be.
@group(0) @binding(10) var<storage, read_write> args: array<atomic<u32>>;
// The corners of a triangle. Of a mirror image the second and the third change
// places.
fn cornersOf(t: u32, turned: u32) -> vec3u {
  let w = triangles[t];
  return vec3u(w, w >> (8u << turned), w >> (16u >> turned)) & vec3u(255u);
}
// Puts triangles of a cluster into the list, whose numbers begin at \`at\` and go
// up to \`end\`: \`many\` from \`first\` on, and what follows them from \`next\` on. Four
// numbers go there at once. One by one they took twice as long, as each is a
// write of its own to the card. So \`cell\` and \`till\` say which fours.
fn lay(cell: u32, till: u32, at: u32, end: u32, slot: u32, first: u32, many: u32, next: u32, turned: u32) {
  let name = slot << 8u;
  for (var c = cell; c < till; c++) {
    let i = i32(c * 4u) - i32(at);
    let t = u32(max(i, 0)) / 3u;
    let k = i - i32(t * 3u);
    let a = cornersOf(select(next + t - many, first + t, t < many), turned);
    let b = cornersOf(select(next + t + 1u - many, first + t + 1u, t + 1u < many), turned);
    if (i >= 0 && c * 4u + 4u <= end) {
      indices[c] = vec4u(name) | select(select(vec4u(a.z, b), vec4u(a.yz, b.xy), k == 1), vec4u(a, b.x), k == 0);
      continue;
    }
    // The first four and the last may belong to others as well.
    for (var j = 0; j < 4; j++) {
      let n = k + j;
      if (n < 0 || c * 4u + u32(j) >= end) { continue; }
      indices[c][j] = name | select(b[u32(n) % 3u], a[u32(n) % 3u], n < 3);
    }
  }
}
`

export const sieveShader=shared+looking+drawing+/* wgsl */`
@group(0) @binding(11) var<storage, read_write> asks: array<u32>;
@group(0) @binding(12) var<storage, read_write> asked: array<atomic<u32>, 4>;
// One bit a part: those that are drawn, and those that are asked about.
var<workgroup> shown: array<atomic<u32>, ${TOGETHER}>;
var<workgroup> held: array<atomic<u32>, ${TOGETHER}>;
// Where the indices of each cluster begin and how many there may be, and where
// its questions do.
var<workgroup> begin: array<vec2u, ${TOGETHER}>;
var<workgroup> answers: array<u32, ${TOGETHER}>;
@compute @workgroup_size(64)
fn sieve(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let part = local % ${PARTS}u;
  let own = local / ${PARTS}u;
  let one = asks[(group.x * look.tall + group.y) * ${TOGETHER}u + own];
  var entry = vec4u(0u);
  var head = vec4u(0u);
  if (one != 0u) {
    entry = visible[look.visibleAt + one - 1u];
    head = clusters[entry.y * ${CLUSTER_WORDS/4}u + 1u];
  }
  let count = head.z >> 16u;
  var is = 0u;
  if (part * ${PART}u < count) {
    let box = boxes[entry.y * ${PARTS}u + part];
    is = 1u;
    if ((box.y >> 31u) != 0u) { is = judge(boxSeen(bitcast<vec4f>(clusters[entry.y * ${CLUSTER_WORDS/4}u]), box, standOf(entry.x, moveOf(howOf(entry.w))))); }
    if (is == 1u) { atomicOr(&shown[own], 1u << part); }
    if (is == 2u) { atomicOr(&held[own], 1u << part); }
  }
  workgroupBarrier();
  let drawn = atomicLoad(&shown[own]);
  let back = atomicLoad(&held[own]);
  if (part == 0u && drawn != 0u) {
    // Only the last part of a cluster can have fewer.
    let last = (count - 1u) / ${PART}u;
    let n = countOneBits(drawn) * ${PART}u - select(0u, (last + 1u) * ${PART}u - count, ((drawn >> last) & 1u) != 0u);
    let bin = howOf(entry.w) / ${NUMBER}u;
    let all = (look.bins * 2u + bin) * 5u;
    let limit = atomicLoad(&args[all]);
    let first = atomicLoad(&args[all + 2u]);
    let k = atomicAdd(&args[bin * 5u], n * 3u);
    if (k == 0u) {
      atomicStore(&args[bin * 5u + 1u], 1u);
      atomicStore(&args[bin * 5u + 2u], first);
    }
    // Its list was cut short. Only what goes beyond the end is taken back, so
    // that nobody finds a place there in the meantime.
    if (k + n * 3u > limit) { atomicSub(&args[bin * 5u], k + n * 3u - max(k, limit)); }
    begin[own] = vec2u(first + k, max(k, limit) - k);
  }
  if (local == 0u) {
    var many = 0u;
    for (var j = 0u; j < ${TOGETHER}u; j++) { many += countOneBits(atomicLoad(&held[j])); }
    if (many > 0u) {
      var at = atomicAdd(&asked[3], many);
      atomicMax(&asked[0], (at + many + 64u * look.high - 1u) / (64u * look.high));
      for (var j = 0u; j < ${TOGETHER}u; j++) { answers[j] = at; at += countOneBits(atomicLoad(&held[j])); }
    }
  }
  workgroupBarrier();
  let before = (1u << part) - 1u;
  if (is == 2u) { asks[look.asksAt + answers[own] + countOneBits(back & before)] = (one - 1u) | (part << 24u); }
  if (is == 1u) {
    // Each fills the fours that begin in its own part, the last of them with what
    // the next part that is drawn begins with.
    let list = begin[own];
    let rank = countOneBits(drawn & before);
    let at = list.x + rank * ${PART*3}u;
    let next = firstTrailingBit(drawn & ~(before | (1u << part)));
    let ends = next == 0xffffffffu;
    let end = list.x + min(list.y, (rank * ${PART}u + select(${PART+1}u, min(${PART}u, count - part * ${PART}u), ends)) * 3u);
    lay(select((at + 3u) >> 2u, at >> 2u, rank == 0u), select((at + ${PART*3+3}u) >> 2u, (end + 3u) >> 2u, ends), at, end,
      look.visibleAt + one - 1u, head.y + part * ${PART}u, ${PART}u, head.y + next * ${PART}u, entry.z >> 31u);
  }
}`

export const answerShader=shared+drawing+/* wgsl */`
@group(0) @binding(11) var<storage, read> asks: array<u32>;
@group(0) @binding(12) var<storage, read> asked: array<u32, 4>;
@compute @workgroup_size(64)
fn answer(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let i = (group.x * look.high + group.y) * 64u + local;
  if (i >= asked[3]) { return; }
  let ask = asks[look.asksAt + i];
  let whole = (ask >> 31u) != 0u;
  let part = (ask >> 24u) & 127u;
  let slot = look.visibleAt + (ask & 0xffffffu);
  let entry = visible[slot];
  let ball = bitcast<vec4f>(clusters[entry.y * ${CLUSTER_WORDS/4}u]);
  let head = clusters[entry.y * ${CLUSTER_WORDS/4}u + 1u];
  let how = howOf(entry.w);
  let stand = standOf(entry.x, moveOf(how));
  var s: Sight;
  if (whole) { s = ballSeen(ball, stand); } else { s = boxSeen(ball, boxes[entry.y * ${PARTS}u + part], stand); }
  // Two of the finest steps of depth for what is rounded.
  if (s.least > look.focus.w && hiddenBehind(pyramidTexels(vec2u(s.first), vec2u(s.last)), depthOf(look.now, s.least) - 0.00000012)) { return; }
  let count = head.z >> 16u;
  let k = select(part * ${PART}u, 0u, whole);
  let n = select(min(count - k, ${PART}u), count, whole);
  // They follow those of the same bin that are drawn already.
  let bin = how / ${NUMBER}u;
  let all = (look.bins * 2u + bin) * 5u;
  let limit = atomicLoad(&args[all]);
  let first = atomicLoad(&args[all + 2u]);
  let used = atomicLoad(&args[bin * 5u]);
  let a = (look.bins + bin) * 5u;
  let more = atomicAdd(&args[a], n * 3u);
  if (more == 0u) {
    atomicStore(&args[a + 1u], 1u);
    atomicStore(&args[a + 2u], first + used);
  }
  let to = used + more;
  if (to + n * 3u > limit) { atomicSub(&args[a], to + n * 3u - max(to, limit)); }
  let at = first + to;
  let end = first + min(to + n * 3u, limit);
  lay(at >> 2u, (end + 3u) >> 2u, at, end, slot, head.y + k, n, 0u, entry.z >> 31u);
}`

// Why this device or this view does without, or null.
export const hiddenFallback=device=>device.limits.maxStorageBuffersPerShaderStage<10?'Too few storage buffers':null

const programs=new WeakMap()
export function hiddenPipelines(device){
  let made=programs.get(device)
  if(!made){
    const build=([name,code])=>device.createComputePipelineAsync({label:'virtual '+name,layout:'auto',compute:{module:device.createShaderModule({label:'virtual '+name,code}),entryPoint:name}})
    made=Promise.all([...Object.entries({measure:measureShader,glance:glanceShader,sieve:sieveShader,answer:answerShader}).map(build),pyramidPipeline(device)])
      .then(([measure,glance,sieve,answer,pyramid])=>({measure,glance,sieve,answer,pyramid}))
    programs.set(device,made)
    made.catch(()=>programs.delete(device))
  }
  return made
}
// Something may still be drawn from the old one in this frame.
const drop=(device,buffer)=>{if(buffer)device.queue.onSubmittedWorkDone().then(()=>buffer.destroy())}
// As many workgroups side by side as a dispatch may have, or few enough that no
// row of them is left half empty.
const across=n=>n?Math.ceil(n/Math.ceil(n/65535)):1

// How many clusters are measured in one picture. The parts of the others are all
// drawn until then.
const AT_ONCE=2**14
// The boxes around the parts of all clusters of a world (scene.js), for all who
// look at it. `bring` measures those that have come since the last time.
export function partBoxes(device,pipeline,scene){
  const U=GPUBufferUsage,{arrived}=scene,names=new Uint32Array(AT_ONCE+1)
  const todo=device.createBuffer({label:'Virtual parts to measure',size:names.byteLength,usage:U.STORAGE|U.COPY_DST})
  let buffer=null,size=0,left=[]
  arrived.list=[[0,scene.pools.clusters.top]]
  return {
    get buffer(){return buffer},get bytes(){return (buffer?.size??0)+todo.size},
    get left(){return left.reduce((s,[,n])=>s+n,0)},
    bring(encoder){
      const {clusters,triangles,vertices,rows}=scene.pools
      if(clusters.size!==size){
        const old=buffer
        size=clusters.size
        buffer=device.createBuffer({label:'Virtual parts',size:size*PARTS*8,usage:U.STORAGE|U.COPY_SRC|U.COPY_DST})
        if(old){encoder.copyBufferToBuffer(old,0,buffer,0,Math.min(old.size,buffer.size));drop(device,old)}
      }
      // (Some may have gone again, and the end of it with them.)
      const held=list=>list.map(([from,n])=>[from,Math.min(n,size-from)]).filter(([,n])=>n>0)
      const news=held(arrived.list)
      // Where others were before, their boxes are no longer good.
      for(const [from,n] of news)encoder.clearBuffer(buffer,from*PARTS*8,n*PARTS*8)
      left=[...held(left),...news]
      arrived.list=[]
      if(!left.length)return
      let count=0
      while(left.length&&count<AT_ONCE){
        const one=left[0],n=Math.min(one[1],AT_ONCE-count)
        for(let k=0;k<n;k++)names[++count]=one[0]+k
        one[0]+=n;one[1]-=n
        if(!one[1])left.shift()
      }
      names[0]=count
      device.queue.writeBuffer(todo,0,names,0,count+1)
      const pass=encoder.beginComputePass({label:'virtual measure'})
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,device.createBindGroup({label:'virtual measure',layout:pipeline.getBindGroupLayout(0),
        entries:[todo,clusters.buffer,triangles.buffer,vertices.buffer,rows.buffer,buffer].map((b,binding)=>({binding,resource:{buffer:b}}))}))
      pass.dispatchWorkgroups(count)
      pass.end()
    },
    dispose(){arrived.list=null;buffer?.destroy();todo.destroy();buffer=null}}
}

// What is in one place in both pictures has to be found by what it was near in
// the last one. After a jump nothing is.
const LEAP=2,SWING=.9

const LEAST=5e5,EACH=10,EVERY=32,REST=240
export const pays=({left,looked},did)=>left>(did?.8:1)*(LEAST+EACH*looked)
// Could it, with so many triangles in all?
export const canPay=n=>n>LEAST

// What one eye keeps for this. scene: the clusters (scene.js). boxes: partBoxes.
export function hiddenParts(device,pipelines,scene,boxes){
  const U=GPUBufferUsage,settings=device.createBuffer({label:'Virtual look',size:(WORDS+BINS)*4,usage:U.UNIFORM|U.COPY_DST|U.COPY_SRC}),pyramid=depthPyramid(device,pipelines.pyramid)
  const [looked,asked]=['looked at','asked'].map(name=>device.createBuffer({label:'Virtual clusters '+name,size:16,usage:U.STORAGE|U.INDIRECT|U.COPY_DST|U.COPY_SRC}))
  const words=new Uint32Array(WORDS+BINS),f=new Float32Array(words.buffer)
  const now=new Matrix4(),before=new Matrix4(),rows=new Matrix4(),eye=new Vector3(),stood=new Vector3(),front=new Vector3(),faced=new Vector3()
  let args=null,asks=null,room=0,bins=0,depth=null,picture=null,groups={},grouped='',threads=0,open=false,wide=0,high=0,former=null,drawsAt=0
  // turns: pictures since it was begun or tried again, rest: how many more it is left
  // out for. reader: where its counts come back, copied: of which bins, busy: they
  // are on their way. told: what they said last, wants: who else waits for them.
  let turns=0,rest=0,worth=null,reader=null,copied=null,busy=false,told=null,wants=[],seen=null
  function lens(at,clip,home,a,b,w,h){
    const e=rows.multiplyMatrices(clip,home).elements
    for(let k=0;k<4;k++){
      const x=e[k*4],y=e[k*4+1],d=e[k*4+3]
      f[at+k]=.5*w*(x+d);f[at+4+k]=.5*h*(d-y);f[at+8+k]=d
    }
    f[at+12]=a;f[at+13]=b;f[at+14]=w;f[at+15]=h
  }
  function bound(name){
    const key=[scene.generation,scene.laid].join()
    if(grouped!==key||groups.farthest!==pyramid.buffer||groups.args!==args||groups.asks!==asks||groups.boxes!==boxes.buffer)groups={farthest:pyramid.buffer,args,asks,boxes:boxes.buffer}
    grouped=key
    const known=groups[name]
    if(known?.picture===pyramid.picture)return known.group
    const {pools:p,lists,fixed}=scene
    const list=[settings,pyramid.settings,pyramid.picture,pyramid.buffer,lists.visible.buffer,p.clusters.buffer,p.instances.buffer,
      ...name==='glance'?[fixed.counts,asks,looked,asked]:[boxes.buffer,p.triangles.buffer,lists.indices.buffer,args,asks,asked]]
    const group=device.createBindGroup({label:'virtual '+name,layout:pipelines[name].getBindGroupLayout(0),entries:list.map((r,binding)=>({binding,resource:r===pyramid.picture?r:{buffer:r}}))})
    groups[name]={picture:pyramid.picture,group}
    return group
  }
  // One of the rules by which things move, as it is in this picture.
  function tell({eye,taper,bend},k){
    const at=MOVES+k*MOTION_WORDS
    f.fill(0,at,at+MOTION_WORDS)
    if(bend){
      bend.wind.value.toArray(f,at);bend.air.value.toArray(f,at+4)
      f[at+12]=bend.height;f[at+13]=bend.response;f[at+14]=bend.motion;f[at+15]=1
    }
    if(taper){eye.toArray(f,at+8);f[at+16]=taper.near;f[at+17]=taper.far;f[at+18]=taper.pivot;f[at+19]=1}
  }
  // The counts have been copied in a picture that has gone to the card by now.
  function read(){
    const from=reader,{list,n}=copied
    copied=null;busy=true
    from.mapAsync(GPUMapMode.READ).then(()=>{
      const all=new Uint32Array(from.getMappedRange()),of=at=>b=>all[(at+b)*5]/3
      const [first,second,whole]=[of(0),of(n),of(n*2)],sum=f=>list.reduce((s,b)=>s+f(b),0)
      told={triangles:sum(whole),left:sum(whole)-sum(first)-sum(second),later:sum(second),looked:all[n*15+3],asked:all[n*15+7],
        bins:wants.length?list.map(b=>({bin:b,whole:whole(b),first:first(b),second:second(b)})):null}
      from.unmap()
      busy=false
      worth=pays(told,!!worth)
      if(!worth&&!wants.length)rest=REST
      for(const tell of wants.splice(0))tell(told)
    }).catch(()=>{busy=false})
  }
  return {
    // For a picture that is about to be drawn: is it to be sieved? always: whether
    // or not that pays.
    turn(always=false){
      if(always){rest=0;return true}
      if(rest&&!--rest)turns=0
      return !rest
    },
    // What was left out some pictures ago, in triangles: {triangles, left, later,
    // looked, asked}.
    get told(){return told},
    // The draws of the first half, five words for each bin by its number, and
    // after `bins` of them those of the second.
    get args(){return args},get bins(){return bins},
    get bytes(){return settings.size+32+(args?.size??0)+(asks?.size??0)+pyramid.bytes},
    get known(){return !!words[48]},
    // Room for so many bins, before anybody asks for the draws.
    fit(n){
      if(n<=bins)return
      bins=Math.max(64,2**Math.ceil(Math.log2(n*1.25)))
      drop(device,args)
      args=device.createBuffer({label:'Virtual parts drawn',size:bins*3*20,usage:U.STORAGE|U.INDIRECT|U.COPY_DST|U.COPY_SRC})
    },
    // The picture that is about to be drawn. texture: its picture of depth, which
    // still shows the last one. sieved: the bins that are, each with the rule by
    // which its things move (motionOf) or null, not more than MOST_MOTIONS rules.
    // home: where its draws stand. focus, ease: as the vertices have them (nodes.js).
    see({view,camera,home,focus,ease,texture,width,height,sieved}){
      if(texture!==depth||width!==wide||height!==high){
        depth=texture;wide=width;high=height
        picture=texture?.createView()??null
        pyramid.forget();pyramid.resize(width,height)
        former=null
      }
      const {elements:p}=camera.projectionMatrix
      now.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      eye.setFromMatrixPosition(camera.matrixWorld)
      front.setFromMatrixColumn(camera.matrixWorld,2)
      lens(0,now,home,-p[10],p[14],width,height)
      if(copied)read()
      turns++
      const close=former&&pyramid.valid&&eye.distanceTo(stood)<LEAP&&front.dot(faced)>SWING
      if(close)lens(16,before,home,...former,width,height)
      f[32]=home.elements[12];f[33]=home.elements[13];f[34]=home.elements[14];f[35]=ease
      f[36]=focus.x;f[37]=focus.y;f[38]=focus.z;f[39]=camera.near
      const {places}=view,most=Math.min(view.room.visible,view.threads.visible)
      // A place for each cluster of its list, and for a question about each part.
      if(most>room){
        drop(device,asks)
        room=Math.ceil(most*1.1/4096)*4096
        asks=device.createBuffer({label:'Virtual questions',size:room*(PARTS+1)*4,usage:U.STORAGE|U.COPY_DST|U.COPY_SRC})
      }
      threads=most;drawsAt=places.draws
      const tall=Math.max(1,Math.ceil(most/TOGETHER/65535)),deep=Math.max(1,Math.ceil(most*PARTS/64/65535))
      words.set([places.visible,places.counts,places.bins,most,room,across(Math.ceil(most/64)),tall,deep,+!!close,bins,0,0,0,tall,1,0,0,deep,1,0],40)
      const {order}=scene,n=Math.min(order.length,BINS),moves=[]
      for(let i=0;i<n;i++){
        const b=order[i],motion=sieved.get(b)
        let k=motion?moves.indexOf(motion):-1
        if(motion&&k<0)k=moves.push(motion)-1
        words[WORDS+i]=(motion===undefined?0:SIEVED)|(k+1)*MOVED|b*NUMBER
      }
      moves.forEach(tell)
      device.queue.writeBuffer(settings,0,words,0,WORDS+n)
      seen=sieved
      open=true
    },
    sieve(encoder){
      boxes.bring(encoder)
      encoder.clearBuffer(args,0,bins*40)
      if(!threads)return
      encoder.copyBufferToBuffer(scene.fixed.draws,(drawsAt+BLOCKS)*20,args,bins*40,scene.bins*20)
      encoder.clearBuffer(asks,0,Math.ceil(threads/TOGETHER)*TOGETHER*4)
      encoder.copyBufferToBuffer(settings,52*4,looked,0,16)
      encoder.copyBufferToBuffer(settings,56*4,asked,0,16)
      const pass=encoder.beginComputePass({label:'virtual sieve'}),n=Math.ceil(threads/64),row=across(n)
      pass.setPipeline(pipelines.glance)
      pass.setBindGroup(0,bound('glance'))
      pass.dispatchWorkgroups(row,Math.ceil(n/row))
      pass.setPipeline(pipelines.sieve)
      pass.setBindGroup(0,bound('sieve'))
      pass.dispatchWorkgroupsIndirect(looked,0)
      pass.end()
    },
    // Between the two halves, once a picture. texture: the picture of depth
    // that the first half is in.
    answer(encoder,texture){
      if(!open)return
      open=false
      if(texture!==depth){depth=texture;picture=texture.createView()}
      const pass=encoder.beginComputePass({label:'virtual answer'})
      pyramid.build(pass,picture)
      if(threads){
        pass.setPipeline(pipelines.answer)
        pass.setBindGroup(0,bound('answer'))
        pass.dispatchWorkgroupsIndirect(asked,0)
      }
      pass.end()
      before.copy(now);former=[f[12],f[13]];stood.copy(eye);faced.copy(front)
      // (Of a picture after a jump nothing was known, and all of it was drawn.)
      if(words[48]&&!copied&&!busy&&(turns%EVERY===2||wants.length)){
        if(reader?.size!==args.size+32){
          reader?.destroy()
          reader=device.createBuffer({label:'Virtual parts counted',size:args.size+32,usage:U.MAP_READ|U.COPY_DST})
        }
        encoder.copyBufferToBuffer(args,0,reader,0,args.size)
        encoder.copyBufferToBuffer(looked,0,reader,args.size,16)
        encoder.copyBufferToBuffer(asked,0,reader,args.size+16,16)
        copied={list:[...seen.keys()],n:bins}
      }
    },
    get waits(){return open},
    // The counts of the next picture that has any, also those of each bin.
    count:()=>new Promise(tell=>{wants.push(tell)}),
    dispose(){for(const b of [settings,looked,asked,args,asks,reader])b?.destroy();pyramid.dispose();args=asks=reader=copied=null}}
}
