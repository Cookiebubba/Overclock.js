import * as T from "../../node_modules/three/build/three.webgpu.js"
import {attribute,float,int,smoothstep,texture,uniformArray,varying,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {colourPass} from '../render/three-adapter.js'
import {perRender} from '../render/per-render.js'
import {floorProfiles,floorReach} from './forest-floor.js'

export function forestCoverSettings(input,limit=8192){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid forest cover')
  const {pixels=2048,shade=.7,tint=[.48,.71,.5]}=input
  if(!Number.isSafeInteger(pixels)||pixels<16||pixels>limit||
    !Number.isFinite(shade)||shade<0||shade>1||!Array.isArray(tint)||tint.length!==3||
    ![...tint].every(x=>Number.isFinite(x)&&x>=0&&x<=3))throw RangeError('Invalid forest cover')
  return {pixels,shade,tint:[...tint]}
}

// A coarse continuation of the local forest floor. Project the same
// crown profiles from above using the resident stand's instance buffers.
// The strongest contribution wins per channel, as in the local mask.
export function forestCover(renderer,{radius,size,models},floor,settings){
  const options=forestCoverSettings(settings,renderer.backend.device.limits.maxTextureDimension2D)
  const {pixels}=options
  const profiles=floorProfiles(models,floor)
  if(!profiles.length||![radius,size].every(v=>Number.isFinite(v)&&v>0))throw RangeError('Invalid forest cover region')
  const shapes=uniformArray(profiles.map(p=>new T.Vector4(p.stem,p.width,p.shade,p.litter)),'vec4')
  const texel=radius*2/pixels,step=Math.max(1,Math.round(size/texel))*texel
  const origin=perRender(new T.Vector2())
  const tree=attribute('treeSite','vec4'),form=attribute('treeForm','vec4')
  const shape=shapes.element(int(form.z))
  const girth=tree.w.mul(form.y)
  const base=girth.mul(shape.x).min(4)
  let width=girth.mul(shape.y).min(float(floorReach).sub(base)),site=tree.xz
  if(profiles.some(p=>p.offset)){
    const shifts=uniformArray(profiles.map(p=>new T.Vector3(...(p.offset??[0,0,0]))),'vec3')
    const shift=shifts.element(int(form.z))
    const scale=girth.min(float(floorReach).sub(base).div(shift.z.add(shape.y).max(1e-8)))
    const yaw=form.x.mul(2*Math.PI),c=yaw.cos(),s=yaw.sin()
    site=site.add(vec2(c.mul(shift.x).add(s.mul(shift.y)),c.mul(shift.y).sub(s.mul(shift.x))).mul(scale))
    width=shape.y.mul(scale)
  }
  const outer=base.add(width)
  // Broaden the edge by one texel, preserving a low weight for a
  // sapling too small to cover a sample at this resolution.
  const reach=outer.add(texel*.5)
  const offset=attribute('position','vec3').xy.mul(reach.mul(2))
  const centre=site.add(offset)
  const weights=varying(shape.zw.mul(smoothstep(0,texel*1.2,width)))
  const strength=smoothstep(varying(base.sub(texel*.5)),varying(reach),varying(offset).length()).oneMinus()
  const material=new T.NodeMaterial()
  material.positionNode=vec3(centre.x,0,centre.y)
  material.fragmentNode=vec4(weights.mul(strength),0,1)
  Object.assign(material,{side:T.DoubleSide,forceSinglePass:true,depthWrite:false,depthTest:false,
    toneMapped:false,fog:false,transparent:true,blending:T.CustomBlending,
    blendEquation:T.MaxEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor})
  const target=new T.RenderTarget(pixels,pixels,{format:T.RGFormat,depthBuffer:false})
  target.texture.name='Forest shade and litter'
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-radius,radius,radius,-radius,.1,2)
  scene.background=new T.Color(0)
  camera.up.set(0,0,-1)
  const map=texture(target.texture)
  let updates=0,dirty=true
  // drive(mesh): for a geometry that needs help to draw its parts.
  function add(geometry,drive=null){
    const mesh=new T.Mesh(geometry,material)
    drive?.(mesh)
    // The bounds of the upright tree are above this flat projection.
    mesh.frustumCulled=false
    scene.add(mesh)
    // Three keeps a mesh it has drawn until it is told. (Scene checker.)
    return ()=>{mesh.removeFromParent();mesh.dispose()}
  }
  function update(eye,changed,settled){
    dirty||=changed
    if(!settled)return
    const x=Math.round(eye.x/step)*step,z=Math.round(eye.z/step)*step
    if(!dirty&&x===origin.value.x&&z===origin.value.y)return
    camera.position.set(x,1,z)
    camera.lookAt(x,0,z)
    colourPass(renderer,()=>{
      renderer.setRenderTarget(target)
      renderer.render(scene,camera)
    })
    origin.value.set(x,z)
    dirty=false
    updates++
  }
  function sample(xz){
    const p=xz.sub(origin)
    const edge=smoothstep(radius*.76,radius*.89,p.length()).oneMinus()
    return {weights:map.sample(p.div(radius*2).add(.5)).rg,edge}
  }
  return {add,update,sample,options,target,
    stats:()=>({...options,texel,step,updates,blocks:scene.children.length,bytes:pixels*pixels*2}),
    dispose(){
      scene.clear()
      target.dispose()
      material.dispose()
    }}
}
