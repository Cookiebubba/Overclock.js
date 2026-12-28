import * as T from "../../node_modules/three/build/three.webgpu.js"
import {lensProjection} from './history.js'
import {Fn,If,Loop,Break,uniform,texture,screenUV,vec2,vec3,vec4,float,positionWorld,
  cameraPosition,reflect,smoothstep,reflector} from "../../node_modules/three/build/three.tsl.js"

// Compare the actual lens and world pose. Save the shifted projection
// separately for locating a point in the image we really rasterized.
function savedView(){
  const eye=new T.Vector3(),rotation=new T.Quaternion(),lens=new T.Matrix4()
  const p=new T.Vector3(),q=new T.Quaternion()
  return {
    changed(camera,metres,radians){
      return !lens.equals(lensProjection(camera))||eye.distanceToSquared(camera.getWorldPosition(p))>metres**2||
        rotation.angleTo(camera.getWorldQuaternion(q))>radians
    },
    save(camera,projection){
      lens.copy(lensProjection(camera))
      camera.getWorldPosition(eye)
      camera.getWorldQuaternion(rotation)
      projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    }
  }
}

// Positions in metres. A small change can reuse a projected planar
// image. A new grade, lens or sufficiently large motion needs fresh data.
export function probeState(){
  const vp=new T.Matrix4(),surface=new T.Matrix4(),view=savedView()
  let valid=false
  return {
    vp,
    invalidate(){valid=false},
    needs(camera,target){
      return !valid||!surface.equals(target.matrixWorld)||view.changed(camera,.14,.043)
    },
    save(camera,target){
      surface.copy(target.matrixWorld)
      view.save(camera,vp)
      valid=true
    }
  }
}

export function reflectionField(camera){
  const history=new T.RenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false})
  history.texture.name='Reflection history'
  const source=texture(history.texture)
  const previous=uniform(new T.Matrix4()),ready=uniform(0)
  const view=savedView()
  const size=new T.Vector2(),probes=[]
  const reflections=uniform(1),split=uniform(0),inverse=uniform(camera.projectionMatrixInverse),world=uniform(camera.matrixWorld)
  const timing={ms:0}
  let irradiance,traced=null
  let valid=false,serial=0,copied=0,reused=0,planarDraws=0,copy
  const invalidate=()=>{
    valid=false
    ready.value=0
    for(const state of probes)state.invalidate()
  }
  function needsHistory(){
    return (!traced&&reflections.value)||irradiance?.enabled.value
  }
  function planar(options){
    const image=reflector({...options,bounces:false}),base=image.reflector
    const state=probeState(),project=uniform(state.vp),offset=probes.length*3
    probes.push(state)
    const render=base.updateBefore.bind(base)
    base.updateBefore=frame=>{
      // With traced reflections the image is drawn once (materials still
      // bind it) and never again: that re-render is what the trace replaces.
      if(frame.camera!==camera||(!reflections.value||traced)&&base.hasOutput)return false
      if(base.hasOutput&&!base.forceUpdate&&!state.needs(camera,image.target)&&
          (serial+offset)%6!==0)return
      const start=performance.now(),result=render(frame)
      timing.ms+=performance.now()-start
      if(base.hasOutput){state.save(camera,image.target);planarDraws++}
      else state.invalidate()
      return result
    }
    const clip=project.mul(vec4(positionWorld,1))
    const uv=clip.xy.mul(vec2(-.5,-.5)).div(clip.w.max(.001)).add(.5)
    return {image,uv}
  }

  // Short hemisphere rays against last frame's linear depth. Reject the
  // first sample behind a silhouette rather than gathering foreground light.
  function gather(depth){
    return Fn(()=>{
      const clip=inverse.mul(vec4(screenUV.flipY().mul(2).sub(1),depth,1)).toVar()
      const point=world.mul(vec4(clip.xyz.div(clip.w.max(.00001)),1)).xyz.toVar()
      const n=point.dFdx().cross(point.dFdy()).normalize().toVar()
      const normal=n.dot(uniform(camera.position).sub(point)).lessThan(0).select(n.negate(),n).toVar()
      const result=vec3(0).toVar()
      If(irradiance.enabled.greaterThan(0).and(clip.w.greaterThan(.034)).and(screenUV.x.greaterThanEqual(split)),()=>{
        const origin=point.add(normal.mul(.15)).toVar()
        const hits=float(0).toVar()
        If(ready.greaterThan(0),()=>{
          for(const offset of [vec3(.67,.3,-.49),vec3(-.67,-.3,.49)]){
            const dir=normal.add(offset).normalize().toVar()
            const start=previous.mul(vec4(origin,1)).toVar(),ray=previous.mul(vec4(dir,0)).toVar()
            const t=float(.12).toVar()
            Loop(4,()=>{
              const q=start.add(ray.mul(t)).toVar()
              const st=q.xy.div(q.w.max(.01)).mul(vec2(.5,-.5)).add(.5).toVar()
              const edge=st.sub(.5).abs()
              If(q.w.lessThan(.1).or(edge.x.max(edge.y).greaterThan(.49)),()=>{Break()})
              const hit=source.sample(st).level(0).toVar()
              const gap=q.w.sub(hit.a)
              If(gap.greaterThan(0),()=>{
                If(t.greaterThan(.13).and(gap.lessThan(t.mul(.22))),()=>{
                  result.addAssign(hit.rgb.min(1.5).mul(.24))
                  hits.addAssign(.5)
                })
                Break()
              })
              t.mulAssign(2.15)
            })
          }
        })
        If(hits.lessThan(1),()=>{result.addAssign(irradiance.sample(origin,true).mul(hits.oneMinus()))})
      })
      return result
    })()
  }
  function sample(fallback,normal,weight){
    // Traced: the mirror layer of the screen gather (src/scene/three-light.js)
    // for this point. The layer is traced about the depth buffer's own
    // normal, so ripples and stones do not bend it as they bent the planar
    // image's lookup; `normal` only decides which taps lie on the surface.
    if(traced)return Fn(()=>{
      const got=traced.mirror(positionWorld,normal)
      return got.rgb.mul(got.a).mul(reflections)
    })()
    return Fn(()=>{
      const result=fallback.mul(reflections).toVar(),found=float(0).toVar()
      If(ready.mul(reflections).greaterThan(.5).and(weight.greaterThan(.074)),()=>{
        const dir=reflect(positionWorld.sub(cameraPosition).normalize(),normal.normalize())
        const start=previous.mul(vec4(positionWorld.add(normal.mul(.035)),1)).toVar()
        const ray=previous.mul(vec4(dir,0)).toVar()
        const t=float(.19).toVar(),gap=float(-1).toVar()
        Loop(15,()=>{
          const q=start.add(ray.mul(t)).toVar()
          If(q.w.lessThan(.12),()=>{Break()})
          const st=q.xy.div(q.w).mul(vec2(.5,-.5)).add(.5).toVar()
          const edge=st.min(st.oneMinus()).toVar()
          const margin=edge.x.min(edge.y)
          If(margin.lessThan(.008),()=>{Break()})
          const hit=source.sample(st).level(0).toVar()
          const dz=q.w.sub(hit.a)
          If(dz.greaterThanEqual(0),()=>{
            const thickness=t.mul(.122).add(.105)
            If(gap.lessThan(-.027).and(dz.lessThan(thickness)),()=>{
              const trust=smoothstep(.012,.117,margin).mul(smoothstep(0,thickness,dz).oneMinus())
                .mul(weight.clamp()).mul(.713)
              // Bound feedback at grazing angles where an SSR ray can
              // see another reflective patch in the previous frame.
              const candidate=hit.rgb.min(result.mul(1.55).add(.036)).max(result.mul(.49))
              result.addAssign(candidate.sub(result).mul(trust))
              found.assign(1)
            })
            Break()
          })
          gap.assign(dz)
          t.assign(t.mul(1.322).add(.128))
        })
      })
      if(irradiance)If(found.equal(0).and(weight.mul(reflections).greaterThan(.074)).and(screenUV.x.greaterThanEqual(split)),()=>{
        result.addAssign(irradiance.sample(positionWorld.add(normal.mul(.21))).mul(.42))
      })
      return result
    })()
  }

  return {
    planar,sample,invalidate,reflections,timing,gather,split,
    stats:()=>({serial,copied,reused,planarDraws}),
    setVolume(volume){irradiance=volume},
    // source: {mirror(p, n)} giving a vec4 node (radiance, validity).
    // Call before any material that uses planar() or sample() is built.
    setTraced(source){traced=source},
    get traced(){return !!traced},
    bind(pass){
      const color=texture(pass.getTexture('output'),screenUV)
      const z=texture(pass.getTexture('depth'),screenUV).r
      const linear=float(camera.near*camera.far).div(float(camera.far).sub(z.mul(camera.far-camera.near)))
      const mat=new T.NodeMaterial()
      mat.depthTest=mat.depthWrite=mat.fog=false
      mat.fragmentNode=vec4(color.rgb,linear)
      mat.name='Reflection history'
      copy=new T.QuadMesh(mat)
    },
    begin(renderer,input){
      timing.ms=0
      serial++
      // Traced mirrors bypass both lookups. A separate diffuse gather
      // can still read the history when mirror reflections are disabled.
      if(traced&&!irradiance){ready.value=0;return}
      if(input)size.set(input.width,input.height)
      else renderer.getDrawingBufferSize(size)
      const w=Math.ceil(size.x/2),h=Math.ceil(size.y/2)
      if(w!==history.width||h!==history.height){
        history.setSize(w,h)
        invalidate()
        // setSize disposed the old texture. Even a disabled SSR branch
        // binds it, before finish() becomes the first writer.
        const saved=renderer.getRenderTarget()
        renderer.setRenderTarget(history)
        try{renderer.clear(true,false,false)}finally{renderer.setRenderTarget(saved)}
      }
      if(valid&&view.changed(camera,1,.196))invalidate()
      ready.value=valid&&needsHistory()?1:0
      if(ready.value)reused++
    },
    finish(renderer){
      if(!needsHistory()){valid=false;return}
      const start=performance.now()
      const saved=renderer.getRenderTarget()
      renderer.setRenderTarget(history)
      try{copy.render(renderer)}finally{renderer.setRenderTarget(saved)}
      view.save(camera,previous.value)
      copied++
      valid=true
      timing.ms+=performance.now()-start
    },
    dispose(){
      history.dispose()
      copy?.material.dispose()
    }
  }
}
