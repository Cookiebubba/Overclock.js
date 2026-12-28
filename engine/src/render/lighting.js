import {PointLight,PointLightNode,Vector2,HalfFloatType} from "../../node_modules/three/build/three.webgpu.js"
import {If,Fn,normalView,positionViewDirection,vec2,vec4,float,rtt,screenUV,perspectiveDepthToViewZ,uniform} from "../../node_modules/three/build/three.tsl.js"

export function prepareDirect(builder){
  // When there is no preceding sun, r180 otherwise initializes these
  // lazily *inside* each cutoff branch and overwrites earlier lamps.
  normalView.toStack()
  positionViewDirection.toStack()
  builder.context.reflectedLight.directDiffuse.toStack()
  builder.context.reflectedLight.directSpecular.toStack()
}

// Only opt in for lights whose color function and direct BRDF use no
// implicit derivatives. Shadow sampling always uses the normal path.
class LocalPoint extends PointLight {}
class LocalPointNode extends PointLightNode {
  static get type(){return 'LocalPointNode'}
  setupDirect(builder){
    if(this.light.castShadow)return super.setupDirect(builder)
    prepareDirect(builder)
    const d=this.getLightVector(builder),limit=this.cutoffDistanceNode
    If(limit.lessThanEqual(0).or(d.dot(d).lessThan(limit.mul(limit))),()=>{
      builder.lightsNode.setupDirectLight(builder,this,super.setupDirect(builder))
    })
    // Already dispatched the direct term inside the range check.
    return null
  }
}

LocalPoint.registerNode(LocalPointNode)

export function localPoint(renderer,...args){
  return new LocalPoint(...args)
}

// integrate(depth) returns premultiplied RGB and opacity for the ray at
// screenUV. Both passes look up exactly the same full-size depth texels.
export function guidedVolume(camera,depth,integrate){
  const pixels=new Vector2()
  const full=uniform(new Vector2(1,1)),grid=uniform(new Vector2(1,1))
  const clip=uniform(new Vector2(camera.near,camera.far))
  const at=uv=>depth.sample(uv.mul(full).floor().add(.5).div(full)).r
  const target=rtt(integrate(at(screenUV)),1,1,{type:HalfFloatType,depthBuffer:false})
  target.value.name='Integrated atmosphere'
  const viewDepth=u=>perspectiveDepthToViewZ(u,clip.x,clip.y).negate()
  const node=Fn(()=>{
    const z=viewDepth(depth.r).toVar()
    const p=screenUV.mul(grid).sub(.5).toVar()
    const f=p.fract().toVar()
    const sum=vec4(0).toVar(),total=float(0).toVar()
    const nearest=clip.y.toVar()
    for(let y=0;y<2;y++)for(let x=0;x<2;x++){
      const uv=p.floor().add(vec2(x+.5,y+.5)).div(grid).toVar()
      const sampleZ=viewDepth(at(uv)).toVar()
      nearest.assign(nearest.min(sampleZ))
      const difference=z.sub(sampleZ).div(z.mul(.045).add(.12))
      const spatial=(x?f.x:f.x.oneMinus()).mul(y?f.y:f.y.oneMinus())
      const weight=spatial.div(difference.mul(difference).add(1)).toVar()
      total.addAssign(weight)
      sum.addAssign(target.sample(uv).mul(weight))
    }
    // A fence narrower than a grid cell can be in front of all four
    // rays. Limit background radiance and opacity together in that case.
    return sum.mul(z.div(nearest).min(1).div(total.max(1e-9)))
  })()
  return {
    node,target,
    resize(renderer,input){
      if(input)pixels.set(input.width,input.height)
      else renderer.getDrawingBufferSize(pixels)
      clip.value.set(camera.near,camera.far)
      if(full.value.equals(pixels))return
      full.value.set(Math.max(1,pixels.x),Math.max(1,pixels.y))
      const w=Math.ceil(full.value.x/2),h=Math.ceil(full.value.y/2)
      grid.value.set(w,h)
      // r187: an rtt node's own width stays as constructed; read the target.
      const rt=target.renderTarget
      if(rt.width!==w||rt.height!==h)target.setSize(w,h)
    },
    dispose(){target.dispose()}
  }
}
