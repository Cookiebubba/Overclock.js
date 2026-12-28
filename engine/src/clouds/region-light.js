import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,float,pmremTexture,positionWorld,smoothstep,vec3,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {perRender} from '../render/per-render.js'

// Every material of a scene takes the light of the sky from one picture
// around the eye. That is right for what stands near. For all that is far
// away, or far below, this puts the mean light of the country there in its
// place (region.js), so land under the clouds keeps its own light while the
// eye flies over them or through them. It is the node of the scene's
// surroundings: materials ask it for the light out of a direction, sharp or
// dull, where they would ask the picture. Far away nobody reads the picture
// any more, which is worth as much as the light of the country costs.
//
// Three matrices hold the light on the six faces of a cube, for low land
// and for the eye's height, with the eye and the heights in their last row.
// First how much of a place's light is that of the country.
const share=wgslFn(`fn countryShare(p: vec3f, a: mat4x4f, b: mat4x4f) -> f32 {
  // A step down counts four times. The light changes faster with height.
  let way = (p-vec3f(a[0].w,a[1].w,a[2].w))*vec3f(1.0,4.0,1.0);
  return smoothstep(600.0,3000.0,length(way))*b[0].w;
}`)
export const country=wgslFn(`fn countryLight(n: vec3f, y: f32, a: mat4x4f, b: mat4x4f, c: mat4x4f) -> vec3f {
  let s = n*n;
  let low = select(a[1].xyz,a[0].xyz,n.x>0.0)*s.x+select(a[3].xyz,a[2].xyz,n.y>0.0)*s.y+select(b[1].xyz,b[0].xyz,n.z>0.0)*s.z;
  let high = select(b[3].xyz,b[2].xyz,n.x>0.0)*s.x+select(c[1].xyz,c[0].xyz,n.y>0.0)*s.y+select(c[3].xyz,c[2].xyz,n.z>0.0)*s.z;
  return mix(low,high,smoothstep(a[3].w,b[1].w,y));
}`)

export class RegionLight extends T.Node{
  static get type(){return 'RegionLight'}
  constructor(){
    super('vec3')
    this.rows=[0,1,2].map(()=>perRender(new T.Matrix4()))
    this.picture=null
    this.strength=1
  }
  // Stands in for the picture that the scene has now. Three gives materials
  // a new one without building them again.
  over(texture){
    if(!this.picture)this.picture=pmremTexture(texture)
    else if(this.picture.value!==texture)this.picture.value=texture
    return this
  }
  setup({context}){
    const {picture,rows:[a,b,c]}=this
    return Fn(()=>{
      // What a material works out once for all of its light must not be
      // worked out for the first time behind a question.
      const way=vec3(context.getUV(this)).toVar(),dull=float(context.getTextureLevel(this)).toVar()
      // The dull shine of rough things gathers light from almost as wide a
      // part of the sky as what they scatter. A mirror keeps the picture.
      const far=share({p:positionWorld,a,b}).mul(smoothstep(.35,.75,dull)).toVar(),light=vec3(0).toVar()
      If(far.lessThan(1),()=>{light.assign(picture.context({getUV:()=>way,getTextureLevel:()=>dull}).mul(far.oneMinus()))})
      If(far.greaterThan(0),()=>{light.addAssign(country({n:way,y:positionWorld.y,a,b,c}).mul(far.div(Math.PI)))})
      return light
    })()
  }
  // What the scene multiplies the light of its surroundings by, to bring an
  // old picture of them up to date. This light is never old.
  against(strength){
    const k=this.strength/strength
    if(k===1)return
    this.strength=strength
    for(const {value} of this.rows)for(let i=0;i<16;i++)if(i%4<3)value.elements[i]*=k
  }
  // light: the faces +x -x +y -y +z -z at both heights, in the units of the
  // picture before "scale". Below "from" all land has the low light, and
  // from there up to "to" it turns into that of the eye's height.
  set({low,high,from,to},{eye,scale=1}){
    const faces=[...low,...high],last=[eye.x,eye.y,eye.z,from,1,to]
    this.rows.forEach((row,k)=>{
      for(let i=0;i<4;i++){
        const v=faces[k*4+i]
        for(let j=0;j<3;j++)row.value.elements[i*4+j]=v[j]*scale/this.strength
        row.value.elements[i*4+3]=last[k*4+i]??0
      }
    })
  }
}
