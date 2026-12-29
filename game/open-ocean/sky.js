import {randomStream} from '../../engine/src/procedural.js'

// A seamless, filtered noise volume. Adjacent channels give independent
// phases for the body, the billows around its edge and high cirrus.
export function noiseVolume(T) {
  const n = 64, random = randomStream(761)
  const data = Uint8Array.from({length: n ** 3 * 4}, () => random() * 256)
  // Splat periodic spheres into alpha for the rounded, overlapping
  // lobes that catch the light on the edges of cumulus clouds.
  for (let i = 3; i < data.length; i += 4) data[i] = 0
  for (let i = 0; i < 720; ++i) {
    const x = n * random(), y = n * random(), z = n * random()
    const radius = 4 + random() * 4
    for (let k = Math.ceil(z-radius); k < z+radius; ++k)
      for (let j = Math.ceil(y-radius); j < y+radius; ++j)
        for (let m = Math.ceil(x-radius); m < x+radius; ++m) {
          const weight = 1 - ((x-m)**2 + (y-j)**2 + (z-k)**2) / (radius*radius)
          if (weight <= 0) continue
          const q = 4 * ((m & 63) + n * ((j & 63) + (k & 63) * n)) + 3
          data[q] = Math.max(data[q], Math.sqrt(weight) * 255)
        }
  }
  const texture = new T.Data3DTexture(data, n, n, n)
  texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping
  texture.magFilter = texture.minFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

export const cloudShader = /* glsl */ `
precision highp sampler3D;
uniform sampler3D noiseMap;
uniform vec3 sun;
uniform vec4 clouds;
uniform vec2 wind;
uniform float seconds;
varying vec2 coord;
const float PI = 3.14159265;

vec4 noiseAt(vec3 p) {
  vec3 f = fract(p);
  vec3 pos = floor(p) + f*f*(3. - 2.*f);
  return textureLod(noiseMap, (pos+.5)/64., 0.);
}

float density(vec3 p, float detail) {
  float y = p.y;
  p.y *= 1.16;
  p.xz = mat2(.8,.6,-.6,.8) * p.xz;
  p += .39 * (noiseAt(p * 1.35).rgb-.5);
  p.x += .2*y;
  float mass = noiseAt(p*.64).r;
  mass += .46*noiseAt(p*1.5).g;
  mass += .24*noiseAt(p*3.6).b;
  float h = mix(.6,.29, min(clouds.y,1.));
  float field = mass - 1.22 + clouds.x*.162 + clouds.y*.485 + smoothstep(.75,1.22,clouds.y)*.28;
  field -= max(0., abs(y - h*.63) - h*.24) * .85;
  if (field < -.21 || detail < .5) return clamp(field * 4.8, 0., 1.);
  vec3 fine = p*7. + seconds*.013;
  field += .205*(textureLod(noiseMap,fine*.025,0.).a - .65);
  field += .113*(textureLod(noiseMap,fine*.061,0.).a - .65);
  field += .095*(noiseAt(fine*2.6).g - .5);
  field += .046*(noiseAt(fine*5.57).b - .5);
  return smoothstep(-.04,.126,field);
}

void main() {
  float az = (coord.x-.5)*2.*PI, elevation = coord.y * PI*.5;
  vec3 ray = vec3(sin(az)*cos(elevation), sin(elevation), -cos(az)*cos(elevation));
  float up = ray.y;
  float day = smoothstep(-.12,.025,sun.y);
  float noon = smoothstep(.055,.47,sun.y);
  float warm = smoothstep(-.16,-.01,sun.y)*(1.-noon);
  float dusk = smoothstep(-.14,.07,sun.y)*(1.-noon);
  vec3 key = sun.y < -.12 ? -sun : sun;
  float close = length(key-ray);
  float haze = exp(-up*7.);
  float grey = smoothstep(.55,1.18,clouds.y);
  float glow = exp(-close*2.1);
  float light = smoothstep(-.065,.025,sun.y);

  vec3 gold = vec3(1.,.79,.42);
  vec3 horizon = mix(vec3(.16,.23,.34),vec3(.99,.525,.256),warm);
  horizon = mix(horizon,vec3(.84,.919,.985),noon);
  vec3 zenith = mix(vec3(.019,.045,.10),vec3(.062,.19,.376),day);
  zenith = mix(zenith,vec3(.078,.36,.69),noon);
  vec3 sky = mix(zenith,horizon,exp(-up*5.25));
  sky += vec3(.21,.107,.135)*warm*exp(-abs(up-.147)*8.);
  sky += mix(vec3(.13,.092,.075),vec3(.29,.219,.16),day)*exp(-close*3.);
  sky += gold * warm * glow * (.045+.305*haze);
  sky += mix(vec3(.24,.25,.28),vec3(.1,.15,.1),light)*exp(-close*10.);

  sky = mix(sky,mix(vec3(.063,.092,.16), vec3(.52,.6,.67),day),grey*.86);

  // Wind and camera are in metres. All cloud distances below are in km.
  vec3 eye = (cameraPosition - vec3(wind.x,0.,wind.y)*seconds)*.001;
  vec3 high = eye + ray * (7.8/max(.025, up));
  vec3 strand = high * vec3(.18,.45,.64);
  strand.z += (noiseAt(strand*.74).r-.5)*1.75;
  strand += (noiseAt(strand*2.).rgb-.5)*.44;
  float streak = noiseAt(strand).g + .5*noiseAt(strand*2.7).r + .28*noiseAt(strand*6.).b + .14*noiseAt(strand*13.).g;
  float ice = smoothstep(.91,1.65,streak) * clouds.z * smoothstep(.035,.22,up);
  sky = mix(sky,mix(vec3(.37,.42,.56),mix(vec3(1.,.65,.48),vec3(1.),noon),day),ice*.8);

  // Integrate extinction and a short shadow ray through the low cloud deck.
  float transmission = 1.;
  vec3 scatter = vec3(0.);
  if (clouds.x + clouds.y > 0. && up > .012) {
    float base = 1.1, depth = mix(1.10*clouds.w*clouds.w,.60,min(clouds.y,1.));
    float start = max(0.,(base - eye.y)/up);
    float end = min(82.,(base+depth - eye.y)/up);
    float stepSize = max(0.,end - start)/64.;
    float jitter = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
    float t = start + (.3+.4*jitter)*stepSize;
    vec3 shade = mix(vec3(.058,.095,.172),vec3(.195,.168,.246),day);
    shade = mix(shade,vec3(.375,.455,.55),noon);
    vec3 incident = mix(vec3(.215,.269,.34),mix(vec3(1.,.643,.36),vec3(1.,.975,.92),noon),warm+noon);
    for (int i=0; i<64; ++i) {
      if (transmission < .012 || t >= end) break;
      vec3 p = eye + ray*t;
      p.y = (p.y-base)/depth;
      p.xz += vec2(2.5,-1.5);
      float d = density(p,1.) * smoothstep(.0,.1,p.y) * (1.-smoothstep(.72,1.,p.y));
      if (d > .005) {
        vec3 L = key * vec3(1.,1./depth,1.);
        float shadow = .18*density(p+L*.095,0.) + .32*density(p+L*.27,0.)
                     + .5*density(p+L*.64,0.);
        float beam = exp(-shadow*6.8);
        float opacity = 1. - exp(-d*stepSize*14.);
        float lit = beam*(.31+glow*.88) + (.12+.33*p.y)*exp(-1.7*shadow);
        vec3 col = shade*(.85 + .29*p.y) + incident*lit;
        col += vec3(.27,.101,.03)*dusk*(1.-d)*(.21+.47*glow);
        col = mix(col,sky, 1.-exp(-t*.036));
        scatter += col*opacity*transmission;
        transmission *= 1.-opacity;
      }
      t += stepSize;
    }
  }
  float nearSun = (1.-smoothstep(.027,.19,close))*warm*(1.-grey);
  scatter *= 1.-nearSun*.85;
  transmission = mix(transmission, 1., .85*nearSun);
  vec3 color = scatter + transmission*sky;
  color = mix(color, vec3(.106,.14,.20)+noon*.53+day*.14, grey*.18);
  gl_FragColor = vec4(color, transmission);
}`

export const skyLight = /* glsl */ `
uniform sampler2D sky;
uniform vec3 sun;
const float PI = 3.14159265;

vec4 atmosphere(vec3 ray, float blur) {
  vec2 uv = vec2(atan(ray.x,-ray.z)/ (PI*2.) + .5, asin(clamp(ray.y,0.,1.))*(2./PI));
  return textureLod(sky, uv, blur);
}
vec3 source() {return sun.y < -.12 ? -sun : sun;}
vec3 radiance() {
  float light = smoothstep(-.042,.025,sun.y);
  float noon = smoothstep(.04,.49,sun.y);
  vec3 sunlit = mix(vec3(1.,.515,.14), vec3(1.,.955,.817),noon);
  return mix(vec3(.34,.47,.65),sunlit,light);
}
`

export const skyShader = skyLight + /* glsl */ `
varying vec3 sight;
void main() {
  vec3 ray = normalize(sight);
  vec4 skyColor = atmosphere(ray,0.);
  float d = distance(ray,source());
  float disc = 1. - smoothstep(.019,.021,d);
  float moon = 1.-smoothstep(-.17,-.06,sun.y);
  float dark = smoothstep(.08,.33,ray.y)*moon;
  vec3 p = ray*165.;
  vec3 seed = fract(floor(p)*vec3(.1031,.103,.0973));
  seed += dot(seed,seed.yzx+33.33);
  float value = fract((seed.x+seed.y)*seed.z);
  float star = smoothstep(.955,1., value)*exp(-35.*dot(fract(p)-.5,fract(p)-.5));
  vec3 color = skyColor.rgb + skyColor.a*(radiance()*(.23*exp(-d*21.) + .32*exp(-d*62.)) + dark*star);
  color = mix(color,mix(vec3(1.4,1.21,.94),vec3(1.),moon),disc*skyColor.a);
  gl_FragColor = vec4(color, 1.);
}`
