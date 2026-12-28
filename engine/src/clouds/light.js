import {skyRadiance,skyRay} from '../lighting/scattering.js'
import {DENSE,GRID} from './space-wgsl.js'

// The light that reaches the clouds in one frame, as plain numbers, and
// the layout in which the shaders read them. The engine and the lab both
// write their rows here, so that a picture in one means the same in the
// other.

// How light and detail behave. Fitted to pictures in which every bounce
// of light was followed, see tools/cloud-lab.js. Not meant as controls.
//  0  large and small tile of the detail, and how deep the lumps of each are
//  4  how wide a crisp and a soft rim are, the depth where a cloud holds all
//     its water, the middle of the lumps
//  8  how a walk through cloud weakens (with 32), how the way to the sun
//     weakens light that has wandered (with 19 and 21), a place's own lit
//     cloud, the stretch behind which strides grow in soft cloud
// 12  strength of light that turned a few times, water at a crisp rim, how
//     that light weakens, lit cloud on the way out (with 34)
// 16  first stride towards the sun, how many, how wide a pixel makes them
//     longer, what of the light that has wandered no way to the sun weakens
// 20  light from below, how much of it that way does weaken, how a place
//     shines by the cloud between it and the sun (with 27), how much harder
//     light of the sky gets in through more cloud
// 24  bending and own softness of the air, lit sides of other clouds, 27
// 28  how much of a picture gathers before light is worked out again, a
//     switch for the lab (1 only the sun, 2 only the sky), when far strides
//     to the sun grow, heads for the levels that cannot hold them
// 32  power of a walk's weakening, exits by a place's own depth, half depth
//     of lit cloud, how much brighter a lump is that faces the sun
// 36  the slope at which a lump is as bright as the mean, light from above,
//     light of the pale bands over and under the horizon, how much of the sky
//     behind a thin cloud shines through it
// 40  light that turned a few times and goes nearly every way alike: its
//     strength, how the way to the sun weakens it, how much of it still goes
//     on; and the power with which light that has wandered counts
export const LOOK=[
  897.7534,170.2234,145,50, 10,220,170,.56, .0257,.125,.468,.5, .93,.9,.148,1.263, 8,5,1,.412,
  .98,.38,.01782,.2, 900,.5,.674,.0075, .05,0,2,500, .5004,.31,83.7,.35, .5,1.09,.92,.28,
  .204,.1235,.2,.937
]
export const SKY_ROWS=28
export const SKY_VALUES=SKY_ROWS*4+LOOK.length

// Light of the clear sky at an altitude in kilometres, per unit sun. "above"
// falls on a level surface. The others are means over parts of the sky, for
// clouds, which take light from all sides alike: "high" over all but its
// lowest band, "bright" and "faint" over that band on the light's side and on
// the other. The band is pale and strong, so a cloud that stands alone has
// less blue shade than the land or the top of a closed layer. At dusk its
// bright side is most of what a shaded cloud shows. "lowBright" and "lowFaint"
// are the band as wide under the horizon on the same two sides, and "below"
// is all that lies under that: open land and the air before it.
const BAND=.2,RINGS=[[.0422650,.1,0],[.1577350,.1,0],[.2901613,.2222222,1],[.6,.3555556,1],[.9098387,.2222222,1]]
const PARTS=['above','high','bright','faint','lowBright','lowFaint','below'],WAYS=[...RINGS,...RINGS.map(([up,share,upper])=>[-up,share,upper])]
const waysOf=(tables,altitude,steps)=>WAYS.map(([up])=>skyRay(tables,up,altitude,steps))
export function skyLight(tables,y,moon=null,dark=null,altitude=1.5){
  return total([[1,skyShares(tables,y,shines(moon),altitude)]],moon,dark)
}

// Its values, three colours each, for sunlight, for moonlight of the sun's
// strength and for an even glow of one. "ways" are the paths of its rays
// through the air, which are the same for every sun.
const shines=moon=>moon?.[1]>0
function skyShares(tables,y,lunar,altitude,ways=waysOf(tables,altitude)){
  const [sun,moon,even]=[0,1,2].map(()=>new Float64Array(PARTS.length*3)),m=5,sx=Math.sqrt(Math.max(0,1-y*y))
  for(const [k,[up,share,upper]] of WAYS.entries())for(let j=0;j<m;j++){
    const r=Math.sqrt(1-up*up),c=Math.cos(Math.PI*(j+.5)/m),w=share/m,sky=up>0
    // The light's side is the moon's once it shines. It stands opposite.
    const side=.5+(lunar?-.5:.5)*c
    const parts=[sky?w*2*Math.PI*up:0,sky&&upper?w/(1-BAND):0,sky&&!upper?w*2*side/BAND:0,sky&&!upper?w*2*(1-side)/BAND:0,
      !sky&&!upper?w*2*side/BAND:0,!sky&&!upper?w*2*(1-side)/BAND:0,!sky&&upper?w/(1-BAND):0]
    const add=(to,v)=>parts.forEach((k,q)=>{if(k)v.forEach((x,i)=>{to[q*3+i]+=x*k})})
    const seen=(sy,cx)=>skyRadiance(tables,up,sy,Math.max(-1,Math.min(1,up*sy+r*c*cx)),altitude,ways[k])
    add(sun,seen(y,sx))
    if(lunar)add(moon,seen(-y,-sx))
    // Land throws back what the even glow gives it.
    const last=ways[k].at(-1)
    add(even,last.surface?last.weight.map(v=>v*.8):[1,1,1])
  }
  return {sun,moon,even}
}
function total(shares,moon,dark){
  const pick=q=>[0,1,2].map(i=>shares.reduce((s,[w,v])=>s+w*(v.sun[q*3+i]+(shines(moon)?v.moon[q*3+i]*moon[i]:0)+(dark?v.even[q*3+i]*dark[i]:0)),0))
  return Object.fromEntries(PARTS.map((name,q)=>[name,pick(q)]))
}

// The two altitudes, in kilometres, whose light the clouds are given. What
// lies between follows the thinning of the air, see "open_at" in march-wgsl.js.
export const HEIGHTS=[1.5,10]

// The same between values that are kept for steps of the light's height, and
// with "climb" also for steps of the altitude in kilometres. One of them
// takes a tenth of a millisecond to work out, and 24 steps along a ray are
// within half a percent of 64.
export function keptSkyLight(tables,step=.005,climb=0){
  const kept=new Map(),ways=new Map()
  const keep=(map,most,name,make)=>{
    if(!map.has(name)){
      if(map.size>=most)map.delete(map.keys().next().value)
      map.set(name,make())
    }
    return map.get(name)
  }
  const at=(k,lunar,altitude)=>keep(kept,48,[k,lunar,altitude].join(),()=>
    skyShares(tables,Math.max(-1,Math.min(1,k*step)),lunar,altitude,keep(ways,16,altitude,()=>waysOf(tables,altitude,24))))
  const between=t=>{const k=Math.floor(t+1e-6),w=t-k;return w<1e-6?[[1,k]]:[[1-w,k],[w,k+1]]}
  return (y,moon=null,dark=null,altitude=1.5)=>{
    const lunar=shines(moon),heights=climb?between(altitude/climb).map(([w,k])=>[w,k*climb]):[[1,altitude]]
    return total(heights.flatMap(([a,h])=>between(y/step).map(([b,k])=>[a*b,at(k,lunar,h)])),moon,dark)
  }
}

// What the land returns, and the light that wanders about under a closed
// layer. It is grey, and dim under deep cloud. "through" is the share of
// all light that comes through the weather, "open" that of a straight beam,
// "moonlit" says that the moon is the light that shines.
export function landLight(tables,{above},{key,moonlit=false,moon=null,dark=null,through=1,open=1}){
  const lamp=moonlit&&moon?moon:[1,1,1],ground=tables.ground??[.12,.12,.12],y=Math.max(0,key[1])
  const beam=tables.sun.sample(0,key[1]),sun=tables.sun.sample(.5,y),own=tables.indirect.sample(.5,key[1])
  const glow=above.map((v,i)=>(v+sun[i]*lamp[i]*y)*through*.8/Math.PI)
  return {
    sun:ground.map((v,i)=>v*beam[i]*lamp[i]*y/Math.PI),sky:ground.map((v,i)=>v*above[i]/Math.PI),glow,open,
    // The beam where most clouds are.
    aloft:tables.sun.sample(2.5,key[1]).map((v,i)=>v*lamp[i]),
    // Against what the open sky would give the air there.
    under:glow.map((v,i)=>Math.min(3,v/Math.max(1e-7,own[i]*lamp[i]+(dark?.[i]??0))))
  }
}

// How brightly clouds are lit, in three colours. Once the sun is down they
// dim like the sky above them, and before that faster, with the light that
// shines at their height. Fitted to pictures of four skies.
export const lampOf=({high},{aloft},strength=1)=>high.map((v,i)=>(v+.03*aloft[i])*strength)
// The same as one number: 1 on a clear day with sunlight of strength 5.
export const levelOf=(lamp,strength=5)=>Math.min(strength/5,Math.max(...lamp)*5)

// That of this picture against the last one: what the colours of the last
// have to be multiplied by, and how fast the light changes, from 0 to 1. At
// 60 frames a second a dusk of a day of 48 minutes is close to 0, one of ten
// minutes about a half.
export function relight(now,then){
  const lamp=now.map((v,i)=>then?Math.max(.5,Math.min(2,(v+1e-9)/(then[i]+1e-9))):1)
  const t=Math.max(0,Math.min(1,(Math.max(...lamp.map(v=>Math.abs(v-1)))-.0005)/.0095))
  return [...lamp,t*t*(3-2*t)]
}

// Damp air lies under the clouds. What is left of it at a height, where the
// clouds begin at "damp". The shader has the same in "damp_at".
export const DAMP=900
export const dampAt=(y,damp)=>{const t=Math.max(0,Math.min(1,(y-damp)/DAMP));return 1-t*t*(3-2*t)}

// The farthest clouds that can rise over the horizon, in metres.
export const horizon=(eye,top)=>Math.min(320000,Math.max(60000,Math.sqrt(2*GRID.radius*Math.max(2,eye))+Math.sqrt(2*GRID.radius*top)))

// Rows of the struct Sky in space-wgsl.js, in its order. "since" is what
// changed everywhere since the map of the weather was made, "most" the most
// that any place has of small cells, ice and rain. Over the height "melts"
// it snows, and over "damp" the air is soon clear.
export function skyValues(out,{eye,key,moonlit=false,centre=eye,rise=0,time=0,base=0,deep=base,top=0,extinction=DENSE,light,upper=light,land,march,weather:w,since={high:0,veil:0,mid:0,fall:0},most={mid:w.mid,ice:w.high+w.veil,rain:w.rain},melts=1e5,damp=1e5,aloft=[0,0,0,0],breeze=[.9,.436,.98,.2],ridge=[0,0,0,0],flash=[0,0,0,0,0],look=LOOK,taps}){
  out.set([
    ...eye,1, ...key,moonlit?1:0, centre[0],centre[2],rise,time,
    Math.max(0,base),top,extinction,damp,
    ...light.high,land.open, ...land.sun,most.mid, ...land.sky,most.ice,
    ...march,
    since.mid,w.midHeight,w.midThick,since.fall, since.high,since.veil,w.highHeight,Math.max(0,deep), ...aloft, ...breeze, ...ridge,
    ...light.bright,most.rain, ...light.faint,flash[4], ...land.under,melts, ...land.glow,w.murk*.001,
    ...PARTS.slice(4).flatMap(name=>[...light[name],0]), ...PARTS.slice(1).flatMap(name=>[...upper[name],0]), ...[5,6,7].map(i=>flash[i]??0),flash[8]??1, ...flash.slice(0,4), ...look])
  if(taps)out[SKY_ROWS*4+17]=taps
  return out
}
