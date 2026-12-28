import * as T from "../node_modules/three/build/three.webgpu.js"
import { Fn,If,uniform,vec2,vec3,vec4,texture,screenUV,positionView,uv } from "../node_modules/three/build/three.tsl.js"

// Render the actual skinned vertices again. The team pass never replaces
// materials on caller-owned meshes or reparents an actor.
export function silhouettes(game,depth) {
  const mask=new T.RenderTarget(1,1,{type:T.HalfFloatType})
  const texel=uniform(new T.Vector2())
  const active=uniform(0)
  const styles=new WeakMap()
  const value=uniform(new T.Vector4()).onObjectUpdate(({object})=>styles.get(object))
  const material=new T.NodeMaterial()
  const z=texture(depth,screenUV).z
  const visible=value.w.lessThan(0).or(z.lessThan(.001)).or(positionView.z.negate().lessThanEqual(z.add(.025)))
  material.fragmentNode=vec4(value.rgb,value.w.abs()).mul(visible.toFloat())
  material.side=T.DoubleSide
  const outline=Fn(()=>{
    const result=vec3(0).toVar()
    const p=uv()
    If(active.greaterThan(0),()=>{
      const center=texture(mask.texture,p).level(0)
      const strongest=vec4(0).toVar()
      const cover=strongest.w
      for(const d of [1,3,5]){
        for(let j=0;j<8;j++){
          const a=j*Math.PI/4
          const at=p.add(vec2(Math.cos(a)*d,Math.sin(a)*d).mul(texel))
          const sample=texture(mask.texture,at).level(0).toVar()
          const amount=sample.w.sub(d).add(1).clamp()
          If(amount.greaterThan(cover),()=>{strongest.assign(vec4(sample.rgb,amount))})
        }
      }
      result.assign(strongest.rgb.mul(cover).mul(center.w.clamp().oneMinus()))
    })
    return result
  })()
  const color=new T.Color()
  function draw(r,camera,enabled) {
    active.value=0
    if(!enabled || !game.actors.visible || !game.outlines.size)return
    active.value=1
    const prior=r.getRenderObjectFunction()
    const alpha=r.getClearAlpha()
    r.getClearColor(color)
    try{
      r.setClearColor(0,0)
      r.setRenderTarget(mask)
      r.setRenderObjectFunction((object,scene,eye,geometry,_,group,lights,clip)=>{
        let ancestor=object
        while(ancestor && !game.outlines.has(ancestor))ancestor=ancestor.parent
        if(!ancestor || !object.isMesh)return
        styles.set(object,game.outlines.get(ancestor))
        r.renderObject(object,scene,eye,geometry,material,group,lights,clip,'teams')
      })
      r.render(game.actors,camera)
    }finally{
      r.setRenderObjectFunction(prior)
      r.setClearColor(color,alpha)
    }
  }
  return {draw,outline,resize(w,h){texel.value.set(1/w,1/h);mask.setSize(w,h)},
    dispose(){mask.dispose();material.dispose()}}
}
