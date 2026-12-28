import {float,vec4,mix,smoothstep,normalViewGeometry} from "../node_modules/three/build/three.tsl.js"

// Broaden the GGX slope distribution by the normal variance across a
// pixel. Apply the same filtered lobe to sunlight, local lamps and SSR.
export function wetFilm({top,face,specular,rough,pool,metal,active}){
  const dx=top.dFdx(),dy=top.dFdy()
  const variance=dx.dot(dx).add(dy.dot(dy)).mul(.12).min(.115)
  const polished=pool.mul(.85).oneMinus()
  const strength=active.mul(metal.lessThan(.5).toFloat()).mul(polished)
  const filtered=rough.pow(4).add(variance.mul(strength)).sqrt().sqrt()
  const blur=smoothstep(.001,.067,variance).mul(strength).mul(.38)
  const normal=mix(top,face,blur).normalize()
  const cover=specular.mul(1.62).clamp().mul(smoothstep(.006,.1,specular))
  function encode(fallback,orientation=normal){
    // Keep the attachment count fixed. Below -1, alpha stores the
    // negative roughness with an offset. Vector length stores coverage.
    const packed=vec4(orientation.mul(cover.add(1)),filtered.add(1).negate())
    return active.greaterThan(0).and(metal.lessThan(.5)).and(specular.greaterThan(.006)).select(packed,fallback)
  }
  return {normal,rough:filtered,encode}
}

// Coat a non-metallic ground material at a receding waterline. A mask
// supplied by the site restricts this to beaches connected to the water.
// Keep colour images and raised detail visible through the wet layer.
export function shoreFilm({colorNode,normalNode,roughnessNode},{fresh,damp},mask=float(1),{darken=.13,face=normalViewGeometry,fallback}={}){
  if(!Number.isFinite(darken)||darken<0||darken>.93)throw RangeError('Invalid wet surface darkening')
  // Break the coat on raised grains before filtering the reflection.
  const relief=normalNode.dot(face).clamp().oneMinus()
  const film=fresh.mul(mask).mul(relief.mul(2.1).clamp().oneMinus()).clamp()
  const wet=damp.mul(mask).clamp()
  const top=mix(normalNode,face,film.mul(.81)).normalize()
  const rough=mix(mix(roughnessNode,float(.53),wet),float(.185),film)
  const coat=wetFilm({top,face,specular:film,rough,pool:film,metal:float(0),active:wet})
  return {
    colorNode:colorNode.mul(wet.mul(darken).add(film.mul(.062)).oneMinus()),
    normalNode:coat.normal,roughnessNode:coat.rough,
    reflectorNode:coat.encode(fallback??vec4(normalNode,roughnessNode))
  }
}
