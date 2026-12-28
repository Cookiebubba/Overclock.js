import {curveCode} from './cover-wgsl.js'

// The shape of a leaf for programs that have no vertices (cover-raster.js,
// cover-pixels.js): what all of a leaf has in common, then what one row of
// corners adds. cvProject in cover-wgsl.js works out one corner at a time, and
// a leaf has eleven of them. Both sets of formulas must stay in sync.
//
// Only for the lattices beyond the curve radius. There a leaf has no keel and
// its rows do not slide.
export const leafCode=curveCode+`
struct CvLeaf {
  root: vec3f, tall: f32,       // seen from the origin that is asked for
  lean: vec2f, curl: vec2f,
  across: vec3f, wide: f32,
  spin: vec3f, droop: f32,
  rise: f32, head: f32, far2: f32, knot: f32,
  flower: bool, tip: bool,
}
// middle and side are seen from the same origin, half the width is on either
// side. t: how far up the row is, bend: the same before the far blade's knot
// takes it, where the normal is found.
struct CvRow { middle: vec3f, side: vec3f, across: vec3f, t: f32, bend: f32 }

// k: 0 to 5 are leaves, from 6 on the extra tips of far shoots. look: the eye
// that leaves turn towards, seen from the origin. False if there is no such
// leaf. Then only its root is told.
fn cvLeafOf(s: CvShoot, origin: vec3f, look: vec3f, k: u32, prior: bool, distant: f32, l: ptr<function,CvLeaf>) -> bool {
  let root = vec3f(s.base.x, select(s.base.y,s.prior.z,prior), s.base.z) - origin;
  let top = cvTop(s.base.w);
  let lam = select(s.blade.z,s.prior.w,prior);
  let flower = s.head.w > 0.0;
  let h11 = cvSeed(s.base.w,s.low.w);
  let leaf = f32(k);
  let tip = k >= 6u;
  let group = distant > 1.0 && (leaf < distant || tip) && !flower;
  let limit = select(top,min(top,max(0.0,2.0-leaf)),leaf > 0.0 && !group);
  let size = (1.0 - clamp(lam - limit, 0.0, 1.0)) * select(1.0,smoothstep(1.0,2.04,lam),tip);
  (*l).root = root;
  if (s.blade.y == 0.0 || size <= 0.0 || (flower && leaf > 0.0)) { return false; }
  let variation = cvRand(cvPcg(h11 ^ (k*51371u)));
  let fan = select(0.0,smoothstep(0.71,2.0,lam),group);
  let basal = select(1.0,mix(0.47,0.62,fan)+mix(0.51,0.36,fan)*variation,leaf > 0.0);
  let tall = s.blade.x * size * basal * select(1.0,1.15,flower);
  var wide = select(s.blade.y,s.high.w,prior) * size * mix(0.6,1.37,variation);
  if (fan > 0.0) {
    let share = select(1.23,1.69,tip)/min(3.0,distant);
    let spreadWidth = min(wide*share,tall*(0.103+0.082*variation));
    wide = mix(wide,spreadWidth,select(fan,1.0,tip));
  }
  let arch = select(s.head.y,0.0,flower);
  let sweep = select(s.head.z,0.0,flower)*(1.0-.69*fan);
  let straw = s.head.w < -1.5;
  let spread = leaf * (2.4+0.36*variation);
  let turn = s.blade.w + mix(spread,select(spread,-1.41,leaf == 2.0)*0.26,sweep);
  let face = vec2f(cos(turn), sin(turn));
  let wind = select(s.sway.xy,s.prior.xy,prior);
  var lean = face * (s.sway.z * (0.1 + 0.91 * cvRand(h11) + select(0.0,0.45*variation,leaf > 0.0)) * select(1.0,0.3,flower)) + wind;
  if (straw) { lean = face*(0.6+0.41*variation) + lean*0.12; }
  if (tip && !straw) { lean = face * (0.13+0.58*cvRand(cvPcg(h11+k))) + wind; }
  let ll = length(lean);
  if (ll > 1.1) { lean *= 1.1 / ll; }
  let fall = min(dot(lean,lean),1.0);
  (*l).droop = select(mix(0.55*fall,0.932*smoothstep(0.01,1.1,fall),arch),0.965,straw);
  (*l).curl = vec2f(lean.y,-lean.x) * (arch*s.sway.w*1.36);
  (*l).rise = select(1.0,0.19+0.2*variation,straw);
  (*l).lean = lean;
  let toEye = normalize(look - root);
  let across = vec3f(-face.y, 0.0, face.x);
  let level = normalize(vec3f(toEye.z, 0.0, -toEye.x) + vec3f(1e-5, 0.0, 0.0));
  let orientation = select(1.0,-1.0,dot(across,level) < 0.0);
  (*l).across = mix(across, level*orientation, smoothstep(0.0,2.9,lam));
  (*l).spin = vec3f(face.x,0.0,face.y)*(s.sway.w*(1.0-smoothstep(0.0,1.0,lam))*1.47);
  (*l).tall = tall;
  (*l).wide = wide;
  (*l).head = s.head.w * pow(1.3,lam) * size;
  (*l).far2 = smoothstep(1.3,1.9,lam);
  (*l).knot = select(0.6,0.9,flower);
  (*l).flower = flower;
  (*l).tip = tip;
  return true;
}

// Where row r of a leaf with so many rows below its tip is (cellGeometry in
// cover.js).
fn cvKnot(rows: u32, r: u32) -> f32 {
  let even = f32(r)/f32(rows);
  if (rows == 2u) { return select(0.0,0.6,r > 0u); }
  return select(even,select(0.75,select(0.0,0.4,r == 1u),r < 2u),rows == 3u);
}

fn cvRowOf(l: ptr<function,CvLeaf>, row: f32) -> CvRow {
  var t = row;
  if ((*l).flower && t > 0.3 && t < 0.95) { t = select(0.8, 0.9, t > 0.5); }
  let bend = t;
  let knot = (*l).knot;
  let across = normalize((*l).across + (*l).spin*t);
  if (t > 0.0 && t < knot) { t = mix(t, knot, (*l).far2); }
  var spine = cvSpine(t, (*l).lean, (*l).droop, (*l).curl, (*l).rise);
  var w = cvWidth(t, (*l).wide, (*l).head, (*l).flower);
  if ((*l).far2 > 0.0 && t > knot) {
    let f = (t - knot) / (1.0 - knot);
    spine = mix(spine, mix(cvSpine(knot, (*l).lean, (*l).droop, (*l).curl, (*l).rise), cvSpine(1.0, (*l).lean, (*l).droop, (*l).curl, (*l).rise), f), (*l).far2);
    w = mix(w, mix(cvWidth(knot, (*l).wide, (*l).head, (*l).flower), cvWidth(1.0, (*l).wide, (*l).head, (*l).flower), f), (*l).far2);
  }
  return CvRow((*l).root + spine * (*l).tall, across * (0.5 * w), across, t, bend);
}
`
