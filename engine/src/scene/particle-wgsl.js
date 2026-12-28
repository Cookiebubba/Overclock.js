import {litWorld} from './media-wgsl.js'

export const FLYING_FLOATS=16   // a particle as it is flown: four vec4f
export const SHOWN_FLOATS=12    // a particle as it is drawn: three vec4f
export const LOOK_FLOATS=32     // an effect: eight vec4f
export const MAX_LOOKS=32
export const MAX_RECORDS=256    // records taken in one frame; the rest wait a frame
export const RECORD_BYTES=64
export const SIM_BYTES=96
export const ONCE=0x80000000    // on a record's effect: all at the start of its step

const shared=/* wgsl */`
struct Sim {
  eye: vec4f,        // w: seconds this frame
  wind: vec4f,       // w: time
  sun: vec4f,        // towards the sun; w: height of the floor
  sunColour: vec4f,  // w: frames between a particle's looks at the light
  ambient: vec4f,    // w: seconds a step of the emitters lasts
  counts: vec4u,     // capacity, records, particles to make, frame
}
struct Look {
  speed: vec4f,      // slowest, fastest (m/s), spread (0: along the direction, 1: every way), share of the emitter's velocity
  shape: vec4f,      // radius they start within (m), shortest life, longest life (s), drag (1/s)
  force: vec4f,      // acceleration (m/s2): gravity and lift together; w: turbulence (m/s2)
  size: vec4f,       // radius at birth, at death (m), stretch (seconds of flight a streak spans), turbulence scale (1/m)
  colour0: vec4f,    // at birth: what it reflects (or shows, unlit) and how opaque it is
  colour1: vec4f,    // at death
  glow: vec4f,       // light it gives at birth; w: how fast that cools (power of the life left)
  mode: vec4f,       // fade in, fade out (shares of the life), collide (-1: dies, 0: no, 0..1: bounces this much), lit (0: shows its colour, 1: takes the light)
}
struct Spawn {
  position: vec3f,
  age: f32,          // seconds since the end of its step, as the frame began
  direction: vec3f,
  scale: f32,
  velocity: vec3f,
  count: u32,
  seed: u32,
  effect: u32,
  first: u32,        // slot of its first particle
  begin: u32,        // particles the records before it make
}
@group(1) @binding(0) var<uniform> sim: Sim;
@group(1) @binding(1) var<storage, read> looks: array<Look>;
@group(1) @binding(2) var<storage, read_write> flying: array<vec4f>;
@group(1) @binding(3) var<storage, read_write> shown: array<vec4f>;
@group(1) @binding(4) var<storage, read_write> counted: array<atomic<u32>, 4>;
@group(1) @binding(5) var<storage, read> spawns: array<Spawn>;
// What a particle at p takes from the sun, the sky and the lamps.
fn light_at(p: vec3f) -> vec3f {
  let mu = dot(normalize(p - sim.eye.xyz), sim.sun.xyz);
  return sim.sunColour.rgb * scene_shadow(p) * (1.0 + 0.6 * mu) / (2.0 * PI) + ambient_at(p) + lamps_at(p);
}
// Each part leaves out its own coordinate, so nothing gathers or thins.
fn swirl(p: vec3f, t: f32) -> vec3f {
  return 0.5 * vec3f(sin(p.y + t * 0.7) + sin(p.z * 1.7 - t * 0.5 + 1.3),
    sin(p.z * 1.1 + t * 0.6 + 2.1) + sin(p.x * 1.6 - t * 0.4 + 4.2),
    sin(p.x * 0.9 + t * 0.8 + 0.5) + sin(p.y * 1.8 - t * 0.3 + 3.3));
}`

const litLib=/* wgsl */`
${litWorld}
fn scene_gap(p: vec3f) -> f32 {
  let l = field_level(p);
  if (l >= clip.levels) { return 1e9; }
  return field_distance(p, l);
}
fn scene_normal(p: vec3f) -> vec3f { return field_normal(p, min(field_level(p), clip.levels - 1u)); }`

const bareLib=/* wgsl */`
@group(0) @binding(0) var bilinear: sampler;
const PI = 3.14159265;
fn hash(x: u32) -> u32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return (h >> 22u) ^ h;
}
fn rand(seed: ptr<function, u32>) -> f32 {
  *seed = hash(*seed);
  return f32(*seed >> 8u) / 16777216.0;
}
fn octa(u: vec2f) -> vec3f {
  let f = u * 2.0 - 1.0;
  var n = vec3f(f.x, 1.0 - abs(f.x) - abs(f.y), f.y);
  let t = max(-n.y, 0.0);
  n = vec3f(n.x - sign(n.x) * t, n.y, n.z - sign(n.z) * t);
  return normalize(n);
}
fn scene_shadow(p: vec3f) -> f32 { return 1.0; }
fn ambient_at(p: vec3f) -> vec3f { return sim.ambient.rgb; }
fn lamps_at(p: vec3f) -> vec3f { return vec3f(0.0); }
fn scene_gap(p: vec3f) -> f32 { return 1e9; }
fn scene_normal(p: vec3f) -> vec3f { return vec3f(0.0, 1.0, 0.0); }`

// lit: with the world of gpu-light.js as group 0.
export const particleShader=lit=>/* wgsl */`
${lit?litLib:''}
${shared}
${lit?'':bareLib}
// Visual flight under constant wind, gravity and linear drag. Reuse the
// same path for delayed births and drawing. For short steps the series
// avoids subtracting nearly equal numbers (including zero drag).
struct Flight {
  position: vec3f,
  velocity: vec3f,
}
fn advance(p: vec3f, v: vec3f, look: Look, unit: f32, span: f32, end_time: f32) -> Flight {
  if (span <= 0.0) { return Flight(p, v); }
  let drag = look.shape.w;
  let d = drag * span;
  var time = span;
  var area = span * span * 0.5;
  if (abs(d) < 0.05) {
    let fraction = 0.5 + d * (-1.0/6.0 + d * (1.0/24.0 - d/120.0));
    area = span * span * fraction;
    time = span * (1.0 - d * fraction);
  } else {
    time = (1.0 - exp(-d)) / drag;
    area = (span - time) / drag;
  }
  var a = look.force.xyz + (sim.wind.xyz - v) * drag;
  if (look.force.w > 0.0) {
    let mid = p + (v * span + a * area) * 0.5;
    a += swirl(mid * look.size.w + unit * 40.0, end_time - 0.5 * span) * look.force.w;
  }
  return Flight(p + v * span + a * area, v + a * time);
}

// One invocation a new particle: the same particle on every machine, from
// its record's seed and its place among the record's particles.
@compute @workgroup_size(64)
fn particle_spawn(@builtin(global_invocation_id) id: vec3u) {
  let j = id.x;
  if (j >= sim.counts.z) { return; }
  var lo = 0u;
  var hi = sim.counts.y;
  for (var k = 0u; k < 9u; k++) {
    if (hi - lo <= 1u) { break; }
    let mid = (lo + hi) / 2u;
    if (spawns[mid].begin <= j) { lo = mid; } else { hi = mid; }
  }
  let rec = spawns[lo];
  let local = j - rec.begin;
  if (local >= rec.count) { return; }
  let effect = rec.effect & 0x7fffffffu;
  let look = looks[effect];
  var seed = hash(rec.seed ^ (local * 0x9e3779b9u));
  // When in its step it was born: bursts all at the start.
  var u = rand(&seed);
  if ((rec.effect & 0x80000000u) != 0u) { u = 0.0; }
  let tick = sim.ambient.w;
  let age = rec.age + (1.0 - u) * tick;
  let along = rec.direction / max(length(rec.direction), 1e-6);
  let every_way = octa(vec2f(rand(&seed), rand(&seed)));
  let mixed = mix(along, every_way, look.speed.z);
  let aim = mixed / max(length(mixed), 1e-4);
  let velocity = aim * mix(look.speed.x, look.speed.y, rand(&seed)) * rec.scale + rec.velocity * look.speed.w;
  let within = octa(vec2f(rand(&seed), rand(&seed))) * pow(rand(&seed), 0.3333);
  let position = rec.position + rec.velocity * (u * tick) + within * look.shape.x * rec.scale;
  let life = mix(look.shape.y, look.shape.z, rand(&seed));
  let unit = rand(&seed);
  // Reconstruct flight to the frame's start. Only the current frame
  // has collision information. Previous wall hits are not replayed.
  let born = advance(position, velocity, look, unit, age, sim.wind.w - sim.eye.w);
  let slot = (rec.first + local) % sim.counts.x;
  flying[slot * 4u] = vec4f(born.position, age);
  flying[slot * 4u + 1u] = vec4f(born.velocity, life);
  flying[slot * 4u + 2u] = vec4f(light_at(born.position), f32(effect));
  flying[slot * 4u + 3u] = vec4f(rec.scale, unit, 0.0, 0.0);
}
// One invocation a slot: age, forces, walls, light; the living are counted
// and written side by side for the draw.
@compute @workgroup_size(64)
fn particle_fly(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= sim.counts.x) { return; }
  let a = flying[i * 4u];
  let b = flying[i * 4u + 1u];
  let life = b.w;
  if (life <= 0.0) { return; }
  let dt = sim.eye.w;
  let age = a.w + dt;
  if (age >= life) { flying[i * 4u + 1u].w = 0.0; return; }
  if (age <= 0.0) { flying[i * 4u].w = age; return; }
  let c = flying[i * 4u + 2u];
  let d = flying[i * 4u + 3u];
  let look = looks[u32(c.w + 0.5)];
  let t = age / life;
  let span = min(dt, age);
  let radius = mix(look.size.x, look.size.y, t) * d.x * (0.75 + 0.5 * d.y);
  let after = advance(a.xyz, b.xyz, look, d.y, span, sim.wind.w);
  var velocity = after.velocity;
  var position = after.position;
  if (look.mode.z != 0.0) {
    let reach = min(radius, 0.05);
    var gap = scene_gap(position) - reach;
    var normal = vec3f(0.0, 1.0, 0.0);
    if (gap < 0.0) { normal = scene_normal(position); }
    let floor_gap = position.y - sim.sun.w - reach;
    if (floor_gap < gap) { gap = floor_gap; normal = vec3f(0.0, 1.0, 0.0); }
    if (gap < 0.0) {
      if (look.mode.z < 0.0) { flying[i * 4u + 1u].w = 0.0; return; }
      let into = dot(velocity, normal);
      if (into < 0.0) {
        let along = velocity - normal * into;
        velocity = along * 0.8 - normal * into * look.mode.z;
      }
      position -= normal * gap;
    }
  }
  var lit_now = c.rgb;
  let period = max(u32(sim.sunColour.w), 1u);
  if (look.mode.w > 0.0 && (i + sim.counts.w) % period == 0u) { lit_now = light_at(position); }
  flying[i * 4u] = vec4f(position, age);
  flying[i * 4u + 1u] = vec4f(velocity, life);
  flying[i * 4u + 2u] = vec4f(lit_now, c.w);
  let base = mix(look.colour0, look.colour1, t);
  let fade = smoothstep(0.0, max(look.mode.x, 1e-4), t) * (1.0 - smoothstep(1.0 - max(look.mode.y, 1e-4), 1.0, t));
  // Not across the lens: a particle the eye is inside of fades out.
  let close = smoothstep(radius * 0.5 + 0.1, radius * 2.0 + 0.4, distance(position, sim.eye.xyz));
  let alpha = clamp(base.a * fade * close, 0.0, 1.0);
  let glow = look.glow.rgb * pow(1.0 - t, look.glow.w) * fade * close;
  let rgb = base.rgb * mix(vec3f(1.0), lit_now, look.mode.w) * alpha + glow;
  let n = atomicAdd(&counted[1], 1u);
  if (n >= sim.counts.x) { return; }
  shown[n * 3u] = vec4f(position, radius);
  shown[n * 3u + 1u] = vec4f(rgb, alpha);
  shown[n * 3u + 2u] = vec4f(velocity * look.size.z, t);
}`
