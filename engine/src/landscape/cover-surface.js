import {BufferGeometry,DepthTexture,DoubleSide,Float32BufferAttribute,FloatType,HalfFloatType,
  Mesh,NearestFilter,NodeMaterial,RedFormat,RenderTarget,RGFormat,RGIntegerFormat,Scene,UnsignedIntType} from "../../node_modules/three/build/three.webgpu.js"
import {cameraWorldMatrix,context,cross,mrt,normalize,overrideNodes,
  modelWorldMatrix,positionGeometry,positionLocal,positionView,positionViewDirection,positionWorld,screenCoordinate,
  textureLoad,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {colourPass,compiling,pausePass,recordingPass} from '../render/three-adapter.js'
import {hasStandardMotion} from '../render/history.js'
import {HIDES,tellDepth} from '../render/depth-ahead.js'
import {pixelRay} from '../render/pixel-ray.js'
import {bladeSurface,litBlade} from './grass-material.js'

// R32F, RGBA16F, RG32U, RGBA16F, RG16F. Keep the first format aligned.
const streams=['surface','colour','axes','blade','velocity']

// Use an ordinary cover draw if the caller changes the active target,
// attachment layout or required depth convention. Every reason is public.
export function surfaceFallback(renderer){
  const target=renderer.getRenderTarget(),output=renderer.getMRT()
  const {limits}=renderer.backend.device
  if(!(limits.maxColorAttachmentBytesPerSample>=32&&limits.maxColorAttachments>=streams.length&&
      limits.maxSampledTexturesPerShaderStage>=24))return 'Cover surface exceeds device limits'
  if(renderer.sortObjects===false)return 'Expected opaque depth order'
  if(renderer.reversedDepthBuffer||renderer.logarithmicDepthBuffer)return 'Alternate depth projection'
  if(!target?.isRenderTarget||!target.depthBuffer||target.samples||target.isCubeRenderTarget||
      renderer.getActiveMipmapLevel?.())return 'Expected a single-sampled depth target'
  if(!hasStandardMotion(output)||!output.has('velocity')||!output.has('output')||Object.keys(output.outputNodes).length!==2)
    return 'Expected colour and motion'
  const {viewport:v,width,height}=target
  if(v&&(v.x||v.y||v.z!==width||v.w!==height)||target.scissorTest)return 'Expected a full viewport'
  return null
}

function surfaceTarget(){
  const target=new RenderTarget(1,1,{count:streams.length,type:HalfFloatType,
    magFilter:NearestFilter,minFilter:NearestFilter,depthTexture:new DepthTexture(1,1)})
  target.textures.forEach((t,i)=>{t.name=streams[i]})
  target.texture.type=FloatType
  target.texture.format=RedFormat
  target.textures[2].type=UnsignedIntType
  target.textures[2].format=RGIntegerFormat
  target.textures[4].format=RGFormat
  return target
}

// Two components of a direction on the unit octahedron. Reflect the
// back hemisphere into the corners. Reserve (2,2) for a zero plane
// when a tiny far triangle has lost a derivative to float rounding.
// Use vector selects on the three directions. Adjacent blades often
// face opposite ways, including the two halves of one folded leaf.
const encode=wgslFn(`
  fn bladeAxis(n:vec3<f32>)->vec2<f32>{
    let sum=abs(n.x)+abs(n.y)+abs(n.z);
    let p=n.xy/max(sum,1e-19);
    let side=select(vec2f(1),vec2f(-1),p<vec2f(0));
    let folded=(vec2f(1)-abs(p.yx))*side;
    return select(vec2f(2),select(p,folded,n.z<0.0),sum>0.0);
  }`)

function decode(p){
  const z=p.x.abs().add(p.y.abs()).oneMinus()
  const xy=p.sub(p.sign().mul(z.negate().max(0)))
  return p.x.greaterThan(1).select(vec3(0),normalize(vec3(xy,z)))
}

// Save both normals at twelve bits per component. The remaining
// sixteen bits fix the small round trip error in the position. Even a
// fraction of a millimetre can land on the other side of a grass shadow.
const pack=wgslFn(`
  fn packBlade(axes:vec4<f32>, diff:vec3<f32>)->vec2<u32>{
    let n=vec4u(round(clamp(axes,vec4f(-1),vec4f(1))*2047.0+vec4f(2048)));
    let mag=max(abs(diff.x),max(abs(diff.y),abs(diff.z)));
    let e=clamp(frexp(mag).exp-3,-22,-7);
    let q=vec3u(clamp(round(diff*exp2(f32(-e))),vec3f(-8),vec3f(7))+vec3f(8));
    let fix=q.xy | (vec2u(q.z,u32(e+22)) << vec2u(4u));
    return n.xy | (n.zw << vec2u(12u)) | (fix << vec2u(24u));
  }`)

const directions=wgslFn(`
  fn bladeDirections(a:vec2<u32>)->vec4<f32>{
    let n=vec4u(a,a >> vec2u(12u)) & vec4u(4095u);
    return (vec4f(n)-vec4f(2048))/2047.0;
  }`)

const correction=wgslFn(`
  fn bladeCorrection(a:vec2<u32>)->vec3<f32>{
    let hi=a >> vec2u(24u);
    let q=vec3u(hi & vec2u(15u),hi.x >> 4u);
    return (vec3f(q)-vec3f(8))*exp2(f32(hi.y >> 4u)-22.0);
  }`)

const eyeAt=z=>pixelRay().mul(z)
const worldAt=view=>cameraWorldMatrix.mul(vec4(view,1)).xyz

function inputs(surface,motion){
  const {soil,face,share,detail,pigment}=bladeSurface(surface.settings,surface)
  // Motion already interpolates the deformed position. Transform it
  // once per fragment instead of sending a second copy of the point.
  const world=modelWorldMatrix.mul(vec4(positionLocal,1)).xyz
  const plane=cross(world.dFdx(),world.dFdy())
  const diff=world.sub(worldAt(eyeAt(positionView.z)))
  const axes=pack(vec4(encode(soil),encode(face)),diff)
  return mrt({surface:positionView.z,colour:vec4(pigment,surface.normal.w),
    axes,blade:vec4(encode(plane),share,detail),velocity:motion.xy})
}

// The inverse projection includes the current lens shift. Preserve
// full float eye depth for both the reconstructed position and the
// renderer's history. Camera motion still comes from the blade itself.
function lighting(target,{settings,skyView}){
  const read=t=>textureLoad(t,screenCoordinate.xy)
  const [surface,colour,axes,blade,velocity]=target.textures.map(read)
  const z=read(target.depthTexture).x
  const dirs=directions(axes)
  const material=litBlade(settings,{soil:decode(dirs.xy),face:decode(dirs.zw),
    share:blade.z,detail:blade.w,pigment:colour.rgb})
  const view=eyeAt(surface.x)
  const world=worldAt(view).add(correction(axes))
  material.name='ground cover light'
  material.side=DoubleSide
  material.contextNode=overrideNodes([[positionWorld,world],[positionView,view],
    [positionViewDirection,normalize(view.negate())]],null,'fragment')
  material.vertexNode=vec4(positionGeometry.xy,0,1)
  material.maskNode=z.lessThan(1)
  material.depthNode=z
  material.aoNode=skyView?colour.w.mul(skyView.pow(1.75)):colour.w
  material.receiverNormal=decode(blade.xy)
  material.mrtNode=mrt({velocity:vec4(velocity.xy,surface.x.negate(),0)})
  return material
}

// One isolated layer per observing camera. All batches still cast
// through their ordinary shadow materials and move their own vertices.
// hiding: what leaves out hidden shoots in this view, or null. Its second
// list is drawn after every first one (cover-hidden.js).
// strips: what draws the far batches without triangles (cover-raster.js), or
// null. Their draws are made all the same, so that nothing has to wait for a
// program where it cannot.
export function coverSurface(surface,draws,source,hiding=()=>null,strips=null){
  const target=surfaceTarget(),scene=new Scene(),batches=new Map(),later=new Map()
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  const material=lighting(target,surface),mesh=new Mesh(geometry,material)
  scene.name='Ground cover surface'
  mesh.name='ground cover light'
  mesh.userData={noField:true,noDag:true,noMerge:true}
  mesh.raycast=()=>{}
  mesh.frustumCulled=false
  mesh.receiveShadow=true
  // Match the original ordering at equal depths. Terrain can have
  // the very same projected depth at the base of a distant blade.
  const depth=new NodeMaterial()
  depth.name='ground cover depth'
  depth.lights=depth.fog=depth.colorWrite=false
  depth.vertexNode=material.vertexNode
  depth.depthNode=material.depthNode
  depth.maskNode=material.maskNode
  depth.mrtNode=mrt({velocity:vec4(0)})
  const twin=new Mesh(geometry,depth)
  twin.name='ground cover light:depth'
  twin.frustumCulled=false
  twin.userData={...mesh.userData,depthOnly:true}
  twin.renderOrder=HIDES
  twin.raycast=mesh.raycast
  mesh.add(twin)
  let layout,velocity,bytes=0
  function blades(geometry,position,name,order){
    const bare=new NodeMaterial()
    bare.name='ground cover surface'
    bare.side=DoubleSide
    bare.positionNode=position
    bare.contextNode=context({invariant:true})
    bare.fog=false
    bare.lights=false
    const draw=new Mesh(geometry,bare)
    draw.name=name
    draw.renderOrder=order
    draw.frustumCulled=false
    draw.matrixAutoUpdate=false
    scene.add(draw)
    return draw
  }
  function create(original){
    // Establish the depth of the curved blades before the regular
    // lattices, even if distant batches acquired materials first.
    const draw=blades(original.geometry,original.material.positionNode,original.name+' surface',original.userData.coverOrder)
    draw.onBeforeRender=original.onBeforeRender
    batches.set(original,draw)
    return draw
  }
  // What comes after all that is drawn first, before the second lists.
  let next=null
  function createLate(original,{geometry,position}){
    // After the last of the orders above.
    const first=batches.get(original),draw=blades(geometry,position,first.name+' late',first.renderOrder+1000)
    draw.onBeforeRender=(r,...rest)=>{
      if(next&&!compiling(r)){
        const work=next
        next=null
        pausePass(r,work)
      }
      original.onBeforeRender(r,...rest)
    }
    later.set(original,draw)
    return draw
  }
  // (A pass that is recorded to have its shaders made wants this one too.)
  twin.onBeforeRender=(r,world,camera)=>{
    if(compiling(r)&&!recordingPass(r))return
    const {width,height}=r.getRenderTarget(),output=r.getMRT()
    const motion=output.get('velocity')
    if(velocity!==motion){
      velocity=motion
      layout=inputs(surface,motion)
    }
    target.setSize(width,height)
    bytes=width*height*36
    const eye=hiding(),mine=compiling(r)?null:strips?.choose(r,camera,source.matrixWorld,draws,eye,output,width,height)
    next=eye&&(encoder=>{
      if(mine)strips.first(encoder)
      eye.answer(encoder,r.backend.get(target.depthTexture).texture,mine?strips.seen:null)
      if(mine)strips.late(encoder)
    })
    for(const drawn of draws.values()){
      const {mesh:original,late}=drawn,far=mine?.has(drawn)
      if(!original.visible&&!batches.has(original))continue
      const draw=batches.get(original)??create(original)
      draw.visible=original.visible&&!far
      if(far)original.onBeforeRender(r)
      draw.matrix.multiplyMatrices(source.matrixWorld,original.matrix)
      draw.matrixWorldNeedsUpdate=true
      if(!late)continue
      const last=later.get(original)??createLate(original,late)
      last.visible=!!eye&&original.visible&&!far
      last.matrix.copy(draw.matrix)
      last.matrixWorldNeedsUpdate=true
    }
    colourPass(r,()=>{
      r.setRenderTarget(target)
      r.setMRT(layout)
      r.render(scene,camera)
    })
    tellDepth(r,target.depthTexture)
    if(!mine)return
    const {device}=r.backend,encoder=device.createCommandEncoder({label:'Far ground cover'})
    if(!eye)strips.first(encoder)
    // The card had no second list to draw.
    next?.(encoder)
    next=null
    strips.finish(encoder,r.backend,target)
    device.queue.submit([encoder.finish()])
  }
  return {mesh,get bytes(){return bytes},
    dispose(){
      for(const draws of [batches,later])for(const draw of draws.values())draw.material.dispose()
      scene.clear()
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      depth.dispose()
      target.dispose()
    }}
}
