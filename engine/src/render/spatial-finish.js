import {FloatType,HalfFloatType,NearestFilter,RenderPipeline,RenderTarget,Vector2} from "../../node_modules/three/build/three.webgpu.js"
import {texture,vec4,uniform} from "../../node_modules/three/build/three.tsl.js"
import {motionOutputs,motionTexture,pixelLens} from './history.js'
import {separateAttachments} from './three-adapter.js'

// Stratify both axes and centre their mean exactly, also for odd sample
// counts. The ranks of a golden-ratio rotation permute the rows.
export function pixelSamples(count){
  if(!Number.isInteger(count)||count<1||count>256)throw RangeError('Expected 1 to 256 spatial samples')
  // Use a rotated grid for four. The short prefix of the rotation
  // would put two samples too close on a diagonal.
  const order=count===4?[1,3,0,2]:Array.from({length:count},(_,i)=>((i+1)*.6180339887498949+.5)%1)
  const sorted=[...order].sort((a,b)=>a-b)
  return order.map((v,i)=>[(i+.5)/count-.5,(sorted.indexOf(v)+.5)/count-.5])
}

// Integrate the very same HDR grade, including contact, bloom, air and
// effects, over one stationary shutter. Only the last sample goes through
// exposure, the display curve and the output colour space. Each sample
// stands alone, with no reprojection or history.
export function spatialFinish(renderer,scenePass,post,camera,count,output,local){
  const pattern=pixelSamples(count),size=new Vector2(),lens=pixelLens()
  // Some materials (including pixel-lit grass) choose a draw path by
  // the scene attachments. Match the perspective temporal pass even
  // with motion disabled. An effects pass already owns its layout.
  let release
  if(camera.isPerspectiveCamera&&!scenePass.getMRT()){
    motionTexture(scenePass)
    scenePass.setMRT(motionOutputs(false,lens.projection,{},{reactive:true}))
    release=separateAttachments(renderer)
  }
  const source=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false})
  const sums=[0,1].map(()=>new RenderTarget(1,1,{type:FloatType,depthBuffer:false,
    minFilter:NearestFilter,magFilter:NearestFilter}))
  post.outputColorTransform=false
  const weight=uniform(1)
  const add=sums.map(t=>{
    const pass=new RenderPipeline(renderer)
    pass.outputColorTransform=false
    pass.outputNode=vec4(texture(t.texture).rgb.mul(weight.oneMinus()).add(texture(source.texture).rgb.mul(weight)),1)
    return pass
  })
  const display=sums.map(t=>{
    const pass=new RenderPipeline(renderer)
    pass.outputNode=output(vec4(texture(t.texture).rgb,1))
    return pass
  })
  let active=false,next=0,index=0,total=0,pictures=0,draws=0
  function begin(frame){
    if(active)throw Error('Spatial pass already active')
    const sample=frame?.sample
    if(frame&&sample==null&&!frame.preview)throw Error('Spatial integration needs a numbered sample or preview draw')
    // Unnumbered draws warm up pipelines and streaming at pixel centres.
    index=sample??0
    total=sample==null?1:count
    if(!Number.isInteger(index)||index!==next||index>=total)
      throw Error('Spatial samples must be consecutive, starting at zero')
    if(camera.coordinateSystem!==renderer.coordinateSystem){
      camera.coordinateSystem=renderer.coordinateSystem
      camera.updateProjectionMatrix()
    }
    renderer.getDrawingBufferSize(size)
    const w=size.x,h=size.y
    if(index&&(w!==source.width||h!==source.height))throw Error('Resize during spatial integration')
    scenePass.setSize(w,h)
    source.setSize(w,h)
    for(const t of sums)t.setSize(w,h)
    const [x,y]=total===1?[0,0]:pattern[index]
    lens.check(camera)
    lens.projection.copy(camera.projectionMatrix)
    lens.offset(camera,w,h,x,y,index)
    active=true
    return false
  }
  function end(){
    lens.restore()
    active=false
  }
  function render(){
    if(!active)throw Error('Begin the spatial pass before rendering')
    const target=renderer.getRenderTarget(),read=index%2,write=1-read
    try{
      renderer.setRenderTarget(source)
      post.render()
      if(!index){
        renderer.setRenderTarget(sums[read])
        renderer.clear(true,false,false)
      }
      weight.value=1/(index+1)
      renderer.setRenderTarget(sums[write])
      add[read].render()
      next=(index+1)%total
      if(!next){
        renderer.setRenderTarget(target)
        local?.update(sums[write].texture)
        display[write].render()
        pictures++
      }
      draws++
    }finally{renderer.setRenderTarget(target)}
  }
  return {begin,end,render,output:size,get active(){return active},reset(){next=0},
    stats:()=>({samples:count,next,pictures,draws}),
    dispose(){
      end()
      for(const p of [...add,...display,source,...sums])p.dispose()
      release?.()
    }}
}
