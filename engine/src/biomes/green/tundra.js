import {BufferAttribute} from "../../../node_modules/three/build/three.webgpu.js"
import {stoneForm} from '../../landscape/stone-form.js'
import {mountainHeath} from '../../landscape/mountain-heath.js'
import {mountainAvens} from '../../landscape/mountain-avens.js'
import {shortFescue} from '../../landscape/short-fescue.js'
import {noise} from '../../landscape/noise.js'
import {ramp} from './country.js'

// Consistent joints in all three meshes. A lichen crust takes the
// upward-facing facets, shading down into the narrow seams.
export function erratic(form,lod){
  const geometry=stoneForm(1173+form,.11+.065*(form%4)).shell([12,5,2][lod])
  geometry.scale(1,.48+.096*(form%5),.75+.084*(form%4))
  const {position:p,normal:n,uv}=geometry.attributes
  const colors=new Float32Array(3*p.count)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    const lichen=ramp(.07,.34,noise(x*5,z*5+y*1.7,form))*ramp(.31,.82,n.getY(i))
    const band=noise(x*3,y*12+z,form+92)
    const slate=(.116+band*.094+form*.004)*uv.getY(i)*ramp(-.47,.23,y)
    colors.set([slate+.118*lichen,slate+.149*lichen,slate*1.1+.019*lichen],i*3)
  }
  geometry.setAttribute('color',new BufferAttribute(colors,3))
  return geometry
}

const thaw=(s,d)=>ramp(.03,.27,d)*(1-s.snow)*(1-s.ice)*(.98-.79*s.rock)
export const tundra=[
  {name:'erratics',stone:true,salt:225,n:2,range:169,lods:[11,39],forms:6,scale:1.61,shape:erratic,
    grow:s=>(.06+.66*s.rock)*(1-.87*s.snow)},
  {name:'scree',stone:true,salt:226,n:13,range:33,lods:[3,11],scale:.26,shape:erratic,
    grow:s=>(.13+.86*s.rock)*(1-s.snow)},
  {name:'chips',salt:228,n:36,range:6,lods:[1.3],scale:.063,rest:true,
    shape:(i,l)=>erratic(i+3,l+1),grow:s=>(.32+.69*s.rock)*(1-s.snow)},
  {name:'heath',salt:242,n:9,range:19,lods:[2.5,7],bend:.12,scale:1.31,
    shape:(i,l)=>mountainHeath(i*4).shape(l+1),
    grow:(s,d)=>thaw(s,d)*ramp(-.19,.17,s.patch)},
  {name:'avens',salt:243,n:12,range:11,lods:[1.75,4],bend:.18,
    shape:(i,l)=>mountainAvens(i*4).shape(l+1),
    grow:(s,d)=>thaw(s,d)*ramp(.06,.27,s.grain)},
  {name:'tussocks',salt:234,n:25,range:21,lods:[4,11],scale:2.9,bend:.37,
    shape:(i,l)=>shortFescue(i).shape(l+1),
    grow:(s,d)=>thaw(s,d)*ramp(.36,-.19,s.patch-.28*s.grain)}
]
