import {attribute,materialColor,materialEmissive,materialRoughness,mix,vec2,smoothstep,float} from "../node_modules/three/build/three.tsl.js"
import {MeshStandardNodeMaterial,MeshStandardMaterial} from "../node_modules/three/build/three.webgpu.js"
import {BufferAttribute} from "../node_modules/three/build/three.webgpu.js"

// Decorate only a deliberately named material. This never guesses from
// a file path, an emissive colour or the name of a building.
export function windowBindings(manifest){
  const options=manifest.windowMaterials
  const result=new Map()
  if(options===undefined)return result
  if(!options||Array.isArray(options)||typeof options!=='object')throw TypeError('Expected windowMaterials object')
  for(const [name,v] of Object.entries(options)){
    if(!name.trim()||!v||typeof v!=='object'||Array.isArray(v))throw TypeError('Invalid window material')
    for(const k of Object.keys(v))if(!['occupancy','depth','brightness','leaded'].includes(k))throw TypeError('Unknown window option '+k)
    const opt={occupancy:.62,depth:2.8,brightness:2.9,leaded:true,...v}
    if(typeof opt.leaded!=='boolean')throw TypeError('Expected boolean leaded')
    for(const [k,lo,hi] of [['depth',.2,12],['occupancy',0,1],['brightness',0,12]]){
      if(!Number.isFinite(opt[k])||opt[k]<lo||opt[k]>hi)throw RangeError('Invalid window '+k)
    }
    result.set(name,opt)
  }
  return result
}

// One unbroken front-facing island per sheet. A tiled glass texture
// is not an aperture chart. Preserve all UV sets and reconstruct the
// local centre from topology, including for arched and round openings.
export function openings(g){
  if(g.attributes.roomOffset)return
  const {position:p,normal:n}=g.attributes,index=g.index
  if(!p||!n)throw TypeError('Windows need positions and normals')
  const total=p.count,ids=new Int32Array(total)
  const count=index?index.count:total
  const data=new Float32Array(total*3)
  const at=i=>index?index.getX(i):i
  for(let i=0;i<total;i++)ids[i]=i
  function root(i){
    while(ids[i]!==i){ids[i]=ids[ids[i]];i=ids[i]}
    return i
  }
  // Also join duplicated seam vertices on non-indexed triangle soups.
  const seen=new Map()
  for(let i=0;i<total;i++){
    const key=[p.getX(i),p.getY(i),p.getZ(i),n.getX(i),n.getY(i),n.getZ(i)].map(x=>Math.round(x*1e4)).join(',')
    const prev=seen.get(key)
    if(prev===undefined)seen.set(key,i)
    else ids[i]=prev
  }
  for(let i=0;i<count;i+=3){
    const a=root(at(i))
    ids[root(at(i+1))]=a
    ids[root(at(i+2))]=a
  }
  const boxes=new Map()
  for(let i=0;i<total;i++){
    const r=root(i)
    if(!boxes.has(r)){
      const len=Math.hypot(n.getX(i),n.getZ(i))||1
      boxes.set(r,{x:n.getZ(i)/len,z:-n.getX(i)/len,min:Infinity,max:-Infinity,low:Infinity,high:-Infinity})
    }
    const b=boxes.get(r)
    const u=p.getX(i)*b.x+p.getZ(i)*b.z
    b.min=Math.min(b.min,u)
    b.max=Math.max(b.max,u)
    b.low=Math.min(b.low,p.getY(i))
    b.high=Math.max(b.high,p.getY(i))
  }
  for(let i=0;i<total;i++){
    const b=boxes.get(root(i))
    if(b.max-b.min<.14||b.high-b.low<.22||Math.abs(n.getY(i))>.45)continue
    data[3*i]=p.getX(i)*b.x+p.getZ(i)*b.z-(b.min+b.max)*.5
    data[3*i+1]=p.getY(i)-(b.low+b.high)*.5
    data[3*i+2]=1
  }
  g.setAttribute('roomOffset',new BufferAttribute(data,3))
}

// Scope the cache to one map. An option record is shared by all the
// matching named GLB materials, across files and LODs. Material accessors
// and the roomOffset attribute still resolve separately on each draw.
export function windowGlass(source,opt,programs,graphs){
  const m=new MeshStandardNodeMaterial()
  MeshStandardMaterial.prototype.copy.call(m,source)
  m.userData.aperture=opt
  if(graphs?.has(opt))return Object.assign(m,graphs.get(opt))
  const offset=attribute('roomOffset','vec3')
  const pane=programs.kit.room(null,{...opt,width:1.8,height:1.8,lit:true},offset)
  const weight=pane.a.mul(offset.z)
  let lead=float(1)
  if(opt.leaded){
    // Fade the fine diagonal cames as they pass the sampling limit.
    const st=vec2(offset.x.mul(5.25),offset.y.mul(3.18))
    const axes=vec2(st.x.add(st.y),st.x.sub(st.y))
    const gradient=axes.fwidth()
    const w=gradient.x.max(gradient.y).clamp(.01,.51)
    const grid=axes.add(.5).fract().sub(.5).abs()
    const dist=grid.x.min(grid.y)
    const line=smoothstep(float(.024).sub(w.mul(.47)),w.mul(.47).add(.024),dist)
    lead=mix(line.mul(.965).add(.035),float(.91),smoothstep(.19,.44,w))
  }
  const base=materialColor.rgb
  m.colorNode=base.mul(programs.occlusion).mul(weight.mul(.98).oneMinus())
  m.roughnessNode=mix(materialRoughness,.17,weight)
  m.emissiveNode=mix(materialEmissive.add(programs.groundLight),pane.rgb.mul(lead),weight)
  const {colorNode,roughnessNode,emissiveNode}=m
  graphs?.set(opt,{colorNode,roughnessNode,emissiveNode})
  return m
}
