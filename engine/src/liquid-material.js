// Draws the liquid in a container: the part of a closed mesh under a plane.
//
// One draw of the container's inner hull, both sides, nothing above the
// plane. Front faces are the liquid seen through the wall; back faces are
// seen only through the cut, and are shaded as the flat surface, which is
// what closes the volume without any geometry for the cap. The plane comes
// from src/liquid.js (liquidPlane), per frame.
//
//   const {material,plane,agitation}=liquidMaterial({color:0x7a1020})
//   mesh=new Mesh(innerHull,material)
//   each frame: plane.value.fromArray(liquidPlane(profile,fill,motion.normal(),mesh.matrixWorld.elements))
//               agitation.value=motion.agitation()
//
// Any light set and any pipeline that draws a MeshStandardNodeMaterial.
import {MeshStandardNodeMaterial,DoubleSide,Color,Vector4} from "../node_modules/three/build/three.webgpu.js"
import {Fn,uniform,vec3,float,positionWorld,normalView,frontFacing,cameraViewMatrix,cameraPosition,mix,smoothstep,sin,time,select,Discard,saturate,pow} from "../node_modules/three/build/three.tsl.js"

//   color: the liquid near its surface. deep: at `depth` metres under it.
//   surface: the top, seen from above. foam: the line where it meets the
//   wall, `foamWidth` metres high (more when agitated).
//   glow: emitted light, times the colour (potions, lava, coolant).
//   ripple: height in metres of the waves an agitation of 1 raises;
//   rippleScale: their size in metres.
//   plane: a vec4 node to use in place of the uniform (an instanced
//   attribute, for many containers in one draw).
export function liquidMaterial({color=0x2a6f8f,deep=0x0a1c2a,surface=null,foam=0xe8f0f0,foamWidth=.012,depth=.25,glow=0,
  roughness=.08,metalness=0,ripple=.004,rippleScale=.05,plane:planeNode=null}={}){
  const plane=uniform(new Vector4(0,1,0,0)),agitation=uniform(0)
  const shallow=uniform(new Color(color)),dark=uniform(new Color(deep)),top=uniform(surface===null?new Color(color).lerp(new Color(foam),.18):new Color(surface)),froth=uniform(new Color(foam))
  const emit=uniform(glow),band=uniform(foamWidth),reach=uniform(depth),wave=uniform(ripple),size=uniform(rippleScale)
  const p=planeNode??plane
  const material=new MeshStandardNodeMaterial({side:DoubleSide,roughness,metalness})
  // Height over the surface, with waves while agitated.
  const height=Fn(()=>{
    const q=positionWorld.div(size)
    const waves=sin(q.x.mul(1.7).add(time.mul(9))).mul(sin(q.z.mul(2.3).sub(time.mul(7)))).add(sin(q.x.add(q.z).mul(3.1).add(time.mul(13))).mul(.5))
    return positionWorld.dot(p.xyz).sub(p.w).add(waves.mul(wave).mul(agitation))
  })()
  const under=height.negate()
  const body=mix(shallow,dark,saturate(under.div(reach)))
  const line=smoothstep(band.mul(agitation.mul(1.5).add(1)),float(0),under)
  // The cut: lit as a flat surface, looking brighter at a grazing angle.
  const grazing=pow(saturate(float(1).sub(cameraPosition.sub(positionWorld).normalize().dot(p.xyz).abs())),3)
  const cap=mix(top,froth,saturate(agitation.mul(.25).add(grazing.mul(.2))))
  const tint=select(frontFacing,mix(body,froth,line),cap)
  material.colorNode=Fn(()=>{
    Discard(height.greaterThan(0))
    return tint
  })()
  material.normalNode=select(frontFacing,normalView,cameraViewMatrix.transformDirection(p.xyz))
  material.emissiveNode=tint.mul(emit)
  return {
    material,plane,agitation,
    uniforms:{color:shallow,deep:dark,surface:top,foam:froth,glow:emit,foamWidth:band,depth:reach,ripple:wave,rippleScale:size},
  }
}
