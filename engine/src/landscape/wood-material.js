import {FrontSide,MeshStandardNodeMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {attribute,mix,normalMap,normalWorldGeometry,positionWorld,smoothstep,texture,uv,vec2,vec3} from "../../node_modules/three/build/three.tsl.js"

// One material for the whole broken surface. Across a UV seam the
// tangent wraps but the local weathering and end-grain radius agree.
export function woodMaterial({bark,fibre,earth,film,skyView,colour=[1.36,1.34,1.29],bump=1}){
  if(!Array.isArray(colour)||colour.length!==3||!Array.from(colour).every(c=>Number.isFinite(c)&&c>=0&&c<=8)||
    !Number.isFinite(bump)||bump<0||bump>4)throw RangeError('Invalid log surface')
  const wood=attribute('wood','vec3'),end=wood.z.greaterThanEqual(0).toFloat()
  const st=uv(),b=st.mul(vec2(1,.56))
  const raw=texture(fibre.map,st).rgb
  const furrows=texture(fibre.arm,st)
  const murk=texture(bark.arm,b)
  const remnant=smoothstep(.39,.59,wood.x.add(murk.r.sub(.7).mul(.61)).add(raw.r.sub(.14).mul(.75)))
    .mul(end.oneMinus())
  const face=normalWorldGeometry.y
  const light=wood.y.mul(smoothstep(-.86,.58,face).mul(.23).add(.77))
  // The fibres on a snapped end run into the surface. Subtle local
  // bands have their own centre on each broken limb, large or small.
  const ring=wood.z.mul(128).add(raw.g.mul(12))
  const fade=smoothstep(3.1,.7,ring.fwidth())
  const bands=ring.sin().mul(fade).mul(.088).add(1)
  const split=vec3(1.31,1.18,.94).mul(bands)
  const timber=raw.mul(vec3(...colour)).mul(mix(vec3(1),split,end))
  const soil=wood.x.negate().clamp()
  const surface=mix(timber,texture(bark.map,b).rgb,remnant)
  const relief=mix(texture(fibre.normal,st).rgb,texture(bark.normal,b).rgb,remnant)
  const dirt=earth?earth.diffuse.sample(st).rgb.mul(vec3(.136,.118,.086)):vec3(.058,.032,.013)
  const nodes={
    colorNode:mix(surface,dirt,soil).mul(light),
    normalNode:normalMap(earth?mix(relief,earth.normal.sample(st).rgb,soil):relief,vec2(bump)),
    roughnessNode:mix(mix(furrows.g,murk.g,remnant).clamp(.45,.97),.96,soil),
    aoNode:mix(furrows.r,murk.r,remnant).mul(skyView??1).mul(wood.y.min(1))
  }
  const material=new MeshStandardNodeMaterial()
  material.name='Fallen wood'
  material.shadowSide=FrontSide
  return Object.assign(material,film?film.coat(nodes,positionWorld,null,undefined,.62):nodes)
}
