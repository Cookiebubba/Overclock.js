import {float,mix,referenceAttribute,smoothstep,varying,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {liquidNoise} from '../liquid-surface.js'
import {projectedSlope,layerPair,layerSample,tilePattern} from '../render/layer-sample.js'

// The scan's pale crust has a much stronger green channel than the
// red-brown substrate. Only take the pattern and relief. The rock
// underneath keeps its local grain, joints and mineral colour.
function validate(map,{density,gold,ash,diameter}){
  const channel=map?.mask??[-.21,1,0]
  const rgb=c=>Array.isArray(c)&&c.length===3&&Array.from(c).every(x=>Number.isFinite(x)&&x>=0&&x<=1)
  if(!Array.isArray(channel)||channel.length!==3||!Array.from(channel).every(Number.isFinite)||
     !rgb(gold)||!rgb(ash)||!Number.isFinite(density)||density<0||density>1||
     !Number.isFinite(diameter)||diameter<=0||!Number.isFinite(map?.size)||map.size<=0)
    throw RangeError('Invalid stone lichen palette, density or map size')
  return channel
}

// The same colour, growth and coverage on a loose stone and on
// continuous bedrock. A boulder has one age. A ledge has sheltered
// undersides and several ages of exposed surface on the same mesh.
function patina({density,gold,ash},map,p,colour,bump,{age,species,light,mask,relief,specks,active=null},stain,wear){
  const {node,periods}=liquidNoise()
  // A lower mip records an average over the colony. Thresholding it
  // like a close texel would remove small patches in the distance.
  const span=p.dFdx().length().max(p.dFdy().length()).div(map.size)
  const far=smoothstep(.0019,.012,span),mean=mask.sub(.012).max(0)
  const crust=mix(smoothstep(.052,.096,mask),mean.mul(6.8).clamp(),far)
  const fringe=mix(smoothstep(.023,.053,mask).sub(crust).max(0),mean.mul(2.45).clamp(),far)
  const broad=layerSample(node,p.xz.add(p.y.mul(vec2(.54,-.79))).div(periods*.17),active).rgb
  const patch=smoothstep(.07,.61,broad.x.add(age.mul(.19)).sub(.1))
  const old=smoothstep(.07,.64,age).mul(light).mul(density).mul(patch.mul(.76).add(.24))
  const warm=species.add(broad.z.sub(.5).mul(.87)).add(mask.mul(.91)).sub(colour.g.mul(.63))
  const tone=mix(vec3(...ash),vec3(...gold),smoothstep(.37,.67,warm))
  const fleck=specks.x.sub(.5).mul(.55).add(specks.z.mul(.38)).add(.93)
  const split=specks.y.mul(.97).sub(.074).max(0)
  const coat=tone.mul(mask.mul(2.36).add(.71).clamp(.63,1.39)).mul(fleck).mul(split.oneMinus())
  const base=colour.mul(old.mul(stain).oneMinus()).mul(fringe.mul(old).mul(.91).oneMinus())
  const cover=old.mul(crust)
  return {colour:mix(base,coat,cover),bump:mix(bump,relief,old.mul(wear).add(cover.mul(.55))),
    rough:cover.mul(.136).add(.77)}
}

export function stoneLichen(map,settings,axes,weights,p,n,colour,bump){
  const {diameter}=settings
  const channel=validate(map,settings)
  const variation=referenceAttribute('plantVariation','float')
  const age=varying(variation),species=varying(variation.mul(5.61).fract())
  const {node,cells}=liquidNoise()
  const offset=age.mul(vec2(3.34,2.18))
  let mask=float(0),relief=vec4(0),specks=vec3(0)
  for(let i=0;i<3;i++){
    const [st,u,v]=axes[i],w=weights.element(i),coord=st.div(map.size).add(offset)
    const texel=map.diffuse.sample(coord)
    mask=mask.add(texel.rgb.dot(vec3(...channel)).mul(w))
    // Irregular scales a few millimetres wide, separated by dark
    // lines. Use the same filtered distance texture as the wet bank.
    const cell=node.sample(st.div(cells*diameter).add(offset)).rgb
    specks=specks.add(cell.mul(w))
    relief=relief.add(projectedSlope(map.normal.sample(coord),u,v).mul(w))
  }
  const light=smoothstep(-.32,.41,n.y)
  return patina(settings,map,p,colour,bump,{age,species,light,mask,relief,specks},.33,.35)
}

export function rockLichen(map,paired){
  const settings=map.outcrop
  const channel=validate(map,settings)
  const {end,diameter}=settings
  if(!Number.isFinite(end)||end<=0)throw RangeError('Invalid lichen reach')
  if(settings.density===0)return null
  const {node,periods,cells}=liquidNoise()
  return (uv,axes,weights,p,up,d,exposed,colour,bump)=>{
    const uvw=p.xz.add(p.y.mul(vec2(.54,-.79)))
    // Sample the two age fields only on exposed, near faces turned toward the sky.
    const light=smoothstep(-.2,.59,up).mul(smoothstep(.38*end,end,d).oneMinus())
    const open=exposed.and(light.greaterThan(0))
    const ageMap=layerSample(node,uvw.div(2.38*periods),open)
    const small=layerSample(node,uvw.div(.84*periods),open)
    const age=smoothstep(.31,.74,ageMap.x.mul(.74).add(small.z.mul(.44)).sub(.03))
    const species=ageMap.z.mul(.79).add(small.x.mul(.35)).sub(.12)
    const active=open.and(age.greaterThan(.07))
    let mask=float(0),relief=vec4(0),specks=vec3(0)
    for(let i=0;i<3;i++){
      const [u,v]=axes[i],st=uv[i],w=weights.element(i)
      const show=active.and(w.greaterThan(.00001))
      const pat=tilePattern(st,map.size*.69,{sharp:true})
      const sample=layerPair(map,st.div(map.size),show,pat,paired)
      mask=mask.add(sample.diffuse.rgb.dot(vec3(...channel)).mul(w))
      relief=relief.add(projectedSlope(sample.normal,u,v).mul(w))
      specks=specks.add(layerSample(node,st.div(cells*diameter),show).rgb.mul(w))
    }
    // Stain a ledge less than a fallen stone. Leave its fractures clear.
    return patina(settings,map,p,colour,bump,{age,species,light,mask,relief,specks,active},.12,.1)
  }
}
