import {Fn,Loop,If,Break,float,vec2,vec3,vec4,mix,fract,smoothstep,screenCoordinate,
  positionView,cameraProjectionMatrix,cameraNear,cameraFar,perspectiveDepthToViewZ,reflect} from "../node_modules/three/build/three.tsl.js"

// Project once at the origin and once for a step along the ray. One
// unit of t is the whole close march. Keep the step separate even for
// the long march, where subtracting two distant endpoints loses detail.
function screenRay(step,depth){
  const c0=cameraProjectionMatrix.mul(vec4(positionView,1)).toVar()
  const delta=cameraProjectionMatrix.mul(vec4(step,0)).toVar()
  function at(t){
    const c=c0.add(delta.mul(t))
    return c.xy.div(c.w).mul(vec2(.5,-.5)).add(.5)
  }
  const sceneZ=t=>perspectiveDepthToViewZ(depth.sample(at(t)).level(0).r,cameraNear,cameraFar)
  const rayZ=t=>positionView.z.add(step.z.mul(t))
  return {at,sceneZ,rayZ}
}

// The copy contains the opaque scene immediately before drawing the
// liquid. Return UV and trust in the hit. Zero leaves the sky reflection.
export function waterMirror(depth,n,mirror,reach,mirrorFar){
  if(!mirror)return vec3(0)
  return Fn(()=>{
    const dir=reflect(positionView.normalize(),n).normalize().toVar()
    const forward=dir.z.lessThan(-.025)
    // Stop a returning ray before it crosses the near plane.
    const far=dir.z.greaterThan(0).select(positionView.z.negate().sub(cameraNear)
      .div(dir.z.max(1e-4)).mul(.9).min(reach),float(reach))
    const {at,sceneZ,rayZ}=screenRay(dir.mul(far),depth)
    const jitter=fract(fract(screenCoordinate.xy.dot(vec2(.06711056,.00583715))).mul(52.9829189))
    const t0=float(0).toVar(),t1=float(0).toVar(),found=float(0).toVar()
    Loop({start:0,end:mirror,type:'int',condition:'<'},({i})=>{
      const t=float(i).add(jitter).div(mirror).pow2().toVar()
      const b=sceneZ(t).sub(rayZ(t))
      // Close occluders can be thin. Skip large gaps behind them.
      If(b.greaterThan(0).and(b.lessThan(t.sub(t0).mul(far).add(1.5))),()=>{
        t1.assign(t);found.assign(1);Break()
      })
      t0.assign(t)
    })
    const ratio=mirrorFar/reach
    if(mirrorFar){
      // Keep the close spacing near the bank. At longer range the
      // image changes slowly along the ray. Take two steps per octave.
      const count=Math.ceil(Math.log2(ratio)*2)
      If(found.lessThan(.5).and(forward),()=>{
        const t=float(1).toVar()
        Loop(count+1,()=>{
          const z=rayZ(t)
          If(z.negate().greaterThanEqual(cameraFar),()=>{Break()})
          // At a distant silhouette the depth can jump hundreds of
          // metres. Bracket it first, then check the refined hit.
          If(sceneZ(t).greaterThan(z),()=>{t1.assign(t);found.assign(1);Break()})
          t0.assign(t)
          t.mulAssign(ratio**(1/count))
        })
      })
    }
    If(found.greaterThan(.5),()=>{
      Loop(5,()=>{
        const m=t0.add(t1).mul(.5).toVar()
        If(sceneZ(m).greaterThan(rayZ(m)),()=>{t1.assign(m)}).Else(()=>{t0.assign(m)})
      })
      if(mirrorFar){
        // A forward ray cannot reach a foreground occluder between
        // the camera and the water, even at a depth discontinuity.
        If(t1.greaterThanEqual(1).and(sceneZ(t1).greaterThan(positionView.z)),()=>{found.assign(0)})
      }
    })
    const q=at(t1),rim=q.min(q.oneMinus())
    const limit=mirrorFar?forward.select(float(ratio),float(1)):float(1)
    // Extend the edge texel briefly outside the frame. Fading inside
    // it would put bright bands of sky across continuous terrain.
    const edge=mirrorFar?smoothstep(-.15,-.008,rim.x.min(rim.y)):smoothstep(0,.06,rim.x.min(rim.y))
    return vec3(q,found.mul(edge).mul(smoothstep(1,.8,t1.div(limit))))
  })().toVar()
}

// Depth of a ray refracted through a height field. At the solution,
// vertical travel d equals the water depth under the new XZ. Estimate
// that crossing from the slope between the origin and a trial point,
// then sample once more there. Limit each estimate on a steep drop.
// When the bed leaves the loaded window keep the last usable depth.
export function bedColumn(bedHeight,p,down,column,straight){
  const at=bedHeight(p.xz).toVar()
  const horizontal=down.xz.div(down.y.negate().max(.25))
  const initial=p.y.sub(at.x).max(0)
  const correct=d=>{
    const next=bedHeight(p.xz.add(horizontal.mul(d))).toVar()
    const depth=p.y.sub(next.x)
    const slope=initial.add(d).sub(depth).max(initial.mul(.5)).max(.0001)
    return mix(d,initial.mul(d).div(slope),next.y).toVar()
  }
  const bed=correct(correct(initial))
  // Keep a thin film at a stone sticking up through the water.
  const touch=mix(column.min(bed),bed,smoothstep(0,.12,straight))
  return mix(column,touch,at.y)
}
