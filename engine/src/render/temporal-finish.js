import {RenderPipeline,RenderTarget,HalfFloatType,Vector2,Matrix4} from "../../node_modules/three/build/three.webgpu.js"
import {texture,vec4} from "../../node_modules/three/build/three.tsl.js"
import {frameHistory,motionOutputs,motionTexture} from './history.js'
import {separateAttachments} from './three-adapter.js'

// Resolve a linear, graded image. The world pass remains the light
// gather's source. Only presentation converts to the display colour space.
export function temporalFinish(renderer,scenePass,post,camera,fraction=1,impact,output=colour=>colour,local){
  const projection=new Matrix4(),size=new Vector2()
  // compileAsync and the draw must agree on the scene attachments.
  scenePass.setResolutionScale(fraction)
  const release=separateAttachments(renderer)
  const velocity=motionTexture(scenePass)
  const reactive=true
  scenePass.setMRT(motionOutputs(true,projection,impact?.extra,{reactive}))
  post.outputColorTransform=false
  const source=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false})
  const history=frameHistory({source:source.texture,motion:velocity,projection,spells:impact?.bursts,game:impact?.game,
    settings:{temporalAA:true,temporalUpscale:fraction<1,motionVectors:true,smoothZoom:true,edgeResolve:true,skyCoverage:true,reactive}})
  const display=history.targets.map(t=>{
    const pass=new RenderPipeline(renderer)
    pass.outputNode=output(vec4(texture(t.texture).rgb,1))
    return pass
  })
  let active=false
  function begin({delta=0}={}){
    if(active)throw Error('Temporal pass already active')
    if(camera.coordinateSystem!==renderer.coordinateSystem){
      camera.coordinateSystem=renderer.coordinateSystem
      camera.updateProjectionMatrix()
    }
    renderer.getDrawingBufferSize(size)
    const x=Math.max(1,size.x),y=Math.max(1,size.y)
    // Match Three's floored dimensions exactly, including odd resizes.
    scenePass.setResolutionScale(Math.max(fraction,1/x,1/y))
    scenePass.setSize(x,y)
    const input=scenePass.renderTarget
    source.setSize(input.width,input.height)
    history.resize(input.width,input.height,x,y)
    active=true
    return history.begin(camera,delta)
  }
  function end(){
    history.restore()
    active=false
  }
  function render(){
    if(!active)throw Error('Begin the temporal pass before rendering')
    const target=renderer.getRenderTarget()
    try{
      renderer.setRenderTarget(source)
      post.render()
      const index=history.resolve(renderer)
      renderer.setRenderTarget(target)
      local?.update(history.targets[index].texture)
      display[index].render()
    }catch(error){
      history.reset('interrupted')
      throw error
    }finally{
      renderer.setRenderTarget(target)
    }
  }
  return {begin,end,render,output:size,get active(){return active},stats:history.stats,reset:history.reset,
    dispose(){
      end()
      for(const output of display)output.dispose()
      history.dispose()
      source.dispose()
      release?.()
    }}
}
