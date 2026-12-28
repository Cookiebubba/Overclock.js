import {Fn,If,float,vec2,vec3,vec4,mix,smoothstep,cameraWorldMatrix,positionView} from "../../node_modules/three/build/three.tsl.js"
import {layerPair,layerSample,tilePattern} from '../render/layer-sample.js'

// A square colour and normal scan. The ground already has a snow depth
// and coverage. Only sub-grid detail belongs here. Neutral accounts for
// a constant bias in the measured horizontal normal channels.
export function snowFinish({size,tint=[1,1,1],neutral=[.5,.5],relief=1,windMark=.65,melt=.75},wind=[1,0]){
  const tuple=(a,n,lo,hi)=>Array.isArray(a)&&a.length===n&&Array.from(a).every(x=>Number.isFinite(x)&&x>=lo&&x<=hi)
  if(!tuple([size],1,.05,100)||!tuple([relief,windMark],2,0,3)||!tuple([melt],1,0,1)||
     !tuple(tint,3,0,8)||!tuple(neutral,2,0,1)||!tuple(wind,2,-10000,10000)||Math.hypot(...wind)<.0001)
    throw RangeError('Invalid snow surface')
  const length=Math.hypot(...wind),along=wind.map(x=>x/length)
  return {size,tint:[...tint],neutral:[...neutral],relief,windMark,melt,along,across:[-along[1],along[0]]}
}

// Recover the gradient in the surface plane. Differentiate in view
// space to retain the millimetre scale at a distant world origin.
function snowSlope(height,n){
  const dx=cameraWorldMatrix.mul(vec4(positionView.dFdx(),0)).xyz
  const dy=cameraWorldMatrix.mul(vec4(positionView.dFdy(),0)).xyz
  const s=dy.cross(n),t=n.cross(dx),det=dx.dot(s)
  const slope=s.mul(height.dFdx()).add(t.mul(height.dFdy())).mul(det.sign().negate())
  return slope.div(det.abs().max(slope.length().mul(.82)).max(1e-12))
}

// Keep the texture gradients continuous across bare pixels. A single
// pair of gradients serves all four neighbours in the hollows.
function meltField({node,periods},at,fine,coarse,d,visible,windMark,melt){
  const rollSize=periods*.24,cupSize=periods*.195
  const gust=at.mul(vec2(.37,1)).add(fine.mul(.24)).div(rollSize)
  const base=at.mul(vec2(.89,1)).add(fine.mul(.26)).div(cupSize)
  return Fn(()=>{
    const out=vec3(0).toVar()
    const dx=base.dFdx().toVar(),dy=base.dFdy().toVar()
    const sx=gust.dFdx().toVar(),sy=gust.dFdy().toVar()
    If(visible,()=>{
      const roll=node.sample(gust).grad(sx,sy).xz.sub(.5)
      const shape=base.add(roll.mul(.074/cupSize))
      const sample=(x,y)=>node.sample(shape.add(vec2(x/cupSize,y/cupSize))).grad(dx,dy).xz.sub(.5)
      out.z.assign(sample(0,0).y)
      If(d.lessThan(42),()=>{
        // A one-pixel derivative shows each bilinear facet up close.
        // Measure across each hollow at a fixed physical spacing.
        function height(x,y){
          const h=sample(x,y)
          return h.x.mul(.063).add(h.y.sub(h.y.mul(h.y).add(.031).sqrt()).mul(.053))
        }
        const step=.032
        const du=height(-step,0).sub(height(step,0))
        const dv=height(0,-step).sub(height(0,step))
        const depth=fine.x.mul(.98).add(coarse.y.mul(.68)).add(.93).clamp(.22,1.3)
        const hollows=vec2(du,dv).mul(depth.mul(melt/(step*2)))
        const next=node.sample(gust.add(vec2(0,.047/rollSize))).grad(sx,sy).x.sub(.5)
        const breeze=next.sub(roll.x).mul(-.87*windMark)
        out.xy.assign(hollows.add(vec2(0,breeze)))
      })
    })
    return out
  })()
}

export function snowMaterial(layer,wind,noise){
  const {size,tint,neutral,relief,windMark,melt,along,across}=snowFinish(layer,wind)
  const u=vec2(...along),v=vec2(...across),offset=vec2(...neutral)
  const slope=sample=>sample.xy.sub(offset).mul(2)
  return ({p,d,n,fine,speck,coarse,icy,snow,near,detail,roughness})=>{
    const at=vec2(p.dot(u),p.dot(v))
    const fade=smoothstep(38,94,d).oneMinus()
    const visible=d.lessThan(94).and(icy.greaterThan(0))
    // Shallow grooves run with the wind. Bend and interrupt the ridges
    // with the same metre-scale features that break up the margin.
    const cups=meltField(noise,at,fine,coarse,d,visible,windMark,melt)
    const st=at.add(fine.mul(.145)).add(coarse.mul(.66)).div(size)
    const sample=layerPair(layer,st,visible,tilePattern(at,size*.72))
    const crystals=layerSample(layer.normal,st.mul(3.41).add(.32),visible.and(d.lessThan(4)))
    const tiny=smoothstep(.55,4,d).oneMinus()
    const grit=slope(sample.normal).add(slope(crystals).mul(tiny.mul(.37))).mul(relief)
    const lateral=u.mul(grit.x).add(v.mul(grit.y))
    // Loose, dirty snow remains in the hollows. The last strip next to
    // exposed rock is compacted and wetter, with a broken raised edge.
    const grains=sample.diffuse.rgb.mul(vec3(...tint))
    const cleft=smoothstep(.26,.68,grains.g).oneMinus()
    const band=icy.mul(icy.oneMinus()).mul(4)
    const broken=icy.add(band.mul(cups.z.mul(.77).add(speck.y.mul(.37)).sub(cleft.mul(.22))))
    const cover=mix(icy,smoothstep(.41,.65,broken),fade)
    const sweep=u.mul(cups.x).add(v.mul(cups.y))
    const lips=smoothstep(.24,.69,icy).mul(melt*.114)
    const bumps=snowSlope(lips,n).add(vec3(sweep.x,0,sweep.y))
    const face=vec4(vec3(lateral.x,0,lateral.y).add(bumps.mul(smoothstep(14,42,d).oneMinus())),1)
    const margin=smoothstep(0,.33,icy).mul(smoothstep(.56,.95,icy).oneMinus()).mul(fade)
    const wet=margin.mul(melt)
    const stone=near.mul(wet.mul(.43).oneMinus())
    const tintSnow=mix(snow,grains.max(vec3(.63,.7,.78)),.43)
      .mul(cups.z.min(0).mul(.46*melt).add(1)).min(.985)
    const thaw=tintSnow.mul(mix(vec3(1),vec3(.48,.53,.58),wet))
    const colour=mix(stone,mix(snow,thaw,fade),cover)
    const base=vec4(0,0,0,1)
    const bump=mix(detail,mix(base,face,fade),cover.mul(fade.mul(.06).add(.94)))
    const rough=roughness.sub(cover.mul(.26))
    return {colour,bump,roughness:mix(rough,float(.38),wet)}
  }
}
