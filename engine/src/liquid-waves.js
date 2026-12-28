import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,Loop,vec2,vec4,uniform,uniformArray,uv,sin,fract,texture} from "../node_modules/three/build/three.tsl.js"

// Small waves for any liquid surface: a few square tiles that repeat, each
// holding its own band of wavelengths, summed in the surface shader.
//
// Why tiles of a spectrum and not a handful of sine trains: a few trains
// interfere into a lattice the eye finds at once near the camera, and far
// away, where a wave is smaller than a pixel, they alias into rings. Here
// every tile carries dozens of waves of scattered direction and length, the
// tiles have sizes that share no simple ratio and are turned against each
// other, so no pattern repeats in step; and each tile is stored as slopes
// AND squared slopes with a full mip chain, so that a pixel covering many
// waves reads their mean slope and how much they vary: the surface turns
// rough with distance instead of flickering (LEAN mapping, Olano and Baker
// 2010; the layout of odd tile sizes follows the Swash demo by Zicore, MIT,
// whose wind waves use an inverse FFT; nothing of its code is in here).
//
// The waves of a tile are summed directly in a fragment shader (one cosine
// a wave a texel), not by an inverse FFT: every wave vector is a whole
// number of cycles across the tile, so the tile repeats exactly, and a few
// dozen waves a tile is what ripples on a river or pond need. An ocean,
// with thousands of waves and displaced geometry, wants the FFT; it would
// replace `waveTiles` behind the same textures.
//
// Deterministic and visual only: the tiles are a pure function of
// (seed, options, seconds). Nothing here is gameplay state.

export const WAVE_LOOP=512 // seconds after which every wave is back where it began

// The waves of each tile, in plain numbers (no GPU; runs in Node).
//   tiles    edge of each tile in metres, longest first
//   count    waves a tile
//   cycles   [fewest, most] cycles of a wave across its tile
//   wind     [x,z] direction the waves run towards; spread 0 = every
//            direction alike, 1 = mostly downwind
//   depth    metres of liquid the wave speeds are worked out for
//   tension  surface tension over density (m3/s2; water 7.4e-5), so that
//            ripples shorter than 17 mm run faster than longer ones
// Returns [{size, turn, count, waves, slopes, wavelength}]: `waves` holds
// (2 pi m, 2 pi n, omega, phase) a wave, `slopes` its slope amplitude along
// the tile's x and z; a tile's slopes have unit variance in total.
export function waveSpectrum({tiles=[7.3,1.637,.41],count=40,cycles=[4,20],seed=1,wind=[1,0],spread=0,depth=.5,gravity=9.81,tension=7.4e-5}={}){
  let s=(seed>>>0)||1
  const rand=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/2**32)
  const TURNS=[.37,-.61,1.12,-1.43,.83,-.19]
  const heading=Math.atan2(wind[1],wind[0])
  return tiles.map((size,t)=>{
    const turn=TURNS[t%TURNS.length],waves=new Float32Array(count*4),slopes=new Float32Array(count*4),seen=new Set()
    let power=0
    for(let i=0;i<count;){
      // Lengths spread evenly over the octaves, the way the slopes of
      // short water waves are (a saturated spectrum).
      const c=cycles[0]*(cycles[1]/cycles[0])**rand(),a=rand()*Math.PI*2
      const m=Math.round(c*Math.cos(a)),n=Math.round(c*Math.sin(a))
      if((!m&&!n)||seen.has(m+','+n))continue
      // Nor its mirror: the two would stand still together, not run.
      seen.add(m+','+n);seen.add(-m+','+-n)
      const k=2*Math.PI*Math.hypot(m,n)/size
      // Whole turns in WAVE_LOOP seconds, so time can wrap there.
      const omega=Math.max(1,Math.round(Math.sqrt((gravity*k+tension*k**3)*Math.tanh(k*depth))*WAVE_LOOP/(2*Math.PI)))*2*Math.PI/WAVE_LOOP
      // In the tile's own frame the wind is turned back by the tile's turn.
      const along=Math.cos(Math.atan2(n,m)+turn-heading),weight=(1-spread)+spread*Math.max(0,along)**2*2
      waves.set([2*Math.PI*m,2*Math.PI*n,omega,rand()*Math.PI*2],i*4)
      slopes.set([weight*m/Math.hypot(m,n),weight*n/Math.hypot(m,n),0,0],i*4)
      power+=weight*weight/2
      i++
    }
    const norm=1/Math.sqrt(power)
    for(let i=0;i<count*4;i++)slopes[i]*=norm
    return {size,turn,count,waves,slopes,wavelength:size/Math.sqrt(cycles[0]*cycles[1])}
  })
}

// Slope of one tile at (u,v) and `seconds`, on the CPU: the reference the
// shader is tested against.
export function waveSlope(tile,u,v,seconds){
  let x=0,z=0
  for(let i=0;i<tile.count;i++){
    const o=i*4,w=-Math.sin(u*tile.waves[o]+v*tile.waves[o+1]+tile.waves[o+3]-tile.waves[o+2]*seconds)
    x+=tile.slopes[o]*w;z+=tile.slopes[o+1]*w
  }
  return [x,z]
}

// The tiles on the GPU.
//   size   texels along a tile's edge (256; 128 on weak devices)
//   every  redraw the tiles every n-th update (1; 2 halves the cost)
// Returns {tiles:[{size, turn, wavelength, node}], update(renderer, seconds),
// dispose()}. A tile's texture: r, g slope along its x and z; b, a those
// squared; repeating, with mips. Call update once a frame, outside a render.
// The slope the eye can see (plain numbers; the surface's shader does the
// same). `slope` [x, z] of the surface, `ahead` [x, z] the level direction
// the eye looks along (unit length), `down` how steeply it looks down (drop
// over level distance). A slope that leans away from the eye further than
// that is the back of a wave, hidden behind its crest: the lean away is
// held to `share` of the line of sight, so the facet never turns its back.
export function seenSlope(slope,ahead,down,share=.6){
  const lean=slope[0]*ahead[0]+slope[1]*ahead[1],most=Math.max(Math.abs(down)*share,1e-4)
  const kept=lean<0?-most*(1-Math.exp(lean/most)):lean
  return [slope[0]+ahead[0]*(kept-lean),slope[1]+ahead[1]*(kept-lean)]
}

// How much of the liquid's look a point of the surface gets under `blend`
// (plain numbers; the surface's shader does the same). `column`: how far
// the ground seen lies under the surface (metres); `depth`: what the store
// holds there, blended between cells; `beside`: the same a cell away on
// four sides, summed. Nothing where the ground is at the surface; all of
// it over ground a finger under, where the store holds liquid; beside
// that, only over ground less than a wade under, and nothing two cells out.
export function shownCover(column,depth,beside){
  const step=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
  const held=step(0,.01,depth),near=step(0,.02,depth+beside),shallow=1-step(.1,.3,column)
  return step(.002,.02,column)*(shallow*near*(1-held)+held)
}
// The speed the look believes of liquid `depth` deep: no more than three
// times its shallow-water wave (a film holds any speed in the store).
export const believedSpeed=(speed,depth)=>Math.min(speed,3*Math.sqrt(9.81*Math.max(0,depth)))

export function waveTiles(options={}){
  const {size=256,every=1,...rest}=options
  const spec=waveSpectrum(rest),seconds=uniform(0)
  let updates=0
  const tiles=spec.map(tile=>{
    const target=new T.RenderTarget(size,size,{type:T.HalfFloatType,format:T.RGBAFormat,depthBuffer:false,generateMipmaps:true,
      minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter,wrapS:T.RepeatWrapping,wrapT:T.RepeatWrapping,anisotropy:8,colorSpace:T.NoColorSpace})
    target.texture.name='wave tile '+tile.size
    const vecs=a=>Array.from({length:tile.count},(_,i)=>new T.Vector4(a[i*4],a[i*4+1],a[i*4+2],a[i*4+3]))
    const waves=uniformArray(vecs(tile.waves),'vec4'),slopes=uniformArray(vecs(tile.slopes),'vec4')
    const material=new T.NodeMaterial()
    material.fragmentNode=Fn(()=>{
      const s=vec2(0).toVar()
      Loop({start:0,end:tile.count,type:'int',condition:'<'},({i})=>{
        const w=waves.element(i)
        s.subAssign(slopes.element(i).xy.mul(sin(uv().dot(w.xy).add(w.w).sub(w.z.mul(seconds)))))
      })
      return vec4(s,s.mul(s))
    })()
    return {...tile,target,texture:target.texture,quad:new T.QuadMesh(material)}
  })
  return {tiles,spec,seconds,
    update(renderer,time){
      if(updates++%every)return
      seconds.value=((time%WAVE_LOOP)+WAVE_LOOP)%WAVE_LOOP
      const before=renderer.getRenderTarget()
      for(const t of tiles){renderer.setRenderTarget(t.target);t.quad.render(renderer)}
      renderer.setRenderTarget(before)
    },
    dispose(){for(const t of tiles){t.target.dispose();t.quad.material.dispose()}}}
}

// One coordinate system for the visible ripples and their image on a
// receiver. Two copies of the moving tile reset out of phase. The
// normalized weights keep the variance constant during the hand-off.
export function waveDrift(p,flow,seconds){
  const phase=fract(seconds.mul(.5)),second=fract(seconds.mul(.5).add(.5))
  const a=p.sub(flow.mul(phase.mul(2)))
  const b=p.sub(flow.mul(second.mul(2))).add(vec2(3.7,1.9))
  const wb=phase.mul(2).sub(1).abs(),wa=wb.oneMinus()
  const norm=wa.mul(wa).add(wb.mul(wb))
  return {a,b,wa,wb,norm}
}

export function waveSample(tile,p){
  const c=Math.cos(tile.turn),s=Math.sin(tile.turn)
  const t=texture(tile.texture,vec2(p.x.mul(c).add(p.y.mul(s)),p.y.mul(c).sub(p.x.mul(s))).div(tile.size))
  const slope=vec2(t.x.mul(c).sub(t.y.mul(s)),t.x.mul(s).add(t.y.mul(c)))
  const variance=t.z.sub(t.x.mul(t.x)).add(t.w.sub(t.y.mul(t.y))).max(0)
  return {slope,variance}
}
