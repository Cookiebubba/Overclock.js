// How much a view is going to need, before the card has been asked.
//
// The lists that a view is drawn from are as long as what it showed last asks
// for, and half as long again. What comes all at once, a wood that changes over
// or a whole scene on a first visit, had room for its coarsest shapes only
// until the counts were back from the card: a belt of rocks was splinters for
// half a second, a ball of hair stood without its own shade (scene checker, G17
// and G20). So what is new to a view is gone through here, by the same rules as
// on the card (spread and cut in shaders.js), but by the object instead of by
// the cluster, and its lists are made to fit. It is a guess. Where it is too
// low the first pictures are a little coarser, and nothing has holes.
import {CLUSTER_WORDS,GROUP_WORDS,NONE} from './mesh.js'
import {INSTANCE_WORDS,PLANES,LIVE,NO_SHADOW,STILL,MOVING,POSED,SETS,CASTERS,ONLY_STILL,ONLY_MOVING,ITEM_GROUPS} from './shaders.js'
import {fromHalf} from './table.js'

// Steps for every doubling of the error, and no more of them than that.
const STEPS=2,MANY=96
// As many records are looked at, spread over all there are if they are more:
// one of each so many, but not in step with them, as an object may have two.
export const LOOKS=1<<14
const STRAY=.6180339887
// What is so large beside its distance to the eye counts as so many parts, balls
// of a third of its size next to each other.
const LARGE=.3,PARTS=[]
for(const x of [-.6,0,.6])for(const y of [-.6,0,.6])for(const z of [-.6,0,.6])if(!(x&&y&&z))PARTS.push([x,y,z])

// What a cut through a cooked mesh has, by the error that is allowed: triangles,
// clusters, and how many of the triangles would be fewer if more were allowed
// (`yielding` in shaders.js). It is there for errors of 2^(from + i / STEPS) from
// the second entry on. The first one is for all that is finer than that.
// body: the ball around the source, beside the one around everything (v.sphere),
// which is up to three times as wide: the two or four faces that stand
// for a ball in the end reach far out to show as much as it does.
export function tally(v){
  const {count,clusters:c,clusterFloats:p,groupFloats:f,sphere:[X,Y,Z,R]}=v
  let low=Infinity,high=0
  for(let b=4;b<f.length;b+=GROUP_WORDS)if(f[b]>0){low=Math.min(low,f[b]);high=Math.max(high,f[b])}
  const from=high>0?Math.log2(low):0,size=high>0?Math.min(MANY,Math.ceil((Math.log2(high)-from)*STEPS)+2):1
  const triangles=new Float64Array(size+1),clusters=new Float64Array(size+1),yielding=new Float64Array(size+1)
  let body=0
  const at=group=>{const e=group===NONE?0:f[group*GROUP_WORDS+4];return e>0?Math.min(size,Math.ceil((Math.log2(e)-from)*STEPS-1e-6)+1):0}
  for(let i=0,b=0;i<count;i++,b+=CLUSTER_WORDS){
    const next=c[b+9],a=at(c[b+8]),z=next===NONE?size:at(next),n=c[b+6]>>>16
    if(c[b+8]===NONE)body=Math.max(body,Math.sqrt((p[b]-X)**2+(p[b+1]-Y)**2+(p[b+2]-Z)**2)+p[b+3])
    triangles[a]+=n;triangles[z]-=n;clusters[a]++;clusters[z]--
    if(next!==NONE&&f[next*GROUP_WORDS+4]<f[next*GROUP_WORDS+3]*3){yielding[a]+=n;yielding[z]-=n}
  }
  for(let i=1;i<=size;i++){triangles[i]+=triangles[i-1];clusters[i]+=clusters[i-1];yielding[i]+=yielding[i-1]}
  // For each version the errors it is shown between, and its items.
  const levels=Float64Array.from(v.levels.flatMap(l=>[l.own,l.up,Math.ceil(l.count/ITEM_GROUPS)]))
  return {low,from,size,triangles,clusters,yielding,levels,body:R>0?Math.min(1,body/R):1}
}
// Where an error is in it, and what is there: between two entries, in between.
const placeIn=(t,e)=>e<t.low?0:Math.min(t.size-1,(Math.log2(e)-t.from)*STEPS+1)
const read=(list,at)=>{const i=at|0,f=at-i;return f?list[i]+(list[i+1]-list[i])*f:list[i]}

const sides=new Float64Array(PLANES*4),rims=new Float64Array(16)
// objects: {words, reals}, the records of all of them. shapes: {tally, sphere} of a
// mesh by its number. ranges: of the records that are to be looked at, [from, to]
// each. view: what `prepare` in scene.js is given, with the scales as the card has
// them. Lamps are left out: what they ask for is a little beside the rest.
// Returns {visible, items, indices, yielding}. Plain words for speed: on a walk through a
// wood it goes through some thousand records in every frame.
export function foresee({words,reals},shapes,ranges,{planes,kept=null,eye,scale=0,still=0,texel=0,light=eye,lightScale=0,sight=null,soft=0,spread=0,near=.05,focus=eye,full=0,flags=0,without=0},looks=LOOKS){
  const [ex,ey,ez]=eye,[lx,ly,lz]=light,[fx,fy,fz]=focus,edges=Math.min(planes.length,PLANES)*4,hole=kept?16:0
  for(let i=0;i<edges;i++)sides[i]=planes[i>>2][i&3]
  for(let i=0;i<hole;i++)rims[i]=kept[i>>2][i&3]
  const outside=(x,y,z,r)=>{for(let i=0;i<edges;i+=4)if(sides[i]*x+sides[i+1]*y+sides[i+2]*z+sides[i+3]<-r)return true;return false}
  const there=(x,y,z,r)=>{for(let i=0;i<hole;i+=4)if(rims[i]*x+rims[i+1]*y+rims[i+2]*z+rims[i+3]<r)return false;return hole>0}
  const allowed=(x,y,z,r)=>{
    let e=still
    if(scale>0)e=Math.max(e,Math.max(Math.sqrt((x-ex)**2+(y-ey)**2+(z-ez)**2)-r-spread,near)/scale)
    e=Math.max(e,texel)
    if(lightScale>0)e=Math.max(e,Math.max(Math.sqrt((x-lx)**2+(y-ly)**2+(z-lz)**2)-r,near)/lightScale)
    if(soft>0){
      let away=0
      for(const p of sight)away=Math.max(away,-p[0]*x-p[1]*y-p[2]*z-p[3]-r)
      e=Math.max(e,away*soft)
    }
    return e
  }
  // What a view leaves out by a flag, in one comparison.
  const asked=LIVE|(flags&ONLY_STILL?STILL:0)|(flags&ONLY_MOVING?MOVING:0),named=asked|(flags&CASTERS?NO_SHADOW:0)
  const each=Math.max(1,ranges.reduce((n,r)=>n+r[1]-r[0],0)/looks)
  // `before`: how many there are in the ranges before this one.
  let triangles=0,clusters=0,yielding=0,items=0,before=0,k=0
  for(const [from,to] of ranges){
    const end=before+to-from
    for(;;k++){
      const stray=k*STRAY,at=each===1?k:(k+stray-Math.floor(stray))*each
      if(at>=end)break
      const b=(from+Math.floor(at-before))*INSTANCE_WORDS,flag=words[b+14]
      if((flag&named)!==asked||without>>>(flag>>>SETS)&1)continue
      const shape=shapes[words[b+12]],size=reals[b+15]
      if(!shape||!(size>0))continue
      // Where it is, or its pose.
      const s=shape.sphere,posed=(flag&POSED)!==0,X=reals[b+3],Y=reals[b+7],Z=reals[b+11]
      const x=posed?reals[b+20]:reals[b]*s[0]+reals[b+1]*s[1]+reals[b+2]*s[2]+X
      const y=posed?reals[b+21]:reals[b+4]*s[0]+reals[b+5]*s[1]+reals[b+6]*s[2]+Y
      const z=posed?reals[b+22]:reals[b+8]*s[0]+reals[b+9]*s[1]+reals[b+10]*s[2]+Z
      const r=posed?reals[b+23]:s[3]*size,more=words[b+18]>>>16&0x7fff,slack=more?fromHalf(more):0
      if(outside(x,y,z,r+slack)||there(x,y,z,r+slack))continue
      const reach=reals[b+16]
      if(reach!==0&&Math.sqrt((X-fx)**2+(Y-fy)**2+(Z-fz)**2)>=Math.abs(reach))continue
      const whole=Math.max(full,fromHalf(words[b+19]&0xffff)),t=shape.tally,levels=t.levels
      const finest=whole>0&&Math.sqrt((x-fx)**2+(y-fy)**2+(z-fz)**2)<=whole+r
      const fine=finest?0:allowed(x,y,z,r)/size,loose=posed?fine:allowed(x,y,z,-r)/size
      for(let l=0;l<levels.length;l+=3)if(levels[l]<=loose&&levels[l+1]>fine)items+=levels[l+2]*each
      const own=r*t.body
      if(finest||posed||loose<=fine*(1+LARGE)||allowed(x,y,z,-own)<=allowed(x,y,z,own)*(1+LARGE)){
        const e=placeIn(t,finest?0:posed?fine:allowed(x,y,z,own*.3)/size)
        triangles+=read(t.triangles,e)*each;clusters+=read(t.clusters,e)*each;yielding+=read(t.yielding,e)*each
        continue
      }
      const p=own*.35,share=each/PARTS.length
      for(const part of PARTS){
        const X=x+part[0]*own,Y=y+part[1]*own,Z=z+part[2]*own
        if(outside(X,Y,Z,p+slack)||there(X,Y,Z,p+slack))continue
        const e=placeIn(t,allowed(X,Y,Z,own*.2)/size)
        triangles+=read(t.triangles,e)*share;clusters+=read(t.clusters,e)*share;yielding+=read(t.yielding,e)*share
      }
    }
    before=end
  }
  return {visible:clusters,items,indices:triangles*3,yielding}
}
