import {skyLight} from './sky.js'
import {randomStream} from '../../engine/src/procedural.js'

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
  gl_FragColor = .5+vec4(slope,0.,1.-det);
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

export const surfaceVertex = waveMap + /* glsl */ `
uniform vec4 longWaves[${longCount}];
uniform sampler2D motion, lift;
uniform float rows;
void main() {
  // Concentrate rings near the eye. The derivative of radius gives
  // the spacing in metres, also used to stop under-sampled waves folding.
  float u = uv.y;
  float u6 = u*u*u*u*u*u;
  float radius = .7*(exp(u*(6.9+5.15*u6))-1.);
  float cell = (radius+.7)*(6.9+36.05*u6)/rows;
  float angle = uv.x * 6.2831853;
  vec2 offset = vec2(sin(angle),cos(angle))*radius;
  vec2 pos = cameraPosition.xz + offset;
  vec2 move = vec2(0.);
  float level = 0.;
  slope = vec2(0.);
  compression = 0.;
  for(int i=0; i<${longCount}; i++){
    vec4 wave = longWaves[i];
    float k = length(wave.xy);
    float phase = dot(wave.xy,pos)+wave.z;
    float a = wave.w*swell*(1.-smoothstep(.65,2.5,k*cell));
    float y = a*cos(phase);
    vec2 delta = wave.xy*(a*sin(phase));
    move -= delta/k;
    level += y;
    slope += delta;
    compression += k*y;
  }
  // The undisturbed position carries the small ripples with the swell.
  patchUV = pos;
  vec2 p = pos/CHOP;
  vec4 chop = textureLod(motion,p,0.)-.5;
  if (cell>.18 && cell<1.65) {
    // Let a coarse ring see the mean on both sides along its radius.
    vec2 d = offset/max(radius,.001)*(.39*cell/CHOP);
    vec4 sides = textureLod(motion,p+d,0.)+textureLod(motion,p-d,0.)-1.;
    chop = mix(chop,sides*.5,.61*smoothstep(.18,.6,cell));
  }
  vec3 small = textureLod(lift,pos/RIPPLE,0.).xyz-.5;
  float power = breeze()*strain(compression*.51);
  vec3 wind = chop.xyz*${windSea.range}*(1.-smoothstep(.45,1.65,cell));
  wind += small*${ripples.range}*strain(chop.w)*(1.-smoothstep(.055,.16,cell));
  move += wind.xy*power;
  level += wind.z*power;
  // Drop the distant surface with Earth's curvature.
  point = vec3(pos.x+move.x, level - radius*radius/12742000., pos.y+move.y);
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
  vec4 r = texture2D(ripple,patchUV/RIPPLE)-.5;
  vec4 tiny = texture2D(capillary,patchUV/TINY+r.rg*.035)-.5;
  tiny *= 1.-smoothstep(.008,.032,span);
  r *= 1.-smoothstep(.034,.14,span);
  float steep = compression + .47*w.a + .28*r.a + .27*mid.a*distant;
  float gain = breeze()*strain(compression*.51);
  vec2 slopes = slope/(1.-clamp(compression,-.5,.5));
  slopes += gain*(w.rg+strain(w.a)*(r.rg + strain(r.a)*tiny.rg));
  slopes += (.24*swellBand.rg*turn+.44*mid.rg)*gain*distant;
  vec3 n = normalize(vec3(slopes.x,1.,slopes.y));
  vec3 ray = reflect(-v,n);
  ray.y = abs(ray.y);
  float day = smoothstep(-.14,.05,sun.y);
  float noon = smoothstep(.05,.52,sun.y);
  float facing = clamp(dot(v,n),0.,1.);
  float fresnel = .026 + .60*pow(1.-facing,4.5);
  float mips = min(7.,3.2+log2(1.+dist*.06));
  vec3 mirror = atmosphere(ray,mips).rgb;
  // Unresolved ripples scatter a portion of the brighter horizon.
  vec3 ambient = atmosphere(normalize(ray+vec3(0.,.18,0.)),6.).rgb;
  mirror = mix(mirror,ambient,.15+distant*.48);
  vec3 deep = mix(vec3(.01,.039,.084),vec3(.005,.136,.211),day);
  deep += vec3(.0,.097,.142)*noon;
  vec3 water = deep*(.58+.52*smoothstep(-.8,.95,point.y)+.85*steep);
  vec3 color = mix(water,mirror*vec3(.86,.97,1.03),pow(fresnel,.81));
  vec3 light = source();
  vec3 halfDir = normalize(v+light);
  float e = distance(n,halfDir);
  float cover = atmosphere(light,3.).a;
  float spread = .041+.075*smoothstep(8.,150.,dist);
  float glitter = exp(-e*e/(spread*spread));
  float halo = exp(-dot(ray-light,ray-light)*88.);
  float sheen = exp(-length(ray-light)*6.1);
  float visible = cover*smoothstep(-.025,.025,light.y);
  color += visible*radiance() * (.4*sheen + (.48*halo + 3.3*glitter*(1.-distant*.9) + .09*exp(-e*10.))*(.35+fresnel));
  float foam = smoothstep(.23,.435,steep+tiny.a*.38 + w.a*.09);
  foam *= (.19+.75*swell)*smoothstep(-.46,.26,w.a+tiny.a+.3*tiny.g);
  color = mix(color,mix(vec3(.29,.41,.52),vec3(.92,.95,1.),day),foam*.89);
  float fog = 1. - exp(-dist*.00014);
  color = mix(color,atmosphere(-v,4.).rgb*.71,fog*.84);
  gl_FragColor = vec4(color,1.);
}`
