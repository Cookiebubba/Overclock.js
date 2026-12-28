import * as T from "../node_modules/three/build/three.webgpu.js"
import { colourPass } from './render/three-adapter.js'
import { silhouettes } from './outlines.js'
import { computePasses } from './compute.js'
import { effectMedia } from './render/effect-media.js'
import { uniform,texture,screenUV,uv,vec4 } from "../node_modules/three/build/three.tsl.js"

// Keep the texture nodes alive across resize and pipeline changes. Materials
// created by a game can hold these nodes even before loadMap has finished.
export function gameEffects(actors,{receivers=false}={}){
  const outlines=new Map()
  const projectors=new T.Scene()
  function outline(object,options) {
    if(!object?.isObject3D)throw TypeError('Expected outlined actor')
    if(!options){outlines.delete(object);return}
    requested=true
    const {color=0x5acbff,width=2,throughWalls=false,intensity=2}=options
    const c=new T.Color(color).multiplyScalar(intensity)
    outlines.set(object,new T.Vector4(c.r,c.g,c.b,T.MathUtils.clamp(width,.5,5)*(throughWalls?-1:1)))
  }
  const layers=new Map(),entries=new Map()
  const time=uniform(0),delta=uniform(0)
  const kernels=computePasses()
  const viewNode=uniform(new T.Matrix4()),inverseViewNode=uniform(new T.Matrix4())
  const projectionNode=uniform(new T.Matrix4()),inverseProjectionNode=uniform(new T.Matrix4())
  const color=texture(new T.Texture(),screenUV)
  const packed=texture(new T.Texture(),screenUV)
  const normal=texture(new T.Texture(),screenUV)
  const useNormals=uniform(0)
  const receiver=receivers?texture(new T.Texture(),screenUV):null
  const frame={timeNode:time,deltaNode:delta,colorNode:color.rgb,depthNode:packed.z,normalNode:normal.xyz.mul(useNormals),
    viewNode,inverseViewNode,projectionNode,inverseProjectionNode,
    sampleColor:st=>color.sample(st).level(0).rgb,sampleDepth:st=>packed.sample(st).level(0).z,
    sampleNormal:st=>normal.sample(st).level(0).xyz.mul(useNormals),
    receiverNode:receiver?.r,receiverTexture:null,
    colorTexture:null,depthTexture:null,normalTexture:null,computePasses:0,width:0,height:0,time:0,dt:0}
  let requested=false,recording=false
  for(const pass of ['opaque','transparent','additive']){
    const scene=new T.Scene()
    const root=new T.Group()
    scene.add(root)
    layers.set(pass,{scene,root})
  }
  function add(object,{pass='transparent',reactive=true}={}){
    if(!object?.isObject3D || !layers.has(pass)) throw TypeError('Expected Object3D and a valid effect pass')
    requested=true
    remove(object)
    layers.get(pass).root.add(object)
    const handle={object,pass,reactive,remove:()=>entries.get(object)===handle && remove(object)}
    entries.set(object,handle)
    return handle
  }
  function remove(value){
    const object=value?.isObject3D?value:value?.object
    const entry=entries.get(object)
    if(!entry||!(value===object||value===entry)) return false
    layers.get(entry.pass).root.remove(object)
    entries.delete(object)
    return true
  }
  function compute(node,options){
    const handle=kernels.register(node,options)
    requested=true
    return handle
  }
  function dispatch(r,camera,s){
    viewNode.value.copy(camera.matrixWorldInverse)
    inverseViewNode.value.copy(camera.matrixWorld)
    projectionNode.value.copy(camera.projectionMatrix)
    inverseProjectionNode.value.copy(camera.projectionMatrixInverse)
    if(!recording&&s.effects&&s.gameEffects&&s.customCompute)frame.computePasses=kernels.draw(r)
  }
  // During the caller's covered pipeline traversal, include the actual
  // hidden materials and reserved projectors. No event is admitted or
  // sought. Release everything before awaiting driver work.
  function recordPipelines(record,templates){
    if(recording)throw Error('Already preparing effect pipelines')
    const saved=new Map(),mounted=[]
    function include(object){
      if(saved.has(object))return
      saved.set(object,[object.visible,object.frustumCulled])
      object.visible=true
      object.frustumCulled=false
    }
    recording=true
    try{
      for(const {object} of entries.values())object.traverse(include)
      for(const mesh of templates){
        if(!mesh.parent){
          mounted.push(mesh)
          projectors.add(mesh)
        }
      }
      for(const mesh of projectors.children)include(mesh)
      record()
      return {objects:saved.size,compute:kernels.nodes()}
    }finally{
      for(const mesh of mounted)mesh.removeFromParent()
      for(const [object,[visible,cull]] of saved){
        object.visible=visible
        object.frustumCulled=cull
      }
      recording=false
    }
  }
  function bind(target,source,{normals=target.textures[2]??null,mask}={}){
    if(receiver){
      if(!mask?.isTexture)throw Error('Missing projection receivers')
      frame.receiverTexture=receiver.value=mask
    }
    frame.colorTexture=color.value=source.texture
    frame.depthTexture=packed.value=target.textures[1]
    frame.normalTexture=normals
    normal.value=frame.normalTexture??packed.value
    useNormals.value=frame.normalTexture?1:0
    frame.width=target.width
    frame.height=target.height
  }
  function unbind(source){
    // An older pass can finish disposal after its replacement has bound.
    if(source&&frame.colorTexture!==source.texture)return
    frame.colorTexture=frame.depthTexture=frame.normalTexture=frame.receiverTexture=null
    color.value=packed.value=normal.value=null
    if(receiver)receiver.value=null
    frame.width=frame.height=frame.computePasses=useNormals.value=0
  }
  function step(dt,seconds=frame.time+dt){
    frame.computePasses=0
    frame.time=seconds
    time.value=frame.time
    frame.dt=delta.value=dt
  }
  function dispose(){
    for(const {root} of layers.values()) root.clear()
    entries.clear()
    kernels.clear()
    outlines.clear()
    projectors.clear()
    unbind()
  }
  return {compute,dispatch,recordPipelines,outline,outlines,actors,projectors,add,remove,step,dispose,bind,unbind,layers,entries,get requested(){return requested},
    get recording(){return recording},get computePasses(){return frame.computePasses},
    frame(){requested=true;return frame}}
}

// Force the requested blend and depth state only while submitting each
// group. Leave shared geometry, transforms, shader graphs and disposal to
// the caller, even when a material callback throws.
function passState(){
  const entries=new WeakMap(),active=[]
  let transparent,blend
  function remember(m){
    if(!m)return
    let v=entries.get(m)
    if(v?.material)return
    if(!v){v={};entries.set(m,v)}
    active.push(v)
    v.material=m
    v.transparent=m.transparent
    v.blending=m.blending
    v.depthTest=m.depthTest
    v.depthWrite=m.depthWrite
    m.transparent=transparent
    m.blending=blend
    m.depthTest=true
    m.depthWrite=!transparent
  }
  function visit(o){
    const m=o.material
    if(Array.isArray(m)){for(const item of m)remember(item)}
    else if(m)remember(m)
  }
  return {
    begin(layer,pass){
      transparent=pass!=='opaque'
      blend=pass==='additive'?T.AdditiveBlending:T.NormalBlending
      layer.root.traverseVisible(visit)
    },
    end(){
      for(const v of active){
        const m=v.material
        m.transparent=v.transparent
        m.blending=v.blending
        m.depthTest=v.depthTest
        m.depthWrite=v.depthWrite
        v.material=null
      }
      active.length=0
    }
  }
}
const renderStates=new WeakMap()
export function submit(r,layer,pass,camera,fog){
  let saved=renderStates.get(layer)
  if(!saved){saved=passState();renderStates.set(layer,saved)}
  layer.scene.fogNode=fog
  try {
    saved.begin(layer,pass)
    r.render(layer.scene,camera)
  } finally {saved.end()}
}

export function gamePass(game,target,source,settings,attachments){
  const result=new T.RenderTarget(1,1,{type:source.texture.type})
  const m=new T.NodeMaterial()
  // Copy the pre-effect HDR image and exact device depth to independent
  // attachments. The original colour and depth stay readable during draws.
  const teams=silhouettes(game,target.textures[1])
  const overlay=attachments?.media?.atRange?effectMedia(result,attachments.media,target.textures[1]):null
  m.fragmentNode=overlay?vec4(0):vec4(texture(source.texture,uv()).rgb,1)
  const outlineMaterial=new T.NodeMaterial()
  Object.assign(outlineMaterial,{fragmentNode:vec4(teams.outline,1),depthTest:false,depthWrite:false,
    transparent:true,blending:T.AdditiveBlending})
  const rim=new T.QuadMesh(outlineMaterial)
  m.depthNode=texture(target.depthTexture,uv()).r
  m.depthFunc=T.AlwaysDepth
  const copy=new T.QuadMesh(m)
  const reactive=uniform(0)
  let draws=0,projected=0
  function draw(r,scene,camera,panes){
    projected=0
    reactive.value=0
    colourPass(r,()=>{
      game.dispatch(r,camera,settings)
      teams.draw(r,camera,settings.outlines)
      if(settings.reactiveEffects && settings.outlines && game.outlines.size) reactive.value=1
      r.setRenderTarget(result)
      copy.render(r)
      if(overlay)r.setMRT(overlay)
      const objects=settings.gameEffects && settings.effects
      r.autoClear=false
      if(panes){
        panes.update()
        r.render(panes.scene,camera)
      }
      if(settings.decals && settings.customDecals && settings.projectedDecals && game.projectors.children.length){
        r.render(game.projectors,camera)
        if(!game.recording)projected=game.projectors.children.length
        if(settings.reactiveEffects)reactive.value=1
      }
      if(objects)for(const [pass,layer] of game.layers) {
        if(layer.root.children.length)submit(r,layer,pass,camera,scene.fogNode)
      }
      if(settings.outlines && game.outlines.size && game.actors.visible)rim.render(r)
      if(settings.reactiveEffects)for(const entry of game.entries.values()){
        if(entry.reactive&&entry.object.visible){reactive.value=1;break}
      }
    })
    draws++
  }
  return {result,draw,reactive,original:source.texture,separate:!!overlay,
    get projected(){return projected},
    stats:()=>({draws,projected,media:!!overlay,registered:game.entries.size,compute:game.computePasses}),
    resize(x,y){teams.resize(x,y);result.setSize(x,y);game.bind(target,source,attachments)},
    dispose(){game.unbind(source);outlineMaterial.dispose();teams.dispose();m.dispose();result.dispose()}}
}
