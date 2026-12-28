import {Color,Group,Scene,PerspectiveCamera,DirectionalLight,HemisphereLight,Vector2,RenderTarget,
  HalfFloatType,QuadMesh,NodeMaterial,NoToneMapping,LinearSRGBColorSpace,
  AdditiveBlending,CustomBlending,AddEquation,ZeroFactor,OneFactor,SrcAlphaFactor,OneMinusSrcAlphaFactor} from "../node_modules/three/build/three.webgpu.js"
import {viewLighting} from './render/view-lighting.js'
import {texture,renderOutput} from "../node_modules/three/build/three.tsl.js"

// The feedback adapter owns a persistent point light, even in third person.
// A bare light has no recipients to shade and must not start a view pass.
// Keep groups and lights with descendants, which may contain drawables.
export function needsViewPass(model,effects){
  if(model.visible&&model.children.length)return true
  if(!effects.visible)return false
  const items=effects.children
  for(let i=0;i<items.length;i++){
    if(!items[i].isLight||items[i].children.length)return true
  }
  return false
}

// Give the foreground its own material. An additive stroke supplies
// radiance but covers none of the world behind it. The caller owns the
// copy and may keep using the original in other passes.
function glow(source){
  if(source.blending!==AdditiveBlending)throw TypeError('Expected an additive view material')
  return Object.assign(source.clone(),{
    blending:CustomBlending,blendEquation:AddEquation,blendEquationAlpha:AddEquation,
    blendSrc:source.premultipliedAlpha?OneFactor:SrcAlphaFactor,blendDst:OneFactor,
    blendSrcAlpha:ZeroFactor,blendDstAlpha:OneFactor
  })
}

// A close-up layer is always outside the world's history. The direct
// draw preserves the resolved canvas and clears just depth. With MSAA,
// resolve coverage in linear light before mapping straight RGB to the
// display and blending it over the same canvas.
export function viewLayer({fov=57,near=.005,far=20,samples=0,lighting='studio'}={},world){
  if(!['studio','world'].includes(lighting))throw RangeError('Unknown view lighting '+lighting)
  if(![fov,near,far].every(Number.isFinite)||fov<=0||fov>=180||near<=0||far<=near)
    throw RangeError('Invalid view lens')
  if(samples!==0&&samples!==4)throw RangeError('Expected 0 or 4 view samples')
  const scene=new Scene(),model=new Group(),effects=new Group()
  const camera=new PerspectiveCamera(fov,1,near,far)
  const key=new DirectionalLight(0xffdbb4,2.1)
  const fill=new HemisphereLight(0xc5dcff,0xcfab9a,1.37)
  key.position.set(-2,4,2)
  scene.add(effects,model,key,fill)
  const lit=lighting==='world'?viewLighting({scene,camera,model,effects,key,fill},world):null
  const viewmodel={
    glow:samples?glow:null,
    set(object){model.clear();if(object)model.add(object)},
    add(object){effects.add(object);return object},
    remove(object){effects.remove(object)}
  }
  const size=new Vector2(),clear=new Color()
  const target=samples?new RenderTarget(1,1,{type:HalfFloatType,samples}):null
  const quad=target?new QuadMesh(new NodeMaterial()):null
  let tone,space,active=false,draws=0,disposed=false
  if(quad){
    // RGB is already weighted by coverage, including light on clear
    // pixels. Source-over with straight alpha would erase that light.
    Object.assign(quad.material,{transparent:true,blending:CustomBlending,
      blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor})
    quad.material.depthTest=quad.material.depthWrite=false
  }
  function aspect(value){
    if(!Number.isFinite(value)||value<=0)throw RangeError('Invalid view aspect')
    if(camera.aspect===value)return
    camera.aspect=value
    camera.updateProjectionMatrix()
  }
  function resolve(renderer){
    if(!quad.material.colorNode||tone!==renderer.toneMapping||space!==renderer.outputColorSpace){
      tone=renderer.toneMapping
      space=renderer.outputColorSpace
      const t=texture(target.texture)
      // Additive strokes can raise a half-float alpha above one.
      // Keep their radiance, but never give the background a negative
      // blend weight or divide the opaque sleeve by that excess alpha.
      const coverage=t.a.clamp()
      const weight=coverage.greaterThan(0).select(coverage,1)
      quad.material.colorNode=renderOutput(t.rgb.div(weight),tone,space).rgb.mul(weight)
      quad.material.opacityNode=coverage
      quad.material.needsUpdate=true
    }
    renderer.toneMapping=NoToneMapping
    renderer.outputColorSpace=LinearSRGBColorSpace
    renderer.autoClear=false
    try{quad.render(renderer)}finally{
      renderer.toneMapping=tone
      renderer.outputColorSpace=space
    }
  }
  function draw(renderer){
    try{
      lit?.begin(renderer)
      renderer.render(scene,camera)
    }finally{lit?.end()}
  }
  const needed=()=>needsViewPass(model,effects)
  // Record both the real camera and its resolve during draw-disabled
  // pipeline preparation, without counting a presented foreground.
  function record(renderer,enabled=true){
    if(disposed)throw Error('View layer disposed')
    if(!enabled||!needed())return false
    const {autoClear,autoClearColor,autoClearDepth}=renderer
    try{
      renderer.autoClear=renderer.autoClearDepth=true
      renderer.autoClearColor=!!target
      if(target){
        renderer.getDrawingBufferSize(size)
        target.setSize(size.x,size.y)
        const prior=renderer.getRenderTarget(),alpha=renderer.getClearAlpha()
        const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
        renderer.getClearColor(clear)
        try{
          renderer.setRenderTarget(target)
          renderer.setClearColor(0,0)
          draw(renderer)
        }finally{
          renderer.setRenderTarget(prior,face,level)
          renderer.setClearColor(clear,alpha)
        }
        resolve(renderer)
      }else draw(renderer)
      return true
    }finally{
      renderer.autoClear=autoClear
      renderer.autoClearColor=autoClearColor
      renderer.autoClearDepth=autoClearDepth
    }
  }
  function render(renderer,enabled=true){
    active=false
    active=record(renderer,enabled)
    if(active)draws++
    return active
  }
  return {scene,camera,model,effects,get key(){return lit?.key??key},fill,viewmodel,target,aspect,needed,record,render,
    stats:()=>({samples,draws,active,fov:camera.fov,aspect:camera.aspect,lighting,...lit?.stats()}),
    dispose(){
      if(disposed)return
      disposed=true
      active=false
      model.clear()
      effects.clear()
      lit?.dispose()
      scene.clear()
      target?.dispose()
      quad?.material.dispose()
    }}
}
