import {Color,Vector4} from "../node_modules/three/build/three.webgpu.js"
import {uniform,vec3,mix,smoothstep,texture,If} from "../node_modules/three/build/three.tsl.js"

const unit=n=>Math.max(0,Math.min(1,n))
export function feedback(){
  const values=new Vector4(0,0,0,0)
  const color=uniform(new Color(0xffffff)),amount=uniform(new Vector4(0,0,0,0))
  function screen(patch){
    if(!patch){values.set(0,0,0,0);color.value.setHex(0xffffff);return}
    if(patch.tint!==undefined) color.value.set(patch.tint)
    if(patch.strength!==undefined) values.x=unit(patch.strength)
    if(patch.desaturate!==undefined) values.y=unit(patch.desaturate)
    if(patch.vignette!==undefined) values.z=unit(patch.vignette)
    if(patch.chromatic!==undefined) values.w=Math.max(-16,Math.min(16,patch.chromatic))
  }
  function apply(c,tex,st,pixel){
    const edge=st.sub(.5)
    const k=smoothstep(.02,.43,edge.dot(edge))
    const rgb=c.toVar()
    If(amount.w.abs().greaterThan(.001),()=>{
      const shift=edge.mul(amount.w.mul(2)).mul(k).mul(pixel)
      const a=texture(tex,st.add(shift)).level(0)
      const b=texture(tex,st.sub(shift)).level(0)
      const center=texture(tex,st).level(0)
      rgb.addAssign(vec3(a.r.sub(center.r),0,b.b.sub(center.b)))
    })
    const gray=rgb.dot(vec3(.2126,.7152,.0722))
    const base=mix(rgb,vec3(gray),amount.y)
    const tint=mix(vec3(1),color,amount.x)
    return base.mul(tint).mul(k.mul(amount.z).oneMinus()).max(0)
  }
  function step(enabled){
    amount.value.copy(values).multiplyScalar(+enabled)
  }
  return {apply,screen,step,values}
}

const empty={color:new Vector4(0,0,0,0),control:new Vector4(1,0,0,0)}
export function actorStyles(){
  const overrides=new WeakMap()
  function style(actor,values,material=null){
    if(!actor?.isObject3D)throw TypeError('Expected an actor')
    let slots=overrides.get(actor)
    if(!values){
      if(material)slots?.delete(material)
      else overrides.delete(actor)
      return
    }
    if(!slots)overrides.set(actor,slots=new Map())
    const v=slots.get(material)??{color:new Vector4(1,1,1,0),control:empty.control.clone()}
    if(values.color!==undefined){
      const c=new Color(values.color)
      v.color.set(c.r,c.g,c.b,v.color.w)
    }
    if(values.emission!==undefined)v.color.w=Math.max(0,values.emission)
    if(values.multiplier!==undefined)v.control.x=Math.max(0,values.multiplier)
    if(values.rim!==undefined)v.control.y=Math.max(0,values.rim)
    if(values.dissolve!==undefined)v.control.z=unit(values.dissolve)
    slots.set(material,v)
  }
  function get(object,material){
    for(let o=object;o;o=o.parent){
      const slots=overrides.get(o)
      if(slots)return slots.get(material)??slots.get(null)??empty
    }
    return empty
  }
  return {style,get,empty}
}
