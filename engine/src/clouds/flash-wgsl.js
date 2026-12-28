// How far the light of a flash is followed through the clouds around it, see
// flash-light.js: so many cells across and up, their size in metres, and how
// many words one light takes, with two cells in each and four in front that
// say where it is.
export const SPREAD={n:96,h:48,cell:240}
SPREAD.words=SPREAD.n**2*SPREAD.h/2+4
const {n,h,cell,words}=SPREAD

// Lightning as the picture of the clouds needs it. This light is kept apart
// from all other, as if the flash burned evenly: it flickers faster than a
// picture gathers its detail.
export const flashWgsl=/* wgsl */`
// The way to a flash from a place, and how bright it would be there if the
// storm were the same all round. It runs for kilometres, so its light fills
// much of a storm. One that strikes the ground has a bright channel under it.
fn flash_way(p: vec3f) -> vec3f {
  let s = wrap(sky.flash.xz-p.xz,TILE);
  var d = vec3f(s.x,sky.flash.y-p.y,s.y);
  d += sky.arc.xyz*clamp(-dot(d,sky.arc.xyz)/max(dot(sky.arc.xyz,sky.arc.xyz),1.0),0.0,1.0);
  d.y = select(d.y,min(d.y,0.0),sky.faint.w>0.0);
  return d;
}
fn flash_over(way: vec3f) -> f32 {
  let q = length(way)/(900.0*sky.arc.w);
  return exp(-q*0.08)/(1.0+q*q);
}
// How brightly a cloud there shines, or a white wall. All light of a flash
// inside a cloud comes out in the end, however thick that is, but not
// everywhere alike: a deep cleft shows the bright inside of the storm, and a
// tower that stands before it is dark. That was worked out for the storm
// around the flash. Farther away it goes on as over the same distance.
fn flash_light(p: vec3f) -> f32 {
  if (sky.flash.w<1.5) { return flash_over(flash_way(p)); }
  let o = u32(sky.flash.w-1.5)*${words}u;
  let seat = vec3f(bitcast<f32>(spread[o]),bitcast<f32>(spread[o+1u]),bitcast<f32>(spread[o+2u]));
  let v = vec3f(wrap(p.xz-seat.xz,TILE),p.y-seat.y)/${cell}.0;
  let u = clamp(v+vec3f(${(n-1)/2},${(n-1)/2},0.0),vec3f(1.01,1.01,1.0),vec3f(${n-1}.0-1.01,${n-1}.0-1.01,${h-2.01}));
  let c = vec3u(u);
  let f = fract(u);
  var known = 0.0;
  for (var k = 0u; k < 8u; k++) {
    let s = vec3u(k&1u,(k>>1u)&1u,k>>2u);
    let w = mix(1.0-f,f,vec3f(s));
    let q = c+s;
    let i = q.x+${n}u*(q.y+${n}u*q.z);
    let two = unpack2x16float(spread[o+4u+i/2u]);
    known += select(two.x,two.y,(i&1u)==1u)*(w.x*w.y*w.z);
  }
  let beyond = u-v-vec3f(${(n-1)/2},${(n-1)/2},0.0);
  if (dot(beyond,beyond)<1e-6) { return known; }
  let here = length(flash_way(p));
  let there = length(flash_way(p+beyond.xzy*${cell}.0));
  return known*(4e5+there*there)/(4e5+here*here);
}
// What the eye sees of that on a cloud. Light that comes out of one leaves it
// more straight out than along its skin, so lumps are darker towards their
// rims, and a side that is turned to the flash gets some from there as well.
// "part" is how much of the ray's share is seen there: where that is little,
// the lumps are not worth the look.
fn flash_in(p: vec3f, dir: vec3f, foot: f32, part: f32) -> f32 {
  let light = flash_light(p);
  if (part<0.12) { return light; }
  let s = max(80.0,foot*2.0);
  lean = leaning(p,body(p).x,foot);
  var slope = vec3f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let e = vec3f(select(-1.0,1.0,k<2u),select(-1.0,1.0,(k&1u)==0u),select(-1.0,1.0,k==0u||k==3u));
    let q = p+e*(s*0.577);
    slope += e*cloud(q,body(q),s*0.5).inside;
  }
  let steep = length(slope)/(4.0*0.577*s);
  let way = flash_way(p);
  let look = vec2f(dot(slope,dir),dot(slope,way)/max(length(way),1.0))/max(length(slope),1e-3);
  return light*mix(1.0,pow((0.67+max(look.x,0.0))/1.3,0.64)*exp(-0.34*look.y),smoothstep(0.1,0.4,steep));
}
`
