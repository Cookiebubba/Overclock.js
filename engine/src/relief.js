import { Fn, If, Loop, Break, float, vec2, vec3, uv, parallaxDirection, texture, mix,
  smoothstep, positionWorld, cameraPosition, normalMap } from "../node_modules/three/build/three.tsl.js"

// r180's WGSL builder omits the layer argument for explicit array LOD
// and gradients. Limit the workaround to these three samples.
export function layered(node) {
  const original=node.generateSnippet
  node.generateSnippet=function(builder,name,st,level,bias,layer,compare,grad){
    if(builder.renderer.backend.isWebGPUBackend && layer!=null) {
      const args=[name,name+'_sampler',st,layer]
      if(level!=null) return 'textureSampleLevel( '+[...args,level].join(', ')+' )'
      if(grad) return 'textureSampleGrad( '+[...args,...grad].join(', ')+' )'
    }
    return original.apply(this,arguments)
  }
  return node
}

// Height occupies B in the packed XY/height/roughness layers. Recover positive
// tangent Z after filtering so a recessed mortar pixel never flips its normal.
export function surfaceNormal(texel,strength) {
  const xy=texel.rg.mul(2).sub(1)
  const z=xy.dot(xy).oneMinus().max(.035).sqrt()
  return normalMap(vec3(xy,z).mul(.5).add(.5),vec2(strength))
}

// Trace from the top of the stones. Interpolate the last two height samples
// across the first intersection, then fade the displacement before the horizon.
export function stoneSurface(maps,layer,noise,controls,steps) {
  const stone=layer.equal(0).or(layer.equal(8)).or(layer.equal(9))
    .or(layer.equal(5)).or(layer.equal(1)).toFloat()
  const strength=stone.mul(controls.parallax).mul(controls.surfaceMaps)
  const plane=positionWorld.xz.add(positionWorld.y.mul(vec2(.72,.43)))
  const drift=texture(noise,plane.mul(.132)).rg.sub(.5)
  const coord=uv().add(drift.mul(.013).mul(strength))
  const range=cameraPosition.sub(positionWorld).length()
  const amount=smoothstep(4,18,range).oneMinus().mul(strength)
  const extent=mix(.012,.018,layer.equal(0).toFloat()).mul(amount)
  const read=(i,p)=>maps.read?maps.read(i,p):texture(maps[i],p)
  const uvHit=traceHeight(coord,extent,amount,maps.width??maps[1].image.width,steps,
    (p,lod)=>layered(read(1,p).depth(layer).level(lod)).b,parallaxDirection,controls.fineRelief)
  const sample=t=>layered(read(t,uvHit).depth(layer).grad(uv().dFdx(),uv().dFdy()))
  const color=sample(0),detail=sample(1)
  const joint=smoothstep(.09,.56,detail.b).oneMinus().mul(strength)
  return {color,detail,joint,stone}
}

export function traceHeight(coord,extent,amount,width,steps,sampleHeight,direction=parallaxDirection,refine,grouped=false){
  return Fn(()=>{
    const ray=direction.toVar()
    const start=coord.toVar()
    const result=vec2(start).toVar()
    const dx=uv().dFdx(),dy=uv().dFdy()
    const footprint=dx.dot(dx).max(dy.dot(dy)).mul(width.isNode?width.mul(width):width**2)
    const lod=footprint.max(1).log2().mul(.5).sub(.5).max(0).toVar()
    const sweep=ray.xy.mul(extent.div(ray.z.abs().max(.26))).toVar()
    If(amount.greaterThan(.001),()=>{
      const previous=float(1).toVar(),below=float(0).toVar()
      const high=float(1).toVar(),widthT=float(1/steps).toVar()
      if(grouped&&(steps+1)%3===0)Loop((steps+1)/3,({i})=>{
        // Issue three independent lookups before testing the bracket.
        const base=float(i).mul(3)
        const t=vec3(base,base.add(1),base.add(2)).div(steps).toVar()
        const read=u=>sampleHeight(start.sub(sweep.mul(u)),lod).add(u).oneMinus()
        const g=vec3(read(t.x),read(t.y),read(t.z)).toVar()
        If(g.x.min(g.y).min(g.z).lessThanEqual(0),()=>{
          const x=g.x.lessThanEqual(0),y=g.y.lessThanEqual(0)
          high.assign(x.select(t.x,y.select(t.y,t.z)))
          below.assign(x.select(g.x,y.select(g.y,g.z)))
          previous.assign(x.select(previous,y.select(g.x,g.y)))
          Break()
        })
        previous.assign(g.z)
      })
      else Loop(steps+1,({i})=>{
        const t=float(i).div(steps)
        const h=sampleHeight(start.sub(sweep.mul(t)),lod)
        const gap=h.add(t).oneMinus().toVar()
        If(gap.lessThanEqual(0),()=>{
          high.assign(t)
          below.assign(gap)
          Break()
        })
        previous.assign(gap)
      })
      // Search only the first crossing. Keep the interval bracketed
      // before doing the secant interpolation on the last two heights.
      // Run outside the coarse loop to avoid divergent nested loops.
      if(refine)If(refine.greaterThan(0).and(amount.greaterThan(.2)),()=>{
        Loop(4,()=>{
          widthT.mulAssign(.5)
          const t=high.sub(widthT).toVar()
          const h=sampleHeight(start.sub(sweep.mul(t)),lod)
          const gap=h.add(t).oneMinus().toVar()
          If(gap.lessThanEqual(0),()=>{
            high.assign(t)
            below.assign(gap)
          }).Else(()=>{previous.assign(gap)})
        })
      })
      const f=below.negate().div(previous.sub(below).max(.0001)).clamp()
      result.assign(start.sub(sweep.mul(high.sub(f.mul(widthT)))))
    })
    return result
  })()
}
