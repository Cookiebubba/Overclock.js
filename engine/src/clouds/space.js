import {SKY_VALUES} from './light.js'
import {GRID,layerAltitude,spaceWgsl,fieldWgsl} from './space-wgsl.js'
import {lightWgsl} from './light-wgsl.js'
import {detailNoise,hashWgsl} from './noise.js'
import {weatherMaps} from './weather-map.js'

// Turns the core's bubbles into distance fields: a fine one around the eye,
// a coarser one for 65 km around it, and one for the whole square. Beside
// them, the light that arrives at each place in them. A few columns are
// renewed every frame. All levels wrap, so a moving window only has to
// renew the columns it moves onto.
const {size:N,layers:H,light:L,lightLayers:UP,bins:B}=GRID,W=128,LINE=16,LAND=512,V=128,DEEP=24
// Each level: its width, the largest exact distance it holds, its cells
// across and up, and the same for its light. "above" and "over" are where
// it begins in a texture that holds two of them. It is filled and lit in
// parts, so many across. A part has to be large enough to fill the card.
const LEVELS=[
  {span:'NEAR',hold:'REACH.x',n:N,h:H,above:0,light:L,glow:W,up:UP,over:0,parts:8,lamps:8},
  {span:'MIDDLE',hold:'REACH.y',n:N,h:H,above:H,light:L,glow:W,up:UP,over:UP,parts:8,lamps:8},
  {span:'TILE',hold:'REACH.z',n:GRID.far,h:GRID.farLayers,above:0,light:GRID.lightFar,glow:2*W,up:GRID.lightFarLayers,over:0,parts:16,lamps:8}
]
// Which number goes with which level.
const by=(level,...v)=>v[level]
// x, altitude, z, radius, flatness, softness with water, a name that never
// changes, heads with the height where its air condenses.
export const BUBBLE_WORDS=8
export const SKY_BYTES=SKY_VALUES*4

const fillShader=level=>{const {span,hold,n,h,above}=LEVELS[level];return /* wgsl */`
${spaceWgsl}
@group(0) @binding(0) var<uniform> sky: Sky;
@group(0) @binding(1) var<storage,read> bubbles: array<vec4f>;
@group(0) @binding(2) var<storage,read> bins: array<u32>;
@group(0) @binding(3) var result: texture_storage_3d<rgba8unorm,write>;
struct Part { origin: vec2u, spare: vec2u }
@group(0) @binding(4) var<uniform> part: Part;
@group(0) @binding(5) var repeating: sampler;
@group(0) @binding(6) var detail: texture_3d<f32>;
${hashWgsl}
const FOOT = 16384.0;
// Share of the water that the thinnest parts keep, as in weather.rs.
const THIN = 0.1;
const SPAN = ${span};
const HOLD = ${hold};
const CELL = SPAN/${n}.0;
${level?`// From the core: how far the air is open around the middle of each of its
// 64 by 64 map squares, in steps of a sixteenth of their width. The best of
// the eight middles around a place counts, less the way to it.
@group(0) @binding(7) var<storage,read> openness: array<u32>;
fn open_air(at: vec2f, h: f32) -> f32 {
  let q = fract(at/SPAN)*64.0-0.5;
  let first = vec3i(vec2i(floor(q)),i32(clamp(to_layer(h)*16.0-0.5,0.0,14.9)));
  var room = 0.0;
  for (var k = 0; k < 8; k++) {
    let c = first+vec3i(k&1,(k>>1u)&1,k>>2u);
    let i = u32(c.x&63)+64u*(u32(c.y&63)+64u*u32(c.z));
    let far = f32((openness[i>>2u]>>((i&3u)*8u))&255u)*SPAN/1024.0;
    room = max(room,far-length(vec3f((q-vec2f(c.xy))*SPAN/64.0,h-to_altitude((f32(c.z)+0.5)/16.0))));
  }
  return room;
}
`:''}// Four turns of the detail volume. Their numbers are whole, so each fits the
// repeating square, but none lies along another or along the ground. With
// the volume straight a closed layer lay in rows like a ploughed field.
const TURN_A = mat3x3f(23,14,-2, -2,7,26, 14,-22,7);
const TURN_B = mat3x3f(2,-7,-26, 23,14,-2, 14,-22,7);
const TURN_C = mat3x3f(37,-12,-36, 36,27,28, 12,-44,27);
const TURN_D = mat3x3f(27,74,6, -66,21,38, 34,-18,69);
// Ice that has got heavy sinks out of a storm's roof in round pouches. They
// hang side by side over the whole square, and a roof shows them where it
// has some. xy says how their depth changes across, z how deep they are at a
// place, up to 1. Each wanders a little and swells and shrinks.
const POUCHES = 192;
fn pouches(at: vec2f) -> vec3f {
  let one = f32(POUCHES)/TILE;
  let q = at*one;
  let c = vec2i(floor(q));
  var most = vec3f(0);
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let own = c+vec2i(i,j);
    let h = cell_hash(vec3i(own,0),POUCHES,51u);
    let a = 6.2832*(h.x+sky.centre.w/2400.0);
    let d = vec2f(own)+0.5+0.26*vec2f(cos(a),sin(a))-q;
    let deep = 0.75+0.25*sin(6.2832*(h.z+sky.centre.w/1700.0));
    let round = 1.0/(mix(0.45,0.8,h.y));
    let v = deep*(1.0-dot(d,d)*round);
    if (v>most.z) { most = vec3f(2.0*deep*round*one*d,v); }
  }}
  return most;
}
// Moving air pulls round shapes out of true. xyz is that shift, w how
// frayed a place is on its own account. "coarse" says how much of the finest
// is left out of the large turns and of the two small ones, "small" how much
// the small ones count, across and up.
fn sway(at: vec2f, h: f32, coarse: vec3f, small: vec2f) -> vec4f {
  let q = vec3f(at,h+sky.centre.w*0.22)/WAVES;
  let a = textureSampleLevel(detail,repeating,TURN_A*q,coarse.x).a-0.5;
  let b = textureSampleLevel(detail,repeating,TURN_B*q+vec3f(0.37,0.71,0.13),coarse.x).a-0.5;
  let c = textureSampleLevel(detail,repeating,TURN_C*q+0.5,coarse.y);
  let d = textureSampleLevel(detail,repeating,TURN_D*q+vec3f(0.13,0.27,0.59),coarse.z);
  return vec4f(a+(c.a-0.5)*small.x,(c.a+d.a-1.0)*small.y,b+(d.a-0.5)*small.x,c.b-0.5+a*0.8);
}
// Fine turns fold the air and tear shreds from a cloud's rim. That is how a
// layer looks where it breaks up. A rising cloud is all round heads, and
// shreds beside it look like scraps of paper. So the air that bends it has
// nothing in it that is finer than two or three cells, and high up, where
// the layers are thicker, even less.
fn sway_layers(at: vec2f, h: f32) -> vec4f { return sway(at,h,vec3f(0.0,${by(level,'1.0,1.0','1.0,1.0','2.0,3.0')}),vec2f(0.8,0.45)); }
fn sway_heaps(at: vec2f, h: f32) -> vec4f {
  let thick = max(0.0,log2((1.0+max(h,0.0)*${GRID.bend})*0.55));
  return sway(at,h,vec3f(${by(level,'1.0,3.0,3.0','3.0,4.0,4.0','4.0,5.0,5.0')})+thick,vec2f(0.5,0.35));
}
// Layers are torn by it. A tower that was pulled as far looked molten.
fn shift(r: f32, rises: bool) -> f32 { return min(sky.look[6].x*select(1.0,0.5,rises),r*1.7); }
// How far from its middle a bubble matters, across and up. Its heads stand
// out of it, and the field reaches HOLD beyond them. High up the layers are
// thicker than that. The next one has to know a cloud as well, or the top
// of thin ice mixes with water that is not there.
fn reach_of(a: vec4f, flatness: f32, heads: bool) -> vec2f {
  let h = a.w*flatness;
  let out = select(vec2f(a.w,h),vec2f(1.48*a.w,0.92*h+min(0.56*a.w,1.1*h)),heads);
  return out+vec2f(HOLD,max(HOLD,(a.y+out.y)*${(1.05*layerAltitude(1/h)*GRID.bend).toFixed(5)}+${(1.05*layerAltitude(1/h)).toFixed(1)}));
}
// The look of a place: softness, water, the height where its air condenses,
// and one for a cloud that even wind keeps smooth: a lens or a storm's ice.
// "wet" is the water of the wettest cloud around, times how much that counts
// here, and this share. "full" is what the cloud here holds where it is
// thickest.
struct Place { inside: f32, look: vec4f, wet: vec2f, full: f32 }
const OPEN = 1e5;
const LID = 25.0;
fn water_of(p: Place) -> f32 { return (p.wet.x+0.002*p.look.y)/(p.wet.y+0.002); }
// What is kept of a place. Water as its fourth root: thin ice holds a
// thousandth of what a heap does, and eight bits of the plain number would
// end it in dots. The last number is the height over the base, up to three
// quarters, and the rest of the way to one for a smooth cloud.
fn kept(p: Place, h0: f32, own: f32) -> vec4f {
  return vec4f(p.inside,p.look.x+own*(1.0-p.look.w),sqrt(sqrt(water_of(p))),mix(clamp((h0-p.look.z)/512.0,0.0,1.0)*0.75,1.0,p.look.w));
}
// Clouds with lumps and smooth ones at one place. "room" is how far apart
// the places are that are kept.
fn both(p: Place, ice: Place, h0: f32, own: f32, room: f32) -> vec4f {
  let k0 = ${by(level,250,300,600)}.0;
  let near = max(k0-abs(ice.inside-p.inside),0.0)/k0;
  let blend = clamp(0.5+0.5*(ice.inside-p.inside)/k0,0.0,1.0);
  let one = kept(Place(max(ice.inside,p.inside)+near*near*k0*0.25,mix(p.look,ice.look,blend),max(p.wet,ice.wet),0.0),h0,own);
  // Thin ice hides nothing of a tower that climbs into it, but there is only
  // one distance to keep, and lumps need the tower's own. So the air right
  // around it is left clear. On the way out the water goes first and then
  // the ice begins, so that nothing between two cells is dense.
  let lumps = kept(p,h0,own);
  let smooth_ = kept(ice,h0,own);
  let away = -p.inside;
  let more = ice.inside-p.inside;
  let apart = vec4f(p.inside+max(more,0.0)*smoothstep(room+90.0,room*2.0+90.0,away),
    mix(lumps.yzw,smooth_.yzw,smoothstep(${by(level,'50.0,110.0','50.0,110.0','90.0,200.0')},away)*smoothstep(-room,0.0,more)));
  return mix(apart,one,smoothstep(0.004,0.013,ice.full));
}
// Joins a flattened ball to what is there. Its distance is exact at the
// surface. Air condenses at one height, below it the bubble is clear. The
// joints round everything but that level base. "pull" says how the air's
// shift turns and stretches the space here. Where it makes the distances
// grow too fast they are set right, or lumps would hardly stand out there.
// "lid" is a height that the cloud does not pass either.
fn join(p: Place, u: vec2f, y: f32, h0: f32, lid: f32, r: f32, flatness: f32, look: vec4f, pull: mat3x3f) -> Place {
  let h = r*flatness;
  // Plates of cloud in even wind keep the gap between their rims. For what
  // lies flat the way across counts less, so that its rim does not come out
  // in steps between two layers.
  let plate = look.w*(1.0-smoothstep(0.165,0.18,look.x));
  let k0 = min(r*0.32,h*mix(0.55,0.2,plate));
  let ir = 1.0/(r*r);
  let ih = 1.0/(h*h);
  let a2 = dot(u,u)*ir;
  let b2 = y*y*ih;
  let e = sqrt(a2+b2);
  let g = sqrt(a2*ir*mix(1.0,clamp(1.0/flatness,1.0,8.0),plate)+b2*ih);
  let above = min(h0-look.z,lid-h0)*0.9;
  let steep = clamp(length(normalize(vec3f(u.x*ir,y*ih,u.y*ir)+1e-12)*pull),0.4,2.5);
  let d = min(select(min(e*(1.0-e)/g,h),h,g<1e-9)/steep,above);
  let blend = clamp(0.5+0.5*(d-p.inside)/k0,0.0,1.0);
  let near = max(k0-abs(d-p.inside),0.0)/k0;
  // The wettest bubble counts where several overlap, so that one that
  // dissolves inside a dense cloud leaves no hole.
  let here = smoothstep(-${by(level,110,300,600)}.0-k0,0.0,d);
  // Soft ice gets thinner all the way to its rim, a thousandfold. Right
  // outside it is as thin as there.
  // What is small, and the thin rim of what is flat, mixes with the dry air
  // around it and holds little water. The ball that fits in there tells.
  let girth = min(h*sqrt(max(0.0,1.0-min(1.0,a2)*(1.0-flatness*flatness))),0.5*(h0-y-look.z+h*sqrt(max(0.0,1.0-a2))));
  let water = look.y*exp(-7.0*look.w*look.x*look.x*smoothstep(0.15,1.0,e))*mix(mix(THIN,1.0,smoothstep(10.0,90.0,girth)),1.0,look.w);
  return Place(max(d,p.inside)+near*near*min(k0,max(above,0.0))*0.25,mix(p.look,vec4f(look.x,water,look.zw),blend),max(p.wet,vec2f(water*here,here)),mix(p.full,look.y,blend));
}
// The bubbles that matter to a block of four by four by four. First one
// bit each, then a list in their own order, so that every place joins
// them alike. Small blocks keep many cores busy with short lists.
const MOST = 2048u;
const KEEP = 640u;
var<workgroup> wanted: array<atomic<u32>,${2048/32}>;
var<workgroup> first: u32;
var<workgroup> many: u32;
var<workgroup> picks: array<u32,KEEP>;
var<workgroup> picked: atomic<u32>;
var<workgroup> found: u32;
var<workgroup> heaps: atomic<u32>;
var<workgroup> bent_at_all: u32;
// The shift of all places in the block, of layers and then of heaps.
var<workgroup> bends: array<vec3f,128>;
// The middle of a block: the nearest place to the window's centre that maps
// to it. The whole block stands for that one, also where the edge of the
// window runs through it, since it has one list of bubbles.
fn middle_of(corner: vec2u) -> vec2f {
  let at = (vec2f(corner)+2.0)*CELL;
  return ${level<2?'sky.centre.xy+wrap(at-sky.centre.xy,SPAN)':'at'};
}
fn altitude(l: u32) -> f32 { return to_altitude((f32(l)+0.5)/${h}.0); }
// How it changes from cell to cell.
fn bent_by(first_: u32, local: vec3u, low: u32) -> mat3x3f {
  let i0 = max(local,vec3u(1))-1u;
  let i1 = min(local+1u,vec3u(3));
  let wide = vec3f(i1-i0)*vec3f(CELL,CELL,1.0);
  let l = first_+dot(local,vec3u(1u,4u,16u))-local*vec3u(1u,4u,16u);
  return mat3x3f((bends[l.x+i1.x]-bends[l.x+i0.x])/wide.x,
    (bends[l.z+i1.z*16u]-bends[l.z+i0.z*16u])/(altitude(low+i1.z)-altitude(low+i0.z)),
    (bends[l.y+i1.y*4u]-bends[l.y+i0.y*4u])/wide.y);
}
@compute @workgroup_size(4,4,4)
fn fill(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u, @builtin(local_invocation_index) index: u32) {
  let corner = vec3u(group.xy*4u+part.origin,(group.z+part.spare.x)*4u);
  let middle = middle_of(corner.xy);
  // The block lies inside one map square.
  if (index==0u) {
    let bin = vec2u(fract(middle/${level<2?'MIDDLE':'TILE'})*${B}.0);
    let slot = bin.x+bin.y*${B}u;
    first = bins[slot]+${B*B+1}u;
    many = min(MOST,bins[slot+1u]-bins[slot]);
  }
  workgroupBarrier();
  let count = many;
  let room = CELL*2.2; // half the block's diagonal
  let y0 = altitude(corner.z);
  let y1 = altitude(corner.z+3u);
  for (var k = index; k < count; k += 64u) {
    let i = bins[first+k];
    let a = bubbles[i*2u];
    let c = bubbles[i*2u+1u];
    let v = wrap(middle-a.xz,TILE);
    let reach = reach_of(a,c.x,c.w>=FOOT)+shift(a.w,c.w>=FOOT)*vec2f(0.3,0.15);
    let far = reach.x+room;
    let hangs = select(0.0,c.z,c.w<FOOT&&c.w>16000.0);
    if (dot(v,v)<far*far&&a.y+reach.y>y0&&a.y-reach.y-hangs<y1) {
      atomicOr(&wanted[k>>5u],1u<<(k&31u));
      if (c.w>=FOOT) { atomicStore(&heaps,1u); }
    }
  }
  workgroupBarrier();
  {
    var at = 0u;
    for (var w = 0u; w < index; w++) { at += countOneBits(atomicLoad(&wanted[w])); }
    var bits = atomicLoad(&wanted[index]);
    atomicAdd(&picked,countOneBits(bits));
    while (bits!=0u&&at<KEEP) {
      picks[at] = bins[first+index*32u+countTrailingZeros(bits)];
      bits &= bits-1u;
      at++;
    }
  }
  workgroupBarrier();
  let cell = corner+local;
  let at = middle+(vec2f(local.xy)-1.5)*CELL;
  let h0 = altitude(cell.z);
  if (index==0u) { found = min(KEEP,atomicLoad(&picked)); bent_at_all = atomicLoad(&heaps); }
  let total = workgroupUniformLoad(&found);
  let rising = workgroupUniformLoad(&bent_at_all)>0u;
  // Far from all of them, so that the first one hands on its look whole.
  var p = Place(-1e5,vec4f(0,1,sky.slab.x,0),vec2f(0),1.0);
  var ice = Place(-1e5,vec4f(0,1,sky.slab.x,1),vec2f(0),0.0);
  var own = 0.0;
  var beside = -1e5;
  var lobes = vec3f(0,0,-1);
  if (total>0u) {
    let flat_ = sway_layers(at,h0);
    var round_ = flat_;
    if (rising) { round_ = sway_heaps(at,h0); }
    bends[index] = flat_.xyz;
    bends[64u+index] = round_.xyz;
    workgroupBarrier();
    let flatly = bent_by(0u,local,corner.z);
    let roundly = bent_by(64u,local,corner.z);
    own = flat_.w*sky.look[6].y;
    for (var n = 0u; n < total; n++) {
      let i = picks[n]*2u;
      let a = bubbles[i];
      let c = bubbles[i+1u];
      // Even wind hardly bends a smooth cloud, and one without any softness
      // least of all. It has no height where air condenses and keeps its
      // lower half.
      let level = c.w-FOOT*floor(c.w/FOOT);
      let calm = level>16000.0;
      let rises = c.w>=FOOT;
      let pull = shift(a.w,rises)*select(1.0,select(0.1,0.03,c.y<4096.0),calm);
      let bend = select(flat_.xyz,round_.xyz,rises);
      // One that fills the room under its lid is hardly moved up and down.
      let even = 1.0-fract(level);
      let y = h0-a.y+bend.y*pull*even;
      let v = wrap(at-a.xz,TILE)+bend.xz*pull;
      let across = dot(v,v);
      let most = reach_of(a,c.x,c.w>=FOOT);
      let hangs = select(0.0,c.z,calm);
      if (y>most.y||y<-most.y-hangs||across>most.x*most.x) { continue; }
      let soft = floor(c.y/4096.0);
      let kind = vec4f(soft/4095.0,(c.y-soft*4096.0)/4095.0,select(level,a.y-a.w*c.x-1000.0,calm),select(0.0,1.0-0.42*min(1.0,hangs*0.005),calm));
      let side = vec3f(1.0,even,1.0);
      let own_side = pull*side;
      var warp = mat3x3f(1,0,0, 0,1,0, 0,0,1);
      if (rises) { warp += mat3x3f(roundly[0]*own_side,roundly[1]*own_side,roundly[2]*own_side); }
      else { warp += mat3x3f(flatly[0]*own_side,flatly[1]*own_side,flatly[2]*own_side); }
      if (calm) {
        var low = y;
        if (hangs>1.0&&y<0.0) {
          // Its lower half is as much deeper as they hang.
          if (lobes.z<0.0) { lobes = pouches(at); }
          let h = a.w*c.x;
          let k = h/(h+hangs*lobes.z);
          low = y*k;
          warp[0].y -= low*k/h*hangs*lobes.x;
          warp[1].y *= k;
          warp[2].y -= low*k/h*hangs*lobes.y;
        }
        ice = join(ice,v,low,h0,OPEN,a.w,c.x,kind,warp);
        continue;
      }
      // Warm air lies on a layer like a lid. Lumps press against it, but no
      // column of the layer rises through.
      let lid = select(a.y+a.w*c.x+LID+OPEN*smoothstep(0.2,0.35,c.x),OPEN,c.w>=FOOT);
      p = join(p,v,y,h0,lid,a.w,c.x,kind,warp);
      // Smaller heads sit on the outside of a rising bubble. They are only
      // drawing, so they are made here and never leave this card.
      let grow = smoothstep(${by(level,'50.0,130.0','260.0,560.0','900.0,1700.0')},a.w);
      if (c.w<FOOT||grow<=0.0) { continue; }
      // Their places follow from the bubble's name, which it keeps for
      // life while everything else about it changes.
      // One that is smaller than a cell, or than the layers up there, would
      // only leave a streak.
      let least = max(CELL,(a.y+${(1/GRID.bend).toFixed(1)})*${(layerAltitude(1/h)*GRID.bend).toFixed(5)});
      let seed = pcg3(vec3u(u32(c.z),u32(c.z)*747796405u,29u));
      let heads = u32(floor(c.w/FOOT));
      for (var m = 0u; m < heads; m++) {
        let h = vec3f(pcg3(seed+vec3u(m*3u,17u,m))>>vec3u(8u))/16777216.0;
        // Each has a band of its own, so that they cover it evenly.
        let up = 1.0-1.35*(f32(m)+h.y)/f32(heads);
        let turn = 6.2832*(f32(seed.x>>8u)/16777216.0+f32(m)*0.381966+0.14*(h.x-0.5));
        let size = min(a.w*(0.3+0.26*h.z),a.w*c.x*1.1);
        let r = size*grow*smoothstep(0.55*least,1.2*least,size);
        let d = a.w*(0.76+0.16*h.x);
        let q = v-vec2f(cos(turn),sin(turn))*sqrt(max(0.0,1.0-up*up))*d;
        let z = y-up*d*c.x;
        let hold = r+${by(level,80,200,500)}.0;
        let off = dot(q,q)+z*z;
        if (r>1.0&&off<hold*hold) { p = join(p,q,z,h0,OPEN,r,1.0,kind,warp); }
        else { beside = max(beside,min(r-sqrt(off),(h0-kind.z)*0.9)); }
${level===1?`        // The level around the eye has all of them, and asks this one how far
        // the air is free where it knows no cloud itself.
        beside = max(beside,min(min(size-sqrt(off),-0.98*REACH.x),(h0-kind.z)*0.9));
`:''}      }
    }
  }
  p.inside = max(p.inside,beside);
  var all = kept(p,h0,own);
  if (ice.inside>-1e5) { all = both(p,ice,h0,own,max(CELL,(h0+${(1/GRID.bend).toFixed(1)})*${(layerAltitude(1/h)*GRID.bend).toFixed(5)})); }
  all.x = max(all.x,-HOLD);
${level?`  if (all.x<=-HOLD) { all.x = -max(HOLD,open_air(at,h0)); }
  let v = clamp(all.x/HOLD,-${by(level,0,GRID.openMiddle/GRID.reachMiddle,GRID.openFar/GRID.reachFar).toFixed(4)},1.0);
  // Rounded towards the cloud.
  let inside = select(v*0.5+0.5,0.125+(v+0.75)*0.5/(1.0+WIDER[${level}])+0.5/255.0,v<-0.75);`:`  let inside = clamp(all.x/HOLD,-1.0,1.0)*0.5+0.5;`}
  textureStore(result,vec3u(cell.xy,cell.z+${above}u),vec4f(inside,all.yzw));
}
`}

const thicknessWgsl=/* wgsl */`
// Optical depth from a place in a direction, as far as "reach". The strides
// grow a little. In open air the distance field says how far a ray may leap,
// so what is spared there goes into the clouds: a low sun shines through many
// of them, and a few long strides would step over most.
fn thickness(p: vec3f, dir: vec3f, first: f32, grow: f32, reach: f32) -> f32 {
  var sum = 0.0;
  var t = 0.0;
  for (var i = 0; i < 48; i++) {
    let step = min(first+t*grow,reach-t);
    if (step<=1.0||sum*sky.slab.z>400.0) { break; }
    let s = t+step*0.5;
    let q = vec3f(p.x+dir.x*s,p.y+dir.y*s+s*s*(1.0-dir.y*dir.y)/(2.0*PLANET),p.z+dir.z*s);
    let rise = dir.y+s/PLANET;
    t += step;
    if (q.y>sky.slab.y) {
      if (rise>=0.0) { break; }
      t = max(t,s+(q.y-sky.slab.y)/-rise*0.7);
    } else if (q.y<sky.high.w-140.0) {
      // Below all clouds, and on to where it rises back to the lowest base.
      let r = dir.y*PLANET;
      t = max(t,sqrt(max(r*r+2.0*PLANET*(sky.high.w-140.0-p.y),0.0))-r);
    } else {
      let b = body(q);
      var open = -b.x;
      if (open>REACH.x*0.97&&open<=REACH.x) { open = max(open,-wide_body(q)); }
      if (open>step*0.5+60.0) { t = max(t,s+(open-60.0)*0.9); }
      else { sum += smoothstep(-50.0,130.0,b.x)*b.z*step; }
    }
  }
  return sum*sky.slab.z;
}
`
const placeWgsl=(level,n)=>/* wgsl */`
struct Part { origin: vec2u, spare: vec2u }
@group(0) @binding(6) var<uniform> part: Part;
fn place(cell: vec3u) -> vec3f {
  var at = (vec2f(cell.xy)+0.5)*${LEVELS[level].span}/${n}.0;
  ${level<2?`at = sky.centre.xy+wrap(at-sky.centre.xy,${LEVELS[level].span});`:''}
  return vec3f(at.x,to_altitude((f32(cell.z)+0.5)/${LEVELS[level].up}.0),at.y);
}
`
// How each level of the volume steps towards the sun, and how far.
const STRIDES=[{first:50,grow:.1,reach:3200},{first:150,grow:.03,reach:13700},{first:350,grow:.02,reach:22900}]
export const REACH=STRIDES[2].reach
// A light this low (as the sine of its height) shines through clouds far
// beyond that reach. Below the first of these its way is followed on its
// own, up to the second in part.
export const LOW=[.03,.07]
const isLow=y=>y<LOW[1]+.03&&y>-.08
// How far a ray travels until it has climbed h metres, on a round planet.
const climb=(dy,h)=>2*h/(dy+Math.sqrt(dy*dy+2*h*(1-dy*dy)/GRID.radius))
// How many stretches the light needs from nothing until it has passed all
// clouds below "top". Each finer level goes on with what the next one knows.
export const roundsOf=(y,top)=>y<LOW[0]?2:Math.min(12,1+Math.ceil(climb(y,top)/REACH))
// A sun at the horizon or under it still lights high clouds. Its light has
// passed over hundreds of kilometres of others, first sinking and then
// rising again over the round planet. For places two kilometres apart: what
// all the clouds beyond the far level's reach leave of it. Each ray leaps
// through open air as far as the distance field knows of, and gives up once
// nothing is left. In the form of the light volume.
export const beyondWgsl=/* wgsl */`
fn past_far_clouds(p: vec2f, h0: f32) -> f32 {
  // The ray comes from ${(REACH/1000).toFixed(1)} km away, and there the ground was another one.
  let up = sky.key.y+${(REACH/GRID.radius).toFixed(6)};
  let on = normalize(sky.key.xz+vec2f(1e-6,0.0));
  let beside = vec3f(-on.y,0.0,on.x);
  // The sun is half a degree wide. What stands far away covers it little by
  // little. First comes the planet itself, where the ray is lowest.
  let down = max(0.0,-up);
  let risen = smoothstep(-1.0,1.0,(h0-0.5*down*down*PLANET)/(60.0+0.0046*down*PLANET));
  // Then the clouds, for a ray through each quarter of the sun. An anvil far
  // away looks thinner than the sun and hides a part of it, but a layer that
  // the way leads through hides all of it.
  var depth = vec4f(0.0);
  var t = 0.0;
  for (var i = 0; i < 320; i++) {
    if (risen<0.003||all(depth>vec4f(6.0))) { return 0.0; }
    let h = h0+t*up+t*t/(2.0*PLANET);
    let rise = up+t/PLANET;
    let wide = 60.0+0.0046*t;
    // Longer steps farther on: enough of them for five hundred kilometres.
    var step = 300.0+0.008*t;
    if (h>sky.slab.y+wide) {
      if (rise>=0.0) { return risen*dot(exp(-depth),vec4f(0.25)); }
      step = clamp((h-sky.slab.y)/-rise*0.7,1000.0,40000.0);
    } else if (h<sky.slab.x-wide) {
      // Nothing hangs lower. On to where it rises above the lowest base.
      let r = up*PLANET;
      step = max(300.0,sqrt(max(r*r+2.0*PLANET*(sky.slab.x-wide-h0),0.0))-r-t);
    } else {
      let q = vec3f(p.x+on.x*t,h,p.y+on.y*t);
      let room = -wide_body(q);
      if (room<300.0+wide) {
        // Lumps and soft rims reach some way out of a body.
        for (var k = 0; k < 4; k++) {
          let b = body(q+wide*0.42*(beside*select(-1.0,1.0,(k&1)>0)+vec3f(0.0,select(-1.0,1.0,k>1),0.0)));
          depth[k] += smoothstep(-60.0,-10.0,b.x)*b.z*step*sky.slab.z;
        }
      } else { step = clamp((room-wide)*0.9,step,step+14000.0); }
    }
    t += step;
  }
  return 0.0;
}
`
const beyondShader=/* wgsl */`
${spaceWgsl}
${fieldWgsl}
@group(0) @binding(5) var result: texture_storage_3d<rgba8unorm,write>;
struct Part { origin: vec2u, spare: vec2u }
@group(0) @binding(6) var<uniform> part: Part;
${beyondWgsl}
@compute @workgroup_size(4,4,4)
fn beyond(@builtin(global_invocation_id) id: vec3u) {
  let cell = id+vec3u(part.origin,0u);
  if (any(cell.xy>=vec2u(${V}))) { return; }
  let clear = past_far_clouds((vec2f(cell.xy)+0.5)*TILE/${V}.0,to_altitude((f32(cell.z)+0.5)/${DEEP}.0));
  textureStore(result,cell,vec4f(1.0,clear,clear,1.0));
}
`
const sunShader=level=>/* wgsl */`
${spaceWgsl}
${fieldWgsl}
@group(0) @binding(5) var result: texture_storage_3d<rgba8unorm,write>;
@group(0) @binding(7) var before: texture_3d<f32>;
${level>1?'@group(0) @binding(8) var beyond: texture_3d<f32>;':''}
${thicknessWgsl}
${placeWgsl(level,LEVELS[level].light)}
@compute @workgroup_size(4,4,4)
fn shade(@builtin(global_invocation_id) id: vec3u) {
  let cell = id+vec3u(part.origin,0u);
  // March the first stretch, then take over what the next level knew about
  // the place where it ends. The last one asks itself, so each round adds
  // another stretch. Near the horizon that would lead down and down, see
  // above.
  // The depth lights the clouds. For the air and the land the light that
  // is left is kept as well: between a cell in the sun and one in deep
  // shadow half of it arrives, while half their depth lets nothing through.
  let p = place(cell);
  let s = ${STRIDES[level].reach}.0;
  var sun = thickness(p,sky.key.xyz,${STRIDES[level].first}.0,${STRIDES[level].grow},s);
  var light = exp(-sun);
  let h = p.y+sky.key.y*s+s*s*(1.0-sky.key.y*sky.key.y)/(2.0*PLANET);
  // Under the horizon the way first sinks. It may come from over all clouds
  // and still have to pass them. How much of the sun is left behind those far
  // away is kept apart from the depth: a cloud in half the sun is half as
  // bright, and one behind a little more cloud hardly loses any light.
  let low = 1.0-smoothstep(${LOW},sky.key.y);
  var clear = 1.0;
  if (h<sky.slab.y||low>0.0) {
    let q = p.xz+sky.key.xz*s;
    var b = textureSampleLevel(before,repeating,vec3f(${level?'q/TILE,lit_far_layer(to_layer(h))':'q/MIDDLE,lit_stacked(to_layer(h),1.0)'}),0.0).rgb;
${level>1?`    // A ray that climbs has nothing before it any more up there. Asked again
    // and again, the cells over all clouds would only know what they began
    // with.
    if (h>=sky.slab.y) { b = vec3f(1.0); }
    if (low>0.0) {
      // One after the other, or what hides the sun would let light through
      // while both count by half.
      let far = textureSampleLevel(beyond,repeating,vec3f(q/TILE,clamp(to_layer(h),0.5/${DEEP}.0,1.0-0.5/${DEEP}.0)),0.0).b;
      b = vec3f(mix(b.x,1.0,max(0.0,low*2.0-1.0)),mix(b.y,far,low),mix(b.z,far,min(1.0,low*2.0)));
    }
`:''}    sun += 10.0*(1.0/max(b.x,0.004)-1.0);
    light *= b.y;
    clear = b.z;
  }
  textureStore(result,vec3u(cell.xy,cell.z+${LEVELS[level].over}u),vec4f(1.0/(1.0+0.1*sun),light,clear,1.0));
}
`
// Bindings of the light for the passes that read it.
const litWgsl=/* wgsl */`
@group(0) @binding(7) var suns: texture_3d<f32>;
@group(0) @binding(8) var sunsFar: texture_3d<f32>;
@group(0) @binding(9) var glows: texture_3d<f32>;
@group(0) @binding(10) var glowsFar: texture_3d<f32>;
@group(0) @binding(11) var ridges: texture_2d<f32>;
${lightWgsl}
`
// Scattered light wanders. Followed backwards from a place, a walk in one
// of some directions ends inside the cloud or leaves it. Where it ends the
// sun may shine, unless a ridge is in its way. Droplets absorb almost
// nothing, so a walk that found no sun goes on until it does leave, by one
// of the ways out: from a side that the sun shines on, or towards another
// cloud and the light that wandered there before. That crosses whole valleys
// of shadow in a few rounds. The shares are kept per place.
const WALKS=[{first:70,count:8},{first:170,count:7},{first:400,count:6}]
const facesWgsl=level=>/* wgsl */`
const AWAY = 140.0;
// Light that wandered there before.
fn found(p: vec3f) -> f32 { return wandered(wide_glow(p).w); }
fn shine(p: vec3f) -> f32 {
${level>1?`  // The cells of the light are a kilometre wide here. Next to a cloud they
  // mix its shade with the open air.
  let on = sun_on(p+sky.key.xyz*AWAY);`:'  let on = sun_on(p);'}
  return on.z*past_ridges(p,wrap(p.xz-sky.eye.xz,TILE))/(1.0+sky.look[5].z*on.x+sky.look[6].w*on.x*on.x);
}
// The distance to the surface falls fastest straight outwards, so its fall
// towards the sun is the cosine of the angle at which the sun shines.
fn slope_to_sun(p: vec3f) -> f32 { return (body(p-sky.key.xyz*60.0).x-body(p+sky.key.xyz*60.0).x)/120.0; }
// A low sun only skims the top of a layer, and little of its light gets deep
// into it. The cells are too coarse to know that: between one in the open
// and one in the dark they always see the same bright half. So what comes
// from a face to a place so many optical depths behind it counts less if the
// sun meets that face at a flat angle.
fn sinks_in(face: vec3f, depth: f32) -> f32 {
  let low = smoothstep(0.35,0.2,sky.key.y);
  if (low<=0.0) { return 1.0; }
  return 1.0-low*depth/(depth+10.0)*(1.0-clamp(2.0*slope_to_sun(face),0.05,1.0));
}
// How much light the face of a cloud takes in from the sun, a little under
// it.
fn lit_face(p: vec3f, out: vec3f) -> f32 {
  let slope = slope_to_sun(p);
  if (slope<=0.0) { return 0.0; }
  return shine(p-out*30.0)*min(slope,1.0);
}
// What another cloud sends here, seen along d. The light that wanders in it
// is kept for places half a kilometre or more apart and has no side. But the
// side that the sun shines on is many times as bright as the other, and it
// lights the shaded side of the clouds across from it.
fn face_of(p: vec3f, d: vec3f) -> f32 { return found(p)+sky.look[6].z*lit_face(p,-d); }
`
const waysShader=level=>/* wgsl */`
${spaceWgsl}
${fieldWgsl}
@group(0) @binding(5) var result: texture_storage_3d<rgba8unorm,write>;
${litWgsl}
@group(0) @binding(12) var skyline: texture_2d<f32>;
${placeWgsl(level,LEVELS[level].glow)}
// Up and down, two rings that rise and fall, and a level one, because
// clouds lie beside each other. The last number is the share of the sphere.
const WAYS = array(vec4f(0,1,0,0.1),vec4f(0,-1,0,0.1),
  ${[0,1,2,3,4].map(i=>[i*1.256637,.5,.06]).concat([0,1,2,3,4].map(i=>[i*1.256637+.628319,-.5,.06]),[0,1,2,3,4,5].map(i=>[i*1.047198+.3,0,.2/6]))
    .map(([a,y,w])=>`vec4f(${(Math.cos(a)*Math.sqrt(1-y*y)).toFixed(4)},${y},${(Math.sin(a)*Math.sqrt(1-y*y)).toFixed(4)},${w.toFixed(5)})`).join(',')});
const HOLD = ${LEVELS[level].hold};
// Cells of a kilometre mix the lit side of a cloud with the shade behind it.
const GAIN = ${by(level,'1.0','1.0','1.08')};
${facesWgsl(level)}@compute @workgroup_size(4,4,4)
fn wander(@builtin(global_invocation_id) id: vec3u) {
  let cell = id+vec3u(part.origin,0u);
  var p = place(cell);
  let within = body(p).x;
  var all = 1.0;
  var high = 0.4;
  var bright = 0.1;
  var faint = 0.1;
  var facing = 0.0;
  ${level?`// The two layers around one height under the clouds are kept for the land.
  let for_land = abs(p.y-max(sky.slab.x-600.0,0.0))<max(150.0,p.y*${(1.02*layerAltitude(1/LEVELS[level].up)*GRID.bend).toFixed(4)}+${(1.02*layerAltitude(1/LEVELS[level].up)).toFixed(1)});`:''}
  if (within>-${by(level,'250.0','520.0||for_land','1010.0||for_land')}) {
    // What the eye sees of a cloud lies a little below its surface. Places
    // around it count as the nearest such place, or else they would lend
    // the surface the open view that only they have. Places a little deeper
    // in do too: they would lend it their shade. Where the cells fell on a
    // cloud showed as grey patches on its lit side, and these crept over it
    // as it moved.
    const E = ${by(level,64,256,512)}.0;
    const SKIN = ${by(level,58,41,48)}.0;
    const UNDER = ${by(level,60,400,700)}.0;
    if (${level?'!for_land':'true'}) {
      let g = vec3f(body(p+vec3f(E,0,0)).x-body(p-vec3f(E,0,0)).x,(body(p+vec3f(0,E*0.5,0)).x-body(p-vec3f(0,E*0.5,0)).x)*2.0,body(p+vec3f(0,0,E)).x-body(p-vec3f(0,0,E)).x);
      var go = SKIN-within;
      // Not from the middle of a small cloud, where every side is as near.
      if (go<0.0) { go = max(go,-UNDER)*smoothstep(0.4,0.8,length(g)/(2.0*E)); }
      p += normalize(g+vec3f(0,1e-4,0))*go;
    }
    all = 0.0; high = 0.0; bright = 0.0; faint = 0.0;
    var outer = 0.0;
    var whole = 0.0;
    let side = normalize(sky.key.xz+vec2f(1e-6,0.0));
    for (var i = 0; i < 18; i++) {
      let d = WAYS[i];
      var left = 1.0;
      var depth = 0.0;
      var gap = 0.0;
      var t = 0.0;
      var step = ${WALKS[level].first}.0;
      var q = p;
      var out = false;
      // The cloud around this place, where this way leaves it, and what of
      // the rest of the way is still in sight.
      var own = 0.0;
      var edge = p;
      var seen = 1.0;
      var there = 0.0;
      for (var j = 0; j < ${WALKS[level].count}; j++) {
        let s = t+step*0.5;
        q = p+d.xyz*s;
        if (q.y>sky.slab.y||(q.y<sky.high.w-140.0&&d.y<=0.0)) { out = true; break; }
        let b = body(q);
        // Each way stands for a cone that widens. Cloud fills some of it.
        let wide = clamp(s*0.4,50.0,700.0);
        let inside = select(b.x,wide_body(q),wide>200.0);
        let filled = smoothstep(-wide,wide+80.0,inside);
        if (filled>0.0) {
          let next = mix(left,pow(1.0+sky.look[2].x*(depth+b.z*step*sky.slab.z),-sky.look[8].x),filled);
          // It comes from the side that is seen from here. Far inside a
          // large cloud nobody knows how far off that side is.
          let known = inside<0.95*select(HOLD,max(HOLD,REACH.y),wide>200.0);
          let face = q-d.xyz*select(step*0.5,clamp(inside,0.0,step*0.5),known);
          let across = smoothstep(50.0,300.0,gap);
          if (across<1.0) {
            facing += (left-next)*(1.0-across)*shine(face)*sinks_in(face,depth+0.5*b.z*step*sky.slab.z)*d.w*sky.look[2].z*GAIN;
            edge = mix(edge,q+d.xyz*clamp(inside,0.0,step*0.5),filled*(1.0-across));
          }
          if (across>0.0) {
            there += seen*filled*across*face_of(face,d.xyz);
            seen *= 1.0-filled*across;
          }
          left = next;
          depth = (pow(left,-1.0/sky.look[8].x)-1.0)/sky.look[2].x;
          own = mix(depth,own,across);
        }
        gap += step*(1.0-filled);
        t += step;
        step *= 1.75;
      }
      // Still among the clouds. Level ways end at those on the horizon.
      if (!out) {
        if (d.y==0.0) { there += seen*textureSampleLevel(skyline,repeating,vec2f((f32(i)-11.5)/6.0,clamp(to_layer(p.y),0.5/${LINE}.0,1.0-0.5/${LINE}.0)),0.0).r; }
        else { there += seen*found(q); }
      }
      let exit = d.w/(1.0+sky.look[8].y*own);
      whole += exit;
      if (own>0.0) {
        // Its last step was long. The distance to the surface leads to it.
        for (var m = 0; m < 2; m++) { edge += d.xyz*clamp(body(edge).x,-80.0,HOLD); }
        there += sky.look[3].w*own/(own+sky.look[8].z)*lit_face(edge,d.xyz);
      }
      outer += exit*there;
      // Light of the sky and the land gets in less easily. What the land
      // gets under all clouds was set by what the weather lets through.
      var open = d.w/(1.0+${level?'select(sky.look[5].w,0.085,for_land)':'sky.look[5].w'}*depth);
      all += open;
      if (d.y>0.0) { high += open; }
      if (d.y==0.0) {
        let half = 0.5*dot(d.xz,side);${level?`
        // Under the clouds the ones far away hide most of the low sky.
        if (for_land) { open *= textureSampleLevel(skyline,repeating,vec2f((f32(i)-11.5)/6.0,clamp(to_layer(p.y),0.5/${LINE}.0,1.0-0.5/${LINE}.0)),0.0).g; }`:''}
        bright += open*(0.5+half);
        faint += open*(0.5-half);
      }
    }
    facing += outer/whole;
  }
  textureStore(result,vec3u(cell.xy,cell.z+${LEVELS[level].over}u),vec4f(vec3f(high,bright,faint)/all,sqrt(facing)*1.5));
}
`

// Puts new light in its place. The cells of the wider levels are five times
// as wide as high, and each layer went its own ways. Light in a cloud does
// not know layers, it spreads. Without that towers had level stripes. A
// little of it spreads to the sides as well, as traced light does.
const settleShader=level=>/* wgsl */`
@group(0) @binding(0) var drawn: texture_3d<f32>;
@group(0) @binding(1) var result: texture_storage_3d<rgba8unorm,write>;
struct Part { origin: vec2u, spare: vec2u }
@group(0) @binding(2) var<uniform> part: Part;
@compute @workgroup_size(4,4,4)
fn settle(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id+vec3u(part.origin,${LEVELS[level].over}u));
  let up = vec3i(0,0,select(0,1,id.z<${LEVELS[level].up-1}u));
  let down = vec3i(0,0,select(0,1,id.z>0u));
  let beside = textureLoad(drawn,c+up,0)+textureLoad(drawn,c-down,0);
  const x = vec3i(1,0,0);
  const y = vec3i(0,1,0);
  const wrap = vec3i(${LEVELS[level].glow-1},${LEVELS[level].glow-1},1023);
  let level = textureLoad(drawn,(c+x)&wrap,0)+textureLoad(drawn,(c-x)&wrap,0)+textureLoad(drawn,(c+y)&wrap,0)+textureLoad(drawn,(c-y)&wrap,0);
  textureStore(result,c,mix(mix(textureLoad(drawn,c,0),beside*0.5,${by(level,.25,.5,.5)}),level*0.25,0.25));
}
`

// Where many clouds stand, one that looks level sees others all round, and a
// low sun lights those opposite. For each of the six level ways and some
// heights: the light that wanders in the first cloud on the way, as the mean
// from many places in open air. Then how much of the lowest band of the sky
// is open between them: a degree or two of glow at dusk under a wide deck.
// The places stand still, and the farther one is from the eye the less it
// counts, so nothing jumps while the eye moves on.
const skylineShader=/* wgsl */`
${spaceWgsl}
${fieldWgsl}
@group(0) @binding(5) var result: texture_storage_2d<rgba16float,write>;
${litWgsl}
${facesWgsl(1)}
// What one of the places sees, how much of the lowest sky is open there, and
// how much it counts.
fn look_from(i: u32, d: vec3f, y: f32) -> vec3f {
  let off = wrap(fract(vec2f(0.7548777,0.5698403)*f32(i))*WAVES-sky.centre.xy,WAVES);
  let near = max(0.0,1.0-dot(off,off)/(0.25*WAVES*WAVES));
  if (near<=0.0) { return vec3f(0.0); }
  let start = vec3f(sky.centre.x+off.x,y,sky.centre.y+off.y);
  let free = near*near*smoothstep(0.0,-300.0,body(start).x);
  if (free<=0.0) { return vec3f(0.0); }
  var sum = 0.0;
  var seen = free;
  var step = 500.0;
  var t = 0.0;
  for (var j = 0; j < 12; j++) {
    let q = start+d*(t+step*0.5);
    let b = body(q).x;
    let filled = seen*smoothstep(-150.0,150.0,b);
    if (filled>0.0) {
      let face = q-d*clamp(b,0.0,step*0.5);
      sum += filled*face_of(face,d);
      seen -= filled;
    }
    t += step;
    step *= 1.32;
  }
  let up = (f32(i%5u)+0.5)*0.04;
  var clear = free;
  step = 500.0;
  t = 0.0;
  for (var j = 0; j < 12; j++) {
    let s = t+step*0.5;
    clear *= 1.0-smoothstep(-150.0,150.0,body(start+vec3f(d.x,up+s/(2.0*PLANET),d.z)*s).x);
    t += step;
    step *= 1.32;
  }
  return vec3f(sum,clear,free);
}
// All places of one way and height at the same time. One after the other
// they would hold up the graphics card for longer than a cloud picture.
var<workgroup> looks: array<vec3f,60>;
@compute @workgroup_size(60)
fn line(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  let a = f32(id.x)*1.047198+0.3;
  looks[i] = look_from(i,vec3f(cos(a),0.0,sin(a)),to_altitude((f32(id.y)+0.5)/${LINE}.0));
  workgroupBarrier();
  if (i>0u) { return; }
  var all_ = vec3f(0.0,0.0,1e-3);
  for (var k = 0; k < 60; k++) { all_ += looks[k]; }
  textureStore(result,id.xy,vec4f(all_.xy/all_.z,0.0,1.0));
}
`

// How much of the sun and of the sky still reaches the land, over a few
// kilometres, because that is the stretch of land a cloud base looks at.
const landShader=/* wgsl */`
${spaceWgsl}
${fieldWgsl}
@group(0) @binding(5) var result: texture_storage_2d<rgba8unorm,write>;
struct Part { origin: vec2u, spare: vec2u }
@group(0) @binding(6) var<uniform> part: Part;
${litWgsl}
@group(0) @binding(12) var weathers: texture_2d_array<f32>;
// Whether the land itself lies in the sun, as far as ridges decide it.
fn day(p: vec2f) -> f32 {
  if (sky.ridge.z<=0.0) { return 1.0; }
  let size = vec2f(textureDimensions(ridges));
  let uv = ((wrap(p-sky.eye.xz,TILE)+sky.ridge.xy)*sky.ridge.z+0.5)/size;
  if (any(uv<vec2f(0.0))||any(uv>vec2f(1.0))) { return 1.0; }
  return textureSampleLevel(ridges,repeating,uv,0.0).z;
}
@compute @workgroup_size(8,8)
fn land(@builtin(global_invocation_id) id: vec3u) {
  let cell = id.xy+part.origin;
  let centre = (vec2f(cell)+0.5)*TILE/${LAND}.0;
  var sun = 0.0;
  var open = 0.0;
  // The sky is taken from some way under the base, where the ways out see
  // the gaps between the clouds. A place that far down always finds the
  // same free ways to the land, so the share that leads up says how much
  // of the sky is left. Light that misses one way often finds another: seen
  // so, the mean agrees with what the weather's survey lets through.
  let under = max(sky.slab.x-600.0,0.0);
  for (var i = 0; i < 25; i++) {
    let o = (vec2f(f32(i%5),f32(i/5))-2.0)*620.0;
    // The ray to the sun leaves the land and meets the base farther on.
    let s = sky.key.xz*(sky.slab.x/max(sky.key.y,0.05));
    let q = centre+o;
    let b = min(wide_glow(vec3f(q.x,under,q.y)).x,0.4);
    let on = sun_on(vec3f(q.x+s.x,sky.slab.x-30.0,q.y+s.y));
    sun += day(q)*on.z/(1.0+0.12*on.x);
    open += 1.5*b/(1.0-b);
  }
  // It rains from cloud that is deep enough, counted as metres of dense
  // cloud over the place. How much that takes, and how hard it rains then,
  // the weather there says. The core answers a game the same way.
  let own = rain_of(weathers,repeating,centre);
  let root = own.g/max(own.r,1e-4);
  let enough = max(50.0,root*root*8000.0);
  // What falls from the ice around a storm's tower dries up on its way.
  let far = max(sky.slab.x+510.0,2000.0);
  var wet = 0.0;
  var foot = 0.0;
  if (own.r>0.002) {
    let step = (sky.slab.y-sky.slab.x-120.0)/24.0;
    // The wall of a storm stands on an edge. Four places in each cell, or
    // its rain would end in the steps of this map.
    for (var k = 0; k < 4; k++) {
      let at = centre+(vec2f(f32(k&1),f32(k>>1))-0.5)*TILE/${LAND*2}.0;
      var deep = 0.0;
      var first = 0.0;
      var last = -400.0;
      for (var i = 0; i < 24; i++) {
        let b = body(vec3f(at.x,sky.slab.x+10.0+(f32(i)+0.5)*step,at.y));
        // Height of the first cloud over the lowest base.
        if (deep<=0.0) { first = (f32(i)+clamp(last/(last-max(b.x,0.0)-1.0),0.0,1.0)-0.5)*step; last = b.x; }
        deep += clamp((b.x+40.0)/150.0,0.0,1.0)*b.z*step;
      }
      deep *= 1.0-smoothstep(far,far+700.0,sky.slab.x+10.0+first);
      let much = clamp((deep-enough)/(enough*1.6),0.0,1.0);
      wet += much*0.25;
      foot += much*first*0.25;
    }
    // Rain falls beside a gap from the lowest base, not from high in the gap.
    foot = select(0.0,foot/max(wet,1e-4),wet>0.0);
  }
  textureStore(result,cell,vec4f(sun/25.0,1.0-pow(1.0-min(1.0,open/25.0),2.0),wet,min(1.0,foot/2000.0)));
}
`
// "ridges" is an optional map that says for each place on the land how high
// the shadows of the mountains reach, see ridges.js.
//
// All parts of the clouds are made this way: they can be connected at once,
// and used when "ready", once their shaders are built.
export function cloudSpace(device,ridges=null){
  const U=GPUBufferUsage
  const pipe=(label,code,entryPoint)=>device.createComputePipelineAsync({label,layout:'auto',
    compute:{module:device.createShaderModule({label,code}),entryPoint}})
  const volume=(label,n,h)=>device.createTexture({label,size:[n,n,h],dimension:'3d',format:'rgba8unorm',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST})
  // The pipelines are built side by side.
  const levels=(label,code,entry)=>Promise.all(LEVELS.map((_,i)=>pipe(label+' '+i,code(i),entry)))
  const detail=detailNoise(device)
  let fills,shades,walks,lands,lines,rays,settles
  const maps=weatherMaps(device),weathers=maps.texture
  const ready=Promise.all([detail.ready,levels('Fill clouds',fillShader,'fill'),levels('Shade clouds',sunShader,'shade'),
    levels('Light in clouds',waysShader,'wander'),pipe('Light on the land',landShader,'land'),pipe('Clouds all round',skylineShader,'line'),
    pipe('Clouds beyond',beyondShader,'beyond'),levels('Settle light in clouds',settleShader,'settle'),maps.ready]).then(v=>{[,fills,shades,walks,lands,lines,rays,settles]=v})
  const F=LEVELS[2]
  let fields,suns,ways,drafts,echoes,far_,big=[]
  function make(){
    // The near level and the middle one on top of it, then the far one.
    fields=[volume('Clouds around',N,2*H),volume('Clouds far',F.n,F.h)]
    suns=[volume('Cloud shade around',L,2*UP),volume('Cloud shade far',F.light,F.up)]
    ways=[volume('Cloud glow around',W,2*UP),volume('Cloud glow far',F.glow,F.up)]
    // Light that is worked out from the light that is there is drawn beside it
    // and then put in its place.
    drafts=[volume('Cloud shade draft',L,UP),volume('Cloud shade far draft',F.light,F.up)]
    echoes=[volume('Cloud glow draft',W,2*UP),volume('Cloud glow far draft',F.glow,F.up)]
    far_=volume('Cloud shade beyond',V,DEEP)
    big=[...fields,...suns,...ways,...drafts,...echoes,far_]
  }
  make()
  const land=device.createTexture({label:'Light on the land under clouds',size:[LAND,LAND],format:'rgba8unorm',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC})
  const skyline=device.createTexture({label:'Clouds all round',size:[6,LINE],format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC})
  const repeating=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',
    addressModeU:'repeat',addressModeV:'repeat',addressModeW:'repeat'})
  // Without a land there are no ridges.
  const flat=ridges?null:device.createTexture({label:'No ridges',size:[1,1],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING})
  const mountains=(ridges??flat).createView()
  const state=device.createBuffer({label:'Cloud sky',size:SKY_BYTES,usage:U.UNIFORM|U.COPY_DST})
  const C=GPUShaderStage.COMPUTE,volumes=[2,3,4,5,6,7,8]
  const layout=device.createBindGroupLayout({label:'Cloud space',entries:[{binding:0,visibility:C,buffer:{}},{binding:1,visibility:C,sampler:{}},
    ...volumes.map(binding=>({binding,visibility:C,texture:{viewDimension:'3d'}})),{binding:9,visibility:C,texture:{}},{binding:10,visibility:C,texture:{}},{binding:11,visibility:C,texture:{viewDimension:'2d-array'}},
    {binding:12,visibility:C,buffer:{type:'read-only-storage'}}]})
  const buffers=[]
  function part(x,y){
    const b=device.createBuffer({size:16,usage:U.UNIFORM|U.COPY_DST,mappedAtCreation:true})
    new Uint32Array(b.getMappedRange()).set([x,y,0,0])
    b.unmap();buffers.push(b)
    return b
  }
  // The parts of a level, each renewed on its own. "sizes": cells across of
  // what is renewed together.
  const divide=(q,sizes)=>Array.from({length:q*q},(_,k)=>Object.fromEntries(Object.entries(sizes).map(([key,n])=>[key,part(k%q*n/q,Math.floor(k/q)*n/q)])))
  const parts=LEVELS.map(v=>divide(v.parts,{fill:v.n}))
  const lamps=LEVELS.map((v,i)=>divide(v.lamps,{light:v.light,glow:v.glow,...i>1?{rays:V,land:LAND}:{}}))
  const view=t=>t.createView(),views=new Map(),see=t=>views.get(t)??views.set(t,view(t)).get(t)
  const grain={binding:4,resource:see(detail.texture)}
  // The light of flashes, once there is a storm, see flash-light.js.
  let small,group,spread=device.createBuffer({label:'No flash',size:16,usage:U.STORAGE})
  const calm=spread
  function bind(){
    small=[{binding:0,resource:{buffer:state}},{binding:1,resource:repeating},{binding:2,resource:see(fields[0])},{binding:3,resource:see(fields[1])}]
    group=device.createBindGroup({layout,entries:[...small,grain,...[...suns,...ways].map((t,i)=>({binding:5+i,resource:see(t)})),
      {binding:9,resource:see(land)},{binding:10,resource:mountains},{binding:11,resource:see(weathers)},{binding:12,resource:{buffer:spread}}]})
  }
  bind()
  // What the core hands over: the clouds, their lists and the open air. The
  // set of the far level is large. It goes over in slices, a few each frame,
  // beside the one that is in use.
  const buffer=size=>device.createBuffer({size,usage:U.STORAGE|U.COPY_DST})
  const hold=()=>({size:[32,4*(B*B+2),OPEN_BYTES],at:[0,1,2].map(i=>buffer([32,4*(B*B+2),OPEN_BYTES][i])),fills:null})
  const near=hold(),far=[hold(),hold()]
  let use=0,flow=null
  // Around the eye only the layers with clouds are filled, four at a time.
  // "band" are the first of them and the one after the last, "filled" what they
  // were when a part was filled last: whatever is no longer needed there is
  // cleared. A bubble's heads stand out of it by a share of how high its cloud
  // is, and both ends keep the distance that this level holds.
  const ROWS=LEVELS[0].h/4,NOWHERE=[ROWS,0],starts=parts[0].map(()=>0)
  const rowOf=y=>ROWS*Math.log(1+Math.max(0,y)*GRID.bend)/Math.log(1+GRID.top*GRID.bend)
  const bandOf=(deep,top)=>[Math.floor(rowOf(deep-GRID.reachNear-150)),Math.min(ROWS,Math.ceil(rowOf(top+GRID.reachNear+300+.4*(top-deep))))]
  let band=[0,ROWS],filled=parts[0].map(()=>NOWHERE)
  function rows(k,all=false){
    let [from,to]=band
    for(let i=all?0:k;i<=(all?filled.length-1:k);i++){from=Math.min(from,filled[i][0]);to=Math.max(to,filled[i][1]);filled[i]=band}
    if(starts[k]!==from){starts[k]=from;device.queue.writeBuffer(parts[0][k].fill,8,Uint32Array.of(from))}
    return [from,to]
  }
  const set=(binding,resource)=>({binding,resource})
  // Makes room for new data. Bindings are made anew with new buffers.
  function room(h,data){
    data.forEach((d,i)=>{
      if(h.at[i].size>=d.byteLength)return
      h.at[i].destroy();h.at[i]=buffer(Math.ceil(d.byteLength*1.5/16)*16);h.fills=null
    })
    if(h.fills)return
    h.fills=(h===near?[0,1]:[2]).map(i=>parts[i].map(q=>device.createBindGroup({layout:fills[i].getBindGroupLayout(0),entries:[
      small[0],set(1,{buffer:h.at[0]}),set(2,{buffer:h.at[1]}),set(3,see(fields[i>>1])),set(4,{buffer:q.fill}),set(5,repeating),set(6,see(detail.texture)),
      ...i?[set(7,{buffer:h.at[2]})]:[]]})))
  }
  // list: BUBBLE_WORDS floats each, order: bin starts then bubble numbers,
  // room: how far the air is open around each map square, deep and top: the
  // heights between which they all lie, if known.
  function setNear({bubbles,order,openAir,deep=0,top=GRID.top}){
    const data=[bubbles,order,openAir]
    band=bubbles.length?bandOf(deep,top):NOWHERE
    room(near,data)
    data.forEach((d,i)=>d.byteLength&&device.queue.writeBuffer(near.at[i],0,d))
  }
  // Begin with a new far set. "pour" hands over the next slice of it and is
  // true once all of it is there and in use.
  function setFar({bubbles,order,openAir}){
    const data=[bubbles,order,openAir]
    room(far[1-use],data)
    flow={data,i:0,at:0}
  }
  function pour(bytes=Infinity){
    while(flow&&bytes>0){
      const {data,i,at}=flow,d=data[i],n=Math.min(bytes,d.byteLength-at)
      if(n>0)device.queue.writeBuffer(far[1-use].at[i],at,d.buffer,d.byteOffset+at,n)
      bytes-=n;flow.at+=n
      if(flow.at>=d.byteLength){flow.i++;flow.at=0}
      if(flow.i>=data.length){flow=null;use=1-use;return true}
    }
    return false
  }
  // The volumes are most of the memory. A sky that stands still lets go of
  // them and has them made again, empty, when it needs them.
  function rest(){
    for(const t of big){t.destroy();views.delete(t)}
    big=[];group=lit=null
    for(const h of [near,...far])h.fills=null
  }
  function wake(){
    if(big.length)return false
    make();bind()
    filled.fill(NOWHERE)
    for(const h of [near,far[use]])room(h,[])
    return true
  }
  let lit=null
  function bindLight(){
    const light=[...suns,...ways].map((t,i)=>set(7+i,see(t)))
    lit={
      shade:shades.map((p,i)=>lamps[i].map(q=>device.createBindGroup({layout:p.getBindGroupLayout(0),entries:[...small,
        set(5,see([drafts[0],suns[0],drafts[1]][i])),set(6,{buffer:q.light}),set(7,see(suns[i?1:0])),...i>1?[set(8,see(far_))]:[]]}))),
      walk:walks.map((p,i)=>lamps[i].map(q=>device.createBindGroup({layout:p.getBindGroupLayout(0),entries:[...small,
        set(5,see(echoes[i>>1])),set(6,{buffer:q.glow}),...light,set(11,mountains),set(12,see(skyline))]}))),
      settle:settles.map((p,i)=>lamps[i].map(q=>device.createBindGroup({layout:p.getBindGroupLayout(0),entries:[
        set(0,see(echoes[i>>1])),set(1,see(ways[i>>1])),set(2,{buffer:q.glow})]}))),
      rays:lamps[2].map(q=>device.createBindGroup({layout:rays.getBindGroupLayout(0),entries:[...small,set(5,see(far_)),set(6,{buffer:q.rays})]})),
      land:lamps[2].map(q=>device.createBindGroup({layout:lands.getBindGroupLayout(0),entries:[...small,set(5,see(land)),set(6,{buffer:q.land}),...light,set(11,mountains),set(12,see(weathers))]})),
      line:device.createBindGroup({layout:lines.getBindGroupLayout(0),entries:[...small,set(5,see(skyline)),...light,set(11,mountains)]})
    }
  }
  // Renew some parts of each level, or everything.
  const every=LEVELS.map((v,i)=>[...parts[i].keys()]),all=LEVELS.map((v,i)=>[...lamps[i].keys()])
  // The card waits between two parts. A whole volume goes in one piece, which
  // takes a fraction of the time: the first part, that much larger.
  function run(pass,pipe,groups,list,across,up){
    if(!list.length)return
    pass.setPipeline(pipe)
    const all=list.length===groups.length,n=all?across*Math.sqrt(groups.length):across
    for(const k of all?[0]:list){
      const high=typeof up==='function'?up(k,all):up
      if(high>0){pass.setBindGroup(0,groups[k]);pass.dispatchWorkgroups(n,n,high)}
    }
  }
  function fill(encoder,which=every){
    if(!which.some(v=>v.length))return
    const pass=encoder.beginComputePass({label:'Cloud bodies'})
    which.forEach((list,i)=>run(pass,fills[i],i>1?far[use].fills[0]:near.fills[i],list,LEVELS[i].n/LEVELS[i].parts/4,i?LEVELS[i].h/4:(k,all)=>{const [a,b]=rows(k,all);return b-a}))
    pass.end()
  }
  function place(encoder,from,to,n,level,list){
    const {lamps:q,up}=LEVELS[level]
    for(const k of list){
      const origin=[k%q*n/q,Math.floor(k/q)*n/q,0]
      encoder.copyTextureToTexture({texture:from,origin},{texture:to,origin},[n/q,n/q,up])
    }
  }
  const NONE=[[],[],[]]
  // The far level first: each finer one goes on with what that knows.
  function shine(encoder,which){
    const pass=encoder.beginComputePass({label:'Cloud shade'})
    for(let i=2;i>=0;i--)run(pass,shades[i],lit.shade[i],which[i],LEVELS[i].light/LEVELS[i].lamps/4,LEVELS[i].up/4)
    pass.end()
    place(encoder,drafts[1],suns[1],F.light,2,which[2])
    place(encoder,drafts[0],suns[0],L,0,which[0])
  }
  function wander(encoder,which,line=true){
    for(const [pipes,groups] of [[walks,lit.walk],[settles,lit.settle]]){
      const pass=encoder.beginComputePass({label:'Cloud glow'})
      for(let i=2;i>=0;i--)run(pass,pipes[i],groups[i],which[i],LEVELS[i].glow/LEVELS[i].lamps/4,LEVELS[i].up/4)
      pass.end()
    }
    if(!line||!which[1].length&&!which[2].length)return
    const round=encoder.beginComputePass({label:'Clouds all round'})
    round.setPipeline(lines);round.setBindGroup(0,lit.line);round.dispatchWorkgroups(6,LINE)
    round.end()
  }
  // What stands all round changes slowly. Every eighth time will do.
  let turn=0
  // Works out the light of some parts of each level. "height" is the sine of
  // the sun's or the moon's height and "top" the altitude of the highest
  // clouds. A "jump" builds up the light from nothing at once.
  function light(encoder,which=all,{height=1,top=0,jump=false}={}){
    if(!which.some(v=>v.length))return
    if(!lit)bindLight()
    const wide=which[2]
    if(isLow(height)&&wide.length){
      const pass=encoder.beginComputePass({label:'Clouds beyond'})
      run(pass,rays,lit.rays,wide,V/F.lamps/4,DEEP/4)
      pass.end()
    }
    const rounds=jump?roundsOf(height,top):0
    for(let i=0;i<rounds;i++)shine(encoder,[[],[],wide])
    shine(encoder,jump?[which[0],which[1],[]]:which)
    for(let i=0;i<(rounds>1?4:rounds);i++)wander(encoder,[[],which[1],wide])
    wander(encoder,which,jump||which===all||turn++%8===0)
    if(!wide.length)return
    const last=encoder.beginComputePass({label:'Light on the land'})
    run(last,lands,lit.land,wide,LAND/F.lamps/8,1)
    last.end()
  }
  const sizeOf=t=>4*t.width*t.height*t.depthOrArrayLayers
  const held=()=>[near,...far].reduce((a,h)=>a+h.at.reduce((b,v)=>b+v.size,0),0)
  function setSpread(buffer){
    spread=buffer
    if(big.length)bind()
  }
  return {ready,state,layout,setSpread,skyline,land,detail:detail.texture,repeating,maps,setNear,setFar,pour,fill,light,rest,wake,NONE,
    get reader(){return [...small,grain]},get group(){return group},get fields(){return fields},get suns(){return suns},get awake(){return !!big.length},
    get pouring(){return !!flow},
    // How many parts of each level are filled and lit on their own.
    parts:parts.map(v=>v.length),lamps:lamps.map(v=>v.length),every,all,
    get bytes(){return [...big,land].reduce((a,t)=>a+sizeOf(t),0)+DETAIL_BYTES+maps.bytes+held()},
    dispose(){detail.dispose();flat?.destroy();maps.dispose();for(const t of [...big,land,skyline])t.destroy();state.destroy();calm.destroy();for(const h of [near,...far])for(const b of h.at)b.destroy();for(const b of buffers)b.destroy()}}
}
const DETAIL_BYTES=Math.round(128**3*4*8/7),OPEN_BYTES=64*64*16
