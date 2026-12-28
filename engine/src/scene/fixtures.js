import {movingObject} from './motion.js'
import {Box3,Matrix4,PointLight,Vector3} from "../../node_modules/three/build/three.webgpu.js"

// Supply a rule only for geometry that represents light. A complete
// fixture per mesh (default) or small vertex groups within merged geometry.
// The caller supplies the current world matrices. Grouping is per rule.
export function fixtureGroups(root,describe,{visibleOnly=false}={}){
  const groups=[],byRule=new Map()
  const pos=new Vector3(),matrix=new Matrix4()
  function collect(o,rule,start,end){
    const {index,attributes}=o.geometry,{position}=attributes
    const radius=rule.radius??0
    if(!Number.isFinite(radius)||radius<0)throw RangeError('Invalid fixture radius')
    const tag=rule.tag,mask=tag&&attributes[tag.name]
    if(tag&&(!mask||tag.component>=mask.itemSize))return
    // Marker values are raw attribute codes, including on normalized buffers.
    const stride=mask?.data?.stride??mask?.itemSize
    const component=tag&&(mask.offset??0)+tag.component
    if(!byRule.has(rule))byRule.set(rule,[])
    const previous=byRule.get(rule)
    function group(){
      const g={rule,count:0,bounds:new Box3(),center:new Vector3()}
      groups.push(g)
      if(radius)previous.push(g)
      return g
    }
    let single
    function add(i){
      if(tag&&mask.array[i*stride+component]!==tag.value)return
      pos.fromBufferAttribute(position,i).applyMatrix4(matrix)
      let g=single
      if(radius){
        for(const candidate of previous){
          if(candidate.center.distanceToSquared(pos)<radius*radius){g=candidate;break}
        }
        g??=group()
      }else if(!single)g=single=group()
      g.bounds.expandByPoint(pos)
      g.center.lerp(pos,1/++g.count)
    }
    // The map marker is a per-vertex archive tag, including unreferenced vertices.
    if(!index||tag&&start===0&&end===index.count){
      for(let i=index?0:start;i<(index?position.count:end);i++)add(i)
    }else{
      const seen=new Set()
      for(let i=start;i<end;i++)seen.add(index.getX(i))
      for(const i of seen)add(i)
    }
    if(single)single.bounds.getCenter(single.center)
  }
  root[visibleOnly?'traverseVisible':'traverse'](o=>{
    if(!o.isMesh||movingObject(o)||!o.geometry.attributes.position)return
    const {index,attributes,groups,drawRange}=o.geometry
    const count=index?.count??attributes.position.count
    function part(m,start,end){
      if(!m)return
      const rule=describe(o,m)
      if(!rule)return
      start=Math.max(start,drawRange.start)
      end=Math.min(end,count,drawRange.start+drawRange.count)
      if(end<=start)return
      if(o.isInstancedMesh){
        for(let i=0;i<o.count;i++){
          o.getMatrixAt(i,matrix)
          matrix.premultiply(o.matrixWorld)
          collect(o,rule,start,end)
        }
      }else{
        matrix.copy(o.matrixWorld)
        collect(o,rule,start,end)
      }
    }
    if(Array.isArray(o.material)){
      for(const g of groups)part(o.material[g.materialIndex],g.start,g.start+g.count)
    }else part(o.material,0,count)
  })
  return groups
}

// An ordered list of named surfaces, strongest claim on overlapping
// geometry first. Positions, offsets and cutoff distances are in metres.
// Radiance colour is linear. Each returned point is an independent,
// unparented world-space input, suitable for the ordinary light batches.
export function surfaceLights(root,rules,{max=Infinity,merge=.2}={}){
  const byName=new Map(rules.map(r=>[r.material,r]))
  if(byName.size!==rules.length||!(max===Infinity||Number.isSafeInteger(max)&&max>=0)||
    !Number.isFinite(merge)||merge<0)throw RangeError('Invalid light source list')
  for(const {material,color,intensity,distance,offset=[0,0,0],radius=0} of rules){
    if(!material||typeof material!=='string'||!(intensity>0&&distance>0)||!Number.isFinite(intensity+distance)||
      !Number.isFinite(radius)||radius<0||
      ![color,offset].every(a=>Array.isArray(a)&&a.length===3&&Array.from(a).every(Number.isFinite))||
      color.some(x=>x<0))throw RangeError('Invalid fixture '+material)
  }
  root.updateWorldMatrix(true,true)
  const sources=fixtureGroups(root,(o,m)=>m.visible&&byName.get(m.name),{visibleOnly:true})
  for(const g of sources)g.bounds.getCenter(g.center)
  const priority=new Map(rules.map((r,i)=>[r,i]))
  sources.sort((a,b)=>priority.get(a.rule)-priority.get(b.rule)||
    a.center.x-b.center.x||a.center.z-b.center.z||a.center.y-b.center.y)
  const lights=[],used=Object.create(null),seen=[]
  let merged=0,dropped=0
  for(const {center,rule} of sources){
    if(seen.some(p=>p.distanceToSquared(center)<merge*merge)){merged++;continue}
    seen.push(center)
    if(lights.length>=max){dropped++;continue}
    const point=new PointLight(0xffffff,rule.intensity,rule.distance,2)
    point.name=rule.material
    point.color.fromArray(rule.color)
    point.position.copy(center)
    if(rule.offset)point.position.add(new Vector3().fromArray(rule.offset))
    lights.push(point)
    used[rule.material]=(used[rule.material]??0)+1
  }
  return {lights,stats:{found:sources.length,used,merged,dropped}}
}

// Fit the authored glass to a nearby light, or add a point if needed.
// Only a project can supply the optional marker for merged vertices.
export function fixtureLights(root,existing=[],panes=[],distant,tagged){
  if(tagged){
    const {tag}=tagged
    if(typeof tag?.name!=='string'||!tag.name||!Number.isSafeInteger(tag.component)||tag.component<0||
      !Number.isFinite(tag.value))throw TypeError('Expected a fixture attribute, component and value')
  }
  const pane={}
  const groups=fixtureGroups(root,(o,m)=>{
    if(m.userData.lanternPane){
      if(distant?.size)for(let parent=o;parent;parent=parent.parent)if(distant.has(parent))return
      return pane
    }
    if(tagged&&o.geometry.attributes[tagged.tag.name])return tagged
  })
  groups.sort((a,b)=>Number(a.rule===tagged)-Number(b.rule===tagged))
  const known=existing.map(l=>l.pos?.isVector3?l.pos:new Vector3().fromArray(l.pos??[0,0,0]))
  const extra=[]
  for(const {count,bounds,center} of groups){
    if(count<8)continue
    const h=(bounds.max.y-bounds.min.y)*.5
    const width=Math.max(bounds.max.x-bounds.min.x,bounds.max.z-bounds.min.z)
    const pane=h>=.07&&h<=.35&&width>=.06&&width<h*2.25?
      [...bounds.getCenter(new Vector3()).toArray(),h]:null
    const index=known.findIndex(p=>p.distanceToSquared(center)<=.7)
    if(index<0)extra.push({pos:center.toArray(),radius:4.7,color:0xffb465,intensity:5.1,pane})
    else if(pane&&(!panes[index]||h>panes[index][3]))panes[index]=pane
  }
  return extra
}
