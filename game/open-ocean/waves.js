import {randomStream} from '../../engine/src/procedural.js'
import {WANDER, SWELLS} from '../../engine/src/water/sea.js'
import {maxSwell} from './environment.js'
import {skyLight} from './sky.js'

export const longCount = 24
const modes = 64

// Size, shortest, longest and peak are wavelengths or patch sizes in metres.
// Strength is RMS slope. Chop controls the horizontal orbit at a crest.
// Range is the span of the signed displacement packed into one byte.
export const windSea = {
  size: 28, pixels: 176, longest: 12, shortest: .72, peak: 1.93,
  width: 1.04, strength: .138, chop: 1.76, range: .64, seed: 326
}
export const ripples = {
  size: 4.6, pixels: 128, longest: .75, shortest: .145, peak: .18,
  width: .8, strength: .15, chop: .93, range: .072, seed: 842
}
export const capillaries = {
  size: .92, pixels: 96, longest: .155, shortest: .032, peak: .049,
  width: .74, strength: .09, chop: .55, seed: 163
}

// Two crossing directions at the peak, with a wider range of headings as
// the waves shorten. Whole cycles make each patch seamless. Sample in log
// wavelength and normalize slopes so the number of modes doesn't set the sea state.
export function spectrum({size, longest, shortest, peak, width, strength, seed}, wind) {
  const random = randomStream(seed)
  const direction = Math.atan2(wind[1], wind[0])
  const waves = new Float32Array(modes * 4), coefficients = new Float32Array(modes * 4)
  let power = 0
  for (let i = 0; i < modes; i++) {
    const t = (i + random()) / modes
    const cycles = size / longest * (longest / shortest) ** t
    const loose = Math.min(.83, .04 + .26 * Math.max(0, Math.log(2 * cycles / size)))
    const angle = direction + (random() < loose ? Math.PI * (2 * random() - 1)
      : (i % 2 ? .69 : -.69) + .88 * (random() + random() + random() - 1.5))
    const x = Math.round(Math.cos(angle) * cycles), z = Math.round(Math.sin(angle) * cycles)
    const r = Math.hypot(x, z), k = 2 * Math.PI * r / size
    const slope = Math.exp(-.25 * (Math.log(size / (r * peak)) / width) ** 2)
    // Gravity dominates metre waves, surface tension matters at centimetres.
    const omega = Math.sqrt(9.81 * k + .000074 * k ** 3)
    waves.set([x, z, omega, random() * 2 * Math.PI], 4 * i)
    coefficients.set([x / r, z / r, slope, slope / k], 4 * i)
    power += .5 * slope * slope
  }
  const gain = strength / Math.sqrt(power)
  for (let i = 0; i < coefficients.length; i += 4) {
    coefficients[i + 2] *= gain
    coefficients[i + 3] *= gain
  }
  return {waves: {value: waves}, coefficients: {value: coefficients}}
}

// Compute the motion and the normal of the displaced surface together.
// Centimetre ripples affect only the normal and need no second target.
export const windShader = /* glsl */ `
uniform vec4 waves[${modes}], coefficients[${modes}];
uniform float seconds, sharpness;
varying vec2 coord;
#ifdef DISPLACE
  uniform float extent;
  layout(location=1) out vec4 orbit;
#endif
void main() {
  vec3 move = vec3(0.);
  vec3 fold = vec3(0.);
  vec2 gradient = vec2(0.);
  for (int i=0; i<${modes}; ++i) {
    vec4 wave = waves[i], amp = coefficients[i];
    vec2 dir = amp.xy;
    float phase = 6.2831853*dot(wave.xy,coord) + wave.w - wave.z*seconds;
    float s = sin(phase), c = cos(phase);
    move += vec3(-dir*s,c)*amp.w;
    gradient += dir*(s*amp.z);
    fold += vec3(dir*dir,dir.x*dir.y)*(c*amp.z);
  }
  // Inverse Jacobian of the lateral displacement. Its determinant is
  // the fraction of the original area left after the crest squeezes it.
  fold *= sharpness;
  vec2 diagonal = 1.-fold.xy;
  float det = diagonal.x*diagonal.y - fold.z*fold.z;
  vec2 slope = (diagonal.yx*gradient + fold.z*gradient.yx)/max(.32,det);
  #ifdef DISPLACE
    move.xy *= sharpness;
    orbit = .5+vec4(move/extent,1.-det);
  #endif
  // Store coverage before mipmapping. A pixel containing a few breaking
  // wavelets still shows flecks of foam when its mean slope is flat.
  float breaking = smoothstep(.12,.47,1.-det);
  gl_FragColor = vec4(slope+.5,breaking,1.5-det);
}`

const waveMap = /* glsl */ `
uniform float swell;
varying vec3 point;
varying vec2 slope, patchUV;
varying float compression;
const float CHOP = ${windSea.size.toFixed(2)}, RIPPLE = ${ripples.size}, TINY = ${capillaries.size};

float breeze() { return .35 + .72*smoothstep(0.,.4,swell) + .23*swell; }
float strain(float packing) { return clamp(1.+packing*2.9,.42,1.65); }
`

// Use the engine's spatial modulation at each vertex. Sampling these
// patterns once at the camera makes entire wave trains move with the eye.
export function swellUniforms(waves) {
  const packed = values => ({value: new Float32Array(values)})
  return {
    longWaves: packed(waves.flatMap(w => [w.k*w.x, w.k*w.z, w.amplitude, 1/w.k])),
    phases: packed(waves.flatMap(w => [w.phase, w.omega, w.wander[0]])),
    bends: packed(waves.flatMap(w => w.wander.slice(1))),
    patterns: packed(WANDER.flatMap(group => group.sums.flat(2)))
  }
}

const margin = {base: 1.2, perMetre: 1.05}

// The first and last rows enclose the sea visible through the lens,
// including room for waves to displace the edges. Space the rows nearly
// uniformly under the eye, then stretch the last few out to the horizon.
export function waterGrid(height, pitch, fov, swell) {
  const pad = margin.base + margin.perMetre * swell
  const dip = Math.max(0, -pitch)
  const near = Math.PI / 2 - dip - fov / 2
  const far = dip - fov / 2 - .025 // leave room for the curvature of the sea
  const start = (height - Math.sign(near) * pad) * Math.tan(near) - pad
  const end = far <= 0 ? 120000 : Math.min(120000, (Math.max(0, height) + pad) / Math.tan(far) + pad)
  const scale = Math.max(1.25, height * .86)
  const first = Math.asinh(start / scale)
  const span = Math.asinh(end / scale) - first
  const tail = Math.max(0, span - 4.9)
  return [first, span - tail, tail, scale]
}

export const surfaceVertex = waveMap + /* glsl */ `
uniform vec4 longWaves[${longCount}], bends[${longCount}];
uniform vec3 phases[${longCount}], patterns[${6 * WANDER.length}];
uniform float seconds;
uniform sampler2D motion, lift;
uniform vec4 reach;
uniform vec2 grid;
void main() {
  float u = uv.y, u2 = u*u, u5 = u2*u2*u;
  float row = reach.x+u*(reach.y+reach.z*u5);
  float along = reach.w*sinh(row);
  float dy = reach.w*cosh(row)*(reach.y+6.*reach.z*u5)*grid.y;
  vec2 right = vec2(viewMatrix[0].x,viewMatrix[2].x);
  vec2 forward = vec2(right.y,-right.x);
  float dip = clamp(viewMatrix[1].z,0.,1.);
  float levelView = sqrt(max(0.,1.-dip*dip));
  float margin = ${margin.base} + ${(margin.perMetre * maxSwell).toFixed(3)}*swell;
  float depth = max(0.,levelView*along+cameraPosition.y*dip);
  float width = margin+(depth+margin*1.45)/projectionMatrix[0][0];
  float side = (2.*uv.x-1.)*width;
  vec2 offset = forward*along + right*side;
  float cell = max(dy,2.*width*grid.x);
  vec2 pos = cameraPosition.xz + offset;
  vec2 move = vec2(0.);
  float level = 0.;
  slope = vec2(0.);
  vec3 fold = vec3(0.);
  // Match sea.js wander() in world space. Each scale contributes a
  // pair of values shared by the waves in that range of wavelengths.
  vec2 variation[${WANDER.length}];
  for (int i=0; i<${WANDER.length}; i++) {
    vec2 pair = vec2(0.);
    for (int j=0; j<3; j++) {
      int a = 6*i+j;
      pair += sin(vec2(dot(patterns[a],vec3(pos,1.)),dot(patterns[a+3],vec3(pos,1.))));
    }
    variation[i] = .8164966*pair;
  }
  for (int i=0; i<${longCount}; i++) {
    vec4 wave = longWaves[i];
    vec3 p = phases[i];
    vec2 local = variation[int(p.z)];
    vec2 dir = wave.xy*wave.w;
    float phase = dot(wave.xy,pos)+p.x-p.y*seconds+dot(bends[i].xy,local);
    float high = wave.z*(${1 / Math.hypot(1, SWELLS)}+dot(bends[i].zw,local));
    float a = high*swell*(1.-smoothstep(.68,2.65,cell/wave.w));
    float y = a*cos(phase);
    vec2 delta = wave.xy*(a*sin(phase));
    move -= delta*wave.w;
    level += y;
    slope += delta;
    fold += vec3(dir*dir,dir.x*dir.y)*(y/wave.w);
  }
  // Account for the direction of each swell when the two cross.
  vec2 diagonal = 1.-fold.xy;
  float det = diagonal.x*diagonal.y - fold.z*fold.z;
  compression = 1.-det;
  slope = (diagonal.yx*slope + fold.z*slope.yx)/max(.42,det);
  // The undisturbed position carries the small ripples with the swell.
  patchUV = pos;
  vec2 p = pos/CHOP;
  vec4 chop = textureLod(motion,p,0.)-.5;
  if (cell>.18 && cell<1.65) {
    // Average along the depth of a cell as the rows get farther apart.
    vec2 d = forward*(.39*dy/CHOP);
    vec4 sides = textureLod(motion,p+d,0.)+textureLod(motion,p-d,0.)-1.;
    chop = mix(chop,sides*.5,.61*smoothstep(.18,.6,cell));
  }
  vec3 small = textureLod(lift,pos/RIPPLE,0.).xyz-.5;
  float power = breeze()*strain(compression*.34);
  vec3 wind = chop.xyz*${windSea.range}*(1.-smoothstep(.45,1.65,cell));
  wind += small*${ripples.range}*strain(chop.w)*(1.-smoothstep(.055,.16,cell));
  move += wind.xy*power;
  level += wind.z*power;
  // Drop the distant surface with Earth's curvature.
  point = vec3(pos.x+move.x, level - dot(offset,offset)/12742000., pos.y+move.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(point,1.);
}`

export const oceanShader = waveMap + skyLight + /* glsl */ `
uniform sampler2D chop, ripple, capillary;
void main() {
  vec3 v = cameraPosition - point;
  float dist = length(v);
  v /= dist;
  // The projected width of a pixel over the water, in metres. The
  // narrow ripple bands taper out as their crests get too close to see.
  float span = max(length(dFdx(patchUV)),length(dFdy(patchUV)));
  float distant = smoothstep(25.,250.,dist);
  mat2 turn = mat2(.92388,.38268,-.38268,.92388);
  vec4 swellBand = texture2D(chop,turn*patchUV/610.)-.5;
  vec4 mid = texture2D(ripple,patchUV/161.+swellBand.rg*.045)-.5;
  mid *= 1.-smoothstep(1.15,5.,span);
  vec2 distortion = (swellBand.rg+.43*mid.rg)*.135;
  vec4 w = texture2D(chop,patchUV/CHOP+distortion*distant,-.32)-.5;
  vec4 alt = texture2D(chop,turn*patchUV/24.,-.32)-.5;
  alt.rg *= turn;
  w = mix(w,alt,.34*distant);
  vec4 r = vec4(0.), tiny = vec4(0.);
  if (span < .14) {
    r = textureLod(ripple,patchUV/RIPPLE,0.)-.5;
    if (span < .032) {
      tiny = textureLod(capillary,patchUV/TINY+r.rg*.035,0.)-.5;
      tiny *= 1.-smoothstep(.008,.032,span);
    }
    r *= 1.-smoothstep(.034,.14,span);
  }
  float gain = breeze()*strain(compression*.34);
  vec2 slopes = slope;
  slopes += gain*(w.rg+strain(w.a)*(r.rg + strain(r.a)*tiny.rg));
  slopes += (.30*swellBand.rg*turn+.49*mid.rg)*gain*distant;
  vec3 n = normalize(vec3(slopes.x,1.,slopes.y));
  vec3 ray = reflect(-v,n);
  ray.y = abs(ray.y);
  float day = smoothstep(-.14,.05,sun.y);
  float noon = smoothstep(.05,.52,sun.y);
  float facing = clamp(dot(v,n),0.,1.);
  float fresnel = .0204+.9796*pow(1.-facing,5.);
  float mips = min(7.,3.2+log2(1.+dist*.06));
  vec3 mirror = atmosphere(ray,mips).rgb;
  // Unresolved ripples scatter a portion of the brighter horizon.
  vec3 ambient = atmosphere(normalize(ray+vec3(0.,.18,0.)),6.).rgb;
  mirror = mix(mirror,ambient,.15+distant*.48);
  vec3 light = source();
  float cover = atmosphere(light,3.).a;
  float visible = cover*smoothstep(-.025,.025,light.y);
  // Water transmits extra light through a thin, backlit crest. From
  // above, the direction of the face drives its brightness.
  vec3 deep = mix(vec3(.012,.023,.04),vec3(.033,.119,.147),day);
  deep += vec3(.0,.049,.075)*noon;
  float through = max(0.,-dot(v.xz,light.xz));
  float lip = smoothstep(.10,.43,compression+.2*w.a);
  float lit = dot(n,light)-light.y;
  vec3 water = deep*(1.+visible*.34*lit);
  water += vec3(.06,.087,.073)*visible*day*lip*through*through;
  vec3 skyColor = mirror * vec3(.82,.92,.99);
  float reflection = fresnel/(1.+fresnel*(.74+.32*distant));
  vec3 color = sqrt(mix(water*water,skyColor*skyColor,reflection));
  vec3 halfDir = normalize(v+light);
  float e = distance(n,halfDir);
  float spread = .037+.079*smoothstep(.012,.45,span);
  float glitter = exp(-e*e/(spread*spread));
  float halo = exp(-dot(ray-light,ray-light)*88.);
  float sheen = exp(-length(ray-light)*6.1);
  color += visible*radiance() * (.32*sheen + (.55*halo + 3.75*glitter*(1.-distant*.87) + .09*exp(-e*10.))*(.35+fresnel));
  // Both scales must crowd together for a bright whitecap.
  float lipFoam = smoothstep(.26,.60,compression+.14*mid.a*distant);
  float spray = clamp(w.b+.50+.53*r.a+.34*tiny.a,0.,1.);
  float foam = lipFoam*(.09+.81*spray) + .16*spray*smoothstep(.12,.39,compression+.23*w.a);
  foam *= .14+.84*swell;
  vec3 white = mix(vec3(.15,.19,.23),vec3(.73,.695,.688),day);
  white += vec3(.18,.23,.26)*noon;
  color = mix(color, white, foam);
  float fog = 1. - exp(-dist*.00014);
  // Horizon color has no well-defined azimuth directly under the camera.
  vec3 air = vec3(.064,.082,.11)+vec3(.37,.43,.50)*day;
  if (v.y < .86) air = mix(atmosphere(-v,4.).rgb*.71,air,smoothstep(.08,.86,v.y));
  color = mix(color,air,fog*.84);
  gl_FragColor = vec4(color,1.);
}`
