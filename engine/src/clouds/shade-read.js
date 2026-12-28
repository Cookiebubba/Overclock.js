import {GRID} from './space-wgsl.js'

// How everything in a scene reads the shadow of the clouds. The texture
// holds three pictures, one under the other. The first is the land around
// the eye, seen from the light. The other two are the square of weather laid
// flat at the height "base": 65 km around the eye with 128 metres a cell,
// and all of it with 512. They repeat like the clouds themselves, so the
// shadows reach as far as the land does.
//
// Below them stand three more of the same places. These only know what gets
// through all the clouds, which is all that counts for whatever is lower
// than they are, and each cell keeps it for itself, the next one, the one
// below and the one below that. So a place under the clouds, as nearly
// everything is, needs a single load. Where a cloud is near that something as
// high as a mountain could stand in or over, they are negative.
//
// The rim of a shadow is sharper than a cell, and cells that are either dark
// or bright would make it run in steps over the land. So each of these is a
// mean of the nine cells around it, and whoever reads them makes the rim CRISP
// times as steep again, near the eye and far away. Light that comes through in
// part is kept nearer to a half by as much, and comes out as it was.
//
// Four rows of four numbers: two that find a place in the first picture,
// one for its depth along the light in kilometres, then the lean of the
// light and where the square begins. Two numbers of the second row follow
// from the others. In their place is the middle of the second picture. The
// third row holds the light's direction in x and z, and in between the
// height where all clouds end, with BELOW added when the light comes from
// under the horizon.
export const BELOW=1e6
export const SHADE={size:512,span:16384,strips:32}
export const FAR={base:1200,strips:64,band:4,spans:[GRID.middle,GRID.tile],reach:[.37,.43]}
const n=SHADE.size,h=.5/n
// Pictures over each other in the texture, and where the short ones begin.
export const PICTURES=6,SHORT=3*n
// Land ends below this height, in kilometres, and so the sign can be told
// when nothing comes through, there is a little more in the short pictures.
export const HIGH=6,MORE=6.2e-5
export const CRISP=[2,1.5]
// How much of a place the first picture answers for, by how far it is from
// the edge in shares of the whole.
const EDGE=[.003,.05]
// Where the light through a place meets that height, and how much the
// second picture knows of it.
const flat=middle=>/* wgsl */`
    let flat = vec2f(p.x-far.x*p.y+far.z,p.z-far.y*p.y+far.w);
    let off = abs(flat-${middle}-round((flat-${middle})*${1/GRID.tile})*${GRID.tile}.0);
    let close = 1.0-smoothstep(${FAR.reach[0]*GRID.middle},${FAR.reach[1]*GRID.middle},max(off.x,off.y));`
// Inside the first cloud its share counts from here on up. The clouds
// behind it lie somewhere between it and the top of them all, more of them
// low than high, so the higher a place is the fewer are still before it.
const through=(z,rise)=>/* wgsl */`
    let z = ${z};
    let behind = over/(over+max(z-a.z,0.0)*${rise});
    let share = pow(max(a.x,1e-7),clamp((a.z-z)/max(a.z-a.y,0.001),0.0,1.0))*(1.0-behind*behind*(1.0-a.w));`
const both=one=>/* wgsl */`
    if (close>0.0) {${one(1,'close')}
    }
    if (close<1.0) {${one(2,'(1.0-close)')}
    }`

// Plain loads only, because a full material has no sampler left. No place
// looks into more than two of the pictures. "u" and "v" find the cell in the
// first picture, "w" is the depth, "far" the last of the rows above, and
// "around" the middle of the second picture, where all clouds end, and the
// height under which nothing hangs near the eye. "lowest" is that of all
// clouds.
const one=(share,k,least,long)=>/* wgsl */`
      let g = textureLoad(shade,vec2i(i.x,i.y+${SHORT+k*n}),0);
      if ((p.y<${least})||((min(min(g.x,g.y),min(g.z,g.w))>0.0)&&(p.y<${HIGH*1000}.0))) {
        light += ${share}*clamp(cloudShare(abs(g),f)*${CRISP[k?1:0]*(1+MORE)}-${CRISP[k?1:0]*(.5+MORE)-.5},0.0,1.0);
      } else {
        let over = max(around.z-p.y,1.0)*0.001;${long}
        light += ${share}*share;
      }`
export const shadeRead=/* wgsl */`
fn cloudShade(shade: texture_2d<f32>, p: vec3f, u: vec4f, v: vec4f, w: vec4f, far: vec4f, around: vec4f, lowest: f32) -> f32 {
  let q = vec4f(p,1.0);
  let st = vec2f(dot(u,q),dot(v,q));
  let edge = min(st,${n-1}.0-st);
  let near = smoothstep(${EDGE[0]*n-.5},${EDGE[1]*n-.5},min(edge.x,edge.y));
  var light = 0.0;
  if (near>0.0) {
    let i = vec2i(st);
    let f = fract(st);${one('near',0,'around.w',`
        let a = mix(mix(textureLoad(shade,i,0),textureLoad(shade,i+vec2i(1,0),0),f.x),
          mix(textureLoad(shade,i+vec2i(0,1),0),textureLoad(shade,i+vec2i(1,1),0),f.x),f.y);${through('dot(w,q)','max(w.y*1000.0,0.0)')}`)}
  }
  if (near<1.0) {${flat('around.xy')}${both((k,share)=>/* wgsl */`
      let at = fract(flat*${1/FAR.spans[k-1]})*${n}.0-0.5;
      let f = at-floor(at);
      let i = vec2i(floor(at))&vec2i(${n-1});${one('(1.0-near)*'+share,k,'lowest',`
        let j = (i+1)&vec2i(${n-1});
        let a = mix(mix(textureLoad(shade,vec2i(i.x,i.y+${k*n}),0),textureLoad(shade,vec2i(j.x,i.y+${k*n}),0),f.x),
          mix(textureLoad(shade,vec2i(i.x,j.y+${k*n}),0),textureLoad(shade,vec2i(j.x,j.y+${k*n}),0),f.x),f.y);${through('p.y*0.001','1.0')}`)}`)}
  }
  return light;
}
fn cloudShare(four: vec4f, f: vec2f) -> f32 { return mix(mix(four.x,four.y,f.x),mix(four.z,four.w,f.x),f.y); }
`
// What that wants instead of the rows. "clear" are the two heights in metres
// of the world under which no cloud hangs, near the eye and anywhere.
export function shadeCells(rows,clear,out=new Float32Array(21)){
  const [,,,,,,,,x,top,z]=rows,under=top>BELOW/2,rise=(under?-1:1)*Math.sqrt(Math.max(1e-6-x*x-z*z,0))
  for(let i=0;i<4;i++)out[i]=rows[i]*n
  out.set([rise*1000*rows[2]*n,rows[5]*n,-rise*1000*rows[0]*n,rows[7]*n],4)
  out[3]-=.5;out[7]-=.5
  out.set([x,rise,z,rows[11],...rows.subarray(12,16),rows[4],rows[6],top-(under?BELOW:0),clear[0],clear[1]],8)
  return out
}

// The same for a compute shader that has a clamping sampler. The light's
// height follows from its other two numbers, and up in the first picture is
// at right angles to the light and to its other side.
export const shadeSampled=(name,picture,sampler)=>/* wgsl */`
fn ${name}(p: vec3f, u: vec4f, v: vec4f, w: vec4f, far: vec4f) -> f32 {
  let q = vec4f(p,1.0);
  let under = w.y>${BELOW/2}.0;
  let rise = select(1.0,-1.0,under)*sqrt(max(1e-6-w.x*w.x-w.z*w.z,0.0));
  let st = vec2f(dot(u,q),dot(vec4f(rise*1000.0*u.z,v.y,-rise*1000.0*u.x,v.w),q));
  let edge = min(st,1.0-st);
  let near = smoothstep(${EDGE[0]},${EDGE[1]},min(edge.x,edge.y));
  let over = max(w.y-select(0.0,${BELOW}.0,under)-p.y,1.0)*0.001;
  var light = 0.0;
  if (near>0.0) {
    let a = textureSampleLevel(${picture},${sampler},clamp(st,vec2f(${h}),vec2f(${1-h}))*vec2f(1.0,${(1/PICTURES).toFixed(9)}),0.0);${through('w.x*p.x+rise*p.y+w.z*p.z+w.w','max(rise*1000.0,0.0)')}
    light = near*share;
  }
  if (near<1.0) {${flat('v.xz')}${both((k,share)=>/* wgsl */`
      let a = textureSampleLevel(${picture},${sampler},clamp(fract(flat*${1/FAR.spans[k-1]}),vec2f(${h}),vec2f(${1-h}))*vec2f(1.0,${(1/PICTURES).toFixed(9)})+vec2f(0.0,${(k/PICTURES).toFixed(9)}),0.0);${through('p.y*0.001','1.0')}
      light += (1.0-near)*${share}*share;`)}
  }
  return light;
}
`
