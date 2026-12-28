import {VSMShadowMap} from "../../node_modules/three/build/three.webgpu.js"
import {
  Fn,If,cameraWorldMatrix,diffuseContribution,float,lightShadowMatrix,mix,normalFlat,positionWorld,reference,renderGroup,
  smoothstep,specularColor,texture,vec2,vec3,vec4,wgslFn
} from "../../node_modules/three/build/three.tsl.js"
import {DielectricLighting} from './dielectric.js'
import {sunDepth} from './sun-coverage.js'

// The shadow map sees the sunlit skin. For each tap measure from
// there to the exit point, in metres. Filter surviving light, never
// the depths of unrelated surfaces. Alpha carries the supported share.
// See GPU Gems ch. 16 on estimating thickness with a depth map.
const through=wgslFn(`
fn throughSurface(depth: texture_depth_2d, proj: mat4x4f, world: vec3f, signZ: f32,
  loss: vec3f, share: f32, radius: f32, weights: vec2f, incidence: vec2f) -> vec4f {
  let coord = (proj * vec4f(world,1.0)).xyz;
  let q = abs(coord*2.0-1.0);
  let fade = share*(1.0-smoothstep(0.93,0.997,max(max(q.x,q.y),q.z)));
  if (fade <= 0.0 || weights.x+weights.y <= 0.0) { return vec4f(0.0); }
  let size = textureDimensions(depth);
  let p = vec2f(coord.x,1.0-coord.y)*vec2f(size)-0.5;
  // For an orthographic light the lengths of the matrix rows are
  // UV and depth per metre, including any zoom or view offset.
  let rows = transpose(proj);
  let pitch = vec2f(size)*vec2f(length(rows[0].xyz),length(rows[1].xyz));
  let span = signZ/length(rows[2].xyz);
  // Equal steps in distance from the ray, turning by the golden
  // angle. The spokes stay fixed in the sun plane as the eye moves.
  let turn = mat2x2f(-0.737369,0.675490,-0.675490,-0.737369);
  var spoke = vec2f(1.0,0.0);
  var light = vec4f(0.0);
  let count = select(1,17,radius>0.0);
  for (var i=0; i<count; i++) {
    let offset = spoke*(max(0.0,f32(i)-0.5)*radius/16.0);
    spoke = turn*spoke;
    let at = p+offset*pitch;
    let fraction = fract(at);
    let value = select(weights.x,weights.y/16.0,i>0);
    let cosine = select(incidence.x,incidence.y,i>0);
    let r2 = dot(offset,offset);
    for (var y=0; y<2; y++) {
      for (var x=0; x<2; x++) {
        let ij = vec2i(x,y);
        let cell = vec2i(floor(at))+ij;
        if (any(cell<vec2i(0)) || any(cell>=vec2i(size))) { continue; }
        let entry = textureLoad(depth,cell,0);
        let delta = (coord.z-entry)*span;
        if (entry>0.0 && entry<1.0 && (i>0 || delta>=0.0)) {
          let w = mix(1.0-fraction,fraction,vec2f(ij));
          let distance = sqrt(delta*delta+r2);
          light += vec4f(exp(-loss*distance)*cosine,1.0)*(value*w.x*w.y);
        }
      }
    }
  }
  return light*fade;
}`)

const prop=(obj,key)=>reference(key,'float',obj).setGroup(renderGroup)

// Deferred until after the ordinary direct term has set up the
// shadow node and its depth texture, including on the first draw.
function transmission(maps,loss,share,radius,weights,incidence){
  return Fn(builder=>{
    function path(light,weight){
      const {camera,map}=light.shadow
      const target=map?.depthTexture
      if(!target||target.isArrayTexture||!camera.isOrthographicCamera)return vec4(0)
      const signZ=float(builder.renderer.reversedDepthBuffer?-1:1)
      return through({depth:texture(target),proj:lightShadowMatrix(light),world:positionWorld,signZ,
        loss,share:weight,radius,weights,incidence})
    }
    const {light,outer,blend,outerWeight}=maps
    if(!outer)return path(light,share)
    return path(light,share.mul(blend.oneMinus())).add(path(outer,share.mul(outerWeight)))
  })()
}

class SubsurfaceLighting extends DielectricLighting{
  direct(input,builder){
    const {lightNode,reflectedLight,lightDirection}=input
    const light=lightNode?.light
    const {renderer,material,object,context}=builder
    const maps=light?.isDirectionalLight&&light.castShadow&&lightNode.baseColorNode&&object.receiveShadow&&
      renderer.shadowMap.enabled&&renderer.shadowMap.type!==VSMShadowMap&&
      !context.getShadow&&!material.receivedShadowNode&&sunDepth(lightNode)
    if(!maps)return super.direct(input,builder)

    // Keep the specular lobe. The central ray transmits only on
    // the backlit side. The surrounding area can exchange light on
    // either face. The two weights together are at most one. Base
    // colour still includes cloud and terrain horizon shadows.
    const front=vec3(0).toVar()
    super.direct({...input,reflectedLight:{...reflectedLight,directDiffuse:front}},builder)
    const profile=material.subsurfaceNode
    const facing=(material.exitNormalNode??normalFlat).dot(lightDirection).negate()
    const radius=material.diffusionNode??float(0)
    const blur=smoothstep(0,.4,radius).mul(.71)
    const turned=smoothstep(-.32,.58,facing)
    const weights=vec2(turned.mul(blur.oneMinus()),blur)
    const share=profile.w.mul(prop(light.shadow,'intensity'))
    const incidence=vec2(facing.clamp().mul(.74).add(.26),facing.abs().clamp().mul(.68).add(.32))
    const path=transmission(maps,profile.xyz,share,radius,weights,incidence)
    const incoming=lightNode.baseColorNode.mul(1/Math.PI)
    const scattered=incoming.mul(diffuseContribution).mul(specularColor.oneMinus())
    reflectedLight.directDiffuse.addAssign(front.mul(path.w.oneMinus()).add(scattered.mul(path.rgb)))
  }
  indirect(builder){
    super.indirect(builder)
    const {material,context}=builder
    const {irradianceVolume,reflectedLight}=context
    if(!irradianceVolume||!material.diffusionNode)return
    const profile=material.subsurfaceNode
    const share=profile.w.mul(smoothstep(0,.4,material.diffusionNode)).mul(.64)
    If(share.greaterThan(0),()=>{
      // Use the most transmissive channel to choose one offset
      // for all three, then attenuate each separately.
      // Previous screen depth describes the exit, not the entry.
      const height=profile.x.min(profile.y).min(profile.z).reciprocal().mul(.49).min(1.6)
      const up=vec3(0,1,0)
      const n=cameraWorldMatrix.transformDirection(material.exitNormalNode??normalFlat)
      const axis=n.mul(.68).add(up).normalize()
      const start=positionWorld.add(up.mul(height))
      const incoming=irradianceVolume.irradiance(start,axis,{useScreen:false,
        interpolate:material.userData.irradianceFilter==='linear',samplerNode:material.irradianceSamplerNode})
      const colour=diffuseContribution.mul(specularColor.oneMinus()).mul(1/Math.PI)
      const filtered=profile.xyz.mul(height).mul(-.34).exp()
      const scattered=incoming.mul(colour).mul(filtered)
      reflectedLight.indirectDiffuse.assign(mix(reflectedLight.indirectDiffuse,scattered,share))
    })
  }
}

function setupLightingModel(){return new SubsurfaceLighting()}

// Apply after dielectric() to a standard nonmetallic receiver. Length
// is a positive RGB TSL node in metres, weight a fraction in [0,1].
// Use an unperturbed exit normal in view space for rounded surfaces.
// Optional diffusionNode is a nonnegative TSL radius in metres.
export function subsurface(length,weight,exitNormalNode=null,diffusionNode=null){
  const loss=length.max(.0001).reciprocal()
  return {subsurfaceNode:vec4(loss,weight.clamp()),exitNormalNode,diffusionNode,setupLightingModel}
}
