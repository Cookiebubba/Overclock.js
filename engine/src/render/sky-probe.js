import {PMREMGenerator,REVISION} from "../../node_modules/three/build/three.webgpu.js"
import {skyTransition,skyTransitionAhead} from './sky-transition.js'

const FACES={1:2,3:9},LAST=15
class SkyFilter extends PMREMGenerator {
  _renderCube(target,lod,material){
    const slice=this.slice,side=slice-FACES[lod]
    if(slice==null)return super._renderCube(target,lod,material)
    if(slice===0){
      // First blur writes the temporary cube, second writes the source.
      if(material===this._blurMaterial&&target!==this._sourceTarget)
        super._renderCube(target,lod,material)
    }else if(slice===1){
      if(target===this._sourceTarget)super._renderCube(target,lod,material)
    }else if(side>=0&&side<6){
      // The first complete capture initialized all six camera faces.
      // Filtered levels are explicit and never generate their own mips.
      const r=this._renderer
      const prior=r.getRenderTarget(),face=r.getActiveCubeFace(),level=r.getActiveMipmapLevel()
      const xr=r.xr.enabled
      try{
        r.xr.enabled=false
        this._boxMesh.material=material
        r.setRenderTarget(target,side,lod)
        r.render(this._boxMesh,this._cubeCamera.children[side])
      }finally{
        r.setRenderTarget(prior,face,level)
        r.xr.enabled=xr
      }
    }else if(lod===0&&slice===2||lod===2&&slice===8||lod>3&&slice===LAST){
      super._renderCube(target,lod,material)
    }
  }
}

// Keep the texture identity and binding stable. A single submission
// publishes every face at every roughness before announcing new contents.
function publish(renderer,from,to){
  const {backend}=renderer,{device}=backend
  const src=backend.get(from.texture).texture,dst=backend.get(to.texture).texture
  const encoder=device.createCommandEncoder()
  to.texture.mipmaps.forEach(({width,height},mipLevel)=>{
    encoder.copyTextureToTexture({texture:src,mipLevel},{texture:dst,mipLevel},[width,height,6])
  })
  device.queue.submit([encoder.finish()])
  to.texture.needsPMREMUpdate=true
}

export function skyProbe(renderer,{sigma=0,near=.1,far=100,stagger=true,blend=0}={}){
  if(![sigma,near,far].every(Number.isFinite)||sigma<0||near<=0||near>=far||typeof stagger!=='boolean')
    throw RangeError('Invalid sky probe')
  if(!Number.isInteger(blend)||blend<0||blend>8||!stagger&&blend)
    throw RangeError('Sky blending needs staggered captures and zero to eight intermediate frames')
  const filter=new SkyFilter(renderer)
  const fallback=!stagger?null:!renderer.backend.isWebGPUBackend?'Needs WebGPU':
    REVISION!=='187'||!filter._applyPMREM||!filter._blur?'Unavailable Three filter hooks':null
  const sliced=stagger&&!fallback
  if(sliced&&blend)skyTransitionAhead(renderer.backend.device)
  let front,work,stage=null,completed=0,remaining=0,blended=0,transition,coming=0
  // "light" is how bright the sky of this capture is, in any unit. The
  // texture's userData.light always says it of what the texture shows.
  const says=light=>{front.texture.userData.light=light}
  function capture(scene,cut=false,light=0){
    if(!cut&&(stage!==null||remaining))return false
    if(!front||!sliced||cut){
      // An offline cut supersedes any in-progress filtering and
      // transition, retaining all existing texture bindings.
      const replace=!!front
      front=filter.fromScene(scene,sigma,near,far,{size:256,renderTarget:front})
      if(replace)front.texture.needsPMREMUpdate=true
      says(light)
      stage=null
      remaining=0
      completed++
    }else{
      // Snapshot the whole source in one draw sequence. A moving cloud
      // or sun cannot leave a time seam between faces during filtering.
      filter.slice=0
      try{
        work=filter.fromScene(scene,sigma,near,far,{size:256,renderTarget:work})
        stage=sigma>0?1:2
        coming=light
      }finally{filter.slice=null}
    }
    return true
  }
  function advance(){
    if(remaining>1){
      transition??=skyTransition(renderer,front,work)
      // By fourth roots, like the pictures themselves.
      const [now,next]=[front.texture.userData.light,coming].map(v=>Math.sqrt(Math.sqrt(v)))
      says((now+(next-now)/remaining)**4)
      transition.step(remaining--)
      blended++
      return false
    }
    publish(renderer,work,front)
    says(coming)
    completed++
    remaining=0
    return true
  }
  function step(){
    if(remaining)return advance()
    if(stage===null)return false
    filter.slice=stage
    try{
      if(stage===1)filter._blur(work,sigma)
      else filter._applyPMREM(work)
      if(stage===LAST){
        stage=null
        remaining=blend+1
        return advance()
      }
      stage++
      return false
    }finally{filter.slice=null}
  }
  return {capture,step,blend:sliced?blend:0,get texture(){return front?.texture},get busy(){return stage!==null||remaining>0},
    stats:()=>({stagger:sliced,fallback,completed,stage,blend:sliced?blend:0,remaining,blended}),
    dispose(){transition?.dispose();front?.dispose();work?.dispose();filter.dispose()}}
}
