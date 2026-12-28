// Models as they come, from a glTF file or made in code, for layered
// materials: their own maps become the lowest layer, with the relief their
// normal maps only paint, and whatever else is asked for lies on top.
//
//   const {scene:boulder}=await loader.loadAsync('boulder.gltf')
//   const layered=await createLayered(renderer,{surfaces:{...surfacesOf(boulder),snow:{maps:[..],size:2}}})
//   scene.add(layered.dress(boulder,[{surface:'snow',rule:'coat',thickness:.05,up:[.55,.8]}]))
import {BufferAttribute,BufferGeometry,Matrix4,MeshBasicMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {mapsOfMaterial} from './maps.js'

const known=new WeakMap() // material -> what its surface is called
let count=0
// What one sees through is no ground for layers: glass, and what fades.
const open=m=>m.transmission>0||m.transparent&&m.opacity<.98
// Every mesh of it, and whether it is to be seen just now: a part may be hidden,
// by itself or with what it belongs to, until a game shows it. Of levels made by
// hand the finest is enough, for layers are as fine as the screen shows.
function all(object){
  const out=[]
  object.updateWorldMatrix(true,true)
  const visit=(o,seen)=>{
    seen&&=o.visible
    if(o.isMesh)out.push({mesh:o,seen})
    for(const c of o.isLOD?o.levels.slice(0,1).map(l=>l.object):o.children)visit(c,seen)
  }
  visit(object,true)
  return out
}
// By material. part: its place in the list of materials, null where there is one
// for the whole mesh.
const partsOf=mesh=>[mesh.material].flat().map((material,i)=>({mesh,material,part:Array.isArray(mesh.material)?i:null}))
  .filter(({material,part})=>material&&(part===null||mesh.geometry.groups.some(g=>g.materialIndex===part)))
const takes=({mesh,material})=>!mesh.isSkinnedMesh&&!open(material)
const meshesOf=object=>all(object).filter(m=>m.seen).flatMap(m=>partsOf(m.mesh)).filter(takes)

// The part of a geometry that one of several materials is on, as a geometry with
// the same vertices. The same again for the same part.
const cut=new WeakMap()
export function partOf(geometry,part){
  if(part===null||part===undefined)return geometry
  let made=cut.get(geometry)
  if(!made){cut.set(geometry,made=new Map());geometry.addEventListener('dispose',()=>{for(const g of made.values())g.dispose();cut.delete(geometry)})}
  const ranges=geometry.groups.filter(g=>g.materialIndex===part),key=part+':'+ranges.map(g=>g.start+'+'+g.count).join()
  if(!made.has(key)){
    const {index,attributes,drawRange}=geometry,from=drawRange.start,to=Math.min((index??attributes.position).count,from+drawRange.count),list=[]
    for(const {start,count} of ranges)for(let i=Math.max(from,start);i<Math.min(to,start+count);i++)list.push(index?index.getX(i):i)
    const g=new BufferGeometry();g.name=geometry.name
    for(const [name,a] of Object.entries(attributes))g.setAttribute(name,a)
    g.setIndex(new BufferAttribute(Uint32Array.from(list),1));made.set(key,g)
  }
  return made.get(key)
}

// How many square metres of the mesh, and how much of the picture, it covers,
// and whether the picture is laid out once for the whole of it.
function measure({mesh,part}){
  const {position,uv}=mesh.geometry.attributes,index=mesh.geometry.index,e=mesh.matrixWorld.elements
  if(!uv)return null
  // Many copies of it, each of its own size: as large as they are on average.
  let each=1
  if(mesh.isInstancedMesh){
    const one=new Matrix4();each=0
    for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,one);each+=Math.abs(one.determinant())**(2/3)/mesh.count}
  }
  const range=part===null?null:mesh.geometry.groups.filter(g=>g.materialIndex===part)
  const n=index?index.count:position.count,at=i=>{const x=position.getX(i),y=position.getY(i),z=position.getZ(i);return [e[0]*x+e[4]*y+e[8]*z,e[1]*x+e[5]*y+e[9]*z,e[2]*x+e[6]*y+e[10]*z]}
  let ground=0,sheet=0,lo=[Infinity,Infinity],hi=[-Infinity,-Infinity]
  for(const {start,count} of range??[{start:0,count:n}])for(let i=start;i+2<Math.min(n,start+count);i+=3){
    const c=[0,1,2].map(k=>index?index.getX(i+k):i+k),[a,b,d]=c.map(at),u=b.map((v,k)=>v-a[k]),v=d.map((w,k)=>w-a[k]),s=c.map(j=>[uv.getX(j),uv.getY(j)])
    ground+=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])
    sheet+=Math.abs((s[1][0]-s[0][0])*(s[2][1]-s[0][1])-(s[2][0]-s[0][0])*(s[1][1]-s[0][1]))
    for(const p of s)for(let k=0;k<2;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k])}
  }
  return ground*each>0?{ground:ground*each,sheet,once:hi[0]-lo[0]<1.05&&hi[1]-lo[1]<1.05}:null
}

// The surfaces a model's own materials are, by name, as createLayered takes
// them. more: anything to add to each, such as {relief:1.5}.
export function surfacesOf(object,more={}){
  const found=new Map()
  for(const part of meshesOf(object)){
    const m=measure(part);if(!m)continue
    const its=found.get(part.material)??{ground:0,sheet:0,once:true}
    found.set(part.material,{ground:its.ground+m.ground,sheet:its.sheet+m.sheet,once:its.once&&m.once})
  }
  const out={}
  for(const [material,{ground,sheet,once}] of found){
    const {depth,middle,...maps}=mapsOfMaterial(material)
    let name=known.get(material)
    if(!name){name=material.name||'material';known.set(material,name=`${name}#${++count}`)}
    // Such a picture was painted onto all sides of it: none is stretched.
    out[name]={maps,size:Math.max(1e-6,Math.sqrt(ground/Math.max(1e-12,sheet))),once,comb:!once,...(depth?{depth}:{}),...more}
  }
  return out
}
// What a model's meshes are made of, put together by material:
// {list:[{surface,source,meshes:[{mesh,part}]}],rest:[{mesh,seen,parts}]}. rest:
// what has no layers, with those of its materials that it is about (null: the
// whole mesh). has(surface): whether there is one of that name to lay layers on.
export function dressed(object,has=()=>true){
  const out=new Map(),rest=[]
  for(const {mesh,seen} of all(object)){
    const parts=partsOf(mesh),left=[]
    for(const p of parts){
      const surface=known.get(p.material)
      if(!seen||!takes(p)||!surface||!has(surface)){left.push(p.part);continue}
      if(!out.has(surface))out.set(surface,{surface,source:p.material,meshes:[]})
      out.get(surface).meshes.push({mesh,part:p.part})
    }
    if(left.length)rest.push({mesh,seen,parts:left.length<parts.length?left:null})
  }
  return {list:[...out.values()],rest}
}
// A mesh, or some parts of it, as it was, to go beside what has layers.
export function kept({mesh,seen,parts}){
  const own=mesh.clone(false)
  mesh.matrixWorld.decompose(own.position,own.quaternion,own.scale)
  own.visible=seen
  if(parts){const none=new MeshBasicMaterial({visible:false,name:'has layers'});own.material=mesh.material.map((m,i)=>parts.includes(i)?m:none)}
  return own
}
