import {ageCode,crownCode,growthCode} from './tussock.js'

export const COVER_FLOATS=28
export const SHOOT_FLOATS=7*4

// The same planting and shape functions run in both paths. A small
// draw can evaluate them directly. Dense cover stores one full-precision
// record per surviving shoot, shared by all blades, vertices and passes.
export const shootCode=`
struct CvShoot {
  base: vec4f,     // root, lattice, bound and low seed bits
  blade: vec4f,    // height, width, distance band, turn
  sway: vec4f,     // wind offset, bend, twist
  low: vec4f,      // root pigment, slope and high seed bits
  high: vec4f,     // tip pigment, previous width
  head: vec4f,     // flower RGB and width, or openness, arch, sweep and -1 to -1.4 (age) / -2 (straw)
  prior: vec4f,    // previous wind offset, root height and distance band
}
// Keep the atlas's two UNORM8 slope bytes, five bits of lattice and
// the entire seed. Growth can fill bits 19..23 of the first word with
// a conservative visibility bound. Bit 29 keeps each word normal even
// through a vec4f storage load. No seed can produce a NaN or subnormal.
fn cvKeys(top: f32, seed: u32, slope: vec2f) -> vec2f {
  let a = 0x20000000u | (u32(top) << 24u) | (seed & 0x7ffffu);
  let b = 0x20000000u | ((seed & 0xf80000u) << 5u) | pack4x8unorm(vec4f(0.0,slope,0.0)) | (seed >> 24u);
  return bitcast<vec2f>(vec2u(a,b));
}
fn cvTop(key: f32) -> f32 { return f32((bitcast<u32>(key) >> 24u) & 31u); }
fn cvSeed(a: f32, b: f32) -> u32 {
  let high = bitcast<u32>(b);
  return (bitcast<u32>(a) & 0x7ffffu) | ((high >> 5u) & 0xf80000u) | (high << 24u);
}
fn cvSetBound(key: f32, code: u32) -> f32 {
  return bitcast<f32>((bitcast<u32>(key) & ~(31u << 19u)) | (code << 19u));
}
fn cvBound(key: f32) -> u32 { return (bitcast<u32>(key) >> 19u) & 31u; }
fn cvSlope(key: f32) -> vec2f { return unpack4x8unorm(bitcast<u32>(key)).yz; }
fn cvNormal(slope: vec2f) -> vec3f {
  let xz = slope * 2.0 - 1.0;
  return vec3f(xz.x, sqrt(max(1.0-dot(xz,xz),0.0001)), xz.y);
}
`

const breeze=`
fn cvBreeze(xz: vec2f, wind: vec4f, air: vec4f, h9: u32, h10: u32) -> vec2f {
  // Wind: gusts travel over the ground; each blade leans with them and flutters.
  let blow = cvBlow(xz,wind,air);
  let flutter = sin(air.x * (5.0 + 4.0 * cvRand(h9)) + cvRand(h10) * 6.2832) * blow * 0.15;
  let way = cvWay(air);
  return way * blow + vec2f(-way.y, way.x) * flutter;
}
`

export const siteCode=breeze+`
// Two independent offsets from each corner. Only the coordinates
// used to choose the clump are bent. Root movement stays bounded by
// 0.85 * clusterSize * attraction per axis, as in the regular grid.
fn cvOffset(c: vec2i, seed: u32) -> vec2f {
  let a = cvCell(c,seed ^ 31951u);
  return vec2f(vec2u(a,a >> 16u) & vec2u(65535u)) * (1.0 / 65536.0);
}
fn cvClumpField(p: vec2f, seed: u32) -> vec2f {
  let q = p / 3.13;
  let c = vec2i(floor(q));
  let u = smoothstep(vec2f(0.0),vec2f(1.0),fract(q));
  let a = mix(cvOffset(c,seed),cvOffset(c + vec2i(1,0),seed),u.x);
  let b = mix(cvOffset(c + vec2i(0,1),seed),cvOffset(c + vec2i(1,1),seed),u.x);
  return p + (mix(a,b,u.y) - 0.5) * 1.84;
}
fn cvClump(xz: vec2f, habitat: bool, seed: u32, irregular: bool) -> vec4f {
  let clusterSize = select(0.8,0.23,habitat);
  var p = xz / clusterSize;
  if (irregular) { p = cvClumpField(p,seed); }
  let cc = floor(p);
  let ch = cvCell(vec2i(cc),7u); let ch1 = cvPcg(ch); let ch2 = cvPcg(ch1); let ch3 = cvPcg(ch2);
  let clump = vec2f(cvRand(ch2),cvRand(ch3));
  let jitter = (vec2f(cvRand(ch),cvRand(ch1)) - 0.5) * 0.7;
  let pull = select((cc + 0.5 + jitter) * clusterSize - xz,(0.5 + jitter - fract(p)) * clusterSize,irregular);
  return vec4f(xz + pull * select(0.35,0.59,habitat) * clump.x,clump);
}
${growthCode}${crownCode}${ageCode}fn cvNode(atlas: texture_2d<f32>, c: vec2<i32>) -> f32 {
  let s = textureLoad(atlas, c, 0);
  return floor(s.r * 255.0 + 0.5) + floor(s.g * 255.0 + 0.5) * 256.0;
}
// Continuous habitat weights live at the same nodes as the heights.
// Interpolate within this tile, including the last row and column.
fn cvHabitat(control: texture_2d<f32>, corner: vec2<f32>, at: vec2<f32>, tile: f32) -> vec4<f32> {
  let u = clamp(at, vec2<f32>(0.0), vec2<f32>(tile));
  let i = min(floor(u), vec2<f32>(tile - 1.0));
  let f = u - i;
  let c = vec2<i32>(corner + i);
  let a = textureLoad(control, c, 0);
  let b = textureLoad(control, c + vec2<i32>(1, 0), 0);
  let d = textureLoad(control, c + vec2<i32>(0, 1), 0);
  let e = textureLoad(control, c + vec2<i32>(1, 1), 0);
  return mix(mix(a,b,f.x), mix(d,e,f.x), f.y);
}
// The actual diagonal drawn by the patch, also used by CPU queries.
fn cvHeight(atlas: texture_2d<f32>, corner: vec2<f32>, at: vec2<f32>, tile: f32, grade: vec2f, q: f32) -> f32 {
  let u = clamp(at, vec2<f32>(0.0), vec2<f32>(tile));
  let i = min(floor(u), vec2<f32>(tile - 1.0));
  let f = u - i;
  let c = vec2<i32>(corner + i);
  let b = cvNode(atlas, c + vec2<i32>(1, 0));
  let d = cvNode(atlas, c + vec2<i32>(0, 1));
  // Across the diagonal the two common corners exchange roles.
  // Select the address of the remaining corner before the load.
  let first = f.x + f.y <= 1.0;
  let a = cvNode(atlas, c + vec2i(select(1,0,first)));
  let pair = select(vec2f(d,b),vec2f(b,d),first);
  let t = select(vec2f(1.0)-f,f,first);
  return (a + (pair.x-a)*t.x + (pair.y-a)*t.y)*q + dot(u,grade);
}

// Three of every four roots shrink between levels. With equal
// starting areas and size s along both axes, the area left before
// widening is (1+3*s*s)/4. Aim for pow(0.25,t), t the fraction of
// the band. The remaining width changes independently.
fn cvShrink(level: f32) -> f32 {
  let t = fract(level);
  let size = sqrt(clamp((exp2(2.0 - 2.0*t) - 1.0) * (1.0/3.0),0.0,1.0));
  return floor(level) + (1.0 - size);
}

fn cvSpot(xz: vec2f, y: f32, eye: vec3f, near: f32, detail: f32, continuous: bool) -> vec4f {
  let root = vec3<f32>(xz.x, y, xz.y);
  // How far through the lattices the eye's distance is: 0 near, one more for each band.
  // Keep each blade at its original width to the reference radius.
  // Catch up at twice the usual rate so the outer rings stay put.
  // The inverse for cell selection is coverDistance in cover.js.
  let d = distance(root, eye);
  let far = min(d, 0.55 * near + 2.0 * (d - detail)) / near;
  var level = 0.0;
  if (continuous && far >= 0.95) {
    // Ease out of the first smoothstep with zero speed. Reach the
    // regular rate halfway through the next doubling of distance.
    let progress = log2(far / 0.95);
    level = 1.0 + progress * smoothstep(0.0,0.5,progress);
  } else if (far > 0.55) {
    let e = floor(log2(far / 0.55));
    level = e + smoothstep(0.55, 0.95, far / exp2(e));
  }
  return vec4f(root, level);
}
// Where a texel of the world's grid lies in the map of occupied ground.
fn cvWrap(texel: vec2f, side: f32) -> vec2i {
  return vec2i(texel - side*floor((texel + 0.5)/side));
}
// Vertex columns hold position and transition to a distant strip,
// normal and occlusion, pigment and translucency, ground normal and side.
// g.xz is the point in a cell. g.y encodes the row for cvProject.
// c0..c6: the cell (selectCover). lod: near, lattices, finest spacing, widening a band. wind: way of the gusts x, z, strength,
// gustiness. air: clock, heading, gust size, flags (1 colour pages, 2 control pages, 4 generated ground, 8 habitat, 16 alpine soil, 32 clump settings, 64 irregular clumps, 128 fine exclusions, 256 spread short shoots, 512 continuous fading, 1024 retain conservative visibility).
// dims: nodes along a tile, atlas side of a tile, of a colour page, of a control page. more: colour gutter, control
// gutter, control texels a node, how many times broader than its rule a blade is.
fn cvSite(atlas: texture_2d<f32>, pages: texture_2d<f32>, control: texture_2d<f32>, rules: texture_2d<f32>, occupied: texture_2d<f32>, area: vec4f, g: vec3<f32>,
  c0: vec4<f32>, c1: vec4<f32>, c2: vec4<f32>, c3: vec4<f32>, c4: vec4<f32>, c5: vec4<f32>, c6: vec4<f32>,
  eye: vec3<f32>, lod: vec4<f32>, wind: vec4<f32>, air: vec4<f32>, dims: vec4<f32>, more: vec4<f32>, region: vec4<f32>,
  oldEye: vec3f, oldLod: vec4f, oldWind: vec4f, oldAir: vec4f) -> CvShoot {
  let lattice = u32(c0.w + 0.5);
  let flags = u32(air.w + 0.5);
  let habitat = (flags & 8u) != 0u;
  let seed = u32(region.z) | (u32(region.w) << 16u);
  let base = select(vec2<u32>(c5.xy + 0.5), bitcast<vec2<u32>>(vec2<i32>(round(c0.xy/lod.z))), habitat);
  let id = base + (vec2<u32>(g.xz + 0.5) << vec2<u32>(lattice));
  let h0 = cvPcg((id.x * 0x27d4eb2du) ^ cvPcg(id.y ^ seed));
  let h1 = cvPcg(h0); let h2 = cvPcg(h1); let h3 = cvPcg(h2); let h4 = cvPcg(h3); let h5 = cvPcg(h4);
  let h6 = cvPcg(h5); let h7 = cvPcg(h6); let h8 = cvPcg(h7); let h9 = cvPcg(h8); let h10 = cvPcg(h9); let h11 = cvPcg(h10);
  // The coarsest lattice with this point: the blade stands until the eye is that far.
  let top = min(f32(min(countTrailingZeros(id.x | id.y), 31u)), lod.y - 1.0);
  var xz = c0.xy + g.xz * c0.z + (vec2<f32>(cvRand(h0), cvRand(h1)) - 0.5) * 1.8 * lod.z * exp2(top);
  // A root takes some of its size and turn from the same clump at all levels.
  let bunch = cvClump(xz,habitat,seed,(flags & 64u) != 0u);
  // Let the shorter shoots occupy the ground between the taller
  // clumps. Use the same rank within the height range as below.
  // Decide before height, habitat or exclusions at the final root.
  var free = 0.0;
  if ((flags & 256u) != 0u) {
    free = 1.0-smoothstep(0.31,0.92,cvRand(h7));
    xz = mix(bunch.xy,xz,free);
  } else {
    xz = bunch.xy;
  }
  let clump = bunch.zw;
  // Kept inside the tile it reads, by folding back at the edge.
  let lo = c1.zw;
  let hi = lo + dims.x * c3.x;
  xz = lo + abs(xz - lo);
  xz = hi - abs(hi - xz);
  // Both poses use the same source triangles. Only the blend
  // between levels depends on the observer. A camera move can
  // leave either sample alone in the transition.
  let ua = (xz - lo) / c3.x;
  let child = cvHeight(atlas,c1.xy,ua,dims.x,c6.xy,c4.x) + c3.z;
  let start = vec3f(xz.x,child,xz.y);
  let ranges = vec2f(distance(start,eye),distance(start,oldEye));
  let blend = smoothstep(vec2f(c4.z),vec2f(c4.w),ranges);
  let ub = (xz - c2.zw) / c3.y;
  var parent = child;
  if (blend.x > 0.0) {
    parent = cvHeight(atlas,c2.xy,ub,dims.x,c6.zw,c4.y) + c3.w;
  }
  let continuous = (flags & 512u) != 0u;
  let spot = cvSpot(xz,mix(child,parent,blend.x),eye,lod.x,c5.w,continuous);
  let y = spot.y;
  var dead: CvShoot;
  dead.base = vec4f(spot.xyz, 0.0);
  if (spot.w - top >= 1.0) { return dead; }
  let nt = textureLoad(atlas, vec2<i32>(c1.xy + clamp(floor(ua + 0.5), vec2<f32>(0.0), vec2<f32>(dims.x))), 0);
  let gn = cvNormal(nt.ba);
  var ct = vec4<f32>(0.0, 0.0, 0.0, 1.0);
  var m = 0;
  if (habitat) {
    for (var i = 0; i < i32(region.y); i++) {
      let site = textureLoad(rules, vec2<i32>(0,8+i), 0);
      if (distance(xz,site.xy) < site.z) { return dead; }
    }
    let w = cvHabitat(control,c1.xy,ua,dims.x);
    let pick = cvRand(h4);
    let barren = w.y + w.z;
    if (pick < barren || w.w > 0.975) { return dead; }
    if (pick < barren + w.w) { m = 3; }
    else if (pick < barren + w.w + w.x) { m = 1; }
    else if (cvRand(h3) < smoothstep(-155.0,95.0,y-region.x)) {
      // Do not leave isolated blades in bare stone between patches.
      // The same habitat weights bury the gravel under the turf.
      if ((flags & 16u) != 0u) {
        let turf = smoothstep(0.18,0.77,1.0-barren-w.w);
        if (pick < 1.0-turf) { return dead; }
      }
      m = 2;
    }
  } else if ((flags & 2u) != 0u) {
    // A texel of the control page, taken from a little to one side so that a border between materials is ragged.
    ct = textureLoad(control, vec2<i32>(floor(c1.xy / dims.y * dims.w + more.y + ua * more.z + vec2<f32>(cvRand(h2), cvRand(h3)) - 0.5)), 0);
    m = i32(select(ct.x, ct.y, cvRand(h4) < ct.z) * 255.0 + 0.5);
  }
  let r0 = textureLoad(rules, vec2<i32>(m, 0), 0);
  let r4 = textureLoad(rules, vec2<i32>(m, 4), 0);
  let vigour = textureLoad(rules, vec2<i32>(m, 6), 0);
  let form = textureLoad(rules, vec2<i32>(m, 7), 0);
  // Within a broader zone, nearby blades follow one pocket of growth.
  // Share the pocket between all levels, including the previous frame.
  let broad = cvGrowth(xz);
  let fine = cvNoise(xz / 0.52, seed ^ 19u);
  let zone = broad + vigour.z * (fine - 0.5) * 0.54;
  let thin = mix(1.0, smoothstep(0.25, 0.5, zone), r4.w);
  // Local competition. Fade out inside the window's margin before it
  // moves on.
  var room = 1.0;
  var mulch = 0.0;
  let toEye = xz-eye.xz;
  let rr = dot(toEye,toEye);
  if (rr < area.w*area.w) {
    let side = f32(textureDimensions(occupied,0).x);
    // In thinning litter the vigorous patches break through first.
    // A solid trunk or a fallen log still excludes every shoot.
    let site = textureLoad(occupied,cvWrap(floor(xz*area.z),side),0).rgb;
    var taken = max(site.r,site.b*(1.0-form.w));
    // The inner third is stored independently in alpha. Fade before
    // reaching either edge, even just before the window steps.
    if ((flags & 128u) != 0u && rr < area.w*area.w*0.0625) {
      let gravel = textureLoad(occupied,cvWrap(floor(xz*(area.z*3.0)),side),0).a;
      let amount = 1.0-smoothstep(0.034*area.w*area.w,0.0625*area.w*area.w,rr);
      taken = max(taken,gravel*amount);
    }
    let pocket = smoothstep(0.0,0.29,site.g) * (0.49-zone);
    let cover = clamp(taken + pocket * taken * (1.0-taken) * 4.2,0.0,1.0);
    let inside = 1.0-smoothstep(0.6*area.w*area.w,area.w*area.w,rr);
    // Surviving tufts in deep litter are fine and sparse. Fade both
    // changes out before the mask moves to a new world-space window.
    mulch = vigour.w * smoothstep(0.137,0.674,site.g) * inside;
    room = (1.0-cover*inside) * (1.0-mulch);
  }
  let density = r0.x * thin * smoothstep(0.35, 0.6, gn.y) * room;
  if (cvRand(h5) >= density) { return dead; }
  var lam = spot.w;
  if (continuous && lam > 1.0) { lam = cvShrink(lam); }
  let r1 = textureLoad(rules, vec2<i32>(m, 1), 0);
  let r2 = textureLoad(rules, vec2<i32>(m, 2), 0);
  let r3 = textureLoad(rules, vec2<i32>(m, 3), 0);
  // The ground's colour here: its picture, or the mean colours of its materials where it has none.
  var ground = vec3<f32>(0.23, 0.3, 0.16);
  if ((flags & 1u) != 0u) { ground = textureLoad(pages, vec2<i32>(floor(c1.xy / dims.y * dims.z + more.x + ua)), 0).rgb; }
  if (habitat) { ground = r4.rgb; } else if ((flags & 4u) != 0u) {
    let ma = textureLoad(rules, vec2<i32>(i32(ct.x * 255.0 + 0.5), 4), 0).rgb;
    let mb = textureLoad(rules, vec2<i32>(i32(ct.y * 255.0 + 0.5), 4), 0).rgb;
    ground = mix(mix(ma, mb, ct.z), ground, ct.w);
  }
  let flower = cvRand(h6) < r3.w;
  let mature = textureLoad(rules, vec2<i32>(m, 5), 0);
  let ageBands = cvMeadowAge(xz);
  let old = smoothstep(0.41,0.81,ageBands.x + ageBands.y
    + clump.x*0.15 + (cvRand(h10)-0.5)*0.39) * mature.w;
  let lush = smoothstep(0.21,0.73,zone);
  var growth = select(select(1.0,0.69+0.52*lush,habitat), mix(vigour.x,vigour.y,lush), vigour.y > 0.0);
  var bend = r1.w * (1.0 + vigour.z*(0.87-fine*1.38));
  var crown = vec4f(0.0);
  var colourScale = 1.0;
  if ((flags & 32u) != 0u && !flower) {
    let rule = textureLoad(rules, vec2i(m,8+i32(region.y)), 0);
    if (rule.x > 0.0) {
      crown = cvCrown(xz,rule.x,seed);
      // Inner blades stand up. Those at the margin arch outward over
      // a layer of short stems between the tussocks.
      crown.w *= rule.y * (0.81 + 0.19*cvRand(h8));
      // A short shoot in the open gets more light than one directly
      // under the arching leaves. Respect the full crown height.
      let gap = mix(rule.z,1.0,0.54*free);
      growth *= mix(gap,1.0,sqrt(crown.z));
      bend *= 1.08 + 0.44*crown.w - 0.48*crown.z;
      colourScale = 0.81 + 0.21*crown.z;
    }
    // From above a wide strip also covers some of the sheltered
    // blades below its tips. Keep the silhouette and flowers intact.
    if (rule.w > 0.0 && lam > 1.75) {
      let topView = dot(gn,eye-spot.xyz) / max(0.1,ranges.x);
      let shelter = smoothstep(0.06,0.55,topView) * smoothstep(1.75,3.8,lam);
      colourScale *= 1.0 - rule.w*shelter;
    }
  }
  let surviving = mix(0.21,1.0,room);
  let tall = mix(r0.y, r0.z, cvRand(h7)) * (0.6 + 0.8 * clump.y) * growth * surviving;
  let wide = r0.w * more.w * (1.0 + vigour.z*(clump.x-0.5)*0.83) * (1.0-0.68*mulch);
  var turn = (cvRand(h8) + (clump.x - 0.5) * 0.5) * 6.2832;
  // Lay neighbouring grass in broad, irregular swathes. Vary the
  // angle itself so that the direction has no discontinuity at north.
  let straw = !flower && cvRand(cvPcg(h11 ^ 7413u)) < form.z;
  if (form.y > 0.0 && !flower) {
    let direction = 11.7*cvNoise(xz/1.83,seed ^ 2491u) + 6.3*broad;
    turn = mix(turn - 3.14159,direction,form.y);
  }
  if (crown.w > 0.0) {
    let dir = mix(vec2f(cos(turn),sin(turn)),crown.xy,crown.w);
    if (dot(dir,dir) > 0.00001) { turn = atan2(dir.y,dir.x); }
  }
  let vary = colourScale * (0.68 + 0.55 * clump.y) * (0.64 + 0.69 * cvRand(h9));
  let low = mix(mix(ground, r2.rgb, r2.w), mature.rgb, select(old*0.43,0.74,straw)) * vary;
  let high = mix(mix(ground * r1.rgb, r2.rgb, r2.w), mature.rgb, select(old,1.0,straw)) * vary;
  // Estimate the leaf area over a square of soil at full density.
  // Tall meadow grass shades its own foot. A few surviving blades
  // among the needles do not. Keep this independent of distance LOD.
  let meanHeight = 0.5 * (r0.y + r0.z) * growth * surviving * (1.0 - form.z*0.87);
  let areaIndex = density * meanHeight * wide / (lod.z*lod.z);
  let openness = 1.0 - smoothstep(0.08,2.45,areaIndex);
  let petals = mix(r3.rgb, vec3<f32>(0.9), select(0.0, 0.8, cvRand(h10) < 0.3));
  let head = select(vec4f(openness,form.xy,select(-1.0 - 0.4*old,-2.0,straw)), vec4f(petals,wide*2.0),flower);
  // A camera cut can leave every previous root on the coarse
  // surface. Wait for the density test before reading it in that case.
  if (blend.y > 0.0 && blend.x == 0.0) {
    parent = cvHeight(atlas,c2.xy,ub,dims.x,c6.zw,c4.y) + c3.w;
  }
  let was = cvSpot(xz,mix(child,parent,blend.y),oldEye,oldLod.x,c5.w,continuous);
  var priorLevel = was.w;
  if (continuous && priorLevel > 1.0) { priorLevel = cvShrink(priorLevel); }
  let keys = cvKeys(top,h11,nt.ba);
  return CvShoot(
    vec4f(spot.xyz, keys.x),
    vec4f(tall, wide*pow(lod.w,spot.w), lam, turn),
    vec4f(cvBreeze(xz,wind,air,h9,h10), bend, cvRand(h2)-0.5),
    vec4f(low, keys.y),
    vec4f(high, wide*pow(oldLod.w,was.w)), head,
    vec4f(cvBreeze(xz,oldWind,oldAir,h9,h10), was.y,priorLevel));
}
`

// Where a blade goes along its length, shared by all that draw one.
export const curveCode=`
// A blade at t of its length, for a blade of unit height: its middle line, its width, its colour and how much light
// passes through.
fn cvSpine(t: f32, lean: vec2f, droop: f32, curl: vec2f, rise: f32) -> vec3f {
  let reach = (lean + curl * (1.0-t)) * t * t;
  return vec3f(reach.x, t * (1.0 - droop * t * t) * rise, reach.y);
}
fn cvWidth(t: f32, wide: f32, head: f32, flower: bool) -> f32 {
  if (flower) { return select(wide * 0.3, head, t > 0.85) * step(t, 0.99); }
  let sheath = 0.53 + 0.47*smoothstep(0.0,0.21,t);
  return wide * (1.0 - t * sqrt(t)) * sheath;
}
fn cvTint(t: f32, low: vec3<f32>, high: vec3<f32>, head: vec3<f32>, flower: bool) -> vec4<f32> {
  if (flower && t > 0.85) { return vec4<f32>(head, 0.3); }
  return vec4<f32>(mix(low, high, t), t);
}
`

// wider: a blade may have fewer rows of corners in a map of the sun
// (cover-cast.js). cvProject then takes one more number, how much wider it is.
// cover-leaf.js has the same shape for programs without vertices. Change the
// two together.
const shape=wider=>curveCode+`
fn cvProject(s: CvShoot, eye: vec3f, row: f32, prior: bool, folded: bool, profile: vec4<f32>, keel: f32, wear: vec4<f32>, distant: f32, lastBand: f32${wider?', wider: vec2f':''}) -> mat4x4f {
  let root = vec3f(s.base.x, select(s.base.y,s.prior.z,prior), s.base.z);
  // Parent cells can replace four children in one frame. For a
  // limited shadow draw, retire its last band as each root recedes,
  // using the same shrink to the root as a regular density change.
  let top = min(cvTop(s.base.w),lastBand);
  let lam = select(s.blade.z,s.prior.w,prior);
  let gn = cvNormal(cvSlope(s.low.w));
  let flower = s.head.w > 0.0;
  let h11 = cvSeed(s.base.w,s.low.w);
  // A surviving shoot can represent several leaves at a distance.
  // Share the full shoot lifetime and divide the widened strip among
  // them. Other basal leaves taper out before their last lattice ends.
  let leaf = floor(abs(row) * 0.125);
  let code = abs(row) - leaf * 8.0;
  let tipOnly = leaf >= 6.0;
  let group = distant > 1.0 && (leaf < distant || tipOnly) && !flower;
  let limit = select(top,min(top,max(0.0,2.0-leaf)),leaf>0.0 && !group);
  let size = (1.0 - clamp(lam - limit, 0.0, 1.0)) * select(1.0,smoothstep(1.0,2.04,lam),tipOnly);
  if (s.blade.y == 0.0 || size <= 0.0 || (flower && leaf > 0.0)) {
    return mat4x4f(vec4f(root,0.0),vec4f(0.0,1.0,0.0,1.0),vec4f(0.0),vec4f(0.0,1.0,0.0,0.0));
  }
  let variation = cvRand(cvPcg(h11 ^ (u32(leaf)*51371u)));
  let fan = select(0.0,smoothstep(0.71,2.0,lam),group);
  let basal = select(1.0,mix(0.47,0.62,fan)+mix(0.51,0.36,fan)*variation,leaf>0.0);
  let tall = s.blade.x * size * basal * select(1.0,1.15,flower);
  var wide = select(s.blade.y,s.high.w,prior) * size * mix(0.6,1.37,variation);
  if (fan > 0.0) {
    // A short plant on a distant slope should never become a broad
    // rectangle. Cap its width in proportion to its own height.
    let share = select(1.23,1.69,tipOnly)/min(3.0,distant);
    let spreadWidth = min(wide*share,tall*(0.103+0.082*variation));
    wide = mix(wide,spreadWidth,select(fan,1.0,tipOnly));
  }
  let arch = select(s.head.y,0.0,flower);
  let sweep = select(s.head.z,0.0,flower)*(1.0-.69*fan);
  let straw = s.head.w < -1.5;
  let spread = leaf * (2.4+0.36*variation);
  let turn = s.blade.w + mix(spread,select(spread,-1.41,leaf==2.0)*0.26,sweep);
  let face = vec2f(cos(turn), sin(turn));
  var lean = face * (s.sway.z * (0.1 + 0.91 * cvRand(h11) + select(0.0,0.45*variation,leaf>0.0)) * select(1.0,0.3,flower))
    + select(s.sway.xy,s.prior.xy,prior);
  // Last season's stems return almost to the soil. Animate the same
  // curve and its derivative for both positions used by reprojection.
  if (straw) { lean = face*(0.6+0.41*variation) + lean*0.12; }
  if (tipOnly && !straw) {
    lean = face * (0.13+0.58*cvRand(cvPcg(h11+u32(leaf)))) + select(s.sway.xy,s.prior.xy,prior);
  }
  let ll = length(lean);
  if (ll > 1.1) { lean *= 1.1 / ll; }
  let fall = min(dot(lean,lean),1.0);
  let droop = select(mix(0.55*fall,0.932*smoothstep(0.01,1.1,fall),arch),0.965,straw);
  let curl = vec2f(lean.y,-lean.x) * (arch*s.sway.w*1.36);
  let rise = select(1.0,0.19+0.2*variation,straw);
  // Codes 0,2,4,6 plus a fraction along the blade are the left
  // edge, tip, right edge and extra centre column respectively.
  let column = floor(code * 0.5);
  var side = min(1.0,column - 1.0);
  var near = 0.0;
  let close = 1.0-smoothstep(0.0,1.0,lam);
  if (keel > 0.0 && !flower && close > 0.0) {
    near = (1.0-smoothstep(profile.z,profile.w,distance(eye,root))) * close;
    // Flatten the fold before sliding the middle column onto the right.
    if (column == 3.0) { side = 1.0 - smoothstep(0.0,0.38,near); }
  }
  var t = code - 2.0 * floor(code * 0.5);
  // The extra pairs of vertices slide down the same curve to the
  // preceding row. They are coincident before the cell changes draw.
  // Evaluate the old and new distances separately for motion vectors.
  if (row < 0.0) {
    var base = floor(t*profile.y)/profile.y;
    if (profile.y == 3.0) { base = select(0.0,select(0.4,0.75,t>0.75),t>0.4); }
    let collapse = smoothstep(profile.z,profile.w,distance(eye,root));
    // The retained row was encoded as leaf*8 + column*2 + t.
    // Round a collapsed row through the same code. Otherwise two
    // vertices meant to coincide can still cover a sliver of a pixel.
    let knot = fract(leaf*8.0 + column*2.0 + base);
    t = mix(t,knot,select(collapse,1.0,flower));
  }
  // A flower is a stem with a short head: the rows between root and tip move up to make it.
  if (flower && t > 0.3 && t < 0.95) { t = select(0.8, 0.9, t > 0.5); }
  let toEye = normalize(eye - root);
  // Turned part of the way to face the eye, and wholly at a distance, where a blade stands for many.
  var across = vec3<f32>(-face.y, 0.0, face.x);
  let level = normalize(vec3<f32>(toEye.z, 0.0, -toEye.x) + vec3<f32>(1e-5, 0.0, 0.0));
  let orientation = select(1.0,-1.0,dot(across,level)<0.0);
  let billboard = smoothstep(0.0,2.9,lam);
  // Keep side identities fixed close to the camera, even when the
  // projected width crosses zero. Twist tapers off before coarsening.
  let twist = s.sway.w*t*close*1.47;
  across = normalize(mix(across, level*orientation, billboard) + vec3<f32>(face.x,0.0,face.y)*twist);
  let far2 = smoothstep(1.3,1.9,lam);
  let normalT = mix(t,0.5,far2);
  let tangent = (lean*2.0 + curl*(2.0-3.0*normalT)) * normalT;
  let slope = (1.0-3.0*droop*normalT*normalT)*rise;
  var bn = normalize(cross(across,vec3f(tangent.x,slope,tangent.y)));

  // The root is the ground's colour in its own shade; the tip is the rule's.
  // Among many blades the roots are in shade; far off, where few stand for many, less so.
  let open = clamp(lam * 0.35, 0.0, 1.0);
  let exposed = select(s.head.x*profile.x,0.0,flower);
  let shade = mix(0.16 + 0.41*exposed, 0.5, open);
  let low = s.low.rgb * shade;
  let high = s.high.rgb;
  let head = vec4f(s.head.rgb, s.head.w * pow(1.3,lam) * size);
  // Far cells draw a blade with one row between root and tip (at the knot), near ones with several. A near blade is
  // brought to the far one's outline before the far cells take over, so that which cell draws it does not show.
  let knot = select(0.6, 0.9, flower);
  // Lower rows move to the knot. Higher rows lie on the line from knot to tip.
  if (t > 0.0 && t < knot) { t = mix(t, knot, far2); }
  var spine = cvSpine(t, lean, droop, curl, rise);
  var w = cvWidth(t, wide, head.w, flower);
  var tint = cvTint(t, low, high, head.rgb, flower);
  if (far2 > 0.0 && t > knot) {
    let f = (t - knot) / (1.0 - knot);
    spine = mix(spine, mix(cvSpine(knot, lean, droop, curl, rise), cvSpine(1.0, lean, droop, curl, rise), f), far2);
    w = mix(w, mix(cvWidth(knot, wide, head.w, flower), cvWidth(1.0, wide, head.w, flower), f), far2);
    tint = mix(tint, mix(cvTint(knot, low, high, head.rgb, flower), cvTint(1.0, low, high, head.rgb, flower), f), far2);
  }
${wider?`  // Exactly 1 where both numbers are.
  if (!flower && !tipOnly) { w *= wider.x + (wider.y - wider.x)*far2; }
`:''}  var offset = across * (side * 0.5 * w);
  var physical = 0.0;
  if (near > 0.0) {
    // Rotate the horizontal width with the spine, using the shortest
    // rotation from up to its tangent. Wind may lean across the leaf.
    // The spline never points straight down, even on fallen grass.
    let axis = normalize(vec3f(tangent.x,slope,tangent.y));
    let roll = (variation-0.5)*t*t*1.78;
    let flat = across*cos(roll) + vec3f(across.z,0.0,-across.x)*sin(roll);
    let width = flat - (axis+vec3f(0.0,1.0,0.0))*(dot(flat,axis)/max(0.001,1.0+axis.y));
    let outward = cross(width,axis);
    // The sheath is tightly folded. The tip opens as it bends.
    let depth = min(0.91,keel*(0.62 + 0.56*variation)) * (1.0-0.73*smoothstep(0.23,1.0,t));
    let c = sqrt(1.0-depth*depth);
    let edge = width*(side*c) - outward*(abs(side)*depth);
    physical = smoothstep(0.34,1.0,near);
    offset = mix(offset,edge*(0.5*w),physical);
    bn = normalize(mix(bn,normalize(outward*c + width*(side*depth)),physical));
  }
  var ground = gn;
  if (wear.w > 0.0 && !prior) {
    // Keep flower stems and heads smooth. Only leaves carry a fibre
    // coordinate. Each blade ages separately from its neighbours.
    ground.y = -1.0;
    if (!flower && far2 < 1.0) {
      let hash = cvPcg(h11 ^ 0xe33e4b7du ^ (u32(leaf)*51371u));
      let tone = cvRand(cvPcg(hash));
      ground.y = 5.0*tone + t;
      // The fibre coordinate survives longer than the dry pigment.
      if (close > 0.0) {
        let fleck = cvRand(hash);
        let age = clamp((-s.head.w - 1.0)*2.5,0.0,1.0);
        // On a young shoot only the oldest outer tips have turned.
        // In a dry patch the colour spreads further down each edge.
        let worn = select(smoothstep(0.58,0.85,age*0.56 + fleck*0.67 + 0.14*min(1.0,leaf)),1.0,straw);
        let boundary = 0.97 - worn*(0.12 + 0.29*tone) + side*0.14*(variation - 0.5);
        let tip = worn*smoothstep(boundary - 0.054,boundary + 0.073,t);
        let dust = mix(vec3f(0.58,0.34,0.43),vec3f(1.26,1.41,1.86),tone);
        let dry = wear.rgb*dust*(0.57 + 0.72*variation);
        let sheath = (1.0-smoothstep(0.04,0.24 + 0.26*fleck,t))*(0.35 + worn*0.54);
        let green = tint.rgb*mix(vec3f(0.55,0.93,1.35),vec3f(1.32,1.09,0.65),tone);
        let base = wear.rgb*vec3f(0.92,0.46,0.57)*shade*(0.53 + 0.91*variation);
        let pigment = mix(mix(green,base,sheath),dry,tip);
        tint = vec4f(mix(tint.rgb,pigment,wear.w*close),tint.w);
      }
    }
  }
  if (fan > 0.0) {
    // Keep the grouped tips brighter than their common shaded base.
    tint = vec4f(tint.rgb*mix(1.0,.83+.39*t+.39*(variation-.5),fan),tint.w);
  }
  // The sheet material takes two disjoint ranges of this channel for
  // the near fold and the distant fan. Simpler grass needs the original
  // translucency. Fade the fold completely before forming a clump.
  if (folded) { tint.w = select(physical,-fan,fan>0.0); }
  let p = root + spine * tall + offset;
  let occlusion = mix(mix(0.36 + 0.39*exposed, 1.0, t), 1.0, open);
  // Keep one consistent normal across the length of a folded blade.
  // Let the rasterized triangle choose the visible side.
  if (!folded) {
    if (dot(bn, toEye) < 0.0) { bn = -bn; }
    bn.y = max(bn.y,-0.12);
    bn = normalize(bn + across * (side * 0.45 * (1.0 - far2)));
  }
  return mat4x4<f32>(vec4<f32>(p, far2), vec4<f32>(bn, occlusion), tint, vec4<f32>(ground, side));
}
`
export const shapeCode=shape(false),castCode=shape(true)

export const envelopeCode=`
// cvProject caps lean at 1.1. A basal leaf adds at most .45
// to the main .1. Extra distant tips can reach .71 plus wind,
// but have zero size at band <= 1. Round the radius of the
// enclosing cylinder's sphere UP in steps of 1/40 of the height.
// Use separate envelopes for the low straw and taller flowers.
fn cvEnvelope(s: CvShoot, random: f32) -> u32 {
  if (s.head.w > 0.0) { return 31u; }
  if (s.head.w < -1.5) { return 30u; }
  let start = abs(s.sway.z) * (0.55 + 0.91 * random);
  let tips = select(0.0,0.71,s.blade.z > 1.0);
  let lean = min(1.1,max(start,tips)+length(s.sway.xy));
  return u32(ceil((sqrt(0.25+lean*lean)-0.5)*40.0));
}

fn cvSphere(base: vec4f, blade: vec4f, head: f32) -> vec4f {
  let root = base.xyz;
  let bound = cvBound(base.w);
  let flower = bound == 31u;
  let straw = bound == 30u;
  // Every leaf in cvProject has a limit at most cvTop. The extra
  // tips fade in within the same envelope. Only today's silhouette
  // covers samples, even when the previous frame had a taller blade.
  let size = 1.0 - clamp(blade.z - cvTop(base.w),0.0,1.0);
  let height = blade.x * size * select(1.0,1.15,flower);
  var width = 0.69*blade.y;
  if (flower) { width = max(width,0.5*head*pow(1.3,blade.z)); }
  // Last year's stems rise at most .39. A radius of 1.118
  // covers a cylinder of radius 1.1 at half that height.
  let halfRise = select(0.5,0.195,straw);
  let scale = select(min(1.21,0.5+0.025*f32(bound)),1.118,straw);
  let centre = vec3f(root.x,root.y + halfRise*height,root.z);
  let guard = max(0.003,0.000002*max(max(abs(root.x),abs(root.z)),abs(root.y)));
  let radius = scale*height + width*size + guard;
  return vec4f(centre,radius);
}
`

const coverFrame=`
struct Settings {
  eye: vec4f, lod: vec4f, wind: vec4f, air: vec4f,
  oldEye: vec4f, oldLod: vec4f, oldWind: vec4f, oldAir: vec4f,
  dims: vec4f, more: vec4f, region: vec4f, area: vec4f
}
@group(0) @binding(0) var<uniform> frame: Settings;
`

export const breezeCode=coverFrame+envelopeCode+breeze+`
@group(0) @binding(1) var<storage,read_write> shoots: array<CvShoot>;
@group(0) @binding(2) var<storage,read> draw: array<u32>;

// Each packed shoot already carries the eleventh value from the
// placement PCG sequence. Step back twice to get the exact phases
// of the original flutter without storing another seed per shoot.
fn cvEarlier(v: u32) -> u32 {
  var bits = (v ^ (v >> 22u)) * 2897767785u;
  let shift = (bits >> 28u) + 4u;
  bits ^= bits >> shift;
  if (shift < 16u) { bits ^= bits >> (shift*2u); }
  if (shift < 8u) { bits ^= bits >> (shift*4u); }
  return (bits - 2891336453u) * 3425435293u;
}

// The live lists occupy opposite ends of the same buffer. Dispatch
// over the total number of potential roots. An empty slot only reads
// the counts. No reservations or changes to which strip gets drawn.
@compute @workgroup_size(128)
fn breeze(@builtin(global_invocation_id) id: vec3u) {
  let front = draw[1];
  var i = id.x;
  if (i >= front) {
    if (arrayLength(&draw) <= 5u || i-front >= draw[6]) { return; }
    i = arrayLength(&shoots) - 1u - (i-front);
  }
  var s = shoots[i];
  let h11 = cvSeed(s.base.w,s.low.w);
  let h10 = cvEarlier(h11);
  let h9 = cvEarlier(h10);
  let now = cvBreeze(s.base.xz,frame.wind,frame.air,h9,h10);
  let prior = cvBreeze(s.base.xz,frame.oldWind,frame.oldAir,h9,h10);
  s.sway = vec4f(now,s.sway.zw);
  shoots[i].sway = s.sway;
  shoots[i].prior = vec4f(prior,s.prior.zw);
  // A retained selection already includes the largest gust.
  if ((u32(frame.air.w) & 1024u) == 0u) {
    shoots[i].base.w = cvSetBound(s.base.w,cvEnvelope(s,cvRand(h11)));
  }
}
`

export const compactCode=coverFrame+envelopeCode+`
struct Cell { a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f, f: vec4f, grade: vec4f }
@group(0) @binding(1) var heights: texture_2d<f32>;
@group(0) @binding(2) var pages: texture_2d<f32>;
@group(0) @binding(3) var control: texture_2d<f32>;
@group(0) @binding(4) var rules: texture_2d<f32>;
@group(0) @binding(5) var<storage,read> jobs: array<Cell>;
@group(0) @binding(6) var<storage,read_write> shoots: array<CvShoot>;
@group(0) @binding(7) var<storage,read_write> draw: array<atomic<u32>>;
@group(0) @binding(8) var occupied: texture_2d<f32>;

fn cvGrow(cell: Cell, i: u32) -> CvShoot {
  let n = u32(cell.f.z);
  if (i >= n*n) { var empty: CvShoot; return empty; }
  let point = vec3f(f32(i%n), 0.0, f32(i/n));
  return cvSite(heights,pages,control,rules,occupied,frame.area,point,cell.a,cell.b,cell.c,cell.d,cell.e,cell.f,cell.grade,
    frame.eye.xyz,frame.lod,frame.wind,frame.air,frame.dims,frame.more,frame.region,
    frame.oldEye.xyz,frame.oldLod,frame.oldWind,frame.oldAir);
}
fn cvStream(s: CvShoot, lattice: f32) -> u32 {
  if (!(s.blade.y > 0.0)) { return 2u; }
  // The basic strip has the same rows as the full draw once the extra
  // rows and side fold have slid onto them. Check BOTH samples used by
  // velocity. A distant tip at lam <= 1 is a single point today,
  // so it produces no fragments regardless of its previous size.
  if (arrayLength(&draw) > 5u) {
    var shorter = false;
    if (lattice == 1.0) {
      // The second lattice has a different short mesh. Its lower
      // rows have reached the same knot only at full far2 in BOTH
      // poses. A newly distant blade still needs the old silhouette.
      shorter = min(s.blade.z,s.prior.w) >= 1.9;
    } else if (s.blade.z <= 1.0) {
      let before = vec3f(s.base.x,s.prior.z,s.base.z);
      let guard = 0.002;
      shorter = distance(s.base.xyz,frame.eye.xyz) > frame.eye.w+guard &&
                distance(before,frame.oldEye.xyz) > frame.oldEye.w+guard;
    }
    if (shorter) { return 1u; }
  }
  return 0u;
}

@compute @workgroup_size(128)
fn prepare(@builtin(global_invocation_id) id: vec3u) {
  let cell = jobs[id.y];
  var s = cvGrow(cell,id.x);
  let list = cvStream(s,cell.a.w);
  let at = cvReserve(list);
  // Each possible root enters at most one list, so they cannot cross.
  if (list < 2u) {
    let random = cvRand(cvSeed(s.base.w,s.low.w));
    var bounds = s;
    // Only a pair of matching eye positions and lenses can start a
    // reusable list. A unit direction and perpendicular flutter of
    // at most 0.15 give a factor of sqrt(1 + 0.15^2) < 1.012.
    if ((u32(frame.air.w) & 1024u) != 0u && all(frame.eye == frame.oldEye) && all(frame.lod == frame.oldLod)) {
      bounds.sway.x = 1.012 * frame.wind.z * (1.0 + frame.wind.w);
      bounds.sway.y = 0.0;
    }
    s.base.w = cvSetBound(s.base.w,cvEnvelope(bounds,random));
    shoots[select(at,arrayLength(&shoots)-1u-at,list==1u)] = s;
  }
}
`
