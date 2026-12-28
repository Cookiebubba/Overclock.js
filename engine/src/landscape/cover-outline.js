// The outline of a shoot in a picture: the pixels that none of its leaves
// can leave, and the depth of its nearest point. cvSphere takes in every way
// a shoot could bend and is meant for whole planes. This one follows the
// leaves the shoot really has, and is meant for a few pixels.
//
// A leaf bends along a cubic curve (cvSpine in cover-wgsl.js), so it lies
// within the four control points of that curve, each as wide as it takes for
// the width of the leaf. Seen in a picture they span the outline. Leaves
// that are drawn with one row between root and tip need just that row.
// Change this together with cvProject. tools/check-cover.js compares the two.

// The rows of the matrix from the space of the cover to the picture, for
// points measured from the eye: pixels across and down times the distance,
// and the distance. Then the depth of a distance w, as x+y/w, with the size
// of the picture, and the eye.
export const VIEW_FLOATS=20
export function coverView(camera,clip,eye,width,height,out,at=0){
  const m=clip.elements,p=camera.projectionMatrix.elements
  for(let i=0;i<3;i++){
    const x=m[i*4],y=m[i*4+1],w=m[i*4+3]
    out[at+i]=.5*width*(x+w)
    out[at+4+i]=.5*height*(w-y)
    out[at+8+i]=w
  }
  out[at+3]=out[at+7]=0
  out[at+11]=Math.hypot(out[at+8],out[at+9],out[at+10])
  out.set([-p[10],p[14],width,height],at+12)
  out.set([eye.x,eye.y,eye.z,0],at+16)
  return out
}

// What a shape is made of: whole leaves, extra tips far off, how many leaves
// the far shoots keep and whether a leaf has a single row between its ends.
export const coverShape=(leaves,tips,distant,straight)=>Uint32Array.of(leaves,tips,distant,straight?1:0)

export const viewCode=`
struct CvView { across: vec4f, down: vec4f, away: vec4f, depth: vec4f, eye: vec4f }
fn cvDepth(v: CvView, away: f32) -> f32 { return v.depth.x+v.depth.y/away; }
`

export const outlineCode=viewCode+`
struct CvOutline { lo: vec2f, hi: vec2f, least: f32 }

// Take in a point with a disc of this radius about it. spread: how many
// pixels a length of one covers at a distance of one.
fn cvTakeIn(b: CvOutline, v: CvView, spread: vec2f, p: vec3f, radius: f32) -> CvOutline {
  let away = dot(v.away.xyz,p);
  let least = away-radius*v.away.w;
  let at = vec2f(dot(v.across.xyz,p),dot(v.down.xyz,p))/away;
  let pad = spread*(radius/least);
  return CvOutline(min(b.lo,at-pad),max(b.hi,at+pad),min(b.least,least));
}

// If \`least\` is not above zero, a part of the shoot lies behind the eye
// and the outline means nothing.
fn cvOutline(s: CvShoot, shape: vec4u, v: CvView) -> CvOutline {
  let root = s.base.xyz-v.eye.xyz;
  let lam = s.blade.z;
  // Every leaf in cvProject has a limit at most cvTop, and a shorter leaf
  // stays inside the outline of a longer one.
  let size = 1.0-clamp(lam-cvTop(s.base.w),0.0,1.0);
  let flower = s.head.w > 0.0;
  let straw = s.head.w < -1.5;
  let h11 = cvSeed(s.base.w,s.low.w);
  let first = cvRand(h11);
  let arch = select(s.head.y,0.0,flower);
  // Leaves are wide in the horizontal alone. The folded ones close to the
  // eye turn with their spine.
  let at = vec2f(dot(v.across.xyz,root),dot(v.down.xyz,root))/dot(v.away.xyz,root);
  let a = v.across.xyz-at.x*v.away.xyz;
  let b = v.down.xyz-at.y*v.away.xyz;
  let spread = select(vec2f(length(a.xz),length(b.xz)),vec2f(length(a),length(b)),lam < 1.0);
  // The vertex stage rounds in other places.
  let guard = 0.0002+0.000001*max(max(abs(s.base.x),abs(s.base.z)),abs(s.base.y));
  let one = shape.w != 0u || lam >= 1.9;
  let more = select(0.0,smoothstep(1.0,2.04,lam),lam > 1.0);
  let head = select(0.0,0.5*s.head.w*pow(1.3,lam)*size,flower);
  var most = 0.0;
  var wide = head;
  var o = CvOutline(vec2f(1e30),vec2f(-1e30),1e30);
  let count = select(select(shape.x,shape.x+shape.y,more > 0.0),1u,flower);
  for (var i = 0u; i < count; i++) {
    let tip = i >= shape.x;
    let k = select(i,i-shape.x+6u,tip);
    let leaf = f32(k);
    let group = shape.z > 1u && (k < shape.z || tip) && !flower;
    let fan = select(0.0,smoothstep(0.71,2.0,lam),group);
    let variation = cvRand(cvPcg(h11 ^ (k*51371u)));
    let basal = select(1.0,mix(0.47,0.62,fan)+mix(0.51,0.36,fan)*variation,k > 0u);
    let tall = s.blade.x*size*select(1.0,more,tip)*basal*select(1.0,1.15,flower);
    let half = 0.5*s.blade.y*size*mix(0.6,1.37,variation);
    wide = max(wide,half);
    let sweep = select(s.head.z,0.0,flower)*(1.0-.69*fan);
    let turning = leaf*(2.4+0.36*variation);
    let turn = s.blade.w+mix(turning,select(turning,-1.41,k == 2u)*0.26,sweep);
    let face = vec2f(cos(turn),sin(turn));
    var lean = face*(s.sway.z*(0.1+0.91*first+select(0.0,0.45*variation,k > 0u))*select(1.0,0.3,flower))+s.sway.xy;
    if (straw) { lean = face*(0.6+0.41*variation)+lean*0.12; }
    if (tip && !straw) { lean = face*(0.13+0.58*cvRand(cvPcg(h11+k)))+s.sway.xy; }
    let ll = length(lean);
    if (ll > 1.1) { lean *= 1.1/ll; }
    let fall = min(dot(lean,lean),1.0);
    let droop = select(mix(0.55*fall,0.932*smoothstep(0.01,1.1,fall),arch),0.965,straw);
    let rise = select(1.0,0.19+0.2*variation,straw)*tall;
    most = max(most,rise);
    // The tip has no width but for a flower.
    o = cvTakeIn(o,v,spread,root+vec3f(lean.x*tall,(1.0-droop)*rise,lean.y*tall),head+guard);
    if (tip) { continue; }
    let curl = vec2f(lean.y,-lean.x)*(arch*s.sway.w*1.36);
    if (one && !flower) {
      // The row at 0.6, 1-0.6^1.5 of the full width.
      let bend = (lean+curl*0.4)*(0.36*tall);
      o = cvTakeIn(o,v,spread,root+vec3f(bend.x,0.6*(1.0-0.36*droop)*rise,bend.y),0.5353*half+guard);
    } else {
      // The third control point. With full width at the first two, half of
      // it here and none at the tip the curve of the width stays inside.
      let bend = (lean+curl)*(tall/3.0);
      o = cvTakeIn(o,v,spread,root+vec3f(bend.x,rise*(2.0/3.0),bend.y),max(head,0.5*half)+guard);
    }
  }
  o = cvTakeIn(o,v,spread,root,wide+guard);
  if (!one || flower) { o = cvTakeIn(o,v,spread,root+vec3f(0.0,most/3.0,0.0),wide+guard); }
  // The spread is that of the root. Over the outline it changes by no more
  // than the size of the outline.
  let rest = (o.hi-o.lo)*((wide+guard)/max(o.least,1e-9));
  return CvOutline(o.lo-rest,o.hi+rest,o.least);
}
`
