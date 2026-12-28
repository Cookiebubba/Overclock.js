import {Matrix3,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {uniform,vec3} from "../../node_modules/three/build/three.tsl.js"

// Linear sRGB -> XYZ -> Bradford. Do the change of white in cone
// space and fold both conversions into a single linear RGB matrix.
const cone=new Matrix3().set(
  .8951,.2664,-.1614,
  -.7502,1.7135,.0367,
  .0389,-.0685,1.0296
).multiply(new Matrix3().set(
  .41239080,.35758434,.18048079,
  .21263901,.71516868,.07219232,
  .01933082,.11919478,.95053215
))
const back=cone.clone().invert()
const white=new Vector3(1,1,1).applyMatrix3(cone)
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)

// A diffuse 18% grey in the open shade would reach 18% linear
// brightness at exposure * sky irradiance / pi = 1. At much smaller
// values the camera is set for direct light. Keep the authored white
// for those views, warm light and very weak skylight.
export function shadeTransform(out,up,exposure,strength){
  out.identity()
  if(!up)return 0
  const [r,g,b]=up
  const y=.2126*r+.7152*g+.0722*b
  if(!(b>g&&g>r&&y>0))return 0
  const cool=smooth((b-g)/(.22*y))*smooth((g-r)/(.16*y))
  const weight=strength*cool*smooth((Math.log2(y*exposure/Math.PI)+1.5)/2.65)
  if(!(weight>0))return 0
  const src=new Vector3(r/y,g/y,b/y).applyMatrix3(cone)
  const gain=(w,v)=>1+weight*(Math.min(2,w/Math.max(v,.01))-1)
  out.set(gain(white.x,src.x),0,0,0,gain(white.y,src.y),0,0,0,gain(white.z,src.z))
  out.premultiply(back).multiply(cone)
  return weight
}

export function shadeBalance(strength){
  const transform=uniform(new Matrix3())
  let up,exposure,cool,weight=0
  return {
    get cool(){return cool},
    update(sky,gain,share){
      if(sky===up&&exposure===gain&&cool===share)return
      up=sky
      exposure=gain
      cool=share
      // Use one white for the whole picture. Light spilling through a
      // canopy can require a wide aperture even with little blue cast.
      const coverage=smooth(((share??0)-.12)/.64)
      weight=shadeTransform(transform.value,up,gain,strength*coverage)
    },
    apply(rgb,y){
      const colour=transform.mul(rgb).max(0).toVar()
      const light=colour.dot(vec3(.2126,.7152,.0722))
      return colour.mul(y.div(light.max(1e-8)))
    },
    stats:()=>({strength,weight,cool:cool??null,up:up?[...up]:null})
  }
}
