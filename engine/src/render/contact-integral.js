import {Fn,float,interleavedGradientNoise,isBackgroundDepth,rand,screenCoordinate,textureSize,uv,vec2,wgslFn} from "../../node_modules/three/build/three.tsl.js"

// The integral of Three's GTAONode (r187) for an ordinary perspective
// camera, with the same samples and less rounding. There every sample goes
// through two matrices and is measured in space. Here a slice is seen in
// its own plane, where little is left to work out.
//
// A point of the scene is q*(slope,-1), with q its distance and the slope
// linear in the picture. Directions run parallel to the picture, so the
// slopes of a slice are the receiver's plus s along its direction d. With w
// and L the receiver's distance and the length of its (slope,-1), v towards
// the eye and c = v.d, what lies between the receiver and a sample is
//   q*s*c-L*(q-w)       along v, and
//   q*s*sqrt(1-c*c)     across it.
// Far away q and w are nearly equal, and what is left of their difference
// is rounding. The stored depths of the receiver and the sample, m and n,
// have an exact difference, and q-w = (n-m)*(1/near-1/far)*q*w.
//
// The samples of a slice also lie on one line of the picture, so where they
// leave the receiver's texel and where they leave the picture are two
// limits for the slice instead of ten questions for each sample.
//
// A normal taken from depth always faces the eye. With its parts f along v
// and a across it, and the cosines h and sines k of the two horizons, the
// closed form of the paper (Jimenez et al. 2016, equation 7) becomes
//   (f*(k.x*k.x+k.y*k.y)+a*(acos(h.y)-acos(h.x)+h.x*k.x-h.y*k.y))/2.
//
// Most of the work is in the inner loop, so it is written for that:
// - Everything a sample is compared with is scaled by q times the radius,
//   which leaves one square root for each side and no division.
// - A sample that counts stands at most the thickness in front of the
//   receiver, so its q is at least w minus that, and what lies far enough out
//   along the slice is past the radius. The loop ends there, exactly.
// - A place in the picture is found by adding a number so large that only
//   whole numbers fit behind it (BIAS). Its low bits are the pixel.
// - thinned (contact-depth.js): copies of the depth where one pixel stands
//   for a block of 4, 8, 16 and 32. Samples 32 pixels and more from the
//   receiver are read there, with blocks an eighth to a sixteenth of the way
//   wide. Near the eye the disc is hundreds of pixels wide, and neighbours
//   that turn their slices differently share no texel of the whole depth.
//
// Where the disc is hardly larger than a pixel, or one step of the stored
// depth is a good part of it, the samples show nothing but rounding. The
// shading ends there: between 2 and 1.5 pixels of radius, and between steps
// of two and of three tenths of it.
const FADE={pixels:[1.5,2],steps:[.2,.3]}
const BIAS=1.5*2**23,BITS='0x3fffff'
export const THINNED={first:2,levels:4,shift:3}
export const contactCode=({directions,steps,thin=false})=>{
  const step=(1/steps).toFixed(9),most=((1+2/steps)**2).toFixed(9),{first,levels,shift}=THINNED
  const [few,enough]=FADE.pixels,[fine,rough]=FADE.steps
  return `
fn contactIntegral(picture: texture_depth_2d, ${thin?'thinned: texture_2d<f32>, ':''}at: vec2f, depth: f32, lens: mat4x4f, inverse: mat4x4f,
    radius: f32, thickness: f32, spin: vec2f, jitter: f32, turn: f32) -> f32 {
  let size = vec2f(textureDimensions(picture));
  let distances = vec2f(inverse[2].w,inverse[3].w);
  let w = 1.0/fma(depth,distances.x,distances.y);
  let wide = radius/w;
  let pixels = vec2f(lens[0].x,-lens[1].y)*size*(0.5*wide);
  // One step of the stored depth here, in parts of the radius.
  let rounding = abs(distances.x)*w*w*${(2**-24).toExponential(9)}/radius;
  let sure = saturate(min((abs(pixels.y)-${few.toFixed(3)})*${(1/(enough-few)).toFixed(9)},(${rough.toFixed(3)}-rounding)*${(1/(rough-fine)).toFixed(9)}));
  if (sure <= 0.0) { return 1.0; }
  let slopes = vec2f(inverse[0].x,-inverse[1].y)*2.0;
  let ray = slopes*at+vec2f(inverse[3].x-inverse[0].x,inverse[3].y+inverse[1].y);
  // The normal, from the side of each axis that continues the surface.
  let p = vec2i(at*size);
  let l1 = textureLoad(picture,p-vec2i(1,0),0);
  let l2 = textureLoad(picture,p-vec2i(2,0),0);
  let r1 = textureLoad(picture,p+vec2i(1,0),0);
  let r2 = textureLoad(picture,p+vec2i(2,0),0);
  let t1 = textureLoad(picture,p-vec2i(0,1),0);
  let t2 = textureLoad(picture,p-vec2i(0,2),0);
  let b1 = textureLoad(picture,p+vec2i(0,1),0);
  let b2 = textureLoad(picture,p+vec2i(0,2),0);
  let left = abs(2.0*l1-l2-depth) < abs(2.0*r1-r2-depth);
  let below = abs(2.0*b1-b2-depth) < abs(2.0*t1-t2-depth);
  let beside = vec2f(select(r1,l1,left),select(t1,b1,below));
  let near = 1.0/fma(beside,distances.xx,distances.yy);
  let bend = distances.x*w;
  let rise = (depth-beside)*bend*near*select(vec2f(1.0),vec2f(-1.0),vec2<bool>(left,below));
  // One texel along each axis, at the distance of the neighbour.
  let reach = near*slopes/size*vec2f(1.0,-1.0);
  let tilt = rise*reach.yx;
  let normal = normalize(vec3f(tilt,dot(tilt,ray)+reach.x*reach.y));

  let square = dot(ray,ray)+1.0;
  let shorter = inverseSqrt(square);
  let eye = vec3f(-ray,1.0)*shorter;
  let facing = dot(normal,eye);
  // What is the same for all samples.
  let deeper = -square*shorter*bend;
  let parts = distances*radius;
  let slab = abs(bend)*radius/thickness;
  let nearest = 1.0-thickness/w;
  let centre = at*size;
  let bordering = any(min(centre,size-centre) < abs(pixels)*${most});
  let start = vec2f(p)+${BIAS.toFixed(1)};
  var direction = spin*cos(turn)+vec2f(-spin.y,spin.x)*sin(turn);
  var sum = 0.0;
  for (var i = 0; i < ${directions}; i++) {
    let lean = dot(eye.xy,direction);
    let rest = fma(-lean,lean,1.0);
    let inverseSide = inverseSqrt(rest);
    let across = (lean*facing-dot(normal.xy,direction))*inverseSide;
    let sine = across*inverseSqrt(fma(facing,facing,across*across));
    var horizon = vec2f(sine,-sine);
    let line = direction*pixels;
    // Where the slice leaves the picture.
    var last = vec2f(${most}*2.0);
    if (bordering) {
      let ahead = line > vec2f(0.0);
      let each = 1.0/max(abs(line),vec2f(0.000000001));
      let one = select(centre,size-centre,ahead)*each;
      let two = select(size-centre,centre,ahead)*each;
      last = vec2f(min(one.x,one.y),min(two.x,two.y));
    }
    let end = min(max(last.x,last.y),select(${most}*2.0,1.001*inverseSide/nearest,nearest > 0.0));
    let stop = min(sqrt(end),(jitter+${(steps+.5).toFixed(1)})*${step});
    // The first sample outside the receiver's own texel.
    var t = (jitter+1.0)*${step};
    t += max(ceil((sqrt(0.5/max(abs(line.x),abs(line.y)))-t)*${steps.toFixed(1)}),0.0)*${step};
    let slope = wide*vec2f(lean,wide*rest);
${thin?'    let long = length(line);\n':''}    for (; t < stop; t += ${step}) {
      let reached = t*t;
      let a = vec2i(bitcast<vec2u>(fma(line,vec2f(reached),start)) & vec2u(${BITS}u));
      let b = vec2i(bitcast<vec2u>(fma(line,vec2f(-reached),start)) & vec2u(${BITS}u));
${thin?`      // The exponent of the way in pixels.
      let level = i32(bitcast<u32>(long*reached) >> 23u)-${127+shift};
      var seen: vec2f;
      if (level < ${first}) {
        seen = vec2f(textureLoad(picture,a,0),textureLoad(picture,b,0));
      } else {
        let l = min(level,${first+levels-1});
        let block = vec2u(u32(l));
        seen = vec2f(textureLoad(thinned,a >> block,l-${first}).x,textureLoad(thinned,b >> block,l-${first}).x);
      }
`:`      let seen = vec2f(textureLoad(picture,a,0),textureLoad(picture,b,0));
`}      let behind = depth-seen;
      let aside = slope.x*reached;
      let along = fma(vec2f(deeper),behind,vec2f(aside,-aside));
      let far = fma(along,along,vec2f(slope.y*(reached*reached)));
      let scale = fma(seen,parts.xx,parts.yy);
      let one = inverseSqrt(far*scale*scale);
      let out = far*one;
      let used = (abs(behind)*slab < scale) & (vec2f(reached) < last);
      let weight = select(vec2f(0.0),saturate(fma(-out,out,vec2f(1.0))),used);
      horizon = fma(weight,max(fma(along,one*scale,-horizon),vec2f(0.0)),horizon);
    }
    // Rounding may take a cosine past one, where there is no angle.
    let h = clamp(horizon,vec2f(-1.0),vec2f(1.0));
    let k = sqrt(fma(-h,h,vec2f(1.0)));
    let low = h*k;
    sum += facing*dot(k,k)+across*(acos(h.y)-acos(h.x)+low.x-low.y);
    direction = direction*${Math.cos(Math.PI/directions).toFixed(9)}+vec2f(-direction.y,direction.x)*${Math.sin(Math.PI/directions).toFixed(9)};
  }
  return mix(1.0,saturate(sum*${(.5/directions).toFixed(9)}),sure);
}
`}

// Whether the short form holds: WGSL, depth as such a camera writes it, one
// texel of it for each pixel, and no separate picture of normals.
export function plainContact(node,renderer){
  return !!renderer.backend?.isWebGPUBackend&&!!node._camera?.isPerspectiveCamera&&!node.normalNode&&node.resolutionScale===1&&
    !renderer.reversedDepthBuffer&&!renderer.logarithmicDepthBuffer
}

// In place of the graph that GTAONode.setup makes, with its own uniforms.
// thinned: a texture node of the copies in contact-depth.js, if there are any.
export function contactIntegral(node,thinned=null){
  const samples=node.samples.value,directions=samples<30?3:5,steps=Math.ceil(samples/directions)
  const integral=wgslFn(contactCode({directions,steps,thin:!!thinned}))
  return Fn(()=>{
    const at=uv(),depth=node.depthNode.sample(at).r.toConst()
    isBackgroundDepth(depth).discard()
    const tile=node._resolution.div(textureSize(node._noiseNode,0))
    const spin=node._noiseNode.sample(vec2(at.x,at.y.oneMinus()).mul(tile)).xy.mul(2).sub(1).normalize()
    const jitter=interleavedGradientNoise(screenCoordinate.add(node._temporalOffset))
      .add(rand(at.add(node._temporalDirection.mul(.02)).mul(2).sub(1)))
    return integral({picture:node.depthNode,...(thinned?{thinned}:{}),at,depth,lens:node._cameraProjectionMatrix,inverse:node._cameraProjectionMatrixInverse,
      radius:float(node.radius),thickness:float(node.thickness),spin,jitter,turn:node._temporalDirection}).pow(node.scale)
  })()
}
