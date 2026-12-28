// Generated ground: any tile of a landscape made from a seed and a
// recipe, alone and at once, the same on every machine.
//
// Only + - * / , Math.floor, Math.sqrt, Math.imul and comparisons are
// used on the way to a height (all exact by the language's rules: no
// sin, pow or exp, which engines may round differently), and a height
// is rounded to the level's quantum, so two machines hold the same
// integers. Ground decides gameplay; the GPU only draws it.
//
// A tile of level L is made from the octaves its nodes can carry (a
// wave shorter than four nodes is faded out, shorter than two left
// out), so coarse tiles are the fine ground smoothed, not aliased.
//
//   recipe {
//     seed       integer
//     span       metres: the size of the largest shapes (lowlands and ranges)
//     relief     metres from the lowest ground to the highest peaks
//     base       metres: the lowest ground
//     ridge      metres: the width of a mountain (the first ridged wave)
//     erosion    0..2: how much steep ground loses its small shapes (gullies below smooth ridges)
//     materials  [{name, height:[a,b,c,d], slope:[a,b,c,d], wet:[a,b,c,d], weight}]
//                a material's weight at a place is the product of its
//                trapezoids (0 below a, 1 from b to c, 0 above d; any
//                may be left out) over height in metres, slope as rise
//                over run and wetness 0..1
//   }
import {quarterBounds,tileSpans} from './patch-heights.js'
import {BORDER,slopingTile} from './codec.js'

import {noise} from './noise.js'
import {watershed} from './watershed.js'
const clamp01=v=>v<0?0:v>1?1:v,smooth=v=>{v=clamp01(v);return v*v*(3-2*v)}

// A ridge's crest is rounded over this much of the noise's range: with a sharp crest the slope turns
// over at once there, the damping of every finer octave jumps with it, and the ground tears along the crest.
const CREST=.06
// The mean of a ridged octave.
const MEAN=.69
// The mean of a rolling one.
const ROLL=.35
export const DEFAULTS={seed:1,span:48000,relief:2600,base:300,ridge:9000,erosion:1,materials:[{name:'ground'}]}
function rangeSource(recipe){
  const o=new Float64Array(3)
  const r={...DEFAULTS,...recipe},{seed,span,relief,base,ridge,erosion}=r
  const out=new Float64Array(4)
  // out[0] height in metres, out[1] the slope the left-out octaves would add (squared), out[2] wetness 0..1,
  // out[3] metres the left-out octaves can add or take. step: metres between the nodes asked for.
  const sample=(x,z,step)=>{
    // Where the ranges stand: 0 lowland, 1 mountains.
    const range=smooth(.5+1.6*(noise(x/span,z/span,seed)+.5*noise(2.03*x/span+7.1,2.03*z/span-3.7,seed+1)))
    const lift=.12+.88*range
    // Ridged octaves; each is damped where the ones before it are steep.
    // Mountains are ridged; lowland rolls (a ridge alone on a plain is a wall).
    const mean=ROLL+(MEAN-ROLL)*range
    let sum=0,dx=0,dz=0,amp=.5,px=x/ridge,pz=z/ridge,wave=ridge,lost=0,total=0,slack=0
    for(let k=0;k<20&&wave>.5;k++){
      const fade=clamp01(wave/(2*step)-1),damp=1/(1+erosion*(dx*dx+dz*dz))
      if(fade>0){
        const n=noise(px,pz,seed+16+k,o),m=Math.sqrt(n*n+CREST*CREST),s=1.4*n/m,v=1-1.4*(m-CREST),w=range*v*v+(1-range)*(ROLL+.5*n),g=(1-range)*.5-range*2*v*s
        sum+=amp*damp*(fade*w+(1-fade)*mean)
        dx+=g*o[1]*amp*2;dz+=g*o[2]*amp*2
      }else sum+=amp*damp*mean // An octave too fine for these nodes adds what it adds on average.
      if(fade<1){const g=amp*(1-fade)*damp*lift*relief/wave*2.2;lost+=g*g;slack+=amp*(1-fade)*damp}
      total+=amp
      const qx=.8*px-.6*pz,qz=.6*px+.8*pz
      px=2*qx+11.3;pz=2*qz-5.9;amp*=.42;wave*=.5
    }
    out[0]=base+relief*lift*sum/total*1.35
    out[1]=lost
    out[3]=relief*lift*slack/total*1.35
    out[2]=clamp01(.5+.9*noise(x/(span*.37)+31.7,z/(span*.37)+12.9,seed+7)+.25*(1-range))
    return out
  }
  return {recipe:r,sample,
    height:(x,z,step=.5)=>sample(x,z,step)[0],
    // Heights are never outside this.
    range:[base-1,base+relief*1.4]}
}

// A caller may supply a field with the same sample/range contract.
// Tile borders, control filtering, quantisation and bounds stay here.
export function generator(recipe,source=recipe?.type==='watershed'?watershed(recipe):rangeSource(recipe)){
  const {sample}=source
  const trap=(t,v)=>!t?1:v<=t[0]||v>=t[3]?0:v<t[1]?(v-t[0])/(t[1]-t[0]):v>t[2]?(t[3]-v)/(t[3]-t[2]):1
  return {...source,
    // One tile. q: the level's quantum; control: {texels, gutter} or null; mask(x, z): 0..1, how much of
    // `under` (heights in metres on the tile's bordered grid) and of its control page (`ids`) to keep.
    // Returns the bordered Uint16 grid, base and optional slope in quanta,
    // unrounded min/max (metres), and control (Uint8Array or null).
    tile({L,x,z,tile,cell,origin,q,control=null,mask=null,under=null,ids=null,spans=false}){
      const blocks=spans?tileSpans(tile):null
      const step=cell*2**L,side=tile+1+2*BORDER,cs=control?tile/control.texels:1,g=control?.gutter??0
      const pad=control?Math.max(BORDER,g*cs+1):BORDER,wide=tile+1+2*pad
      const x0=origin[0]+x*tile*step,z0=origin[1]+z*tile*step
      // If the field already knows its four habitat bytes before a
      // slope is available, keep them on this pass through the nodes.
      const direct=control?.format==='habitat'&&source.weights
      const habitat=control?.format==='habitat'&&!direct
      if(control?.format==='habitat'&&(!direct&&!source.biome||cs!==1||g||mask))throw Error('Habitat pages need a generated weight at every height node')
      let page=direct?new Uint8Array((tile+1)**2*4):null
      const pack=habitat&&source.recipe.climate.drifts?new Float32Array(wide*wide):null
      const ice=habitat&&source.recipe.climate.glaciers?new Float32Array(wide*wide):null
      const loose=habitat&&(ice&&source.recipe.climate.glaciers.moraine||source.recipe.range?.talus?.depth)?new Float32Array(wide*wide):null
      // A thin scatter leaves some of the bed exposed. At 52 cm
      // even the raised ledges are buried. Share the edge nodes of
      // adjoining pages. Most tiles have no deposit to send at all.
      const soil=loose?{}:null
      const sediment=loose&&control.sediment,channels=control?.snowDust?2:1
      const pitch=tile/2+1
      let blanket,apron
      const bank=habitat?new Float32Array(wide*wide):null
      const h=new Float32Array(wide*wide),lost=control&&!direct?new Float32Array(wide*wide):null,wet=lost?new Float32Array(wide*wide):null
      for(let j=0,k=0;j<wide;j++)for(let i=0;i<wide;i++,k++){
        const s=sample(x0+(i-pad)*step,z0+(j-pad)*step,step,soil)
        blocks?.include(i-pad,j-pad,s)
        if(pack)pack[k]=s[9]
        if(ice)ice[k]=s[10]
        if(loose)loose[k]=soil.cover
        if(sediment&&soil.cover>0){
          const a=i-pad,b=j-pad
          if(!((a|b)&1)&&a>=0&&b>=0&&a<=tile&&b<=tile){
            if(!blanket)blanket=new Uint8Array(pitch*pitch*channels)
            const cell=b/2*pitch+a/2,at=cell*channels
            if(soil.talus){
              apron??=new Float32Array(pitch*pitch)
              apron[cell]=soil.talus
            }
            blanket[at]=Math.round(255*soil.moraine)
            if(channels===2)blanket[at+1]=Math.round(255*(s[13]??0))
          }
        }
        h[k]=s[0];if(lost){lost[k]=s[1];wet[k]=s[2];if(bank)bank[k]=s[5]}
        if(direct&&i>=pad&&j>=pad&&i<=pad+tile&&j<=pad+tile)
          direct(s,page,((j-pad)*(tile+1)+i-pad)*4)
      }
      const m=new Float64Array(side*side)
      let lo=Infinity,hi=-Infinity
      for(let j=0,k=0;j<side;j++)for(let i=0;i<side;i++,k++){
        let v=h[(j-BORDER+pad)*wide+i-BORDER+pad]
        if(mask){const t=mask(x0+(i-BORDER)*step,z0+(j-BORDER)*step);if(t>0)v+=(under[k]-v)*t}
        m[k]=v;if(v<lo)lo=v;if(v>hi)hi=v
      }
      const b=Math.floor(lo/q)
      if(recipe?.type==='green'&&!(Number.isFinite(b)&&Math.round(hi/q)-b<=65535))
        throw RangeError('Green biome tile exceeds the height range. Reduce the change in elevation between neighbours.')
      const tilted=recipe?.type==='watershed'&&Math.round(hi/q)-b>65535?slopingTile(m,side,q):null
      const heights=tilted?.heights??new Uint16Array(side*side)
      if(!tilted)for(let k=0;k<m.length;k++)heights[k]=Math.min(65535,Math.round(m[k]/q)-b)
      if(habitat){
        // One set of continuous weights on the same grid as the heights.
        // Include BOTH edges. The texture can be filtered and morphed
        // exactly like the normal, even on the outermost shared node.
        const ps=tile+1,b={},e=.5/step
        page=new Uint8Array(ps*ps*4)
        for(let j=0,at=0;j<ps;j++)for(let i=0;i<ps;i++){
          const k=(j+pad)*wide+i+pad,dx=(h[k+1]-h[k-1])*e,dz=(h[k+wide]-h[k-wide])*e
          const slope=Math.sqrt(dx*dx+dz*dz+lost[k])
          // A coarse fan can touch the wall that supplied it. Retain
          // the rock projection on steep faces. Both neighbouring
          // tiles have the same centred gradient on a shared edge.
          if(apron&&!((i|j)&1)){
            const p=j/2*pitch+i/2
            const settled=apron[p]*smooth((1.45-slope)/.72)
            blanket[p*channels]=Math.max(blanket[p*channels],Math.round(255*settled))
          }
          source.biome(x0+i*step,z0+j*step,h[k],slope,-dz/Math.sqrt(1+slope*slope),wet[k],bank[k],b,pack?.[k],step,ice?.[k],loose?.[k])
          page[at++]=Math.round(255*b.forest)
          // Rock and snow together already mean barren to the cover
          // shader. Their overlap carries the fraction of glacier in
          // the frozen surface without another page or texture sample.
          const glacier=ice?Math.min(1,ice[k]*.25,b.snow):0
          page[at++]=Math.round(255*(b.rock+glacier))
          page[at++]=Math.round(255*b.snow)
          page[at++]=Math.round(255*b.shore)
        }
      }else if(control&&!direct){
        const {texels,materials}=control,ps=texels+2*g,M=materials.length,w=new Float64Array(M),d=Math.max(1,cs>>1),e=1/(2*d*step)
        page=new Uint8Array(ps*ps*4)
        for(let j=0;j<ps;j++)for(let i=0;i<ps;i++){
          const at=(j*ps+i)*4,wx=x0+(i-g+.5)*cs*step,wz=z0+(j-g+.5)*cs*step,t=mask?mask(wx,wz):0
          if(t>.5&&ids){page[at]=ids[at];page[at+1]=ids[at+1];page[at+2]=ids[at+2];page[at+3]=Math.round(t*255);continue}
          const k=(Math.floor((j-g+.5)*cs)+pad)*wide+Math.floor((i-g+.5)*cs)+pad
          const sx=(h[k+d]-h[k-d])*e,sz=(h[k+d*wide]-h[k-d*wide])*e,slope=Math.sqrt(sx*sx+sz*sz+lost[k])
          let a=0,c=-1
          for(let n=0;n<M;n++){const r=materials[n];w[n]=(r.weight??1)*trap(r.height,h[k])*trap(r.slope,slope)*trap(r.wet,wet[k]);if(w[n]>w[a])a=n}
          for(let n=0;n<M;n++)if(n!==a&&w[n]>0&&(c<0||w[n]>w[c]))c=n
          page[at]=a;page[at+1]=c<0?a:c;page[at+2]=c<0?0:Math.round(255*w[c]/(w[a]+w[c]));page[at+3]=Math.round(t*255)
        }
      }
      return {heights,base:tilted?.base??b,...tilted&&{slope:tilted.slope},min:lo,max:hi,quarters:quarterBounds(m,tile,BORDER),control:page,...blocks&&{spans:blocks.finish(source.range)},...blanket&&{sediment:blanket}}
    }}
}

// How much of a designed patch to keep at a place: 1 well inside its rectangle, 0 outside, easing over `falloff` metres inside the rim.
export const patchMask=({rect:[x0,z0,x1,z1],falloff})=>(x,z)=>smooth(Math.min(x-x0,x1-x,z-z0,z1-z)/falloff)
