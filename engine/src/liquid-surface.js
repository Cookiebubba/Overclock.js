import {waveDrift,waveSample} from './liquid-waves.js'
import {waterMirror,bedColumn} from './liquid-optics.js'
import {WaveMaterial} from './liquid-glint.js'
import {surfaceSwell,swellWash} from './liquid-swell.js'
import {sceneSoFar,colourCopy,depthCopy} from './water/scene-copy.js'
import {veiled} from './render/veil.js'
import {compiling} from './render/three-adapter.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {attribute,Fn,vec2,vec3,vec4,float,uniform,mix,smoothstep,cos,time,screenUV,positionView,positionWorld,positionLocal,normalWorld,
  cameraViewMatrix,cameraProjectionMatrix,cameraProjectionMatrixInverse,cameraWorldMatrix,getViewPosition,cameraPosition,cameraNear,cameraFar,texture,perspectiveDepthToViewZ,refract} from "../node_modules/three/build/three.tsl.js"

// Noise for the surface, made once: a tile that repeats, read with one
// sampler. Worked out per pixel instead (gradient and cell noise in the
// shader), the same patterns cost seconds of shader compiling on Direct3D,
// during which no frame is shown, and more time every frame.
//   r, b  smooth noise, PERIODS waves across the tile, about 0..1
//   g     plates: CELLS x CELLS scattered points, 1 on the lines half way
//         between two of them, falling to 0 inside the plate around each
const TILE=256,PERIODS=32,CELLS=16
let noiseTile=null
export function liquidNoise(){
  if(noiseTile)return noiseTile
  let seed=0x2545f491
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32)
  const lattice=()=>{const g=new Float32Array(PERIODS*PERIODS*2);for(let i=0;i<PERIODS*PERIODS;i++){const a=rand()*Math.PI*2;g[i*2]=Math.cos(a);g[i*2+1]=Math.sin(a)};return g}
  const smooth=(g,x,y)=>{
    const i=Math.floor(x),j=Math.floor(y),fx=x-i,fy=y-j
    const at=(a,b,dx,dy)=>{const q=((b%PERIODS)*PERIODS+a%PERIODS)*2;return g[q]*dx+g[q+1]*dy}
    const ease=t=>t*t*t*(t*(t*6-15)+10),u=ease(fx),v=ease(fy)
    const top=at(i,j,fx,fy)*(1-u)+at(i+1,j,fx-1,fy)*u,low=at(i,j+1,fx,fy-1)*(1-u)+at(i+1,j+1,fx-1,fy-1)*u
    return top*(1-v)+low*v
  }
  const first=lattice(),second=lattice(),points=new Float32Array(CELLS*CELLS*2).map(rand)
  const nearest=(x,y)=>{
    const i=Math.floor(x),j=Math.floor(y)
    let best=9,next=9
    for(let b=j-1;b<=j+1;b++)for(let a=i-1;a<=i+1;a++){
      const q=(((b+CELLS)%CELLS)*CELLS+(a+CELLS)%CELLS)*2
      const d=Math.hypot(a+points[q]-x,b+points[q+1]-y)
      if(d<best){next=best;best=d}else if(d<next)next=d
    }
    return 1-(next-best)*3.5
  }
  const bytes=new Uint8Array(TILE*TILE*4),byte=v=>Math.max(0,Math.min(255,Math.round(v*255)))
  for(let y=0,o=0;y<TILE;y++)for(let x=0;x<TILE;x++,o+=4){
    const u=(x+.5)/TILE,v=(y+.5)/TILE
    bytes[o]=byte(smooth(first,u*PERIODS,v*PERIODS)*.75+.5)
    bytes[o+1]=byte(nearest(u*CELLS,v*CELLS))
    bytes[o+2]=byte(smooth(second,u*PERIODS,v*PERIODS)*.75+.5)
    bytes[o+3]=255
  }
  const map=new T.DataTexture(bytes,TILE,TILE)
  // The same sampler also filters a periodic volume in mountain terrain.
  map.wrapS=map.wrapT=map.wrapR=T.RepeatWrapping;map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter
  map.generateMipmaps=true;map.colorSpace=T.NoColorSpace;map.needsUpdate=true
  // `smooth(p)`: p in waves; `cells(p)`: p in cells.
  // Always read with a place, sample(p). Three multiplies each place by the
  // picture's own matrix, which moves nothing here, unless the node has been
  // made with a place as well.
  return noiseTile={map,bytes,size:TILE,periods:PERIODS,cells:CELLS,node:texture(map,vec2(0))}
}

// The one surface every open liquid is drawn with. What it looks like comes
// from a row of the liquid table (liquids.js) and from how much of it the
// eye looks through, nothing else: clear where it is thin, its own colour
// where it is deep, a mirror at a glancing angle.
//
// Where it sits in the frame: after everything opaque, before everything
// else that is see-through. It reads the scene drawn so far (colour and
// depth) for what lies under it, and writes depth, so fog, haze, ambient
// occlusion and reflections that work from the finished frame treat the
// liquid as a surface. `renderOrder` -100 keeps it ahead of glass, smoke
// and particles.
//
//   row     a row of liquidTable() (or anything with the same fields)
//   flow    [x,z] metres a second the waves drift with
//   scale   size of the waves, 1 = ripples a hand wide on a pond
//   bend    how far what is underneath is displaced (0 none)
//   normal  a view-space normal node to use in place of the built-in waves
//   stack   stackTextures() of a liquid stack: the surface is lifted to the
//           stack's height, cut away where the stack is dry, its waves
//           run with the stack's flow and its foam is added. The mesh is
//           then a sheet in world space (regionSheet).
//   table   tableTexture() of the liquid table, with a stack: each pixel is
//           the liquid the stack holds there, so one sheet and one shader
//           draw water running into mud beside a lava flow. `row` is then
//           not used (pass null). `edge` is how far, in metres, the line
//           between two liquids is broken up.
//   rest    the sheet was made at the liquid's own heights (regionSheet
//           with `wet`): a vertex the stack has no liquid at or beside
//           stays there.
//
//   waves   waveTiles() (liquid-waves.js): the daylight look. The surface
//           takes its small waves from the tiles (how lively follows how
//           fast and how shallow the liquid runs: `calm` and `rough` are
//           the slopes, as a root mean square, of slack and of broken
//           water), turns rough where a pixel covers many of them, bends
//           the view down to the bed by the law of refraction, mirrors
//           what stands in or beside it by a march through the frame drawn
//           so far (`mirror` steps, 0 = sky only, `reach` metres) and
//           thins out to nothing where the liquid does. Call tick(renderer,
//           seconds) once a frame, before the scene is drawn.
//   mirrorFar   optional total distance in metres for a longer search
//           beyond `reach`, up to 16 octaves longer (0 disables it).
//
//   bedHeight   with waves on a sheet, a function from world XZ to
//           (height in metres, coverage). See landscape.groundHeight.
//
//   swell   optional visual surf over a stationary body. Supply the
//           same settings to swellSheet and draw that geometry.
//   wet     with `waves`: how bright a bed under liquid is against the same
//           bed dry (0.6); 1 leaves it as drawn
//   ripples liquidRipples() (liquid-ripples.js): rings from what falls in,
//           added to the surface's slope near the window's focus. tick()
//           steps them too: tick(renderer, seconds, [x, z] of the focus).
//
// The optional wash(point) gives adjoining materials the recent and
// fresh film weights at a world-space position on the beach.
// Returns {material, set(row), uniforms, tick, wash}. Without a table: one
// material per liquid in view; set() changes its row at any time without a
// new shader.
export function liquidSurface(row,{flow=[.12,.05],scale=1,bend=1,normal=null,stack=null,table=null,edge=.12,rest=false,
  waves=null,calm=.03,rough=.2,mirror=20,reach=60,mirrorFar=0,bedHeight=null,ripples=null,wet=.6,blend=false,swell=null,impacts=false,whitewater=0}={}){
  if(bedHeight!==null&&(!waves||stack||typeof bedHeight!=='function'))
    throw RangeError('A terrain bed needs a height function and waves without a stack')
  // Bound the long march to 32 more steps.
  if(mirrorFar!==0&&(!waves||!Number.isFinite(reach)||reach<=0||!Number.isFinite(mirrorFar)||
    mirrorFar<=reach||mirrorFar/reach>65536||!Number.isSafeInteger(mirror)||mirror<=0))
    throw RangeError('Distant reflections need waves and a longer reach than the close march')
  if(!Number.isFinite(whitewater)||whitewater<0||whitewater>1||whitewater&&(!stack||!waves))
    throw RangeError('Whitewater strength must be from zero to one on a daylight liquid stack')
  if(impacts&&(!waves||!rest||!stack||swell))throw Error('Waterfall impacts require a stationary stream with waves')
  if(swell&&(!waves||!rest||!stack))throw Error('Swell needs a static water sheet, a stack and waves')
  if(table&&!stack)throw Error('A table of liquids is read through a stack')
  const u={
    absorption:uniform(new T.Vector3()),scattering:uniform(new T.Vector3()),emission:uniform(new T.Vector3()),foam:uniform(new T.Vector3()),
    roughness:uniform(.05),ior:uniform(1.333),crust:uniform(0),foamWidth:uniform(0),waves:uniform(1),
    flow:uniform(new T.Vector2(...flow)),scale:uniform(scale),bend:uniform(bend)
  }
  let drawnWith=null
  const Surface=waves?WaveMaterial:T.MeshPhysicalNodeMaterial
  const material=new Surface({transparent:true,depthWrite:true,blending:T.NoBlending,metalness:0})
  function set(r){
    u.absorption.value.fromArray(r.absorption);u.scattering.value.fromArray(r.scattering)
    u.emission.value.fromArray(r.emission??[0,0,0]);u.foam.value.fromArray(r.foam??[.9,.9,.9])
    u.roughness.value=r.roughness??.05;u.ior.value=r.ior??1.333;u.crust.value=r.crust??0
    u.foamWidth.value=r.foamWidth??0;u.waves.value=r.waves??1
    material.ior=u.ior.value
  }
  if(row)set(row)
  // What the liquid is: one row for the whole surface, or the row of the
  // liquid the stack holds under each pixel.
  const grain=liquidNoise().node
  const clock=waves?uniform(0):time
  const surf=swell?surfaceSwell(swell,clock,grain,u.scale):null
  let k=u
  if(table){
    const p=positionWorld.xz
    const wobble=grain.sample(p.mul(7/PERIODS)).xz.mul(2).sub(1).mul(1.3*edge)
    const beside=stack.about(p.add(wobble)).x,own=stack.about(p).x
    const index=beside.greaterThan(.5).select(beside,own)
    k=table.row(surf?index.greaterThan(.5).select(index,float(surf.kind)):index)
    material.iorNode=k.ior
  }

  // Waves: four trains of sines drifting with the flow, as a slope.
  const trains=Fn(([at])=>{
    const p=at.div(u.scale)
    const d=vec2(0).toVar()
    for(const [x,z,k,w,a] of [[.8,.6,23,3.1,.016],[-.5,.87,37,4.3,.011],[.95,-.3,61,6.2,.007],[-.2,-.98,97,8.9,.004]]){
      const dir=vec2(x,z)
      d.addAssign(dir.mul(cos(p.dot(dir).mul(k).add(time.mul(w)))).mul(a*k))
    }
    return d.mul(.22)
  })
  // With a stack the liquid goes where the stack says: lifted to its
  // height, and carried by its flow. A flow that differs from place to
  // place would smear a pattern it carried for ever, so two copies are
  // carried for two seconds each, half a turn apart, and cross-faded.
  const here=stack?stack.sample(positionWorld.xz).toVar():null
  if(surf)material.positionNode=surf.position
  else if(stack&&!impacts){
    // A vertex on dry ground beside the liquid stands at the liquid's
    // height, not the ground's, or the sheet would climb the bank. The
    // store says so two cells out from the liquid. Further out (a sheet
    // of squares larger than that, or a far grid too coarse for a narrow
    // channel) a sheet made with its own heights (`rest`) keeps them; the
    // cell is then read unblended, a dry cell's ground being nothing to
    // blend a surface with.
    const own=positionLocal.xz
    material.positionNode=rest
      ?vec3(positionLocal.x,stack.about(own).x.greaterThan(.5).select(stack.cell(own).x,positionLocal.y),positionLocal.z)
      :vec3(positionLocal.x,stack.sample(own).x,positionLocal.z)
  }
  const splash=impacts?attribute('fallImpact','vec2'):null
  if(splash){
    const boil=grain.sample(positionLocal.xz.mul(2/PERIODS).add(vec2(.19,.12).mul(clock))).level(0).x
    const lift=splash.x.pow2().mul(boil.mul(.35).sub(.08))
    // The sheet was trimmed at the drops using its stored heights.
    // Keep their positions fixed as the camera changes stack level.
    material.positionNode=positionLocal.add(vec3(0,lift,0))
  }
  const driftedTiles=stack?waveDrift(positionWorld.xz,here.zw,clock):null
  const slope=stack
    ?mix(trains(driftedTiles.a),trains(driftedTiles.b),driftedTiles.wb)
    :trains(positionWorld.xz.sub(u.flow.mul(time)))
  // The daylight look: slopes from the wave tiles. x, y the slope; z how
  // much the slopes inside this pixel vary (what the mips averaged away).
  // `blend`: a cell with a film of liquid in it can hold any speed (the
  // little that is there divided by next to nothing). No liquid runs much
  // faster than three times its shallow-water wave, so that is the most
  // the look believes.
  const depthHere=surf?surf.depth:stack?here.y:null
  const speedHere=stack?(blend?here.zw.length().min(here.y.max(0).mul(9.81).sqrt().mul(3)):here.zw.length()):float(0)
  const ripple=waves?Fn(([p])=>{
    // Broken water where it runs fast for its depth (the Froude number);
    // a wave much longer than the liquid is deep cannot stand in it.
    const flowing=stack?mix(float(calm),float(rough),smoothstep(.1,.9,speedHere.div(depthHere.max(.02).mul(9.81).sqrt()))):float(calm)
    const lively=surf?flowing.add(surf.moving.mul(.036)):flowing
    const out=vec3(0).toVar()
    waves.tiles.forEach(t=>{
      const d=waveSample(t,p)
      const g=lively.mul(k.waves).mul(1/Math.sqrt(waves.tiles.length)).mul(stack?smoothstep(0,t.wavelength*.25,depthHere):1)
      out.addAssign(vec3(d.slope,d.variance.mul(g)).mul(g))
    })
    return out
  }):null
  let variance=float(0)
  let worldNormal
  // Rings from what fell in: a slope of their own, on top of the waves.
  const rings=ripples?ripples.slope(positionWorld.xz).xy.toVar():null
  if(waves){
    let r
    if(stack){
      // Two copies carried by the flow and cross-faded, as above; the sum
      // of two unlike patterns is kept as lively as one.
      const {wa,wb,norm}=driftedTiles
      const a=ripple(driftedTiles.a),b=ripple(driftedTiles.b)
      r=vec3(a.xy.mul(wa).add(b.xy.mul(wb)).div(norm.sqrt()),a.z.mul(wa.mul(wa)).add(b.z.mul(wb.mul(wb))).div(norm)).toVar()
    }else r=ripple(positionWorld.xz.sub(u.flow.mul(clock))).toVar()
    variance=surf?r.z.add(surf.variance):r.z
    const rippled=rings?r.xy.add(rings):r.xy
    const steep=surf?rippled.add(surf.slope):rippled
    // A slope that leans away from the eye further than the eye looks down
    // is the back of a wave, hidden behind its crest on a real surface. On
    // a flat sheet it would be drawn all the same, as a full mirror: the
    // lean away is held short of the line of sight.
    const away=positionWorld.xz.sub(cameraPosition.xz),level=away.length().max(1e-4),ahead=away.div(level)
    const lean=steep.dot(ahead),most=cameraPosition.y.sub(positionWorld.y).abs().div(level).mul(.6).max(1e-4)
    const s=steep.add(ahead.mul(lean.lessThan(0).select(lean.div(most).exp().oneMinus().mul(most).negate(),lean).sub(lean)))
    worldNormal=vec3(s.x.negate(),1,s.y.negate()).normalize()
  }else{
    const lively=rings?slope.mul(k.waves).add(rings):slope.mul(k.waves)
    worldNormal=vec3(normalWorld.x.sub(lively.x),normalWorld.y,normalWorld.z.sub(lively.y)).normalize()
  }
  const n=normal??cameraViewMatrix.transformDirection(worldNormal).normalize()
  material.normalNode=n

  const viewZ=q=>perspectiveDepthToViewZ(depthCopy.sample(q).r,cameraNear,cameraFar)
  // What lies under the surface, and how much liquid the eye looks through.
  const toEye=cameraPosition.sub(positionWorld).normalize()
  const down=waves?refract(toEye.negate(),worldNormal,float(1).div(k.ior)):null
  const under=Fn(()=>{
    const along=positionView.normalize().z.abs().max(.05)
    const straight=positionView.z.sub(viewZ(screenUV)).div(along).max(0)
    if(waves){
      // A refracted ray travels to the local bed. Screen colour may have
      // to fall back to the straight view at an occluder or frame edge.
      // Never use that fallback's distant depth for attenuation: at grazing
      // angles it projects a second, blue copy of the foreground object.
      const column=straight.mul(toEye.y.abs())
      const deep=bedHeight?bedColumn(bedHeight,positionWorld,down,column,straight)
        :stack?depthHere.min(column).max(0):column
      const path=deep.div(down.y.negate().max(.25)).toVar()
      const bed=positionWorld.add(down.mul(path.mul(u.bend)))
      const clip=cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(bed,1)))
      const off=clip.xy.div(clip.w.max(.05)).mul(vec2(.5,-.5)).add(.5).sub(screenUV).mul(smoothstep(0,.03,deep)).toVar()
      const room=screenUV.min(screenUV.oneMinus()),most=room.x.min(room.y).mul(.5).min(.1)
      const bound=off.mul(most.div(off.length().max(1e-5)).min(1))
      const to=screenUV.add(bedHeight?off:bound).toVar()
      // Reject samples in front or above the liquid. Blend valid colours,
      // not coordinates, so the transition never sweeps over a dry rock.
      const hit=getViewPosition(to,depthCopy.sample(to).r,cameraProjectionMatrixInverse)
      const there=cameraWorldMatrix.mul(vec4(hit,1)).y
      const valid=smoothstep(0,.04,positionWorld.y.sub(there)).mul(smoothstep(0,.035,positionView.z.sub(hit.z)))
      const edge=to.min(to.oneMinus())
      const weight=bedHeight?valid.mul(smoothstep(0,.05,edge.x.min(edge.y))):valid
      return vec4(mix(colourCopy.sample(screenUV).rgb,colourCopy.sample(to).rgb,weight),path)
    }
    const q=screenUV.add(n.xy.mul(vec2(1,-1)).mul(u.bend).mul(.06).mul(straight.min(1)).div(positionView.z.negate().max(.3))).toVar()
    const bent=positionView.z.sub(viewZ(q)).div(along)
    const path=float(straight).toVar()
    // A hit in front of the surface is not under it: look straight instead.
    q.assign(bent.greaterThan(0).select(q,screenUV))
    path.assign(bent.greaterThan(0).select(bent,straight))
    return vec4(colourCopy.sample(q).rgb,path)
  })().toVar()
  const path=under.a
  const extinction=k.absorption.add(k.scattering)
  const through=path.negate().mul(extinction).exp()
  const body=k.scattering.div(extinction.max(1e-5))
  // Foam where the liquid meets something, broken up and drifting.
  const drift=stack?positionWorld.xz:positionWorld.xz.sub(u.flow.mul(clock))
  // Two reads sliding past each other, so the pattern lives.
  const fine=drift.mul(float(14/PERIODS).div(u.scale))
  const broken=grain.sample(fine.add(vec2(.031,.017).mul(clock))).x.add(grain.sample(fine.mul(1.31).sub(vec2(.013,.029).mul(clock))).z).sub(1).mul(.8).add(.5).clamp()
  const touch=k.foamWidth.greaterThan(0).select(smoothstep(k.foamWidth.max(1e-4),0,path.sub(broken.mul(k.foamWidth).mul(.6))),0)
  // With a stack the store knows how deep the liquid is, so a short way to
  // the scene behind means something standing in it only where the store
  // says it is deep: a bank, where the bed just rises, gets no line, and
  // neither does a film too thin to froth. Slack liquid froths less; fast
  // and shallow it breaks into riffles.
  const speed=speedHere
  const line=stack?touch.mul(smoothstep(k.foamWidth,k.foamWidth.mul(3),here.y)).mul(mix(float(.35),float(1),smoothstep(.1,1,speed)))
    .add(k.foamWidth.greaterThan(0).select(smoothstep(k.foamWidth.mul(3),k.foamWidth.mul(.5),here.y).mul(smoothstep(.8,2.5,speed)).mul(smoothstep(.35,.75,broken)),0)):touch
  // (`blend`: read blended between cells, and not believed of a film: what
  // the store calls foam there comes of the same speeds out of nothing.)
  const lying=stack?(blend?stack.foam(positionWorld.xz).mul(smoothstep(.015,.06,here.y)):stack.about(positionWorld.xz).y).mul(broken.mul(.7).add(.3)):float(0)
  // Foam that drifted here (liquid-ripples.js, `foam`): the more of it, the
  // more of the broken pattern is white. Lace when thin, a raft when thick.
  const drifted=ripples?.foam?ripples.foam(positionWorld.xz).toVar():null
  const laced=drifted?smoothstep(drifted.mul(.85).oneMinus(),drifted.mul(.85).oneMinus().add(.25),broken).mul(smoothstep(0,.08,drifted)):null
  const lace=laced&&stack&&blend?laced.mul(smoothstep(.015,.06,here.y)):laced
  const froth=(lace?line.mul(broken.mul(.6).add(.4)).add(lying).add(lace):line.mul(broken.mul(.6).add(.4)).add(lying)).clamp()
  // A crust with light in the cracks.
  const plates=drift.mul(float(2.2/CELLS).div(u.scale))
  const cells=grain.sample(plates).y
  // More crust, narrower cracks; any crust at all and the light is only
  // in the cracks.
  const rim=mix(float(-.3),float(.36),k.crust)
  const glow=smoothstep(rim,rim.add(.28),cells).pow(2)
  const crusted=k.crust.mul(8).clamp()
  const cracks=mix(float(1),glow.add(.004),crusted)
  // The cooled skin itself: dark, rough rock between the cracks.
  const skin=crusted.mul(glow.oneMinus())
  const cosine=n.dot(positionView.normalize().negate()).clamp()
  const f0=k.ior.sub(1).div(k.ior.add(1)).pow2()
  const fresnel=mix(f0,float(1),cosine.oneMinus().pow(5))
  // Lit like any surface, with the body's colour where the liquid is
  // deep enough to have one: that is the light it scatters back.
  // Dry in the stack: nothing to draw.
  // (`blend` with the daylight look: drawn out to two cells from the
  // liquid, for the ground itself to cut; see `cover` below.)
  if(surf)material.maskNode=depthHere.greaterThan(.0005)
  else if(stack)material.maskNode=blend&&waves?stack.about(positionWorld.xz).x.greaterThan(.5):here.y.greaterThan(.002)
  if(waves){
    const seen=waterMirror(depthCopy,n,mirror,reach,mirrorFar)
    // Thinner than a centimetre it is a film: no mirror, no body, no line.
    // `blend`: the store knows the liquid a cell at a time, and a waterline
    // drawn from it is a staircase. The frame knows the ground a pixel at
    // a time: the liquid is shown where the ground seen lies under its
    // surface, which makes the waterline the line where the ground comes
    // up through it, and covers ground that lies a little under the
    // surface in a cell the store holds dry (too little there for it to
    // keep). That is believed beside liquid only: beyond the cells that
    // hold some, ground deeper under the surface than a wade (a drop the
    // liquid has not gone down) is left dry, and two cells out nothing is.
    let cover
    if(stack&&blend){
      const column=positionView.z.sub(viewZ(screenUV)).div(positionView.normalize().z.abs().max(.05)).max(0).mul(cameraPosition.sub(positionWorld).normalize().y.abs())
      const held=smoothstep(0,.01,depthHere),near=smoothstep(0,.02,depthHere.add(stack.beside(positionWorld.xz)))
      cover=smoothstep(.002,.02,column).mul(mix(smoothstep(.3,.1,column).mul(near),float(1),held))
    }else cover=stack?smoothstep(.002,.02,depthHere):smoothstep(.002,.02,path)
    const breaker=surf?.froth(positionWorld.xz)
    let suds=breaker?froth.max(breaker.amount):froth
    let aerated=float(0)
    if(whitewater){
      // Stored foam and drifting foam can both saturate at the same
      // rapid. Keep open windows of water between the aerated streaks.
      // Short advection intervals avoid dragging the texture across an
      // obstacle. The finer, sliding bubbles still use the regular grain.
      const direction=here.zw.div(here.zw.length().max(.1))
      const f=waveDrift(drift,direction.mul(speed.min(3).mul(.23)),clock.mul(4))
      const foamAt=p=>{
        const sample=q=>grain.sample(q.mul(2.58/PERIODS)).xz
        const step=direction.mul(.15)
        return sample(p).mul(.4).add(sample(p.add(step)).add(sample(p.sub(step))).mul(.3))
      }
      const holes=mix(foamAt(f.a),foamAt(f.b),f.wb)
      const edge=broken.sub(.5).mul(.17)
      const air=holes.x.mul(.84).add(holes.y.mul(.16)).add(edge)
      const fraction=smoothstep(.41,.665,air)
      aerated=smoothstep(.8,1.6,speed.div(depthHere.max(.02).mul(9.81).sqrt())).mul(whitewater)
      // Keep the thin line at a rock. Keep the smaller bubbles inside
      // the larger patch so that they travel as one mass.
      const mass=suds.mul(.38).add(smoothstep(.1,.58,suds).mul(.62))
      suds=mix(suds,mass.mul(fraction).max(touch.mul(suds).mul(.5)),aerated)
    }
    if(splash){
      const rush=grain.sample(drift.mul(3.3/PERIODS).add(vec2(.11,.08).mul(clock))).x
      const ring=cos(splash.y.mul(14).sub(clock.mul(7)).add(rush.mul(7)))
      const strength=splash.x.add(rush.sub(.5).mul(.64)).add(broken.sub(.5).mul(.88)).add(ring.mul(.14))
      const spit=smoothstep(.29,1.14,strength).mul(smoothstep(0,.4,splash.x))
      suds=suds.max(spit)
    }
    const white=suds.mul(cover)
    if(breaker&&!normal){
      // Light the actual lip. Fine water ripples under opaque bubbles
      // have little to do with the shape of the whitewater above them.
      const face=positionWorld.dFdy().cross(positionWorld.dFdx()).normalize()
      const up=face.y.lessThan(0).select(face.negate(),face)
      const cap=up.add(vec3(breaker.tilt.x,0,breaker.tilt.y)).normalize()
      material.normalNode=mix(n,cameraViewMatrix.transformDirection(cap),white).normalize()
    }
    // Many small waves inside one pixel: as rough as their slopes vary.
    const facets=k.roughness.pow(4).add(variance).pow(.25)
    const shade=white.mul(.61).add(.34)
    const frothTint=surf?k.foam.mul(shade):whitewater?k.foam.mul(mix(float(1),shade,aerated)):k.foam
    material.colorNode=vec4(mix(mix(body.mul(through.oneMinus()).mul(.27),frothTint,white),vec3(.035,.03,.028),skin),1)
    material.roughnessNode=mix(mix(facets,float(.7),white),float(.9),skin)
    material.waterNode=white.oneMinus().mul(skin.oneMinus())
    material.specularIntensityNode=cover
    // Where the march met something the sky is not what is mirrored.
    material.aoNode=seen.z.mul(cover).mul(white.oneMinus()).oneMinus()
    // The bed's light went down through the liquid before it came back up
    // (straight down is near enough), and a wet bed is darker than a dry one.
    const sunk=(stack?depthHere:path.mul(bedHeight?down.y.negate().max(.25):cosine)).negate().mul(extinction).exp()
    material.emissiveNode=under.rgb.mul(through).mul(sunk).mul(mix(float(1),float(wet),cover)).mul(fresnel.mul(cover).oneMinus()).mul(white.oneMinus())
      .add(veiled(colourCopy.sample(seen.xy).level(0).rgb,seen.xy).mul(seen.z).mul(fresnel).mul(cover).mul(white.oneMinus()))
      .add(k.emission.mul(cracks))
  }else{
    material.colorNode=vec4(mix(mix(body.mul(through.oneMinus()),k.foam,froth),vec3(.035,.03,.028),skin),1)
    material.roughnessNode=mix(mix(k.roughness,float(.7),froth),float(.9),skin)
    material.emissiveNode=under.rgb.mul(through).mul(fresnel.oneMinus()).mul(froth.oneMinus()).add(k.emission.mul(cracks))
  }
  // For renderers that keep a reflection target: view normal and roughness.
  material.reflectorNode=vec4(n,material.roughnessNode.max(.02))
  const transmission=stack&&waves?.tiles.length?{stack,waves,clock,calm,rough,swell:!!swell,table,uniforms:u}:null
  return {material,set,uniforms:u,transmission,wash:surf?(p=positionWorld)=>swellWash(swell,clock,p):null,
    // The wave tiles are redrawn here: once a frame, outside a render.
    // Without a renderer, the one the surface was last drawn with.
    tick(renderer,seconds=performance.now()/1000,focus=null){
      const r=renderer??drawnWith
      if(waves)clock.value=seconds
      if(r&&waves)waves.update(r,seconds)
      if(r&&ripples)ripples.update(r,seconds,focus)
    },
    mesh(geometry){
      const m=new T.Mesh(geometry,material)
      m.renderOrder=-100
      m.castShadow=false
      m.receiveShadow=!!waves
      m.onBeforeRender=renderer=>{
        if(compiling(renderer))return
        drawnWith=renderer
        sceneSoFar(renderer)
      }
      return m
    }}
}
