import {BufferGeometry,FrontSide,MeshStandardMaterial,MeshStandardNodeMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,mat3,referenceAttribute,attribute,transformNormal,varying,vec3,vec4,float,positionWorld,normalFlat,cameraViewMatrix,normalWorldGeometry,smoothstep,mix} from "../../node_modules/three/build/three.tsl.js"
import {castsWhole} from '../render/bare-shadows.js'
import {projectedNormal,projectedSlope} from '../render/layer-sample.js'
import {fractureMesh} from './fractured-stone.js'
import {stoneSeed,stoneJoints} from './stone-joints.js'
import {stoneLichen} from './stone-lichen.js'
import {stoneForm} from './stone-form.js'

// A trace of soil on the rock and less open sky near the ground.
// Sample the triangles under the face, even when the centre of the
// block is on the other side of a ridge. Upper faces stay cleaner.
function soilLine(nodes,p,n,grain,groundHeight,{rise,strength}){
  if(!Number.isFinite(rise)||rise<=0||!Number.isFinite(strength)||strength<0||strength>1)
    throw RangeError('Use a positive soil rise in metres and strength between zero and one')
  const bed=groundHeight(p.xz)
  const height=p.y.sub(bed.x).max(0).div(rise)
  const exposure=smoothstep(.46,.99,n.y).mul(.94).oneMinus()
  const contact=bed.y.mul(exposure).mul(strength)
  const low=smoothstep(0,1.54,height).oneMinus().mul(contact)
  // Dirt collects in pits. Break up the splash above a narrow damp
  // strip with the same grain as the relief and the fine dark seams.
  const pits=grain.w.oneMinus().mul(6).add(.47).sub(nodes.colorNode.g.mul(1.85)).clamp()
  const damp=smoothstep(0,.54,height).oneMinus()
  const specks=smoothstep(.06,.34,pits.sub(height.mul(.66))).mul(.69)
  const stain=damp.max(specks).mul(contact)
  return {...nodes,
    colorNode:nodes.colorNode.mul(vec3(.61,.69,.77).mul(stain).oneMinus()),
    roughnessNode:mix(nodes.roughnessNode,float(.88),stain),
    aoNode:nodes.aoNode.mul(low.mul(.68).oneMinus())}
}

function mineralSettings(m){
  if(m==null)return null
  const {size,mean,contrast,grain,relief}=m
  if(!Number.isFinite(size)||size<=0||!Array.isArray(mean)||mean.length!==3||
     !Array.from(mean).every(x=>Number.isFinite(x)&&x>0)||
     !Number.isFinite(contrast)||contrast<0||contrast>1||
     ![grain,relief].every(x=>Number.isFinite(x)&&x>=0))
    throw RangeError('Invalid stone mineral size, mean colour, contrast or relief')
  return {size,contrast,grain,relief,gain:vec3(...mean.map(x=>contrast/x))}
}

// Use a physical grain size on every shape. The colour chosen for the
// individual fragment is multiplied in by the instance draw.
export function stoneSurface({grain,block,lichen:map},film,skyView,{groundHeight,soilContact,lichen}={}){
  // Material and pass nodes may also request a plain vec2 UV.
  // Keep our packed bed coordinates distinct from ordinary UVs.
  const minerals=mineralSettings(block.minerals)
  const packed=attribute('stoneBed','vec4')
  const facet=attribute('stoneFace','vec3')
  const bed=Fn(builder=>{
    if(builder.hasGeometryAttribute('stoneFace'))return facet.xy
    return builder.hasGeometryAttribute('stoneBed')?packed.xy:attribute('uv','vec2')
  })()
  // Light each distant facet separately. Continue to project the
  // scan and the crust through the connected mesh across a joint.
  const p=positionWorld
  const n=Fn(builder=>{
    if(!builder.hasGeometryAttribute('stoneFace'))return normalWorldGeometry
    const face=normalFlat.transformNormalByInverseViewMatrix(cameraViewMatrix)
    return mix(normalWorldGeometry,face,facet.z).normalize()
  })()
  const projection=Fn(builder=>{
    if(!builder.hasGeometryAttribute('stoneBed'))return normalWorldGeometry
    const xy=packed.zw,h=xy.x.abs().add(xy.y.abs()).oneMinus()
    let v=vec3(xy.add(xy.sign().mul(h.min(0))),h)
    // Also where the new geometry draws the stones. Its draws are no
    // InstancedMesh, but serve the same values (scene checker, G5: without
    // this a turned boulder is projected along the wrong axes and smears).
    if(builder.object.isInstancedMesh||builder.object.userData.virtual?.attributes['of:plantX']){
      const basis=mat3(referenceAttribute('plantX','vec3'),referenceAttribute('plantY','vec3'),referenceAttribute('plantZ','vec3'))
      v=transformNormal(v,basis)
    }
    return varying(transformNormal(v)).normalize()
  })()
  const q=projection.abs().pow2().pow2(),weights=q.div(q.dot(vec3(1)))
  const x=vec3(1,0,0),y=vec3(0,1,0),z=vec3(0,0,1)
  const axes=[[p.zy,z,y],[p.xz,x,z],[p.xy,x,y]]
  let colour=vec3(0),bump=vec4(0)
  for(let i=0;i<3;i++){
    const [st,u,v]=axes[i],w=weights.element(i)
    const fine=st.div(grain.size*.61),wide=st.div(minerals?.size??block.size*.16)
    const pits=grain.diffuse.sample(fine).rgb.mul(vec3(.73,1.05,1.52))
    const vein=block.diffuse.sample(wide).rgb.mul(vec3(...block.tint))
    // Modulate fine grains around the mean of the tinted scan so
    // deep splits can stay dark. Use the same footprint for relief.
    const c=minerals?pits.mul(vein.mul(minerals.gain).add(1-minerals.contrast)):mix(pits,vein,.27)
    const a=projectedSlope(grain.normal.sample(fine),u,v)
    const b=projectedSlope(block.normal.sample(wide),u,v)
    const slope=minerals?
      vec4(a.xyz.mul(minerals.grain).add(b.xyz.mul(minerals.relief)),a.w.add(b.w).mul(.5)):
      a.mul(.73).add(b.mul(.27))
    colour=colour.add(c.mul(w))
    bump=bump.add(slope.mul(w))
  }
  const coat=lichen?stoneLichen(map,lichen,axes,weights,p,projection,colour,bump):null
  if(coat){colour=coat.colour;bump=coat.bump}
  const joint=bed.y
  const streak=smoothstep(.09,.025,bed.x.sub(.25).abs()).mul(joint.oneMinus())
  const nodes={
    colorNode:colour.mul(joint).add(streak.mul(.11)),
    normalNode:projectedNormal(minerals?bump:vec4(bump.xyz.mul(.66),bump.w),n),
    roughnessNode:coat?.rough??float(.77),
    aoNode:skyView?joint.mul(skyView.pow(1.75)):joint
  }
  const material=castsWhole(new MeshStandardNodeMaterial())
  material.name='Deposited stone'
  // A partially buried shell has its exit face below the receiver.
  // Cast from the face the sun actually hits, including at the join.
  material.shadowSide=FrontSide
  const dry=soilContact&&groundHeight?soilLine(nodes,p,n,bump,groundHeight,soilContact):nodes
  return Object.assign(material,film?film.stone(dry,p):dry)
}

// The field material needs just the solid geometry. Share the same
// triangles without forwarding per-pixel inputs to the scene cook.
function lightBlocker(g){
  return new BufferGeometry().setIndex(g.index)
    .setAttribute('position',g.attributes.position)
    .setAttribute('normal',g.attributes.normal)
}

export function stoneModels(recipe,material,shards=0,project=false){
  const {kind,forms,crease,faceted}=recipe
  const large=kind==='boulders',templates=new Map()
  const light=large?new MeshStandardMaterial({color:0x696967}):null
  return Array.from({length:forms+shards},(_,i)=>{
    const seed=stoneSeed(kind)
    const form=i>=forms?fractureMesh(stoneJoints(recipe,i-forms),crease,faceted):stoneForm(seed+i,forms===1?.53:.08+.86*i/(forms-1),templates)
    const detail={matchShadow:true,thresholds:[267,74,21],shadowThresholds:[174,60,16],minPixels:1.4,minShadowPixels:1.1}
    const levels=(large?[24,10,5,2]:[15,7,4,2]).map(n=>{
      const geometry=form.shell(n,project)
      return [{geometry,material,basis:geometry.hasAttribute('stoneBed')}]
    })
    return {id:kind+'-'+i,tinted:true,levels,detail,
      field:large?[{geometry:lightBlocker(levels.at(-1)[0].geometry),material:light}]:[]}
  })
}
