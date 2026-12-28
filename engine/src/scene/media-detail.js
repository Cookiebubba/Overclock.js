// Radiance only. The existing density texture still decides where the
// medium may be drawn, including the floor, solid walls and cut channels.
export const mediaDetail=/* wgsl */`
@group(1) @binding(6) var plumeTex: texture_3d<f32>;
@group(1) @binding(7) var repeatPlume: sampler;

fn plume_field(q: vec3f) -> vec3f {
  return textureSampleLevel(plumeTex, repeatPlume, q, 0.0).rgb;
}
fn plume(p: vec3f, d: f32, strength: f32) -> f32 {
  // A shared rising flow with different speeds for the rolling bank
  // and its outer fingers. Distort the periodic cellular field before
  // combining scales so the smaller forms wrap round the larger ones.
  let along = p - vec3f(0.0, 0.27 * media.time, 0.0);
  let warp = plume_field(along * 0.09 + media.time * vec3f(-0.004, -0.016, 0.011)) - vec3f(0.526, 0.481, 0.36);
  let bank = plume_field(along * 0.092 + warp.zxy * 0.073);
  let small = plume_field(along.zxy * 0.215 + bank * 0.11 - vec3f(0.0, 0.0, media.time * 0.022));
  let curl = plume_field(along * 0.58 + small.zxy * 0.141 + vec3f(media.time * 0.015));
  let body = dot(bank, vec3f(0.2, 0.288, 0.17)) + dot(small, vec3f(0.115, 0.161, 0.066)) + (curl.r - 0.5) * 0.214;
  // Diffuse fringes become separate wisps. Preserve dense cell centres
  // and cap the extra optical depth in the thinnest cells.
  let weight = clamp(strength * 1.66, 0.0, 1.0) * (1.0 - smoothstep(0.34, 1.22, d));
  let core = smoothstep(0.394, 0.594, body + 0.43 * (sqrt(d) - 0.48));
  return mix(d, min(d * 8.0, 0.44 + d * 0.9) * core, weight);
}

// Four equal solid-angle samples estimate the mean visibility and its
// first directional moment. The latter weights the three linear probe
// bands and approximates visibility in each point source's direction.
fn plume_open(i: u32, p: vec3f, q: vec3f, d: f32) -> vec4f {
  let v = media.volumes[i];
  let dirs = array<vec3f, 4>(vec3f(1.0, 1.0, 1.0), vec3f(1.0, -1.0, -1.0),
                            vec3f(-1.0, 1.0, -1.0), vec3f(-1.0, -1.0, 1.0));
  var sum = vec4f(0.0);
  for (var j = 0u; j < 4u; j++) {
    let dir = dirs[j] * 0.57735027;
    let step = dir * 0.33;
    let base = media_density(i, q + step / v.cell);
    let depth = 0.08 * d + 2.22 * plume(p + step, base, v.noise);
    // Keep some indirect illumination from further scattering.
    let visible = 0.22 + 0.78 * exp(-depth * v.sigma);
    sum += vec4f(dir, 1.0) * visible;
  }
  return sum * 0.25;
}`
