// Block compression on the card: four by four texels in sixteen bytes, a
// quarter of what they take otherwise. A picture that is read in fewer bytes
// is read faster, and most of what fills a card's memory is pictures.
//
//   const pack=blockEncoder(device)        // null where the card has none
//   const job=pack.encode(commands,{source,target,layer,to})
//   device.queue.submit([commands.finish()]);job.release()
//
// source: an rgba8 texture as a 2d array, with its levels; target: one of the
// same size in bc7 (colours, `opaque` when its alpha says nothing) or in bc5
// (a normal map, kept as the two slopes of its direction: they have nothing
// to do with each other, and bc7 loses twice as much of them).
//
// bc7: every block is tried with one group of texels, with one channel by
// itself, and with two groups in each of the 64 ways the format can part
// them, ranked by what a line through each group leaves over. Kept is what is
// closest once the card has decoded it. No loop below runs over texels: they
// lie in matrices, a channel each, so that nothing leaves the registers.

// Bit i: texel i belongs to the second group.
const parts=[0xcccc,0x8888,0xeeee,0xecc8,0xc880,0xfeec,0xfec8,0xec80,0xc800,0xffec,0xfe80,0xe800,0xffe8,0xff00,0xfff0,0xf000,
  0xf710,0x008e,0x7100,0x08ce,0x008c,0x7310,0x3100,0x8cce,0x088c,0x3110,0x6666,0x366c,0x17e8,0x0ff0,0x718e,0x399c,
  0xaaaa,0xf0f0,0x5a5a,0x33cc,0x3c3c,0x55aa,0x9696,0xa55a,0x73ce,0x13c8,0x324c,0x3bdc,0x6996,0xc33c,0x9966,0x0660,
  0x0272,0x04e4,0x4e40,0x2720,0xc936,0x936c,0x39c6,0x639c,0x9336,0x9cc6,0x817e,0xe718,0xccf0,0x0fcc,0x7744,0xee22]
// The texel of the second group whose index is stored with a bit less.
const anchors=[15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,2,8,2,2,8,8,15,2,8,2,2,8,8,2,2,
  15,15,6,8,2,8,15,15,2,8,2,2,2,15,15,6,6,2,6,8,15,15,2,2,15,15,15,15,15,2,2,15]

const row=[0,1,2,3],each=(f,join='\n  ')=>row.map(f).join(join),sum=f=>'('+row.map(f).join(' + ')+')'
const head=`
struct Job { size: vec2<u32>, texels: vec2<u32>, level: u32, layer: u32, row: u32, start: u32, flags: u32, a: u32, b: u32, c: u32 }
@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var source: texture_2d_array<f32>;
@group(0) @binding(2) var<storage, read_write> blocks: array<vec4<u32>>;
const ONE = vec4<f32>(1.0);
const NONE = vec4<f32>(0.0);
// The bytes of the picture. A small level is filled up with its own edge.
fn bytes(block: vec2<u32>, i: u32) -> vec4<f32> {
  var c = textureLoad(source, min(block * 4u + vec2<u32>(i & 3u, i >> 2u), job.texels - 1u), job.layer, job.level);
  // Where the card made linear light of them, back to what they were.
  if ((job.flags & 1u) == 1u) { c = vec4<f32>(select(1.055 * pow(max(c.rgb, vec3<f32>(1e-6)), vec3<f32>(1.0 / 2.4)) - 0.055, c.rgb * 12.92, c.rgb <= vec3<f32>(0.0031308)), c.a); }
  return floor(c * 255.0 + 0.5);
}
`

// names: the channels that count.
function colours(opaque){
  const names=opaque?['R','G','B']:['R','G','B','A'],pairs=names.flatMap((a,i)=>names.slice(i).map((b,j)=>[a,b,i,i+j]))
  const own=opaque?'vec4<f32>(1.0, 1.0, 1.0, 0.0)':'ONE',over=f=>names.map(f).join(' + ')
  const alpha=opaque?', 255.0':''
  return head+`
const PARTS = array<u32, 64>(${parts.map(v=>v+'u').join(',')});
const ANCHORS = array<u32, 64>(${anchors.map(v=>v+'u').join(',')});
// How a mode stores the end of a ramp.
const SEVEN_BIT = 0u;   // modes 3 and 6: 7 bits and one that the channels of an end share
const SIX_BIT = 1u;     // mode 1: 6 bits and one that both ends share
const FIVE_COLOUR = 2u; // mode 5
const FIVE_SINGLE = 3u;
const FOUR_COLOUR = 4u; // mode 4
const FOUR_SINGLE = 5u;

${names.map(n=>`var<private> ${n}: mat4x4<f32>;`).join('\n')}

struct Ends { a: vec4<f32>, b: vec4<f32> }
struct Trial { error: f32, index: mat4x4<f32> }
struct Ramp { error: f32, a: vec4<f32>, b: vec4<f32>, extra: vec2<f32>, index: mat4x4<f32> }

fn quantised(v: vec4<f32>, kind: u32, extra: f32) -> vec4<f32> {
  if (kind == SEVEN_BIT) { return clamp(floor((v - extra) * 0.5 + 0.5), NONE, vec4<f32>(127.0)); }
  if (kind == SIX_BIT) { return clamp(floor((v * (127.0 / 255.0) - extra) * 0.5 + 0.5), NONE, vec4<f32>(63.0)); }
  var most = 63.0;
  if (kind == FIVE_COLOUR) { most = 127.0; } else if (kind == FIVE_SINGLE) { most = 255.0; } else if (kind == FOUR_COLOUR) { most = 31.0; }
  return clamp(floor(v * (most / 255.0) + 0.5), NONE, vec4<f32>(most));
}
fn restored(q: vec4<f32>, kind: u32, extra: f32) -> vec4<f32> {
  if (kind == SEVEN_BIT) { return q * 2.0 + extra; }
  if (kind == SIX_BIT) { let x = q * 2.0 + extra; return x * 2.0 + floor(x / 64.0); }
  if (kind == FIVE_COLOUR) { return q * 2.0 + floor(q / 64.0); }
  if (kind == FIVE_SINGLE) { return q; }
  if (kind == FOUR_COLOUR) { return q * 8.0 + floor(q / 4.0); }
  return q * 4.0 + floor(q / 16.0);
}

// The line through the texels of a group along which they differ most.
fn line(m: mat4x4<f32>, w: vec4<f32>) -> Ends {
  let n = ${sum(c=>`dot(m[${c}], ONE)`)};
  let middle = vec4<f32>(${names.map(x=>sum(c=>`dot(${x}[${c}], m[${c}])`)+' / n').join(', ')}${alpha});
  ${each(c=>names.map((x,i)=>`let ${x}${c} = (${x}[${c}] - middle[${i}]) * w[${i}];`).join(' '))}
  ${pairs.map(([a,b])=>`let ${a}${b} = ${sum(c=>`dot(${a}${c} * ${b}${c}, m[${c}])`)};`).join('\n  ')}
  ${names.map((a,i)=>`let v${i} = vec4<f32>(${names.map((b,j)=>j<i?b+a:a+b).join(', ')}${opaque?', 0.0':''});`).join(' ')}
  var v = v0; var most = v0[0];
  ${names.slice(1).map((_,i)=>`if (v${i+1}[${i+1}] > most) { v = v${i+1}; most = v${i+1}[${i+1}]; }`).join(' ')}
  for (var k = 0u; k < 6u; k++) {
    v = vec4<f32>(${names.map((_,i)=>`dot(v${i}, v)`).join(', ')}${opaque?', 0.0':''});
    v /= max(max(max(abs(v.x), abs(v.y)), max(abs(v.z), abs(v.w))), 1e-6);
  }
  let long = dot(v, v);
  if (long < 0.5) { return Ends(middle, middle); }
  v /= sqrt(long);
  ${each(c=>`let t${c} = ${over((x,i)=>`${x}${c} * v[${i}]`)};`,' ')}
  let out = 1e6;
  let low = min(min(t0 + (ONE - m[0]) * out, t1 + (ONE - m[1]) * out), min(t2 + (ONE - m[2]) * out, t3 + (ONE - m[3]) * out));
  let high = max(max(t0 - (ONE - m[0]) * out, t1 - (ONE - m[1]) * out), max(t2 - (ONE - m[2]) * out, t3 - (ONE - m[3]) * out));
  return Ends(middle + v * min(min(low.x, low.y), min(low.z, low.w)), middle + v * max(max(high.x, high.y), max(high.z, high.w)));
}

// What is left between the texels and the ramp the card will read.
fn measured(m: mat4x4<f32>, w: vec4<f32>, a: vec4<f32>, b: vec4<f32>, steps: f32) -> Trial {
  let d = (b - a) * w;
  let k = d * (steps / max(dot(d, b - a), 1e-6));
  let origin = dot(k, a) - 0.5;
  let share = 64.0 / steps;
  var t: Trial;
  ${each(c=>`{
    let at = clamp(floor(${over((x,i)=>`${x}[${c}] * k[${i}]`)}${opaque?' + 255.0 * k.w':''} - origin), NONE, vec4<f32>(steps));
    let r = floor(at * share + 0.5);
    ${names.map((x,i)=>`let l${i} = ${x}[${c}] - floor((a[${i}] * (64.0 - r) + b[${i}] * r + 32.0) / 64.0);`).join(' ')}
    t.error += dot(${over((_,i)=>`l${i} * l${i} * w[${i}]`)}, m[${c}]);
    t.index[${c}] = at;
  }`)}
  return t;
}

// The best ramp for a group: its line, stored as the mode can, then the ends
// moved to where they fit the indices best, a few times over.
fn ramp(m: mat4x4<f32>, w: vec4<f32>, kind: u32, steps: f32, rounds: u32) -> Ramp {
  var ends = line(m, w);
  var best: Ramp;
  best.error = 1e30;
  let extras = select(select(1u, 2u, kind == SIX_BIT), 4u, kind == SEVEN_BIT);
  let share = 64.0 / steps;
  for (var round = 0u; round < rounds; round++) {
    var better = false;
    for (var e = 0u; e < extras; e++) {
      let first = f32(e & 1u);
      let second = select(f32(e >> 1u), first, kind == SIX_BIT);
      let qa = quantised(ends.a, kind, first);
      let qb = quantised(ends.b, kind, second);
      let t = measured(m, w, restored(qa, kind, first), restored(qb, kind, second), steps);
      if (t.error < best.error) { best = Ramp(t.error, qa, qb, vec2<f32>(first, second), t.index); better = true; }
    }
    if (!better || round + 1u == rounds) { break; }
    ${each(c=>`let b${c} = floor(best.index[${c}] * share + 0.5) / 64.0; let a${c} = (ONE - b${c}) * m[${c}]; let c${c} = b${c} * m[${c}];`)}
    let aa = ${sum(c=>`dot(a${c}, ONE - b${c})`)}; let ab = ${sum(c=>`dot(a${c}, b${c})`)}; let bb = ${sum(c=>`dot(c${c}, b${c})`)};
    let xa = vec4<f32>(${names.map(x=>sum(c=>`dot(${x}[${c}], a${c})`)).join(', ')}${opaque?', (aa + ab) * 255.0':''});
    let xb = vec4<f32>(${names.map(x=>sum(c=>`dot(${x}[${c}], c${c})`)).join(', ')}${opaque?', (ab + bb) * 255.0':''});
    let det = aa * bb - ab * ab;
    if (abs(det) < 1e-4) { break; }
    ends.a = clamp((xa * bb - xb * ab) / det, NONE, vec4<f32>(255.0));
    ends.b = clamp((xb * aa - xa * ab) / det, NONE, vec4<f32>(255.0));
  }
  return best;
}
// The first index of a group is stored without its highest bit. Where that
// is set the ramp is turned round.
fn turned(r: Ramp, first: u32, steps: f32) -> Ramp {
  if (r.index[first >> 2u][first & 3u] * 2.0 < steps + 1.0) { return r; }
  return Ramp(r.error, r.b, r.a, r.extra.yx, mat4x4<f32>(${each(c=>`vec4<f32>(steps) - r.index[${c}]`,', ')}));
}
fn masked(mask: u32) -> mat4x4<f32> {
  return mat4x4<f32>(${each(c=>`vec4<f32>((vec4<u32>(mask) >> vec4<u32>(${row.map(i=>c*4+i+'u').join(', ')})) & vec4<u32>(1u))`,', ')});
}

// Of a group's differences, what no line can follow, and what its line does.
// From its sums: how many, the sum, the squares, and the products xy, yz, zx.
fn spread(n: f32, sum: vec3<f32>, squares: vec3<f32>, products: vec3<f32>) -> vec2<f32> {
  let s = squares - sum * sum / n;
  let p = products - sum * sum.yzx / n;
  let x = vec3<f32>(s.x, p.x, p.z); let y = vec3<f32>(p.x, s.y, p.y); let z = vec3<f32>(p.z, p.y, s.z);
  var v = select(select(z, y, s.y >= s.z), x, s.x >= s.y && s.x >= s.z);
  for (var k = 0u; k < 3u; k++) {
    v = vec3<f32>(dot(x, v), dot(y, v), dot(z, v));
    v /= max(max(abs(v.x), max(abs(v.y), abs(v.z))), 1e-9);
  }
  let long = dot(v, vec3<f32>(dot(x, v), dot(y, v), dot(z, v))) / max(dot(v, v), 1e-9);
  return vec2<f32>(max(s.x + s.y + s.z - long, 0.0), max(long, 0.0));
}

var<private> bits: vec4<u32>;
var<private> filled: u32;
fn put(v: u32, n: u32) {
  let w = filled >> 5u; let s = filled & 31u;
  bits[w] |= v << s;
  if (s + n > 32u) { bits[w + 1u] |= v >> (32u - s); }
  filled += n;
}
${opaque?`
// All ways to part the block in two, ranked by what the lines through the
// parts leave: the best four.
fn ranked() -> vec4<u32> {
  let total = vec3<f32>(${names.map(x=>sum(c=>`dot(${x}[${c}], ONE)`)).join(', ')});
  let square = vec3<f32>(${names.map(x=>sum(c=>`dot(${x}[${c}], ${x}[${c}])`)).join(', ')});
  let product = vec3<f32>(${[['R','G'],['G','B'],['B','R']].map(([a,b])=>sum(c=>`dot(${a}[${c}], ${b}[${c}])`)).join(', ')});
  ${each(c=>`let rg${c} = R[${c}] * G[${c}]; let gb${c} = G[${c}] * B[${c}]; let br${c} = B[${c}] * R[${c}]; let rr${c} = R[${c}] * R[${c}]; let gg${c} = G[${c}] * G[${c}]; let bb${c} = B[${c}] * B[${c}];`)}
  var score = vec4<f32>(1e30); var which = vec4<u32>(0u);
  for (var p = 0u; p < 64u; p++) {
    let m = masked(PARTS[p]);
    let n = ${sum(c=>`dot(m[${c}], ONE)`)};
    let s1 = vec3<f32>(${names.map(x=>sum(c=>`dot(${x}[${c}], m[${c}])`)).join(', ')});
    let q1 = vec3<f32>(${['rr','gg','bb'].map(x=>sum(c=>`dot(${x}${c}, m[${c}])`)).join(', ')});
    let c1 = vec3<f32>(${['rg','gb','br'].map(x=>sum(c=>`dot(${x}${c}, m[${c}])`)).join(', ')});
    let one = spread(n, s1, q1, c1);
    let two = spread(16.0 - n, total - s1, square - q1, product - c1);
    let v = one.x + two.x + (one.y + two.y) / 49.0;
    if (v < score.x) { score = vec4<f32>(v, score.xyz); which = vec4<u32>(p, which.xyz); }
    else if (v < score.y) { score = vec4<f32>(score.x, v, score.yz); which = vec4<u32>(which.x, p, which.yz); }
    else if (v < score.z) { score = vec4<f32>(score.xy, v, score.z); which = vec4<u32>(which.xy, p, which.z); }
    else if (v < score.w) { score.w = v; which.w = p; }
  }
  return which;
}
`:''}
// What is tried, one after the other: one group with sixteen steps (mode 6);
// ${opaque?'two groups, where that leaves something, parted in the best way with eight\n// steps (mode 1) and with four (mode 3), then in the next three with eight;\n// ':''}one channel by itself, for blocks whose colours lie on no line: each
// in turn (${opaque?'alpha says nothing here':'alpha too'}), in the three ways of modes 5 and 4.
// A loop, though it is known what comes: written out one after the other the
// same took the browser's compiler seven seconds instead of a half.
const SINGLE = ${opaque?6:1}u;
const TRIALS = SINGLE + ${opaque?9:12}u;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= job.size)) { return; }
  ${each(c=>row.map(i=>`let p${c*4+i} = bytes(id.xy, ${c*4+i}u);`).join(' '))}
  ${names.map((x,j)=>`${x} = mat4x4<f32>(${Array.from({length:16},(_,i)=>`p${i}[${j}]`).join(', ')});`).join('\n  ')}
  let every = ${own};
  var best: Ramp;
  var other: Ramp;
  var mode = 6u; var part = 0u; var turn = 0u; var error = 1e30;
  ${opaque?'var which = vec4<u32>(0u);':''}
  for (var t = 0u; t < TRIALS; t++) {
    var now = 6u; var p = 0u; var r = 0u; var second = 0u;
    var kinds = vec2<u32>(SEVEN_BIT); var steps = vec2<f32>(15.0); var rounds = 3u;
    var w0 = every; var w1 = every;
    ${opaque?`if (t > 0u && t < SINGLE) {
      if (t == 1u) {
        if (error <= 8.0) { t = SINGLE - 1u; continue; }
        which = ranked();
      }
      p = which[max(t, 2u) - 2u];
      second = PARTS[p];
      if (t == 2u) { now = 3u; steps = vec2<f32>(3.0); rounds = 2u; } else { now = 1u; kinds = vec2<u32>(SIX_BIT); steps = vec2<f32>(7.0); }
    }
    `:''}if (t >= SINGLE) {
      if (t == SINGLE && error <= ${opaque?'64.0':'8.0'}) { break; }
      let s = t - SINGLE; let way = s % 3u;
      r = s / 3u + ${opaque?1:0}u;
      w1 = select(NONE, ONE, vec4<u32>((r + 3u) & 3u) == vec4<u32>(0u, 1u, 2u, 3u));
      w0 = every * (ONE - w1);
      now = 4u; kinds = vec2<u32>(FOUR_COLOUR, FOUR_SINGLE); steps = vec2<f32>(3.0, 7.0); rounds = 2u;
      if (way == 0u) { now = 5u; kinds = vec2<u32>(FIVE_COLOUR, FIVE_SINGLE); steps = vec2<f32>(3.0); }
      if (way == 2u) { p = 1u; steps = steps.yx; }
    }
    var left = 0.0;
    var first: Ramp;
    for (var h = 0u; h < 2u; h++) {
      let last = h == 1u;
      let made = ramp(masked(select(0xffffu, select(~second, second, last), second != 0u)), select(w0, w1, last), select(kinds.x, kinds.y, last), select(steps.x, steps.y, last), rounds);
      left += made.error;
      if (!(left < error)) { break; }
      if (last || now == 6u) {
        if (last) { best = first; other = made; } else { best = made; }
        error = left; mode = now; part = p; turn = r;
        break;
      }
      first = made;
    }
  }

  // Written down: the mode, how the block is parted or turned, the ends of
  // the ramps channel by channel, the bits they share or the ends of the
  // single channel, the indices.
  let two = mode == 1u || mode == 3u; let single = mode == 4u || mode == 5u;
  var n = vec2<u32>(4u, 0u); var wide = 7u;
  if (mode == 1u) { n = vec2<u32>(3u); wide = 6u; } else if (mode == 4u) { n = select(vec2<u32>(2u, 3u), vec2<u32>(3u, 2u), part == 1u); wide = 5u; } else if (mode != 6u) { n = vec2<u32>(2u); }
  var anchor = 0u;
  if (two) { anchor = ANCHORS[part]; }
  best = turned(best, 0u, f32((1u << n.x) - 1u));
  other = turned(other, anchor, f32((1u << n.y) - 1u));
  put(1u << mode, mode + 1u);
  if (two) { put(part, 6u); }
  if (single) { put(turn, 2u); }
  if (mode == 4u) { put(part, 1u); }
  var ends = array<vec4<f32>, 4>(best.a, best.b, other.a, other.b);
  ${opaque?'ends[0].w = f32((1u << wide) - 1u); ends[1].w = ends[0].w;':''}
  var tail = vec4<f32>(best.extra, other.extra); var tails = 2u; var thick = 1u;
  if (mode == 1u) { tail.y = tail.z; }
  if (mode == 3u) { tails = 4u; }
  if (single) {
    // Alpha has taken the place of the channel that is stored by itself.
    let own = vec4<u32>((turn + 3u) & 3u) == vec4<u32>(0u, 1u, 2u, 3u);
    ends[0] = select(ends[0], vec4<f32>(ends[0].w), own); ends[1] = select(ends[1], vec4<f32>(ends[1].w), own);
    tail = vec4<f32>(dot(other.a, select(NONE, ONE, own)), dot(other.b, select(NONE, ONE, own)), 0.0, 0.0);
    thick = select(6u, 8u, mode == 5u);
  }
  for (var i = 0u; i < select(3u, 4u, mode == 6u); i++) { for (var k = 0u; k < select(2u, 4u, two); k++) { put(u32(ends[k][i]), wide); } }
  for (var i = 0u; i < tails; i++) { put(u32(tail[i]), thick); }
  var index = best.index; var then = other.index;
  if (two) {
    let m = masked(PARTS[part]);
    index = mat4x4<f32>(${each(c=>`mix(best.index[${c}], other.index[${c}], m[${c}])`,', ')});
  } else if (mode == 4u && part == 1u) { index = other.index; then = best.index; n = n.yx; }
  for (var s = 0u; s < select(1u, 2u, single); s++) {
    // The first of each group is stored without its highest bit.
    for (var i = 0u; i < 16u; i++) { put(u32(index[i >> 2u][i & 3u]), select(n.x, n.x - 1u, i == 0u || i == anchor)); }
    index = then; n = n.yx;
  }
  blocks[job.start + id.y * job.row + id.x] = bits;
}
`}

// Eight steps between two bytes, for each slope by itself.
const slopes=head+`
struct Half { low: u32, high: u32 }
fn half(v: mat4x4<f32>) -> Half {
  let low4 = min(min(v[0], v[1]), min(v[2], v[3])); let high4 = max(max(v[0], v[1]), max(v[2], v[3]));
  var a = min(min(low4.x, low4.y), min(low4.z, low4.w)); var b = max(max(high4.x, high4.y), max(high4.z, high4.w));
  var best = 1e30; var ka = 0.0; var kb = 0.0; var at: mat4x4<f32>;
  for (var round = 0u; round < 4u; round++) {
    let qa = clamp(floor(a + 0.5), 0.0, 254.0); let qb = clamp(floor(b + 0.5), qa + 1.0, 255.0);
    let k = 7.0 / (qb - qa);
    ${each(c=>`let t${c} = clamp(floor((v[${c}] - qa) * k + 0.5), NONE, vec4<f32>(7.0)); let l${c} = v[${c}] - qa - t${c} / k;`)}
    let left = ${sum(c=>`dot(l${c}, l${c})`)};
    if (left >= best) { break; }
    best = left; ka = qa; kb = qb; at = mat4x4<f32>(t0, t1, t2, t3);
    ${each(c=>`let b${c} = t${c} / 7.0; let a${c} = ONE - b${c};`)}
    let aa = ${sum(c=>`dot(a${c}, a${c})`)}; let ab = ${sum(c=>`dot(a${c}, b${c})`)}; let bb = ${sum(c=>`dot(b${c}, b${c})`)};
    let xa = ${sum(c=>`dot(v[${c}], a${c})`)}; let xb = ${sum(c=>`dot(v[${c}], b${c})`)};
    let det = aa * bb - ab * ab;
    if (abs(det) < 1e-4) { break; }
    a = (xa * bb - xb * ab) / det; b = (xb * aa - xa * ab) / det;
  }
  // The larger end first; then index 0 is it, 1 the smaller, 2 to 7 between.
  var out = Half(u32(kb) | (u32(ka) << 8u), 0u);
  for (var i = 0u; i < 16u; i++) {
    let t = u32(at[i >> 2u][i & 3u]);
    let index = select(select(8u - t, 1u, t == 0u), 0u, t == 7u);
    let s = 16u + i * 3u;
    if (s < 32u) { out.low |= index << s; if (s > 29u) { out.high |= index >> (32u - s); } } else { out.high |= index << (s - 32u); }
  }
  return out;
}
fn slope(block: vec2<u32>, i: u32) -> vec2<f32> {
  var n = bytes(block, i).xyz / 127.5 - 1.0;
  n.z = max(n.z, 0.0);
  return (n.xy / max(length(n), 1e-3) * 0.5 + 0.5) * 255.0;
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= job.size)) { return; }
  ${each(c=>row.map(i=>`let p${c*4+i} = slope(id.xy, ${c*4+i}u);`).join(' '))}
  let x = half(mat4x4<f32>(${Array.from({length:16},(_,i)=>`p${i}.x`).join(', ')}));
  let y = half(mat4x4<f32>(${Array.from({length:16},(_,i)=>`p${i}.y`).join(', ')}));
  blocks[job.start + id.y * job.row + id.x] = vec4<u32>(x.low, x.high, y.low, y.high);
}
`

export const blockShaders={opaque:()=>colours(true),colour:()=>colours(false),slopes:()=>slopes}

const JOB=48,ROW=256
// One pipeline a kind for everyone who uses this device.
const pipelines=new WeakMap()
function pipelinesOf(device){
  if(!pipelines.has(device))pipelines.set(device,{})
  return pipelines.get(device)
}
const describe=(device,kind)=>({label:'Block encoder '+kind,layout:'auto',compute:{module:device.createShaderModule({label:'Block encoder '+kind,code:blockShaders[kind]()}),entryPoint:'main'}})
const kindFor=(format,opaque=true)=>/^bc5/.test(format)?'slopes':/^bc7/.test(format)?opaque?'opaque':'colour':null
// Has the shader for a format made beside everything else. Made when the first
// picture needs it, the card would do nothing else for as long as that takes.
// Null where there is nothing to wait for.
export function prepareBlocks(device,format,opaque=true){
  const kind=kindFor(format,opaque)
  if(!kind||!device?.features.has('texture-compression-bc')||!device.createComputePipelineAsync)return null
  const own=pipelinesOf(device),asked=kind+' asked for'
  return own[asked]??=device.createComputePipelineAsync(describe(device,kind)).then(p=>{own[kind]??=p},()=>{})
}
export function blockEncoder(device){
  if(!device?.features.has('texture-compression-bc'))return null
  const own=pipelinesOf(device)
  const align=device.limits.minUniformBufferOffsetAlignment
  let room=null
  const made=kind=>own[kind]??=device.createComputePipeline(describe(device,kind))
  function hold(bytes){
    if(room&&room.size>=bytes)return room
    room?.destroy()
    return room=device.createBuffer({label:'Encoded blocks',size:bytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC})
  }
  // One layer with all its levels. The two may differ in what they do with
  // sRGB: the bytes of the source are what is kept.
  function encode(commands,{source,target,layer=0,to=layer,levels=target.mipLevelCount,opaque=true}){
    const {width,height}=target,kind=kindFor(target.format,opaque)
    if(!kind)throw TypeError('No encoder for '+target.format)
    if(width%4||height%4||source.width!==width||source.height!==height||source.mipLevelCount<levels)throw RangeError('Blocks need a source of the same size, with sides that are multiples of four')
    const jobs=[]
    let start=0
    for(let level=0;level<levels;level++){
      const w=Math.max(1,width>>level),h=Math.max(1,height>>level),x=Math.ceil(w/4),y=Math.ceil(h/4),stride=Math.ceil(x*16/ROW)*ROW/16
      jobs.push({level,w,h,x,y,stride,start})
      start+=stride*y
    }
    const blocks=hold(start*16),step=Math.ceil(JOB/align)*align
    const words=new Uint32Array(step/4*jobs.length),flags=source.format.endsWith('-srgb')?1:0
    jobs.forEach((j,i)=>words.set([j.x,j.y,j.w,j.h,j.level,layer,j.stride,j.start,flags],i*step/4))
    const uniforms=device.createBuffer({label:'Block encoder jobs',size:words.byteLength,usage:GPUBufferUsage.UNIFORM,mappedAtCreation:true})
    new Uint32Array(uniforms.getMappedRange()).set(words)
    uniforms.unmap()
    const pipe=made(kind),view=source.createView({dimension:'2d-array'})
    const pass=commands.beginComputePass({label:'Block encoder'})
    pass.setPipeline(pipe)
    jobs.forEach((j,i)=>{
      pass.setBindGroup(0,device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:uniforms,offset:i*step,size:JOB}},{binding:1,resource:view},{binding:2,resource:{buffer:blocks}}]}))
      pass.dispatchWorkgroups(Math.ceil(j.x/8),Math.ceil(j.y/8))
    })
    pass.end()
    for(const j of jobs)commands.copyBufferToTexture({buffer:blocks,offset:j.start*16,bytesPerRow:j.stride*16,rowsPerImage:j.y},{texture:target,mipLevel:j.level,origin:[0,0,to]},[j.x*4,j.y*4,1])
    return {release(){uniforms.destroy()}}
  }
  return {encode,dispose(){room?.destroy();room=null}}
}
