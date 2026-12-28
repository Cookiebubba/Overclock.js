// Of two surfaces that lie a hair apart, the upper one stays the upper one.
//
// A label on a bottle, a shirt on a body, a road on the ground: each of the
// two is made simpler by itself and may be off by what its place on the
// screen allows. As soon as that is more than the gap between them, the lower
// one would come through in spots. Finer versions of both would cost the more
// the closer they lie. So the upper one is drawn a little nearer to the eye
// instead, in depth alone: by as much as the two can be off together, less
// the gap. It stays where it is on the screen, in its light and in every
// shadow. (The vertex stage does it, `nearer` in nodes.js.)
//
// What lies on what is found on the card, from what is there anyway: sixty-
// four points on the finest version of a thing, and from each a look along
// its normal to either side, at everything else that has been placed. The
// page then puts them in order. Nobody has to name a layer, and it does not
// matter whether both belong to one model. What hides a part of a thing stays
// in front of it: a pane that goes on behind the wall comes forward by no more
// than half of the way there. Not seen: layers within one geometry, and those
// that Three draws by itself.
import {CLUSTER_WORDS} from './mesh.js'
import {LIVE,POSED} from './shaders.js'

export const POINTS=64
// How many looks a batch has, how many others a thing can be near in one of
// them, how many groups of their clusters can lie around it, how many clusters
// a line can come through, and the words of a look and of a point (`Look` and
// `Point` below).
const LOOKS=16,SPOTS=LOOKS*POINTS,NEAR=128,PICKS=2048,HITS=512,LOOK=8,POINT=20
// Where in `work` the others begin, what was picked of them, and the points.
const LISTS=LOOKS*2,PICKED=LISTS+LOOKS*NEAR,FOUND=PICKED+LOOKS*PICKS,WORK=FOUND+SPOTS*POINT
// Instance flag: it lies on nothing and nothing lies on it, or nobody could
// tell: a plant among thousands. The twenty bits after it belong to
// `packLayer`.
export const WILD=64,LAID_AT=7,LAID=0xfffff
const NONE=0xffffffff
// How far a look goes, in the radius of the sphere around the thing. So close
// that both are in one place, in the same measure. One point in so many looks
// for the inside of its own thing.
const REACH=.25,TOUCHING=1e-4,ASIDE=4
// How a thing is to be looked at: its list of others is given, its rows hold
// normals, these say which of its two sides is the outer one, and what it
// touches is known already.
const GIVEN=1,NORMALS=2,BY_NORMAL=4,BEYOND=8

// Two surfaces that may each be off by so much are rarely both off by all of
// it, and in opposite directions. With twice as much for the two what stands
// on the upper one goes under where it is three pixels high, and with this
// neither shows (tools/check-virtual-layers.js).
export const TOGETHER=Math.SQRT2

const PLACES=['instances','meshes','work','batch','groups','clusters','vertices','triangles','rows','hits','met']
export const STEPS={near:'instances meshes batch work!',aim:'instances meshes groups clusters vertices triangles rows batch work!',gather:'instances meshes groups batch work!',
  enter:'instances meshes groups clusters batch work hits!',follow:'instances clusters vertices triangles rows batch work hits met!',settle:'work! hits! met!'}

const between=(name,count)=>/* wgsl */`
struct Work${name} { others: array<${count}, ${LOOKS}>, picked: array<${count}, ${LOOKS}>, list: array<u32, ${LOOKS*NEAR}>, picks: array<u32, ${LOOKS*PICKS}>, points: array<Point, ${SPOTS}> }
struct Hits${name} { many: array<${count}, ${SPOTS}>, list: array<u32, ${SPOTS*HITS}> }`
export const layerShader=/* wgsl */`
struct Instance { r0: vec4f, r1: vec4f, r2: vec4f, mesh: u32, model: u32, flags: u32, scale: f32, more: array<vec4f, 2> }
struct Mesh { sphere: vec4f, first: u32, levels: u32, groups: u32, many: u32 }
struct Group { sphere: vec4f, err: f32, child: f32, least: f32, members: u32 }
// A look: whose it is, how, and which records and which groups of clusters it
// goes through (from the first, to the second).
struct Look { who: u32, how: u32, records: vec2u, groups: vec2u, spare: vec2u }
struct Batch { looks: u32, records: u32, @align(16) all: array<Look, ${LOOKS}> }
// A point of a look: where it is, seen from the origin of the thing, how large
// that is, which way the line through it goes and whether there is one. Then
// what liesOn wants to know: what is nearest and whose that is, the square
// metres it stands for, and the bits of its own side.
struct Point { at: vec3f, size: f32, along: vec3f, good: u32, gaps: vec4f, who: vec4u, weight: f32, own: u32 }
${between('','atomic<u32>')}${between('Read','u32')}
struct Met { many: array<atomic<u32>, ${SPOTS}>, nearest: array<vec4f, ${SPOTS*64}>, whose: array<vec4u, ${SPOTS*64}> }
@group(0) @binding(0) var<storage, read> instances: array<Instance>;
@group(0) @binding(1) var<storage, read> meshes: array<Mesh>;
@group(0) @binding(2) var<storage, read_write> work: Work;
@group(0) @binding(2) var<storage, read> workRead: WorkRead;
@group(0) @binding(3) var<uniform> batch: Batch;
@group(0) @binding(4) var<storage, read> groups: array<Group>;
@group(0) @binding(5) var<storage, read> clusters: array<u32>;
@group(0) @binding(6) var<storage, read> vertices: array<vec2u>;
@group(0) @binding(7) var<storage, read> triangles: array<u32>;
@group(0) @binding(8) var<storage, read> rows: array<vec4u>;
@group(0) @binding(9) var<storage, read_write> hits: Hits;
@group(0) @binding(9) var<storage, read> hitsRead: HitsRead;
@group(0) @binding(10) var<storage, read_write> met: Met;
// The second time each point looks for another side of its own thing.
override own: bool = false;
fn turn(n: Instance, p: vec3f) -> vec3f { return vec3f(dot(n.r0.xyz, p), dot(n.r1.xyz, p), dot(n.r2.xyz, p)); }
fn originOf(n: Instance) -> vec3f { return vec3f(n.r0.w, n.r1.w, n.r2.w); }
// Whose sphere touches that of what is looked at. A look has room for so many
// of them; how many there were stays in its words.
fn ball(n: Instance) -> vec4f {
  let s = meshes[n.mesh].sphere;
  return vec4f(turn(n, s.xyz) + originOf(n), s.w * n.scale);
}
@compute @workgroup_size(64) fn near(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= batch.records) { return; }
  let n = instances[id.x];
  if ((n.flags & ${LIVE}u) == 0u || (n.flags & ${POSED|WILD}u) != 0u) { return; }
  let here = ball(n);
  for (var k = 0u; k < batch.looks; k++) {
    let look = batch.all[k];
    if (look.who == id.x || (look.how & ${GIVEN}u) != 0u || id.x < look.records.x || id.x >= look.records.y) { continue; }
    let there = ball(instances[look.who]);
    if (distance(here.xyz, there.xyz) > here.w + there.w * ${1+REACH}) { continue; }
    let slot = atomicAdd(&work.others[k], 1u);
    if (slot < ${NEAR}u) { work.list[k * ${NEAR}u + slot] = id.x; }
  }
}
// Each look has a workgroup in the next two steps: every thread lays the line
// through one of its points (aim), and together they gather the groups of all
// others that are close enough for any of them. Then a point has a workgroup:
// its line goes through what is there. A thread that did this alone would have
// to follow thousands of triangles through memory one after the other, so
// sixty-four share the clusters (enter) and then their triangles (follow). At
// last one thread a point says what is nearest (settle). Two meshes meet in the
// space of the other one, and from one origin to the other before anything
// small is added: far out in a large world a millimetre would be lost
// otherwise.
@compute @workgroup_size(64) fn gather(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let look = batch.all[group.x];
  let n = instances[look.who];
  let mine = meshes[n.mesh].sphere;
  let middle = turn(n, mine.xyz);
  let far = mine.w * n.scale * ${1+REACH};
  let others = min(atomicLoad(&work.others[group.x]), ${NEAR}u);
  for (var k = 0u; k < others; k++) {
    let other = instances[work.list[group.x * ${NEAR}u + k]];
    let m = meshes[other.mesh];
    let way = (originOf(other) - originOf(n)) - middle;
    for (var g = m.groups + ((local + k * 29u) & 63u); g < m.groups + m.many; g += 64u) {
      let ball = groups[g].sphere;
      if (g < look.groups.x || g >= look.groups.y || length(way + turn(other, ball.xyz)) > far + ball.w * other.scale) { continue; }
      let slot = atomicAdd(&work.picked[group.x], 1u);
      if (slot < ${PICKS}u) { work.picks[group.x * ${PICKS}u + slot] = g | (k << 25u); }
    }
  }
}
fn word(c: u32, i: u32) -> u32 { return clusters[c * ${CLUSTER_WORDS}u + i]; }
fn ballOf(c: u32) -> vec4f { return vec4f(bitcast<f32>(word(c, 0u)), bitcast<f32>(word(c, 1u)), bitcast<f32>(word(c, 2u)), bitcast<f32>(word(c, 3u))); }
// The rows of a triangle, from the first vertex of its cluster on.
fn corners(first: u32, triangle: u32) -> vec3u {
  let w = triangles[triangle];
  return vec3u(vertices[first + (w & 255u)].x, vertices[first + ((w >> 8u) & 255u)].x, vertices[first + ((w >> 16u) & 255u)].x);
}
fn point(row: u32, box: vec4f) -> vec3f {
  let w = rows[row].xy;
  return box.xyz + box.w * vec3f(vec3u(w.x & 0x1fffffu, (w.x >> 21u) | ((w.y & 1023u) << 11u), (w.y >> 10u) & 0x1fffffu));
}
// A direction folded onto a square, undone, but for its length.
fn unfold(w: u32) -> vec3f {
  let n = unpack2x16unorm(w) * 2.0 - 1.0;
  let z = 1.0 - abs(n.x) - abs(n.y);
  return vec3f(n - sign(n) * max(-z, 0.0), z);
}
// A line in the space of a mesh, d as long there as a metre of it is.
struct Ray { o: vec3f, d: vec3f }
fn into(n: Instance, from_: vec3f, along: vec3f) -> Ray {
  let x = vec3f(n.r0.x, n.r1.x, n.r2.x);
  let y = vec3f(n.r0.y, n.r1.y, n.r2.y);
  let z = vec3f(n.r0.z, n.r1.z, n.r2.z);
  let a = cross(y, z);
  let volume = dot(x, a);
  if (abs(volume) < 1e-30) { return Ray(vec3f(0.0), vec3f(0.0)); }
  let back = mat3x3f(a, cross(z, x), cross(x, y));
  return Ray((from_ * back) / volume, (along * back) / volume);
}
fn passes(ball: vec4f, ray: Ray, far: f32) -> bool {
  let dd = dot(ray.d, ray.d);
  if (dd == 0.0) { return false; }
  return distance(ray.o + ray.d * clamp(dot(ball.xyz - ray.o, ray.d) / dd, -far, far), ball.xyz) <= ball.w;
}
@compute @workgroup_size(64) fn aim(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  let look = batch.all[group.x];
  let n = instances[look.who];
  let m = meshes[n.mesh];
  // Its share of the finest clusters, by their groups, and one triangle of
  // that.
  let place = (k * 2u + 1u) * m.many;
  let home = groups[m.groups + place / ${POINTS*2}u].members;
  let mine = (home & 0xffffffu) + ((place % ${POINTS*2}u) * (home >> 24u)) / ${POINTS*2}u;
  let count = word(mine, 6u) >> 16u;
  let dice = fract((f32(k) + 0.5) * vec3f(0.6180339887, 0.7548776662, 0.5698402910));
  let v = corners(word(mine, 4u), word(mine, 5u) + min(count - 1u, u32(dice.x * f32(count))));
  let box = bitcast<vec4f>(rows[word(mine, 7u)]);
  let o = point(v.x, box);
  let e = point(v.y, box) - o;
  let f = point(v.z, box) - o;
  let uv = select(dice.yz, 1.0 - dice.yz, dice.y + dice.z > 1.0);
  let at = turn(n, o + e * uv.x + f * uv.y);
  // Which way its triangle faces, also in a mirror.
  let mirrored = dot(cross(n.r0.xyz, n.r1.xyz), n.r2.xyz) < 0.0;
  let across = cross(turn(n, e), turn(n, f)) * select(1.0, -1.0, mirrored);
  let area = length(across);
  let good = area > 1e-30 && word(mine, 8u) == ${NONE}u;
  var along = select(vec3f(0.0), across / area, good);
  // The vertex stage knows only the normals, which can point the other way.
  let normal = unfold(rows[v.x].z) + unfold(rows[v.y].z) + unfold(rows[v.z].z);
  var turned = (look.how & ${NORMALS}u) != 0u && dot(turn(n, normal), along) < 0.0;
  if (turned && (look.how & ${BY_NORMAL}u) != 0u) { along = -along; turned = false; }
  let weight = select(0.0, area * f32(count * (home >> 24u)) * f32(m.many) / ${POINTS*2}.0, good);
  work.points[group.x * ${POINTS}u + k] = Point(at, m.sphere.w * n.scale, along, u32(good), vec4f(0.0), vec4u(0u), weight, select(8u, 12u, turned));
}
// The clusters of a group that the line of p comes through. k: the how manieth
// of those around the thing they belong to.
fn among(g: u32, k: u32, ray: Ray, far: f32, p: u32) {
  if (!passes(groups[g].sphere, ray, far)) { return; }
  let members = groups[g].members;
  for (var c = members & 0xffffffu; c < (members & 0xffffffu) + (members >> 24u); c++) {
    if (word(c, 8u) != ${NONE}u || !passes(ballOf(c), ray, far)) { continue; }
    let slot = atomicAdd(&hits.many[p], 1u);
    if (slot < ${HITS}u) { hits.list[p * ${HITS}u + slot] = c | (k << 25u); }
  }
}
@compute @workgroup_size(64) fn enter(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let p = group.y * ${POINTS}u + group.x;
  let line = workRead.points[p];
  if (line.good == 0u || (own && (line.own & 8u) != 0u)) { return; }
  let n = instances[batch.all[group.y].who];
  if (own) {
    let m = meshes[n.mesh];
    let ray = into(n, line.at, line.along);
    for (var g = m.groups + local; g < m.groups + m.many; g += 64u) { among(g, 0u, ray, line.size * 2.0, p); }
    return;
  }
  let picked = min(workRead.picked[group.y], ${PICKS}u);
  for (var i = local; i < picked; i += 64u) {
    let pick = workRead.picks[group.y * ${PICKS}u + i];
    let k = pick >> 25u;
    let other = instances[workRead.list[group.y * ${NEAR}u + k]];
    among(pick & 0x1ffffffu, k, into(other, (originOf(n) - originOf(other)) + line.at, line.along), line.size * ${REACH}, p);
  }
}
// This thread's share of their triangles: the nearest hits, in metres along
// the line, and whose. In front the next one that faces the way the line goes
// and the next one that faces the other way, and the same two behind. Of two
// in one place it is the one with the smaller number. Closer than near: that
// is where the line begins.
@compute @workgroup_size(64) fn follow(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let p = group.y * ${POINTS}u + group.x;
  let many = min(hitsRead.many[p], ${HITS}u);
  if (many == 0u) { return; }
  let look = batch.all[group.y];
  let line = workRead.points[p];
  let n = instances[look.who];
  let near = line.size * select(select(0.0, ${TOUCHING}, (look.how & ${BEYOND}u) != 0u), 1e-3, own);
  var nearest = vec4f(1e30);
  var who = vec4u(${NONE}u);
  var last = ${NONE}u;
  var b = look.who;
  var ray: Ray;
  for (var j = 0u; j < many; j++) {
    let hit = hitsRead.list[p * ${HITS}u + j];
    let c = hit & 0x1ffffffu;
    if (hit >> 25u != last) {
      last = hit >> 25u;
      if (!own) { b = workRead.list[group.y * ${NEAR}u + last]; }
      let other = instances[b];
      ray = into(other, (originOf(n) - originOf(other)) + line.at, line.along);
    }
    let box = bitcast<vec4f>(rows[word(c, 7u)]);
    let first = word(c, 4u);
    let start = word(c, 5u);
    for (var i = start + local; i < start + (word(c, 6u) >> 16u); i += 64u) {
      let v = corners(first, i);
      let o = point(v.x, box);
      let e = point(v.y, box) - o;
      let f = point(v.z, box) - o;
      let q = cross(ray.d, f);
      let det = dot(e, q);
      if (abs(det) < 1e-30) { continue; }
      let r = ray.o - o;
      let s = dot(r, q) / det;
      let t = cross(r, e);
      let u = dot(ray.d, t) / det;
      if (s < 0.0 || u < 0.0 || s + u > 1.0) { continue; }
      let h = dot(f, t) / det;
      let far = abs(h);
      if (far < near) { continue; }
      let which = select(2u, 0u, h > 0.0) + select(0u, 1u, det > 0.0);
      if (far < nearest[which] || (far == nearest[which] && b < who[which])) { nearest[which] = far; who[which] = b; }
    }
  }
  if (all(nearest == vec4f(1e30))) { return; }
  let slot = p * 64u + atomicAdd(&met.many[p], 1u);
  met.nearest[slot] = nearest;
  met.whose[slot] = who;
}
@compute @workgroup_size(64) fn settle(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x;
  var best = vec4f(1e30);
  var by = vec4u(${NONE}u);
  let end = p * 64u + atomicExchange(&met.many[p], 0u);
  for (var i = p * 64u; i < end; i++) {
    let nearest = met.nearest[i];
    let whose = met.whose[i];
    let nearer = (nearest < best) | ((nearest == best) & (whose < by));
    best = select(best, nearest, nearer);
    by = select(by, whose, nearer);
  }
  atomicStore(&hits.many[p], 0u);
  let was = work.points[p].own;
  if (own) {
    work.points[p].own = was | select(0u, 1u, any(best.xy < vec2f(1e29))) | select(0u, 2u, any(best.zw < vec2f(1e29)));
    return;
  }
  // Does it have another side of its own further on? Then that way is the
  // inside. Only asked where the answer counts (liesOn).
  let size = work.points[p].size;
  let ask = work.points[p].good != 0u && (any(best < vec4f(size * ${TOUCHING})) || p % ${ASIDE}u == 0u);
  work.points[p].own = select(was, was & 7u, ask);
  let near = best <= vec4f(size * ${REACH});
  work.points[p].gaps = select(vec4f(1e30), best, near);
  work.points[p].who = select(vec4u(${NONE}u), by, near);
}`

// What a thing lies on, from what its points have seen. found: for each point
// how much of the thing it stands for in square metres (`weight`), its `hits`,
// {gap: how far, who}: the next surface in front of it that faces the way it
// does, the next one there that faces the other way, and the same two behind
// it (Infinity and null for none), and in `own` whether another side of the
// thing itself is in front (1) or behind (2), whether its normal points the
// other way (4), and whether nobody has looked for that other side (8).
// sides: from which it is seen, 1 for the front of its triangles, -1 for the
// back, 0 for both, where nobody has said which is the outside. `who` has it
// too. size: the radius of the sphere around it. lies: it is known to lie on
// something else, so what hides it counts in any case. Returns {side: 1 where its
// normals point away from what it lies on, -1 where they point there, under:
// [{who, gap}], body: it has an inside, and only a small part of it lies
// there, as with a lamp on its foot, sheet: it has none, flush: those of under
// that are in the very place of a sheet, covers: [{who, gap, share}], what
// hides how much of it from someone who looks straight at it}, or null for
// what lies on nothing.
const NOTHING={gap:Infinity,who:null}
export function liesOn(found,{sides=1,size=1,lies=false}={}){
  const all=found.filter(f=>f.weight>0),sum=list=>list.reduce((n,f)=>n+f.weight,0),total=sum(all)
  if(!(total>0))return null
  const share=(bit,of=all)=>sum(of.filter(f=>f.own&bit))/(sum(of)||1),asked=all.filter(f=>!(f.own&8)),inward=share(2,asked)-share(1,asked),turned=share(4)>.5?-1:1
  // The outside of a body is where its own other side is not.
  const ways=sides?[sides]:inward>.3?[1]:inward<-.3?[-1]:[1,-1]
  // How far it is where the closest part of them is, so large a part.
  const part=(list,much)=>{
    let left=sum(list)*much
    return [...list].sort((a,b)=>a.gap-b.gap).find(f=>(left-=f.weight)<=0).gap
  }
  // What faces that way, is it seen from there at all?
  const shown=(hit,way)=>hit.who&&(!hit.who.sides||hit.who.sides===way)?hit:NOTHING,nearer=(a,b)=>b.gap<a.gap?b:a
  let best=null
  for(const side of ways){
    const by=new Map(),points=[],of=who=>by.get(who)??by.set(who,{over:[],below:[],flush:0}).get(who)
    for(const {weight,own,hits} of all){
      const [same,other,...rest]=side>0?hits:[...hits].reverse(),out=shown(same,1)
      let front=nearer(same,other),behind=nearer(shown(rest[0],1),shown(rest[1],-1))
      // What hides it: of a body whose triangles are seen from both sides that
      // is the far one.
      let cover=out.who&&same.who===other.who?out:nearer(out,shown(other,-1))
      // A sheet that touches another one lies on it, and in the midst of two
      // on both, whichever side a number is rounded to. The underside of a
      // slab that does is what it lies on it with.
      const thick=own&(side>0?2:1),touches=hit=>!thick&&hit.gap<size*TOUCHING
      let too=null
      if(touches(cover)){
        if(cover.gap<=behind.gap)[behind,cover]=[cover,behind]
        if(touches(cover)&&cover.who!==behind.who)too=cover
        front=cover=NOTHING
      }
      // Between two sides of the same thing the nearer one counts.
      const between=front.who&&front.who===behind.who
      if(behind.who&&!(between&&front.gap<behind.gap*2))for(const hit of too?[behind,too]:[behind]){
        const it=of(hit.who)
        it.over.push({gap:hit.gap,weight})
        if(touches(hit))it.flush+=weight
      }
      if(front.who&&!(between&&behind.gap<front.gap*2))of(front.who).below.push({gap:front.gap,weight})
      points.push({weight,cover,meets:front===other?front:NOTHING})
    }
    const under=[],flush=new Set()
    let on=0
    for(const [who,{over,below,flush:level}] of by){
      if(over.length<3)continue
      const much=sum(over),little=sum(below)
      // Where the other lies closer on top than it does below, that is the
      // side it lies on it with, and nobody sees it.
      const touching=little>0&&part(below,.5)<part(over,.5)/2,base=total-(touching?little:0)
      if(much<base*.15||!touching&&much<little*2)continue
      under.push({who,gap:part(over,.1)})
      if(level>much/2)flush.add(who)
      on+=much/base
    }
    if(!under.length&&!lies||best?.on>=on)continue
    // The side it lies on something with is not seen from beyond that.
    const gaps=new Map(under.map(({who,gap})=>[who,gap])),hidden=points.filter(({cover,meets})=>cover.who&&!(meets.gap<=2*(gaps.get(meets.who)??-1)))
    // Nothing comes forward by more than a pixel and a half for each surface
    // under it. Where that is as far as it is to what hides it, a jar that
    // stands on a cloth, the part it hides is no more than some four pixels
    // wide, unless that is wider than three times as much.
    const wide=new Map()
    for(const {weight,cover:{who}} of hidden)wide.set(who,(wide.get(who)??0)+weight)
    best={side:side*turned,on,under,flush,covers:hidden.filter(({cover:{who,gap}})=>wide.get(who)>(gap*3)**2).map(({weight,cover:{who,gap}})=>({who,gap,share:weight/total}))}
  }
  const inside=share(1,asked)+share(2,asked)>.5
  return best&&{side:best.side,under:best.under,body:best.on<.4&&inside,sheet:!inside,flush:best.flush,covers:best.covers}
}

// What lies on what, as things come and go. set: what a thing has been found
// to lie on, a Map of others to the gap between them, how large it is, what
// hides parts of it, and whether it is a sheet and which of the others are in
// its very place (liesOn). A thing's own `rank` says when it is drawn. Returns
// those whose height is another one now.
//
// Of sheets of one size in one place nobody could tell which is the upper
// one, and each has met only some of the others. As with Three the one that
// is drawn last is seen: they lie on each other in that order, and what has
// been found to lie on one of them lies on the last.
// Something in front of less of a thing than this does not hold it back, as a
// nail through it. (It was a twentieth. The panes of a house reach a little
// way behind their frames: three hundredths of the glass lie less than 22 mm
// behind, and seen from 23 m the glass was drawn over the frame. Scene
// checker, G12.)
const DEEPEST=7,LITTLE=.01
const alike=(a,b)=>Math.min(a,b)>Math.max(a,b)*.8
export function pileOf(){
  const all=new Map()
  let serial=0
  const of=who=>{let x=all.get(who);if(!x)all.set(who,x={who,serial:++serial,size:Infinity,found:new Map(),sheet:false,flush:new Set(),beside:new Set(),same:null,below:new Map(),above:new Set(),covers:[],hides:new Set(),sums:[0],wall:Infinity,most:0});return x}
  // Is `to` among what lies under `from`, or that itself?
  const leads=(from,to)=>{
    const seen=new Set([from])
    for(const x of seen){if(x===to)return true;for(const y of x.below.keys())seen.add(y)}
    return false
  }
  // All that share its place, the first one that is drawn first.
  function company(a){
    const list=new Set([a])
    for(const x of list)for(const y of [...x.beside,...[...x.flush].map(who=>all.get(who))])if(y&&x.sheet&&y.sheet&&alike(x.size,y.size))list.add(y)
    return list.size>1?[...list].sort((x,y)=>(x.who.rank??0)-(y.who.rank??0)||x.serial-y.serial):null
  }
  // Of two that lie on each other the closer look is right. Where both are
  // the same, as with two books side by side, the smaller one lies on the
  // larger one, if it is that at all.
  const over=(a,b)=>{
    const there=a.found.get(b.who),back=b.found.get(a.who)
    if(there===undefined||a===b)return false
    return back===undefined||there<back/2||!(back<there/2)&&a.size<b.size*.8
  }
  const unlink=(a,b)=>{a.below.delete(b);b.above.delete(a)}
  const link=(a,b,gap)=>{if(!leads(b,a)){a.below.set(b,Math.min(gap,a.below.get(b)??Infinity));b.above.add(a)}}
  // All that it lies on, by what it and those have seen.
  function linksOf(a){
    const before=a.same?.[a.same.indexOf(a)-1],out=before?[[a,before,0]]:[]
    for(const [who,gap] of a.found){
      const b=all.get(who)
      if(b&&!(a.same&&b.same===a.same)&&over(a,b))out.push([a,b.same?.at(-1)??b,gap])
    }
    return out
  }
  // What lies on what, once more for these, the closest first: where things
  // lie on each other in a ring it is open at its widest gap. mates: whose
  // company may be another one now. touched: whose height may be for other
  // reasons.
  function tie(near,mates,touched){
    const beside=new Set(mates)
    for(const x of mates)for(const y of company(x)??[])beside.add(y)
    for(const x of beside)x.same=null
    for(const x of beside)if(!x.same){const same=company(x);for(const y of same??[])y.same=same}
    for(const x of beside)for(const y of [x,...x.above])near.add(y)
    const was=[...near].map(x=>[x,[...x.below]])
    for(const [x,below] of was)for(const [b] of below)unlink(x,b)
    for(const l of [...near].flatMap(linksOf).sort((p,q)=>p[2]-q[2]))link(...l)
    for(const [x,below] of was)if(below.length!==x.below.size||below.some(([b,gap])=>x.below.get(b)!==gap))touched.add(x)
    return settle(touched)
  }
  // By how much it has to come forward where two surfaces may be off by x
  // together: x less the gap for the one below, 2x less two gaps for the two
  // below, and so on, whichever is most.
  const need=(sums,x)=>sums.reduce((most,s,j)=>Math.max(most,j*x-s),0)
  // Both come forward, the more the more they may be off. Returns how far b
  // has come when a has come so much further than b, Infinity for never.
  function chase(a,b){
    // Straight pieces, that end where two of these lines meet.
    const ends=[a,b].flatMap(s=>s.flatMap((p,i)=>s.slice(i+1).map((q,j)=>(q-p)/(j+1)))).sort((p,q)=>p-q)
    ends.push((ends.at(-1)??0)*2+1e6)
    const ahead=ends.map(x=>need(a,x)-need(b,x))
    return room=>{
      if(!(room>0))return 0
      const i=ahead.findIndex(r=>r>=room),[x,r]=i?[ends[i-1],ahead[i-1]]:[0,0]
      return i<0?Infinity:need(b,x+(ends[i]-x)*(room-r)/(ahead[i]-r))
    }
  }
  // The least of [value, share], but for a little.
  const least=list=>{let left=LITTLE;return list.sort((a,b)=>a[0]-b[0]).find(([,share])=>(left-=share)<=1e-9)?.[0]??Infinity}
  // For one, two, three surfaces down: the least that they are apart in all.
  // most: it comes forward by no more than its own size beyond the one below.
  // Where that is not enough it is smaller than a pixel. And no more than half
  // the way to what hides it, wherever that has got to by then. wall: how far
  // it may come before it is at something that stays where it is.
  function heightsOf(a){
    const {below,size,covers}=a,sums=[0]
    let most=0
    for(const [{sums:s,most:m},gap] of below){
      for(let j=1;j<=Math.min(DEEPEST,s.length);j++)sums[j]=Math.min(sums[j]??Infinity,gap+s[j-1])
      most=Math.max(most,m+size)
    }
    if(!most)return {sums,wall:Infinity,most}
    const still=c=>c.sums.length<2,comes=new Map()
    for(const {over} of covers)if(!comes.has(over))comes.set(over,still(over)?()=>0:leads(over,a)?()=>Infinity:chase(sums,over.sums))
    return {sums,wall:least(covers.filter(c=>still(c.over)).map(({gap,share})=>[gap/2,share])),
      most:Math.min(most,least(covers.map(({over,gap,share})=>[Math.min(comes.get(over)(gap/2),still(over)?0:over.wall)+gap/2,share])))}
  }
  function settle(touched){
    const changed=new Set(),next=new Set(touched),up=new Set(touched)
    // What was in front of something may lie on it now, or no longer.
    for(const x of up){for(const y of x.above)up.add(y);for(const y of x.hides)next.add(y)}
    for(const x of next){
      next.delete(x)
      const now=heightsOf(x)
      if(now.most===x.most&&now.wall===x.wall&&now.sums.length===x.sums.length&&now.sums.every((s,j)=>s===x.sums[j]))continue
      Object.assign(x,now)
      changed.add(x.who)
      for(const y of [...x.above,...x.hides])next.add(y)
    }
    return changed
  }
  const uncover=a=>{for(const {over} of a.covers)over.hides.delete(a)}
  function set(who,found,size,covers=[],{sheet=false,flush=new Set()}={}){
    const a=of(who)
    uncover(a)
    for(const b of a.flush)all.get(b)?.beside.delete(a)
    Object.assign(a,{size,found,sheet,flush,covers:covers.map(({who,gap,share})=>({over:of(who),gap,share}))})
    for(const {over} of a.covers)over.hides.add(a)
    for(const b of flush)of(b).beside.add(a)
    // Between two it was the other way round for as long as nobody had looked.
    return tie(new Set([a,...a.above,...a.below.keys(),...[...found.keys()].map(of)]),a.same??[a],new Set([a]))
  }
  function drop(who){
    const a=all.get(who)
    if(!a)return new Set()
    all.delete(who)
    uncover(a)
    for(const b of [...a.below.keys()])unlink(a,b)
    // What others knew of it holds for one that shares its place.
    const rest=(a.same??[]).filter(b=>b!==a),heir=rest[0]
    for(const b of a.flush)all.get(b)?.beside.delete(a)
    for(const b of new Set([...a.beside,...rest])){
      b.flush.delete(who)
      if(heir&&b!==heir&&rest.includes(b)){b.flush.add(heir.who);heir.beside.add(b)}
    }
    const over=new Set(a.above)
    for(const b of rest)for(const c of b.above)over.add(c)
    for(const b of over){
      const gap=b.found.get(who)
      b.found.delete(who)
      if(heir&&gap!==undefined&&b!==heir)b.found.set(heir.who,Math.min(gap,b.found.get(heir.who)??Infinity))
    }
    for(const b of a.hides)b.covers=b.covers.filter(c=>c.over!==a)
    return tie(over,rest,new Set(a.hides))
  }
  // Of what it needs (need) the vertex stage knows the first part and two
  // others, with which the least is lost. Returns how far the next surface is,
  // [surfaces, their gaps in all] for the two, and the most that it comes
  // forward.
  function heightOf(who){
    const {sums,size,most}=all.get(who)??{sums:[0]},n=sums.length-1
    if(!n)return {rank:0,gap:0,more:[],most:0}
    const gap=sums[1],from=Math.max(gap/4,size*1e-4,1e-9),tries=[]
    for(let x=from;x<=Math.max(from,Math.min(size,1e9));x*=1.5)tries.push(x)
    let best=null
    for(let i=2;i<=Math.max(2,n);i++)for(let k=i;k<=n;k++){
      const lost=n<4&&k===n?0:Math.max(...tries.map(x=>(need(sums,x)-Math.max(0,x-gap,i*x-sums[i],k*x-sums[k]))/x))
      if(!best||lost<best.lost-1e-9)best={lost,more:i===k?[[k,sums[k]]]:[[i,sums[i]],[k,sums[k]]]}
    }
    return {rank:n,gap,more:best?.more??[],most}
  }
  return {set,drop,heightOf,below:who=>[...all.get(who)?.below.keys()??[]].map(x=>x.who)}
}

// As the vertex stage reads it. Sixteen bits: whether it lies on anything,
// which way its normals point, up, down, or not known, the gap in steps of a
// fifth, how much nearer it may be drawn at most in steps of two fifths, and
// whether it is a body (liesOn). And twenty bits for the other two gaps: each
// of how many surfaces, and how far they are apart in steps of a twelfth.
// Never more of a gap than there is.
export const FINEST_GAP=2**-14
export function packLayer({rank,gap,more=[],most,side=0,body=false}){
  if(!rank)return {word:0,rest:0}
  const step=(x,per,n,round=Math.floor)=>Math.max(0,Math.min(n-1,round(Math.log2(Math.max(x,1e-30)/FINEST_GAP)*per+(round===Math.floor?1e-6:-1e-6))))
  return {word:1|(side>0?1:side<0?2:0)<<1|step(gap,4,64)<<3|step(most,2,64,Math.round)<<9|(body?1:0)<<15,
    rest:more.reduce((n,[many,sum],k)=>n|(many|step(sum,8,128)<<3)<<k*10,0)}
}
export function unpackLayer({word,rest}){
  if(!(word&1))return null
  return {side:[0,1,-1,0][word>>1&3],gap:FINEST_GAP*2**((word>>3&63)/4),most:FINEST_GAP*2**((word>>9&63)/2),body:!!(word>>15&1),
    more:[rest&1023,rest>>10].filter(x=>x&7).map(x=>[x&7,FINEST_GAP*2**((x>>3)/8)])}
}

// Things that arrive together are looked at together: once nothing has come
// for the first of these, or after the second, in milliseconds.
const QUIET=300,AT_LATEST=3000
// And for how long the four megabytes that a batch works in are kept after it.
const IDLE=1e4
// How often a look is shared out when there is more around than fits. And how
// many of those that wait are put in order at a time.
const HALVES=8,IN_LINE=256
// Of how many kinds of characters it remembers what lies on what.
const KNOWN=256

// scene: the world on the card (scene.js). Things come with `add`; `step` is
// called once a frame and gives the card a batch of looks. What is found is
// written to their records a few frames later.
export function layersOf(device,scene){
  const {pools}=scene,U=GPUBufferUsage
  const things=new Map(),waiting=new Set(),looks=[],line=[],rigs=new Map(),answers=new Map(),numbers=new WeakMap(),pile=pileOf()
  let steps=null,buffers=null,busy=false,closed=false,last=0,since=0,clock=0,asked=0,runs=0,spans=null
  async function begin(){
    const module=device.createShaderModule({label:'virtual layers',code:layerShader})
    const make=(name,list)=>{
      const places=list.split(' ').map(p=>({name:p.replace('!',''),type:p==='batch'?'uniform':p.endsWith('!')?'storage':'read-only-storage'}))
      const layout=device.createBindGroupLayout({entries:places.map(p=>({binding:PLACES.indexOf(p.name),visibility:GPUShaderStage.COMPUTE,buffer:{type:p.type}}))}),all=device.createPipelineLayout({bindGroupLayouts:[layout]})
      const pipe=own=>device.createComputePipelineAsync({label:'virtual layers '+name,layout:all,compute:{module,entryPoint:name,...own?{constants:{own:1}}:{}}})
      return Promise.all([pipe(false),...list.includes('hits')?[pipe(true)]:[]]).then(pipelines=>[name,{pipelines,layout,places:places.map(p=>p.name)}])
    }
    const made=await Promise.all(Object.entries(STEPS).map(([name,list])=>make(name,list)))
    if(closed)return
    buffers={work:device.createBuffer({label:'Virtual layers',size:WORK*4,usage:U.STORAGE|U.COPY_SRC|U.COPY_DST}),read:device.createBuffer({size:(LISTS+SPOTS*POINT)*4,usage:U.MAP_READ|U.COPY_DST}),
      batch:device.createBuffer({size:(4+LOOKS*LOOK)*4,usage:U.UNIFORM|U.COPY_DST})}
    steps=Object.fromEntries(made)
  }
  // handle: what has just been placed. sides: from which it is seen
  // (liesOn). normals: its rows hold them where the vertex stage looks for
  // them. rig: what it hangs on together with others, whose places say
  // nothing about each other. Then they are looked at as they were hung
  // there: `bind`, sixteen floats, or what finds them, null for as long as
  // nobody can know. posed: it bends. What does not, a helmet, is looked at
  // where it is in the world as well, but only once if it is `carried` around.
  // Of a mesh with many instances three are looked at, and all of them have to
  // lie on something. rank: which of them is drawn first.
  // run: how many batches had been sent when its records came to lie where they are.
  const placesOf=({at,count,step},posed)=>{const n=count/step;return posed?[]:[...new Set([0,n>>1,n-1])].map(i=>at+i*step)}
  function add(handle,{rank=0,sides=1,normals=false,rig=null,bind=null,posed=false,carried=false}={}){
    if(!handle||things.has(handle))return
    const thing={handle,rank,sides,normals,rig,bind,posed,carried,twin:null,places:placesOf(handle,posed),kind:null,side:1,body:false,size:0,ball:null,born:++clock,looked:0,run:runs,packed:null}
    things.set(handle,thing)
    if(rig&&!rigs.has(rig))rigs.set(rig,new Set())
    rigs.get(rig)?.add(thing)
    for(const t of rigs.get(rig)??[thing])waiting.add(t)
    spans=null
    last=performance.now()
    since||=last
  }
  // It has come to rest at another place.
  function moved(handle){
    const thing=things.get(handle)
    if(!thing||thing.posed||thing.carried)return
    thing.born=++clock
    waiting.add(thing)
    last=performance.now()
    since||=last
  }
  // Its records lie elsewhere now.
  function shifted(handle){
    const thing=things.get(handle)
    if(!thing)return
    thing.places=placesOf(handle,thing.posed)
    thing.run=runs
    spans=null
  }
  function leave(handle){
    const thing=things.get(handle)
    if(!thing)return
    things.delete(handle);waiting.delete(thing)
    spans=null
    for(const other of pile.drop(thing))raise(other)
    if(!thing.rig)return
    if(thing.twin)scene.removeTwin(thing.twin)
    const others=rigs.get(thing.rig)
    others.delete(thing)
    if(!others.size)rigs.delete(thing.rig)
  }
  // The thing a record belongs to.
  function ownerOf(at){
    if(at===NONE)return null
    spans??=[...things.values()].flatMap(t=>[...t.twin?[[t.twin.at,1,t]]:[],...t.posed?[]:[[t.handle.at,t.handle.count,t]]]).sort((a,b)=>a[0]-b[0])
    let lo=0,hi=spans.length-1
    while(lo<=hi){
      const mid=lo+hi>>1,[from,n,thing]=spans[mid]
      if(at<from)hi=mid-1;else if(at>=from+n)lo=mid+1;else return thing
    }
    return null
  }
  // Those that were looked at before one of these came to lie beside them.
  function again(fresh){
    const newest=Math.max(...fresh.map(t=>t.born))
    for(const thing of things.values()){
      if(thing.posed||!thing.looked||thing.looked>=newest||waiting.has(thing))continue
      const [x,y,z,r]=thing.ball
      if(fresh.some(({born,ball:[a,b,c,s]})=>born>thing.looked&&(a-x)**2+(b-y)**2+(c-z)**2<(r+s)**2))waiting.add(thing)
    }
  }
  // How large it is in the world, beside how it was hung.
  const scaleOf=({handle,twin})=>scene.recordOf(handle.at)[15]/scene.recordOf(twin.at)[15]||1
  // Of a hundred walkers of one kind one is looked at.
  let serial=0
  const numberOf=mesh=>numbers.get(mesh)??numbers.set(mesh,++serial).get(mesh)
  function kindOf(thing){
    if(!thing.posed)return null
    const at=t=>{const m=scene.recordOf(t.twin.at);return [3,7,11].map(i=>Math.round(m[i]/m[15]/t.handle.mesh.sphere[3]*16))}
    return [numberOf(thing.handle.mesh),...hungWith(thing).map(t=>numberOf(t.handle.mesh)+(t.posed?'':'@'+at(t))).sort()].join()
  }
  const hungWith=thing=>[...rigs.get(thing.rig)].filter(t=>t!==thing&&t.twin&&(thing.posed||t.posed))
  function hang(thing){
    if(thing.twin)return
    const bind=typeof thing.bind==='function'?thing.bind():thing.bind
    if(bind){thing.twin=scene.addTwin(thing.handle.mesh,bind);thing.run=runs;spans=null}
  }
  // Everything that is to be known about it before it is looked at.
  function open(thing,fresh){
    const {handle,rig,posed}=thing
    for(const t of rigs.get(rig)??[])hang(t)
    const ball=scene.ballOf(handle)
    thing.size=handle.mesh.sphere[3]*ball[4]
    if(!posed)thing.ball=ball
    const beside=thing.twin?hungWith(thing):[],known=beside.length&&answers.get(thing.kind=kindOf(thing))
    if(known){
      const {under,covers,flush,...way}=known,by=new Map(),k=scaleOf(thing)
      for(const t of beside)if(under.has(t.handle.mesh))by.set(t,under.get(t.handle.mesh)*k)
      settle(thing,{...way,flush:new Set(beside.filter(t=>flush.has(t.handle.mesh)))},by,covers.flatMap(({mesh,gap,share})=>beside.filter(t=>t.handle.mesh===mesh).slice(0,1).map(who=>({who,gap:gap*k,share}))))
      return
    }
    if(!posed&&thing.born>thing.looked)fresh.push(thing)
    thing.looked=clock
    if(!look(thing))settle(thing,{},new Map(),[])
  }
  // touching: what it is known to touch (conclude). Then it is asked what
  // else there is.
  function look(thing,touching=null){
    const beside=thing.twin?hungWith(thing):[]
    const list=[...thing.places.map((_,k)=>({k,beside:null})),...beside.length?[{k:0,beside}]:[]]
    const all={thing,open:list.length,places:Array(thing.places.length||1).fill(null),touching}
    for(const l of list)looks.push({all,...l,from:0,to:NONE,first:0,last:NONE,halves:0})
    return list.length
  }
  // What is nearest to the eye comes first, there it shows. What hangs on
  // bones has no place of its own, and there are few of those.
  function next(eye){
    while(line.length&&!waiting.has(line.at(-1)))line.pop()
    if(!line.length){
      const far=t=>{
        if(t.posed)return 0
        const {at,step,mesh}=t.handle,[x,y,z,r]=scene.ballOf({at,count:step,step,mesh})
        return Math.max(0,Math.hypot(x-eye[0],y-eye[1],z-eye[2])-r)
      }
      line.push(...eye&&waiting.size>LOOKS?[...waiting].map(t=>({t,far:far(t)})).sort((a,b)=>b.far-a.far).slice(-IN_LINE).map(x=>x.t):[...waiting].slice(0,IN_LINE).reverse())
    }
    const thing=line.pop()
    waiting.delete(thing)
    return thing
  }
  // eye: where the picture is seen from, once that is known.
  function step(now=performance.now(),eye=null){
    if(buffers?.hits&&!busy&&!looks.length&&!waiting.size&&now-last>IDLE)for(const b of ['hits','met']){buffers[b].destroy();delete buffers[b]}
    if(busy||closed||!looks.length&&!waiting.size||!looks.length&&now-last<QUIET&&now-since<AT_LATEST)return
    if(!steps){
      busy=true
      begin().then(()=>{busy=false},e=>{closed=true;console.error('Virtual geometry cannot look for layers.',e)})
      return
    }
    const fresh=[]
    while(waiting.size&&looks.length<LOOKS){
      const thing=next(eye)
      if(thing.handle.count>0)open(thing,fresh)
    }
    if(fresh.length)again(fresh)
    if(!waiting.size)since=0
    const batch=looks.splice(0,LOOKS).filter(({all})=>things.has(all.thing.handle))
    if(!batch.length)return
    busy=true
    const words=new Uint32Array(PICKED),about=new Uint32Array(4+LOOKS*LOOK)
    about.set([batch.length,pools.instances.top])
    batch.forEach(({all:{thing:{normals,sides,places,twin},touching},k:which,beside,from,to,first,last},k)=>{
      about.set([beside?twin.at:places[which],(beside?GIVEN:0)|(normals?NORMALS:0)|(sides?0:BY_NORMAL)|(touching?BEYOND:0),from,to,first,last],4+k*LOOK)
      if(!beside)return
      const others=beside.filter(t=>things.has(t.handle)).slice(0,NEAR)
      words[k]=others.length
      words.set(others.map(t=>t.twin.at),LISTS+k*NEAR)
    })
    scene.flush()
    device.queue.writeBuffer(buffers.work,0,words)
    device.queue.writeBuffer(buffers.batch,0,about)
    last=now
    buffers.hits??=device.createBuffer({label:'Virtual layers, hits',size:SPOTS*(1+HITS)*4,usage:U.STORAGE})
    buffers.met??=device.createBuffer({label:'Virtual layers, met',size:SPOTS*(1+64*8)*4,usage:U.STORAGE})
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass({label:'virtual layers'})
    const run=({pipelines,layout,places},n,own=0)=>{
      pass.setPipeline(pipelines[own])
      pass.setBindGroup(0,device.createBindGroup({layout,entries:places.map(p=>({binding:PLACES.indexOf(p),resource:{buffer:buffers[p]??pools[p].buffer}}))}))
      pass.dispatchWorkgroups(...n)
    }
    run(steps.near,[Math.min(65535,Math.ceil(pools.instances.top/64))])
    run(steps.aim,[batch.length])
    run(steps.gather,[batch.length])
    for(const own of [0,1]){
      run(steps.enter,[POINTS,batch.length],own)
      run(steps.follow,[POINTS,batch.length],own)
      run(steps.settle,[batch.length],own)
    }
    pass.end()
    encoder.copyBufferToBuffer(buffers.work,0,buffers.read,0,LISTS*4)
    encoder.copyBufferToBuffer(buffers.work,FOUND*4,buffers.read,LISTS*4,batch.length*POINTS*POINT*4)
    device.queue.submit([encoder.finish()])
    asked+=batch.length;runs++
    // A buffer that cannot be read any more: the card is gone, or the page.
    read(batch,runs,{ids:pools.instances.top,groups:pools.groups.top}).catch(e=>{if(!(e instanceof DOMException))console.error('Virtual geometry has not made out what lies on what.',e)}).finally(()=>{busy=false})
  }
  async function read(batch,run,top){
    await buffers.read.mapAsync(GPUMapMode.READ)
    const words=new Uint32Array(buffers.read.getMappedRange().slice(0)),reals=new Float32Array(words.buffer)
    buffers.read.unmap()
    if(closed)return
    batch.forEach((look,k)=>{
      const {all,beside,from,first,halves}=look,to=Math.min(look.to,top.ids),last=Math.min(look.last,top.groups)
      // More around it than one look has room for: once more, in two.
      if(halves<HALVES){
        const split=(from,to,a,b)=>{
          const mid=from+to>>1
          all.open++
          looks.push({...look,[a]:from,[b]:mid,halves:halves+1},{...look,[a]:mid,[b]:to,halves:halves+1})
        }
        if(!beside&&words[k]>NEAR&&to-from>1)return split(from,to,'from','to')
        if(words[LOOKS+k]>PICKS&&last-first>1)return split(first,last,'first','last')
      }
      // The same points each time, so what is nearest in any of its looks is.
      const found=all.places[look.k]??=Array.from({length:POINTS},()=>({hits:Array.from({length:4},()=>({...NOTHING})),weight:0,own:8}))
      const scale=beside&&things.has(all.thing.handle)?scaleOf(all.thing):1
      found.forEach((f,s)=>{
        const b=LISTS+(k*POINTS+s)*POINT,own=words[b+17]
        f.weight=reals[b+16]*scale**2
        if(!(own&8))f.own=own;else if(f.own&8)f.own|=own
        if(!(f.weight>0))return
        f.hits.forEach((hit,i)=>{
          const gap=reals[b+8+i]*scale,who=gap<hit.gap?ownerOf(words[b+12+i]):null
          // What was there may have gone since, and something else may be there.
          if(who&&who.run<run)Object.assign(hit,{gap,who})
        })
      })
      if(!--all.open&&things.has(all.thing.handle))conclude(all)
    })
  }
  function conclude({thing,places,touching}){
    const {sides,size}=thing,up=places.map(found=>liesOn(found,{sides,size,lies:!!touching})),by=new Map(touching?.by),here=who=>things.has(who.handle)
    const lies=up.every(u=>u?.under.length)
    if(lies)for(const {under} of up)for(const {who,gap} of under)if(here(who))by.set(who,Math.min(gap,by.get(who)??Infinity))
    let {side,body,sheet}=by.size&&up[0]||{},flush=new Set(by.size?up.flatMap(u=>[...u?.flush??[]].filter(here)):[])
    const covers=by.size?up.flatMap(u=>(u?.covers??[]).filter(c=>here(c.who)).map(c=>({...c,share:c.share/up.length}))):[]
    // Of what shares its place with others the nearest one is not all there is
    // to know. What does it lie on beside those?
    if(touching)({body,sheet,flush}=touching)
    if(touching&&!lies)({side}=touching)
    if(!touching&&sheet&&[...flush].some(o=>alike(o.size,size))&&look(thing,{by,side,body,sheet,flush}))return
    if(thing.posed&&thing.twin&&thing.kind===kindOf(thing)){
      const k=scaleOf(thing)
      answers.set(thing.kind,{side,body,sheet,flush:new Set([...flush].map(({handle})=>handle.mesh)),under:new Map([...by].map(([{handle},gap])=>[handle.mesh,gap/k])),covers:covers.map(({who,gap,share})=>({mesh:who.handle.mesh,gap:gap/k,share}))})
      // A game may make each of its characters anew. The oldest kind goes, and is
      // looked at again should another of it come.
      if(answers.size>KNOWN)answers.delete(answers.keys().next().value)
    }
    settle(thing,{side,body,sheet,flush},by,covers)
  }
  function settle(thing,{side=1,body=false,sheet,flush},by,covers){
    Object.assign(thing,{side,body})
    for(const other of pile.set(thing,by,thing.size,covers,{sheet,flush}))raise(other)
    raise(thing)
  }
  function raise(thing){
    const {handle,side,body,normals}=thing
    if(!(handle.count>0))return
    const packed=packLayer({...pile.heightOf(thing),side:normals?side:0,body})
    if(packed.word===(thing.packed?.word??0)&&packed.rest===(thing.packed?.rest??0))return
    thing.packed=packed
    scene.layObjects(handle,packed)
  }
  return {add,moved,shifted,leave,step,
    // How many are still to be looked at.
    get waiting(){return waiting.size+looks.length+(busy?1:0)},
    // name: what a handle is called in the answer.
    report:(name=h=>h.at)=>({things:things.size,looks:asked,lie:[...things.values()].map(t=>({t,...pile.heightOf(t)})).filter(x=>x.rank).map(({t,rank,gap,more,most})=>({who:name(t.handle),rank,gap,more,most,side:t.side,body:t.body,on:pile.below(t).map(b=>name(b.handle))}))}),
    dispose(){closed=true;for(const b of Object.values(buffers??{}))b.destroy()}}
}
