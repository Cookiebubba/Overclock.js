import {windCode} from '../render/wind.js'
import {leafCode} from './cover-leaf.js'
import {listCode,LISTS,lookCode,nameCode} from './cover-look.js'
import {shootCode} from './cover-wgsl.js'

// What a pixel shows of the leaf that cover-raster.js has found nearest there:
// the five values a card's draw writes in cover-surface.js, once a pixel. The
// leaf is worked out again, the two rows of the piece, and then where the ray
// through the pixel meets it. All that a card would carry from the corners is
// a straight line between them, so the same numbers come out: colour, normals
// and shares as cvProject and bladeSurface (grass-material.js) have them.
// Change the three together. tools/check-cover-raster.js compares the two ways.
export const pixelCode=batches=>windCode+shootCode+leafCode+lookCode+listCode+nameCode+`
@group(0) @binding(0) var<uniform> look: CvLook;
@group(0) @binding(1) var<uniform> lists: array<CvList,${LISTS}>;
@group(0) @binding(2) var<storage,read_write> seen: array<vec2u>;
${Array.from({length:batches},(_,i)=>`@group(1) @binding(${i}) var<storage,read> shoots${i}: array<CvShoot>;`).join('\n')}
fn cvShootAt(batch: u32, slot: u32) -> CvShoot {
  switch (batch) {
${Array.from({length:batches},(_,i)=>`    ${i===batches-1?'default':`case ${i}u`}: { return shoots${i}[slot]; }`).join('\n')}
  }
}

// As \`encode\` and \`pack\` in cover-surface.js. The point lies on the ray
// through the middle of the pixel, so there is nothing to correct.
fn cvAxis(n: vec3f) -> vec2f {
  let sum = abs(n.x)+abs(n.y)+abs(n.z);
  let p = n.xy*(1.0/max(sum,1e-19));
  let side = select(vec2f(1),vec2f(-1),p < vec2f(0));
  let folded = (vec2f(1)-abs(p.yx))*side;
  return select(vec2f(2),select(p,folded,n.z < 0.0),sum > 0.0);
}
fn cvPacked(axes: vec4f) -> vec2u {
  let n = vec4u(round(fma(clamp(axes,vec4f(-1),vec4f(1)),vec4f(2047.0),vec4f(2048))));
  return n.xy | (n.zw << vec2u(12u)) | (vec2u(8u | (8u << 4u),8u) << vec2u(24u));
}
// The normal at a row, before veins and ribs.
fn cvBend(l: ptr<function,CvLeaf>, row: CvRow) -> vec3f {
  let t = mix(row.bend,0.5,(*l).far2);
  let tangent = ((*l).lean*2.0+(*l).curl*(2.0-3.0*t))*t;
  let slope = (1.0-3.0*(*l).droop*t*t)*(*l).rise;
  return normalize(cross(row.across,vec3f(tangent.x,slope,tangent.y)));
}
// Of a piece that is folded over, both triangles lie on the same side of the
// edge they share. Is the second one alone here, or nearer?
fn cvSecond(ray: vec3f, a: vec3f, ab: vec3f, ac: vec3f, ad: vec3f, q: f32) -> bool {
  let one = cross(ab,ac);
  let two = cross(ad,ac);
  let parts = vec2f(1.0)/vec2f(dot(ray,one),dot(ray,two));
  let side = -q*parts;
  let up = vec2f(dot(ray,cross(a,ab)),dot(ray,cross(a,ad)))*parts;
  let inside = min(min(side,up),vec2f(1.0)-side-up) >= vec2f(-0.0001);
  let far = vec2f(dot(a,one),dot(a,two))*parts;
  return inside.y && (!inside.x || far.y < far.x);
}

@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u)*4.0-1.0,f32(i >> 1u)*4.0-1.0,0.0,1.0);
}
struct CvPixel {
  @location(0) surface: f32, @location(1) colour: vec4f, @location(2) axes: vec2u,
  @location(3) blade: vec4f, @location(4) velocity: vec2f, @builtin(frag_depth) depth: f32,
}
@fragment fn look_closer(@builtin(position) at: vec4f) -> CvPixel {
  let index = u32(at.y)*u32(look.view.depth.z)+u32(at.x);
  let word = seen[index];
  if (word.y == 0u) { discard; }
  // Empty for the next picture.
  seen[index] = vec2u(0u);
  let named = cvNamed(word.x);
  let k = named.z;
  let r = f32(named.w);
  let list = lists[named.x];
  let every = f32(list.rows);
  let s = cvShootAt(named.x,named.y);
  var l: CvLeaf;
  _ = cvLeafOf(s,look.view.eye.xyz,look.turn.xyz,k,false,list.distant,&l);
  // The two rows, as cvKnot has them.
  let two = list.rows == 2u || l.far2 >= 1.0;
  let last = l.tip || r+1.0 >= select(every,2.0,two);
  var knots = vec2f(select(0.0,0.6,r > 0.0),0.6);
  if (!two && !l.tip) {
    knots = vec2f(cvKnot(list.rows,named.w),cvKnot(list.rows,named.w+1u));
  }
  let foot = cvRowOf(&l,knots.x);
  let head = cvRowOf(&l,select(knots.y,1.0,last));
  let ray = fma(vec3f(at.x),look.rayX.xyz,fma(vec3f(at.y),look.rayY.xyz,look.ray.xyz));
  // The piece from the left corner of its lower row. The line to the right one
  // of the upper row cuts it in two triangles, and the third corner of the one
  // that is seen is on the pixel's side of it.
  let a = foot.middle-foot.side;
  let ab = foot.side*2.0;
  let ad = head.middle-head.side-a;
  let ac = head.middle+head.side-a;
  let cut = cross(a,ac);
  let q = dot(ray,cut);
  let right = dot(ab,cut);
  var second = !last && q*right < 0.0;
  if (!last && right*dot(ad,cut) > 0.0) { second = cvSecond(ray,a,ab,ac,ad,q); }
  let e = select(ab,ad,second);
  var plane = cross(e,ac);
  let away = dot(ray,plane);
  let part = select(1.0/away,0.0,away == 0.0);
  let other = cross(a,e);
  let we = clamp(-q*part,0.0,1.0);
  let wc = clamp(dot(ray,other)*part,0.0,1.0-we);
  let p = fma(vec3f(we),e,fma(vec3f(wc),ac,a));
  let far = dot(look.view.away.xyz,p);
  // From the left edge to the right one -1 to 1, and from the lower row to the
  // upper one 0 to 1.
  let goes = vec2f(select(2.0,0.0,second),select(2.0,1.0,last));
  let side = fma(we,goes.x,fma(wc,goes.y,-1.0));
  let up = wc+select(0.0,we,second);
  let t = mix(foot.t,head.t,up);

  let h11 = cvSeed(s.base.w,s.low.w);
  let lam = s.blade.z;
  let variation = cvRand(cvPcg(h11 ^ (k*51371u)));
  let group = list.distant > 1.0 && (f32(k) < list.distant || l.tip) && !l.flower;
  let fan = select(0.0,smoothstep(0.71,2.0,lam),group);
  let open = clamp(lam*0.35,0.0,1.0);
  let exposed = select(s.head.x*look.more.x,0.0,l.flower);
  let shade = mix(0.16+0.41*exposed,0.5,open);
  let occlusion = mix(mix(0.36+0.39*exposed,1.0,t),1.0,open);
  // The pigment runs straight from the root to the tip, and what brightens the
  // tips of a far tuft does so too.
  let grown = fma(vec2f(foot.t,head.t)*0.39+0.39*(variation-0.5)-0.17,vec2f(fan),vec2f(1.0));
  let glow = grown*vec2f(1.0-up,up);
  let tips = glow*vec2f(foot.t,head.t);
  let bright = glow.x+glow.y;
  var tint = s.low.rgb*(shade*(bright-tips.x-tips.y))+s.high.rgb*(tips.x+tips.y);
  if (l.flower) {
    let petals = vec2f(foot.t,head.t) > vec2f(0.85);
    tint = mix(mix(s.low.rgb*shade,s.high.rgb,foot.t),s.head.rgb,f32(petals.x))*(1.0-up)+
      mix(mix(s.low.rgb*shade,s.high.rgb,head.t),s.head.rgb,f32(petals.y))*up;
  }
  let normal = mix(cvBend(&l,foot),cvBend(&l,head),up);
  var facing = normal;
  var detail = 0.0;
  if (l.far2 < 1.0) {
    // How fast the place on the leaf changes from pixel to pixel.
    let slopeX = vec2f(-dot(look.rayX.xyz,cut),dot(look.rayX.xyz,other))-vec2f(we,wc)*dot(look.rayX.xyz,plane);
    let slopeY = vec2f(-dot(look.rayY.xyz,cut),dot(look.rayY.xyz,other))-vec2f(we,wc)*dot(look.rayY.xyz,plane);
    let sides = vec2f(dot(slopeX,goes),dot(slopeY,goes))*part;
    let rises = vec2f(slopeX.y+select(0.0,slopeX.x,second),slopeY.y+select(0.0,slopeY.x,second))*part*(head.t-foot.t);
    let u = abs(side);
    let fine = abs(sides.x)+abs(sides.y);
    detail = (1.0-l.far2)*(1.0-smoothstep(0.27,1.95,fine));
    var lines = 0.0;
    var slope = smoothstep(0.0,0.21,u)*sign(side)*look.rayY.w*detail;
    if (look.wear.w > 0.0 && !l.flower) {
      let hash = cvPcg(h11 ^ 0xe33e4b7du ^ (k*51371u));
      let tone = cvRand(cvPcg(hash));
      let close = 1.0-smoothstep(0.0,1.0,lam);
      if (close > 0.0) {
        let straw = s.head.w < -1.5;
        let fleck = cvRand(hash);
        let age = clamp((-s.head.w-1.0)*2.5,0.0,1.0);
        let worn = select(smoothstep(0.58,0.85,age*0.56+fleck*0.67+0.14*min(1.0,f32(k))),1.0,straw);
        let dust = mix(vec3f(0.58,0.34,0.43),vec3f(1.26,1.41,1.86),tone);
        let dry = look.wear.rgb*dust*(0.57+0.72*variation);
        let base = look.wear.rgb*vec3f(0.92,0.46,0.57)*shade*(0.53+0.91*variation);
        let hue = mix(vec3f(0.55,0.93,1.35),vec3f(1.32,1.09,0.65),tone);
        let ts = vec2f(foot.t,head.t);
        let sheath = (vec2f(1.0)-smoothstep(vec2f(0.04),vec2f(0.24+0.26*fleck),ts))*(0.35+worn*0.54);
        // Left and right of the lower row, left and right of the upper one.
        let boundary = 0.97-worn*(0.12+0.29*tone)+vec4f(-1.0,1.0,select(-1.0,0.0,last),select(1.0,0.0,last))*(0.14*(variation-0.5));
        let tip = worn*smoothstep(boundary-0.054,boundary+0.073,ts.xxyy);
        let weight = vec4f(1.0-we-wc,select(we,0.0,second),select(0.0,we,second),wc)*grown.xxyy;
        let dried = weight*tip;
        let kept = glow-vec2f(dried.x+dried.y,dried.z+dried.w);
        let green = kept*(vec2f(1.0)-sheath);
        let fresh = green.x*mix(s.low.rgb*shade,s.high.rgb,ts.x)+green.y*mix(s.low.rgb*shade,s.high.rgb,ts.y);
        tint = mix(tint,fresh*hue+base*dot(kept,sheath)+dry*dot(dried,vec4f(1.0)),look.wear.w*close);
      }
      let phase = 5.0*tone+t;
      let across = side*11.7+phase*1.6;
      let wide = abs(sides.x*11.7+rises.x*1.6)+abs(sides.y*11.7+rises.y*1.6);
      let resolved = (1.0-smoothstep(0.78,2.83,wide))*detail*look.wear.w;
      let rib = across+cos(phase*4.3)*0.24;
      slope += sin(rib)*resolved*0.116;
      lines = (cos(rib)+sin(side*8.7-phase*2.0)*0.59)*resolved*0.231;
    }
    let vein = (cos(u*34.0)*0.064+cos(u*69.0)*0.026)*((1.0-smoothstep(0.018,0.08,fine))*detail);
    tint *= (((1.0-smoothstep(0.024,0.18,u))*0.42+smoothstep(0.76,0.98,u)*0.18-0.068)*detail+vein+lines)*look.ray.w+1.0;
    facing += vec3f(normal.z,0.0,-normal.x)*slope;
  }
  // Which way the triangle turns on the picture says which face is seen.
  let turned = dot(a,plane) > 0.0;
  facing = normalize(facing)*select(1.0,-1.0,turned != second);
  plane *= select(1.0,-1.0,turned);
  var o: CvPixel;
  o.surface = -far;
  o.depth = look.view.depth.x+look.view.depth.y/far;
  o.colour = vec4f(tint,occlusion);
  o.axes = cvPacked(vec4f(cvAxis(cvNormal(cvSlope(s.low.w))),cvAxis(facing)));
  o.blade = vec4f(cvAxis(plane),mix(0.55-0.154*fan,look.rayX.w,detail),detail);
  // Where the same point of the leaf was in the picture before.
  var before = p;
  if (look.old.w > 0.0) {
    var was: CvLeaf;
    if (cvLeafOf(s,look.old.xyz,vec3f(0.0),k,true,list.distant,&was)) {
      let f = cvRowOf(&was,knots.x);
      let h = cvRowOf(&was,select(knots.y,1.0,last));
      before = mix(f.middle,h.middle,up)+f.side*(select(we,0.0,second)-(1.0-we-wc))+h.side*(wc-select(0.0,we,second));
    } else { before = was.root; }
  }
  // Both places are the point's: a piece seen from its edge can miss the middle
  // of the pixel by more than it has moved.
  let place = vec2f(dot(look.view.across.xyz,p),dot(look.view.down.xyz,p))*(1.0/far);
  let b = vec4f(before,1.0);
  o.velocity = fma(place,look.now.xy,look.now.zw)-vec2f(dot(look.wasX,b),dot(look.wasY,b))*(1.0/dot(look.wasW,b));
  return o;
}
`
