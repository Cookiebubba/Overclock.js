// Render only complete supported objects. Every other object stays with
// its own Three draw, including shadow and custom instance behaviour.
import {staticPlacement} from '../render/static-placement.js'
import {depthFirst} from '../render/merged-draw.js'
import {alignSeams} from './seams.js'
import {breather} from './cook.js'
import {rangeIndices} from './source.js'
import {MAX_BINS,MAX_MESHES} from './gpu-scene.js'
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {attribute,cross,vec4,mat3,mat4,positionLocal,normalLocal,transformNormalToView} from "../../node_modules/three/build/three.tsl.js"

const ROW=16
const rowLayout={inst0:{offset:0,size:4},inst1:{offset:4,size:4},inst2:{offset:8,size:4},inst3:{offset:12,size:4}}

function placedMaterial(source){
  const m=source.clone()
  m.name=(source.name||source.type)+' (placed)'
  const x=attribute('inst0','vec4'),y=attribute('inst1','vec4'),z=attribute('inst2','vec4')
  const placement=mat4(x,y,z,attribute('inst3','vec4'))
  m.positionNode=staticPlacement(placement.mul(vec4(positionLocal,1)).xyz)
  // Cofactors give the inverse transpose up to a positive determinant.
  const normal=mat3(cross(y.xyz,z.xyz),cross(z.xyz,x.xyz),cross(x.xyz,y.xyz))
  m.normalNode=transformNormalToView(normal.mul(normalLocal)).normalize()
  return m
}

// Cap whole sources, counting placed and regular bins separately.
export function dagShapes(input,maxBins=MAX_BINS){
  if(!Number.isSafeInteger(maxBins)||maxBins<0)throw RangeError('Invalid bin limit')
  const bins=new Map(),weights=new Map(),materials=new Map(),used=new Set()
  function bin(source,r){
    const key=Number(source.instanced)*2+Number(source.receive)
    if(!bins.has(r.material))bins.set(r.material,new Map())
    const variants=bins.get(r.material)
    if(!variants.has(key))variants.set(key,{material:source.instanced?placedMaterial(r.material):r.material,receive:source.receive})
    return variants.get(key)
  }
  for(const source of input.dag)for(const r of source.ranges){
    const b=bin(source,r)
    weights.set(b,(weights.get(b)??0)+r.count*source.matrices.length)
  }
  const allowed=new Set([...weights].sort((a,b)=>b[1]-a[1]).slice(0,Math.min(MAX_BINS,maxBins)).map(([b])=>b))
  const sources=[],shapes=[]
  let triangles=0
  for(const source of input.dag){
    const {geometry,matrices,ranges,instanced,cast}=source
    if(shapes.length+ranges.length>MAX_MESHES||ranges.some(r=>!allowed.has(bin(source,r))))continue
    sources.push(source.object)
    for(const r of ranges){
      const b=bin(source,r)
      if(!materials.has(b)){
        // The receiver flag belongs to the generated mesh, not the shader.
        const m=used.has(b.material)?b.material.clone():b.material
        used.add(m)
        materials.set(b,m)
      }
      const g=instanced?new T.BufferGeometry():geometry.clone()
      if(instanced)for(const [k,a] of Object.entries(geometry.attributes))g.setAttribute(k,a)
      g.setIndex(new T.BufferAttribute(rangeIndices(geometry,r),1))
      if(!instanced)g.applyMatrix4(new T.Matrix4().fromArray(matrices))
      const rows=instanced?matrices:new Float32Array(new T.Matrix4().elements)
      triangles+=r.count/3*(rows.length/ROW)
      shapes.push({geometry:g,local:instanced,matrices:rows,rows,material:materials.get(b),shadow:cast,receive:b.receive})
    }
  }
  return {sources,shapes,triangles,kept:input.dag.length-sources.length}
}

// Add children of the eye draws, never independent casters. Sharing the
// indirect geometry also shares the selected LOD, active view and bin.
export function clusterDepth(eyes,mode){
  if(!mode||mode==='off')return null
  if(mode===true)mode='on'
  if(!['on','cutouts','solid'].includes(mode))throw RangeError('Invalid cluster prepass')
  const wanted=eyes.filter(o=>mode==='on'||(o.material.alphaTest>0)===(mode==='cutouts'))
  const depth=depthFirst(wanted,{placed:true})
  depth.stats={mode,draws:depth.meshes.length,skipped:wanted.length-depth.meshes.length}
  return depth
}

export async function geoDag({renderer,scene,camera,input,tier,small=false,core,prepass=false,tau,shadows=true,shadowPage=null,steadySun=false,holdSun=false,shadowSink=0,sharedShaders=false,drawOffsets=false,maxBins,cook,progress,later=false,slice=0}){
  const {dagFromInstances,pagedSun,keepPage}=await import('./three-dag.js')
  const paged=view=>pagedSun(shadowPage?.forCamera?.(view)??shadowPage)
  const {sources,shapes,triangles,kept}=dagShapes(input,maxBins)
  if(!shapes.length)return null
  // Plain meshes go through their own material with the identity row; the
  // placed clones read the row. One table, one layout.
  const start=performance.now()
  const seams=await alignSeams(shapes,slice?breather(slice):null)
  const dag=await dagFromInstances(renderer,shapes,{material:null,layout:rowLayout,stride:ROW,shadows,name:'scene-dag',core,small,steadySun,holdSun,shadowSink,sharedShaders,drawOffsets,...(cook?{cook}:{}),
    ...(progress?{progress}:{}),slice})
  const cookMs=performance.now()-start
  const receives=new Map(shapes.map(s=>[s.material,s.receive]))
  for(const o of dag.eyes)o.receiveShadow=receives.get(o.material)
  const depth=clusterDepth(dag.eyes,prepass)
  // What touches the drawn scene. `later` (ASKS 68): the host goes on
  // drawing the sources and calls attach() in the frame it swaps them for
  // the cluster objects (src/scene/hand-over.js).
  const attach=()=>{
    scene.add(dag.group)
    const hidden=sources.map(o=>({o,mask:o.layers.mask}))
    const prior=scene.onBeforeRender
    const t=tau??tier?.tau??1
    scene.onBeforeRender=(r,s,view,...rest)=>{
      prior?.(r,s,view,...rest)
      const kind=view===camera?'eye':view.isOrthographicCamera&&shadows?'sun':'other'
      dag.select(view,kind==='other'?'mirror':kind,{camera,tau:t,...(kind==='sun'?paged(view):{})})
      for(const h of hidden)h.o.layers.mask=kind==='other'?h.mask:0
    }
    if(later)shadowPage?.invalidate?.()
  }
  if(!later)attach()
  let frames=0,drawn=null,redraws=0,reading=null
  // Redraw the cached page when what the sun's cut holds changed (three-dag.js keepPage).
  const keep=shadowPage?keepPage(shadowPage,[dag]):()=>false
  return {dag,attach,depth,sources:sources.length,kept,shapes:shapes.length,bins:dag.materials?.length??1,triangles,cookMs:Math.round(cookMs),
    tick(){if(keep())redraws++;if(frames++%30===0)reading=dag.scene.drawn().then(d=>{drawn=d??drawn})},
    // The recorder calls this with the loop stopped at a frame boundary.
    // Let a periodic stats copy finish, then read the actual last cuts.
    async measure(){
      await reading
      const [eye,sun]=await Promise.all([dag.scene.drawn(),dag.sun?.drawn()])
      if(!eye||dag.sun&&!sun)throw Error('Cluster readback busy')
      drawn=eye
      return {eye,sun}
    },
    stats:()=>({seams,prepass:depth?.stats??null,sources:sources.length,kept,shapes:shapes.length,bins:dag.materials?.length??1,triangles,cookMs:Math.round(cookMs),
      poolMB:+(dag.scene.stats.poolBytes/2**20).toFixed(1),tableMB:+(dag.tableBytes/2**20).toFixed(1),cuts:dag.cuts,drawn,
      sun:{paged:!!shadowPage,steady:steadySun,hold:holdSun,sink:shadowSink,pageRedraws:redraws},maxBins:Math.min(MAX_BINS,maxBins??MAX_BINS),shared:sharedShaders,offsets:drawOffsets})}
}
