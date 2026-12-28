import * as T from "../node_modules/three/build/three.webgpu.js"
import {positionLocal} from "../node_modules/three/build/three.tsl.js"
import {markRange} from './render/update-range.js'
import {compiling,recordingPass} from './render/three-adapter.js'
import {staticPlacement,usePlacementHistory} from './render/static-placement.js'
import {hidePlantCutout,plantShadowCutout} from './render/plant-cutout.js'
import {depthFirst} from './render/merged-draw.js'
import {visibilityProjection} from './render/history.js'
import {fineSun} from './render/sun-coverage.js'
import {shadowReceivers,movingReceivers,localReceivers} from './render/receiver-volume.js'
import {shadowRegion,retainedSphere} from './render/shadow-scroll.js'
import {checksum} from './scene/source.js'

// Three applies the position node after instancing.
export const staticPosition=staticPlacement(positionLocal)

export function drawMaterial(source,position,mask){
  if(source.positionNode||source.vertexNode||source.displacementMap)
    throw Error('View batching controls the plant position')
  const material=source.isNodeMaterial?source.clone()
    :source.isMeshPhysicalMaterial?new T.MeshPhysicalNodeMaterial().copy(source)
    :source.isMeshStandardMaterial?new T.MeshStandardNodeMaterial().copy(source)
    :source.isMeshBasicMaterial?new T.MeshBasicNodeMaterial().copy(source):null
  if(!material)throw Error('Unsupported plant material '+source.type)
  if(source.reflectorNode)material.reflectorNode=source.reflectorNode
  if(mask){
    // The registered alpha test also controls the cutout depth twin.
    // Solid parts have no twin. Retain any earlier material mask.
    if(material.alphaTest>0)hidePlantCutout(material,mask.not())
    else{
      const test=material.maskShadowNode??material.maskNode
      material.maskShadowNode=test?test.and(mask):mask
      material.maskNode=material.maskNode?material.maskNode.and(mask):mask
    }
  }
  material.positionNode=position
  usePlacementHistory(material)
  return material
}

// Merge only within a species and variant. Each run of plants in a
// source cell stays contiguous for broad-phase culling.
export function viewBatches(layout){
  const byKind=new Map(),batches=[]
  for(const {kind,variant,plants} of layout.batches){
    if(!byKind.has(kind))byKind.set(kind,new Map())
    let batch=byKind.get(kind).get(variant)
    if(!batch){
      batch={kind,variant,plants:[],cells:[]}
      byKind.get(kind).set(variant,batch)
      batches.push(batch)
    }
    const start=batch.plants.length
    for(const plant of plants)batch.plants.push(plant)
    batch.cells.push({start,end:batch.plants.length,bounds:new T.Box3()})
  }
  return batches
}

// A separating plane rejects the whole box. Otherwise pass down
// just the planes crossing it, one bit per frustum plane. The
// padded bounds nest from a page to each model and each placement.
function crossingPlanes(planes,{min,max},mask=63){
  let crossing=0
  while(mask){
    const bit=mask&-mask
    mask-=bit
    const {normal:n,constant}=planes[31-Math.clz32(bit)]
    const x=n.x<0,y=n.y<0,z=n.z<0
    if(n.x*(x?min.x:max.x)+n.y*(y?min.y:max.y)+n.z*(z?min.z:max.z)+constant<0)return -1
    if(n.x*(x?max.x:min.x)+n.y*(y?max.y:min.y)+n.z*(z?max.z:min.z)+constant<0)crossing|=bit
  }
  return crossing
}

// A moving caster can use a slightly larger list for several frames.
// For each old plane bound (old - current) over the whole resident
// box. If even the worst corner is non-negative then a point that
// passes today's test also passed the padded one. This works through
// sun rotation, eye motion, lens changes and snapped map translations.
function covers(old,planes,{min,max}){
  if(old.length!==planes.length)return false
  for(let i=0;i<planes.length;i++){
    const a=old[i],b=planes[i]
    // A whole-map snap does not matter if the old plane excluded nothing.
    const n=a.normal
    if(a.constant+n.x*(n.x<0?max.x:min.x)+n.y*(n.y<0?max.y:min.y)+n.z*(n.z<0?max.z:min.z)>=0)continue
    const x=n.x-b.normal.x,y=n.y-b.normal.y,z=n.z-b.normal.z
    if(!(a.constant-b.constant+x*(x<0?max.x:min.x)+y*(y<0?max.y:min.y)+z*(z<0?max.z:min.z)>=0))return false
  }
  return true
}

function visibleSphere({planes},{center,radius}){
  for(const plane of planes)if(plane.distanceToPoint(center)<-radius)return false
  return true
}

// The farthest corner bounds the distance to every root. Use the
// smallest draw radius on the page and the strict test used below.
// Placement and geometry bounds differ for offset and swaying models.
function withinReach({min,max},{x,y,z},near2){
  return Math.max(x-min.x,max.x-x)**2+Math.max(y-min.y,max.y-y)**2+Math.max(z-min.z,max.z-z)**2<near2
}

// Bound the largest possible screen size by projecting the biggest
// plant at the closest point in the cell. Match the per-plant formula
// and keep equality, including a camera inside the bounds.
function closestDepth({min,max},e,near){
  const z=e[2]*(e[2]<0?min.x:max.x)+e[6]*(e[6]<0?min.y:max.y)+e[10]*(e[10]<0?min.z:max.z)+e[14]
  return Math.max(near||.001,-z)
}

// The broad test uses one sphere around all detail levels.
// Test the level we will draw against each plane with its full transform.
// Project the three half-axes onto the plane normal and add their
// absolute lengths. This also retains the padding for motion.
export function intersectsPlant(frustum,{centre,half},m,i,margin){
  const x=m[i+12]+m[i]*centre.x+m[i+4]*centre.y+m[i+8]*centre.z
  const y=m[i+13]+m[i+1]*centre.x+m[i+5]*centre.y+m[i+9]*centre.z
  const z=m[i+14]+m[i+2]*centre.x+m[i+6]*centre.y+m[i+10]*centre.z
  for(const plane of frustum.planes){
    const n=plane.normal
    const d=n.x*x+n.y*y+n.z*z+plane.constant
    if(d>=-margin)continue
    const radius=Math.abs(n.x*m[i]+n.y*m[i+1]+n.z*m[i+2])*half.x+
      Math.abs(n.x*m[i+4]+n.y*m[i+5]+n.z*m[i+6])*half.y+
      Math.abs(n.x*m[i+8]+n.y*m[i+9]+n.z*m[i+10])*half.z
    if(d+radius < -margin)return false
  }
  return true
}

// The material discards every point beyond a sphere around the observer.
// Look for a separating plane perpendicular to the line from the focus
// to the transformed box centre. Project all three half-axes onto it.
// This also works for an offset root, tilt and unequal scale.
export function outsidePlantRadius(focus,radius,{centre,half},m,i,margin){
  const x=m[i+12]+m[i]*centre.x+m[i+4]*centre.y+m[i+8]*centre.z-focus.x
  const y=m[i+13]+m[i+1]*centre.x+m[i+5]*centre.y+m[i+9]*centre.z-focus.y
  const z=m[i+14]+m[i+2]*centre.x+m[i+6]*centre.y+m[i+10]*centre.z-focus.z
  const d2=x*x+y*y+z*z
  if(d2<=radius*radius)return false
  const extent=Math.abs(x*m[i]+y*m[i+1]+z*m[i+2])*half.x+
    Math.abs(x*m[i+4]+y*m[i+5]+z*m[i+6])*half.y+
    Math.abs(x*m[i+8]+y*m[i+9]+z*m[i+10])*half.z
  return d2>extent+(radius+margin)*Math.sqrt(d2)
}

// Shadow overrides borrow nodes from the current caster. Three
// restores them before its deferred compiler builds the program.
// Visit an absent variant once during the actual shadow pass, with
// zero instances. The backend prepares it and issues no draw.
function firstShadow(){
  this.visible=this.count>0
  this.onAfterShadow=T.Object3D.prototype.onAfterShadow
}

// The same material and vertex layout can be shared by many shapes
// and sizes. An ordinary visible draw already prepares its variant.
// Otherwise use the smallest empty buffer that will exercise it.
function primeVariants(plans,eye=false){
  const samples=new Map()
  for(const {plan,levels} of plans)for(const {meshes} of levels)for(const m of meshes){
    const attrs=Object.entries(m.geometry.attributes).map(([name,a])=>
      [name,a.itemSize,a.array.constructor.name,a.normalized,a.gpuType,a.isFloat16BufferAttribute,a.data?.stride,a.offset].join(':'))
    // r187 shares builds through per-object instance attributes until
    // eight vertex buffers are in use. With no room for both matrices
    // the fallback can bake the size of the instance buffer into WGSL.
    const colour=!!m.instanceColor
    const fixed=attrs.length+2+Number(colour)>8?m.instanceMatrix.count:0
    const key=[m.material.id,colour,!!m.plantVariation,fixed,eye&&m.receiveShadow,eye&&!!m.userData.depthTwin,...attrs].join('/')
    const prior=samples.get(key),size=m.instanceMatrix.count,resident=plan.batch.plants.length
    // Break ties in favour of the buffer least likely to grow.
    if(!prior||!prior.mesh.count&&(m.count||size<prior.size||size===prior.size&&resident<prior.resident))
      samples.set(key,{mesh:m,size,resident})
  }
  let extra=0
  for(const {mesh:m} of samples.values())if(!m.count){
    m.visible=true
    if(eye){
      m.count=1
      if(m.userData.depthTwin)m.userData.depthTwin.count=1
    }else m.onAfterShadow=firstShadow
    extra++
  }
  return extra
}

// Interleaved views share the placement buffer, including after growth.
// Three's stock matrix reference would also bind the translation, even
// if all we need is to rotate a second normal under non-uniform scale.
function bindBasis(mesh){
  const m=mesh.instanceMatrix
  mesh.plantX=new T.InterleavedBufferAttribute(m,3,0)
  mesh.plantY=new T.InterleavedBufferAttribute(m,3,4)
  mesh.plantZ=new T.InterleavedBufferAttribute(m,3,8)
}

// Under an orthographic sun the pixel size of a placement depends
// only on scale. Once selected at that scale, the same size stays
// inside the same hysteresis band. Reuse a complete cell only when
// its instances still occupy the same slots in every nonempty draw.
// A changed prefix, loss of coverage or an intervening view rebuild
// falls through to the ordinary selector.
function repeatCell(state,levels,runs,offset,unchanged){
  let same=unchanged&&runs[offset]===state.builds-1
  runs[offset]=state.builds
  for(let i=0,j=offset+2;i<levels.length;i++,j+=2){
    const start=levels[i].count
    if(runs[j]!==start&&runs[j+1])same=false
    runs[j]=start
  }
  if(same){
    for(let i=0;i<levels.length;i++)levels[i].count+=runs[offset+3+2*i]
    state.small+=runs[offset+1]
  }else runs[offset+1]=state.small
  return same
}

function recordCell(state,levels,runs,offset){
  runs[offset+1]=state.small-runs[offset+1]
  for(let i=0,j=offset+2;i<levels.length;i++,j+=2)runs[j+1]=levels[i].count-runs[j]
}

// A render list may outlive projection of a second camera (notably the
// sun). Each camera owns its own compacted slots and hysteresis state.
// Projection never changes another view's counts, matrices or IDs.
export function plantViews(plans,{height,isShadow,shadowCutouts,track,choose,prepass,focus,wind:deformation,renderer,localFrame,full=0,observer,includeView,clipRadius=0,sun,shadowSlack=0,shadowInputs='all'}){
  const position=deformation?.position??staticPosition
  const solid=sun&&plans.some(plan=>plan.settings.matchShadow)
  const toSun=new T.Matrix4(),receiver=new T.Vector3()
  const anchor=new T.Vector3(),eye=new T.Vector3(),limit=full*full
  const lod=new T.LOD(),views=new Map(),materials=new Map(),casters=new Map(),sways=deformation?.sways
  // What of it moves, for sun maps that are kept (render/shadow-rest.js).
  if(!deformation||sways)lod.userData.sways=sways??null
  const clip=new T.Matrix4(),view=new T.Matrix4(),frustum=new T.Frustum()
  const resident=shadowSlack&&!full?new T.Box3():null
  // The frustum updates its six planes in place. Reuse the lists
  // of references, never a distance or visibility from an earlier eye.
  const subsets=[]
  let last=null,pages
  function dirty(attribute,first,last){
    const n=attribute.itemSize
    markRange(attribute,first*n,(last+1)*n)
  }
  function allocatePlan(state,plan){
    const {root}=state
    const {batch,asset,cast,receive,key}=plan
    const count=plan.reserve??batch.plants.length
    const mask=asset.visibilityNode
    if(!materials.has(mask))materials.set(mask,new Map())
    const variants=materials.get(mask)
    // Opt in only when neither the caster position nor its coverage
    // depends on the per-instance colour or variation. Eye and mirror
    // views still need both. Shadows keep all pose and wind inputs.
    const placement=state.shadow&&shadowInputs==='placement'
    const paired=plan.interior>0
    const groups=paired?asset.levels.concat(asset.levels):asset.levels
    const levels=groups.map((parts,i)=>{
      const slots=new Int32Array(count).fill(-1)
      const level={slots,meshes:[],count:0,triangles:0,cutouts:0,frame:-1}
      const mark=renderer=>{if(!compiling(renderer))level.frame=state.frame=renderer.info.frame}
      let attribute
      const interior=i>=asset.levels.length
      const appearance=!placement||parts.some(part=>{
        const m=interior?part.interior:part.material
        return m.colorNode&&(m.alphaTest||m.alphaTestNode||m.transparent||m.opacity!==1||m.opacityNode||
          m.alphaHash||m.alphaToCoverage||m.castShadowNode||m.transmission||m.transmissionNode)
      })
      const variation=appearance&&asset.variation?new T.InstancedBufferAttribute(new Float32Array(count),1):null
      const colour=appearance&&asset.tinted?new T.InstancedBufferAttribute(new Float32Array(count*3),3):null
      for(const part of parts){
        const casts=cast&&part.cast!==false
        if(state.shadow&&!casts)continue
        const material=interior?part.interior:part.material
        if(!variants.has(material))variants.set(material,drawMaterial(material,position,mask))
        let drawable=variants.get(material)
        // Three r187 also asks an opaque RGB node for its alpha in
        // the shadow pass. Do not bind its colour-only attributes.
        if(!appearance&&drawable.colorNode){
          if(!casters.has(drawable)){
            const shadow=drawable.clone()
            shadow.colorNode=null
            usePlacementHistory(shadow)
            casters.set(drawable,shadow)
          }
          drawable=casters.get(drawable)
        }else if(state.cutouts&&drawable.alphaTest>0){
          if(!casters.has(drawable))casters.set(drawable,plantShadowCutout(drawable))
          if(casters.get(drawable)){
            drawable=casters.get(drawable)
            level.cutouts++
          }
        }
        const mesh=new T.InstancedMesh(part.geometry,drawable,attribute?0:count)
        // Parts of the same model always draw the same list.
        if(!attribute)attribute=mesh.instanceMatrix
        else mesh.instanceMatrix=attribute
        if(colour)mesh.instanceColor=colour
        if(variation)mesh.plantVariation=variation
        if(part.basis)bindBasis(mesh)
        mesh.name=key+'/'+i+'/'+level.meshes.length
        mesh.userData.noDag=mesh.userData.noField=mesh.userData.noMerge=true
        mesh.userData.viewInstance=true
        if(state.origin)mesh.plantOrigin=state.origin
        // View two columns of the existing matrix for the solid
        // parts. Cutouts already have access to the whole matrix.
        if(mask&&!material.alphaTest)mesh.plantAxis=new T.InterleavedBufferAttribute(attribute,3,4)
        if(deformation||mesh.plantAxis)mesh.plantBase=new T.InterleavedBufferAttribute(attribute,3,12)
        if(deformation){mesh.userData.movingShadow=true;mesh.userData.sways=sways}
        mesh.frustumCulled=false
        mesh.castShadow=casts
        mesh.receiveShadow=receive&&part.receive!==false
        if(track){
          mesh.onBeforeRender=mark
          mesh.onBeforeShadow=mark
        }
        level.triangles+=(part.geometry.index?.count??part.geometry.attributes.position.count)/3
        level.meshes.push(mesh)
        root.add(mesh)
      }
      return level
    })
    const item={plan,levels,previous:new Int16Array(plan.capacity??count).fill(-1)}
    if(state.prepass){
      const depth=depthFirst(levels.flatMap(l=>l.meshes),{instancePosition:position,equalCutouts:prepass==='equal',
        accept:mesh=>mesh.material.alphaTest>0})
      item.depth=depth
      for(const twin of depth.meshes){
        // Equal-depth colour uses its own clone of the source material.
        usePlacementHistory(twin.parent.material)
        usePlacementHistory(twin.material)
        if(state.origin)twin.plantOrigin=state.origin
        if(deformation)twin.plantBase=twin.parent.plantBase
        if(twin.parent.plantVariation)twin.plantVariation=twin.parent.plantVariation
      }
      if(track)for(const twin of depth.meshes)twin.onBeforeRender=renderer=>{
        if(compiling(renderer))return
        if(state.depthFrame!==renderer.info.frame){state.depthFrame=renderer.info.frame;state.depthDraws=0}
        state.depthDraws++
      }
    }
    return item
  }
  // A dense page can add thousands of placements without adding a
  // single visible plant. Only grow the draw that actually filled up.
  // Keep the prefix already selected this frame. All parts of the
  // level, their placement origins and depth twins must use the same buffer.
  function grow(level,capacity){
    const room=Math.min(capacity,level.slots.length*2)
    const slots=new Int32Array(room).fill(-1)
    slots.set(level.slots)
    level.slots=slots
    const first=level.meshes[0]
    const extend=old=>{
      const data=new Float32Array(room*old.itemSize)
      data.set(old.array)
      return new T.InstancedBufferAttribute(data,old.itemSize)
    }
    const matrix=extend(first.instanceMatrix),colour=first.instanceColor&&extend(first.instanceColor)
    const variation=first.plantVariation&&extend(first.plantVariation)
    first.plantVariation?.dispose()
    let axis,base
    function attach(mesh){
      // Release Three's bindings to the old instance data, including
      // any previous transform saved for motion. Geometry is shared.
      mesh.dispose()
      mesh.instanceMatrix=matrix
      mesh.instanceColor=colour
      if(variation)mesh.plantVariation=variation
      if(mesh.plantX)bindBasis(mesh)
      if(mesh.plantBase)mesh.plantBase=base??=new T.InterleavedBufferAttribute(matrix,3,12)
      if(mesh.plantAxis)mesh.plantAxis=axis??=new T.InterleavedBufferAttribute(matrix,3,4)
    }
    for(const mesh of level.meshes){
      attach(mesh)
      if(mesh.userData.depthTwin)attach(mesh.userData.depthTwin)
    }
  }
  function releasePlan({depth,levels}){
    depth?.restore()
    for(const level of levels){
      level.meshes[0]?.plantVariation?.dispose()
      for(const mesh of level.meshes){
        mesh.removeFromParent()
        mesh.dispose()
      }
    }
  }
  function allocate(camera,cutouts){
    const root=new T.Group(),shadow=isShadow(camera)
    const state={root,frame:-1,shadow,cutouts,prepass:!shadow&&(prepass==='cutouts'||prepass==='equal'),outside:0,small:0,
      view:new T.Matrix4(),projection:new T.Matrix4(),builds:0,reuses:0}
    if(localFrame&&!shadow)state.origin=root.position
    state.plans=plans.map(plan=>allocatePlan(state,plan))
    views.set(camera,state)
    lod.add(root)
    root.updateWorldMatrix(false,true)
    return state
  }
  // Each page encloses all of its models, including the bounds for
  // motion. Keep the active lists only as scratch for one projection.
  // The slots and the history below still index the original batches.
  function projectPages(state,view,orthographic,slack,swept){
    for(const {batch} of plans)batch.used=0
    const planes=slack&&swept?swept.planes:null
    const mask=planes?(1<<planes.length)-1:0
    for(const {page,members,count,casters} of pages){
      const n=state.shadow?casters:count
      if(!n)continue
      if(focus&&page.roots.distanceToPoint(focus)>Math.max(full,page.far+slack)){
        state.small+=n
        continue
      }
      page.crossing=crossingPlanes(frustum.planes,page.bounds)
      if(page.crossing<0){state.outside+=n;continue}
      page.swept=planes?crossingPlanes(planes,page.bounds,mask):0
      if(page.swept<0){state.unseen+=n;continue}
      page.inRange=focus&&!full&&withinReach(page.roots,focus,page.near2)
      page.depth=orthographic?1:closestDepth(page.bounds,view,state.near)
      for(const member of members){
        const {batch}=plans[member.chunk.model]
        batch.active[batch.used++]=member
      }
    }
  }
  lod.update=camera=>{
    const h=typeof height==='function'?height(camera):height
    if(!Number.isFinite(h)||h<=0)throw RangeError('Invalid plant target height')
    const cutouts=!!shadowCutouts?.(camera)
    if(views.has(camera)&&views.get(camera).cutouts!==cutouts)release(camera)
    const state=views.get(camera)??allocate(camera,cutouts)
    if(last!==state){
      if(last)last.root.visible=false
      state.root.visible=true
      last=state
    }
    // Renderers compile the scene with the real light setup and
    // attachments before drawing. Include the levels outside the first
    // view then, including species whose first page has yet to load.
    // Never submit these temporary counts as a real render.
    if(renderer&&compiling(renderer)){
      state.factor=null
      // Keep ordinary compileAsync exhaustive. During a covered pass
      // record one example per distinct material and input layout.
      const all=!state.shadow&&!recordingPass(renderer)
      for(const {levels} of state.plans)for(const {meshes} of levels)for(const mesh of meshes){
        mesh.visible=all
        mesh.count=all?1:0
        if(mesh.userData.depthTwin)mesh.userData.depthTwin.count=mesh.count
      }
      if(!all)primeVariants(state.plans,!state.shadow)
      return
    }
    view.multiplyMatrices(camera.matrixWorldInverse,lod.matrixWorld)
    const projection=visibilityProjection(camera)
    const region=state.shadow?shadowRegion(camera):undefined
    // Kept depth, forced detail and ordinary plants always use the
    // exact path. Only moving casters can follow a subset of a wide map.
    const slack=resident&&state.shadow&&camera.isOrthographicCamera&&!region?shadowSlack:0
    const receivers=slack?movingReceivers(camera):state.shadow?shadowReceivers(camera):undefined
    const scale=lod.matrixWorld.getMaxScaleOnAxis()
    const factor=scale*Math.abs(camera.projectionMatrix.elements[5])*h*.5
    const fine=solid&&!state.shadow?fineSun(sun):null
    if(fine)toSun.multiplyMatrices(fine.worldToSun,lod.matrixWorld)
    // A fixed shadow camera must also see a change of population
    // or a handoff to a distant representation around the visitor.
    const origin=focus??(full?eye.setFromMatrixPosition((observer??camera).matrixWorld):null)
    // A coarse view may be covered by the parent model. Test it
    // even for a stationary camera when its output size changes.
    const included=!includeView||includeView(camera)
    if(!state.changed&&state.fine===fine&&(!fine||state.toSun?.equals(toSun))&&
       state.included===included&&state.receivers===receivers&&(!origin||state.focus?.equals(origin))&&state.region===region&&state.factor===factor&&state.view.equals(view)&&state.projection.equals(projection)&&
       state.near===camera.near&&state.system===camera.coordinateSystem&&state.reversed===camera.reversedDepth){
      state.reuses++
      return
    }
    clip.multiplyMatrices(projection,view)
    frustum.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth)
    const swept=receivers?localReceivers(receivers,lod.matrixWorld):null
    if(slack){
      const planes=frustum.planes.concat(swept?.planes??[])
      if(!state.changed&&state.factor===factor&&state.included===included&&state.envelope&&
         state.focus.distanceToSquared(focus)<=slack*slack&&covers(state.envelope,planes,resident)){
        state.reuses++
        return
      }
      // Both sets of planes are local scratch. Leave the original
      // coverage and the real position used by the wind untouched.
      for(const p of planes)p.constant+=slack
      state.envelope=planes.map(p=>p.clone())
    }else state.envelope=null
    // Keep sub-millimetre features near zero before the GPU adds the
    // placement to the vertex. Only the visible draws change frame.
    // Culling, identity, lighting and the sun still use stand space.
    const shift=state.origin
    if(shift&&shift.distanceToSquared(focus)>24*24){
      shift.copy(focus).multiplyScalar(1/16).round().multiplyScalar(16)
      state.root.updateWorldMatrix(false,true)
      // Empty slots can become visible again without changing ID.
      for(const {levels} of state.plans)for(const level of levels)level.slots.fill(-1)
    }
    if(origin)(state.focus??=new T.Vector3()).copy(origin)
    state.fine=fine
    if(fine)(state.toSun??=new T.Matrix4()).copy(toSun)
    state.included=included
    state.region=region
    state.receivers=receivers
    state.unseen=0
    state.view.copy(view)
    state.projection.copy(projection)
    state.height=h
    state.changed=false
    const sameScale=state.factor===factor
    state.factor=factor
    state.near=camera.near
    state.system=camera.coordinateSystem
    state.reversed=camera.reversedDepth
    state.builds++
    const retained=region&&retainedSphere(region,clip)
    const e=view.elements,orthographic=camera.isOrthographicCamera
    state.matched=0
    state.outside=state.small=state.detailed=state.tested=state.clipped=0
    const stable=state.shadow&&orthographic&&!full&&!swept&&!retained&&!clipRadius
    state.repeated=0
    if(included&&pages)projectPages(state,e,orthographic,slack,swept)
    for(const item of state.plans){
      const {plan,levels,previous}=item,{batch,settings}=plan
      const {thresholds=[],shadowThresholds=thresholds,minPixels=0,minShadowPixels=minPixels}=settings
      const match=fine&&settings.matchShadow&&plan.cast&&plan.receive
      const cuts=state.shadow?shadowThresholds:thresholds,minimum=state.shadow?minShadowPixels:minPixels
      for(const level of levels){level.count=0;level.first=Infinity;level.last=-1}
      const drawn=included&&(!state.shadow||plan.cast)
      // Close-up and transition models have an extra distance test.
      const reuse=stable&&!plan.close2&&!plan.interior&&drawn
      const stride=2+levels.length*2
      const sameCuts=reuse&&item.cuts?.length===cuts.length&&item.cuts.every((v,i)=>v===cuts[i])
      if(reuse&&!sameCuts)item.cuts=cuts.slice()
      const cells=pages?batch.active:batch.cells,length=pages?batch.used:cells.length
      if(drawn)for(let run=0;run<length;run++){
        const {start,end,bounds,chunk}=cells[run],cell=pages?cells[run].index:run
        const page=chunk?.page
        if(page&&!full&&minimum>0&&chunk.largest*factor/page.depth<minimum){
          state.small+=end-start
          continue
        }
        const mask=page&&page.crossing<=0?page.crossing:crossingPlanes(frustum.planes,bounds,page?.crossing)
        if(mask<0){state.outside+=end-start;continue}
        const edges=mask&&(subsets[mask]??={planes:frustum.planes.filter((p,i)=>mask&(1<<i))})
        state.tested+=end-start
        const {matrices,spheres,sizes}=chunk??plan
        const offset=chunk?start:0
        // Close detail still needs the individual root distance.
        const testRoot=focus&&(!page?.inRange||plan.close2)
        const crossing=slack&&swept?crossingPlanes(swept.planes,bounds,page.swept):1
        if(crossing<0){state.unseen+=end-start;continue}
        const repeat=reuse&&!edges&&!testRoot&&end-start>=4
        if(repeat&&!item.runs)item.runs=new Int32Array(batch.cells.length*stride)
        if(repeat&&repeatCell(state,levels,item.runs,cell*stride,sameScale&&sameCuts)){
          state.repeated+=end-start
          continue
        }
        for(let i=start;i<end;i++){
          // Select detail around the observer even when rendering a
          // shadow. In a streaming stand the focus and root are local.
          // An authored stand can have a transformed parent.
          let force=false,rootDistance2=0
          if(testRoot){
            const {position:p,reach}=batch.plants[i]
            const d2=(p[0]-focus.x)**2+(p[1]-focus.y)**2+(p[2]-focus.z)**2
            force=d2<limit
            rootDistance2=d2
            if(!force&&d2>=(reach+slack)**2){state.small++;continue}
          }else if(full)force=anchor.fromArray(batch.plants[i].position).applyMatrix4(lod.matrixWorld).distanceToSquared(origin)<limit
          const index=i-offset,sphere=spheres[index]
          if(edges&&!visibleSphere(edges,sphere)){state.outside++;continue}
          const q=sphere.center
          const d=orthographic?1:Math.max(camera.near||.001,-(e[2]*q.x+e[6]*q.y+e[10]*q.z+e[14]))
          const pixels=sizes[index]*factor/d
          if(!force&&pixels<minimum){state.small++;continue}
          // Do not feed the override back into ordinary hysteresis.
          previous[i]=choose(pixels,cuts,previous[i]<0?null:previous[i])
          // Keep the screen-size history independent of the extra
          // mesh. A coarse sun view does not need its fine relief.
          let next=previous[i]
          // A finer caster can rise through its own visible surface.
          // Promote only the visible receiver. A small camera movement
          // must not alter caster selection or the LOD history.
          if(match&&next&&!force){
            const level=choose(sizes[index]*scale*fine.density,shadowThresholds)
            if(level<next){
              const p=receiver.copy(q).applyMatrix4(toSun),r=sphere.radius*scale
              if(Math.max(Math.abs(p.x),Math.abs(p.y))<=fine.radius+r&&Math.abs(p.z)<=fine.depth+r){
                next=level
                state.matched++
              }
            }
          }
          if(plan.close2&&(next>0||rootDistance2>=plan.close2))next++
          if(force)next=0
          // The sphere encloses motion and every detail level. Only
          // remove the transition test if even its far edge is clear.
          const radius=plan.interior
          const inside=radius>sphere.radius&&focus.distanceToSquared(q)<(radius-sphere.radius)**2
          const level=levels[inside?next+plan.bounds.length:next]
          if(!level.meshes.length)continue
          if(edges&&!intersectsPlant(edges,plan.bounds[next],matrices,index*16,sphere.margin)){state.outside++;continue}
          // Preserve hysteresis even when this level is wholly masked.
          if(clipRadius&&!inside&&outsidePlantRadius(focus,clipRadius,plan.bounds[next],matrices,index*16,sphere.margin)){
            state.clipped++
            continue
          }
          if(swept&&crossing&&!intersectsPlant(swept,plan.bounds[next],matrices,index*16,sphere.margin)){
            state.unseen++
            continue
          }
          if(retained&&retained(sphere)){region.skipped++;continue}
          if(force)state.detailed++
          const slot=level.count++
          if(slot===level.slots.length)grow(level,plan.capacity)
          if(level.slots[slot]===i)continue
          level.slots[slot]=i
          const target=level.meshes[0].instanceMatrix.array
          for(let j=0;j<16;j++)target[slot*16+j]=matrices[index*16+j]
          if(shift){
            target[slot*16+12]-=shift.x
            target[slot*16+13]-=shift.y
            target[slot*16+14]-=shift.z
          }
          const variation=level.meshes[0].plantVariation
          if(variation)variation.setX(slot,batch.plants[i].variation??0)
          const colour=level.meshes[0].instanceColor
          if(colour){
            const tint=batch.plants[i].tint
            if(tint)colour.setXYZ(slot,tint[0],tint[1],tint[2])
            else colour.setXYZ(slot,1,1,1)
          }
          level.first=Math.min(slot,level.first)
          level.last=slot
        }
        if(repeat)recordCell(state,levels,item.runs,cell*stride)
      }
      for(const level of levels){
        const {meshes,count,first,last}=level
        if(last>=first){
          // Projecting a list (for instance the moving-only sun pass)
          // need not submit it. Merge edits until Three uploads them.
          dirty(meshes[0].instanceMatrix,first,last)
          if(meshes[0].instanceColor)dirty(meshes[0].instanceColor,first,last)
          if(meshes[0].plantVariation)dirty(meshes[0].plantVariation,first,last)
        }
        for(const mesh of meshes){
          mesh.count=count
          if(mesh.userData.depthTwin)mesh.userData.depthTwin.count=count
          mesh.visible=count>0
        }
      }
    }
    if(state.shadow&&renderer&&state.builds===1)state.primed=primeVariants(state.plans)
  }
  function selection(camera,countsOnly=false){
    const state=views.get(camera),levels=[],digest=checksum(),ids=checksum(),kinds=Object.create(null)
    let selected=0,plants=0,draws=0,cutouts=0,triangles=0,slotsAllocated=0,interior=0,close
    if(!state)return {selected,levels}
    for(const {plan,levels:lists} of state.plans){
      const group=kinds[plan.batch.kind]??=[]
      const n=plan.bounds.length
      for(let i=0;i<n;i++){
        const a=lists[i],b=lists[i+n],count=a.count+(b?.count??0)
        if(a.meshes.length)slotsAllocated+=a.slots.length+(b?.slots.length??0)
        if(!i&&plan.close2)close=(close??0)+count
        group[i]=(group[i]??0)+count
        levels[i]=(levels[i]??0)+count
        if(!count)continue
        draws+=(a.count?a.meshes.length:0)+(b?.count?b.meshes.length:0)
        cutouts+=(a.count?a.cutouts:0)+(b?.count?b.cutouts:0)
        triangles+=a.triangles*count
        selected+=count
        interior+=b?.count??0
        if(countsOnly)continue
        // The two streams are disjoint, each in source order. Merge
        // their IDs for a digest independent of the material choice.
        let j=0,k=0
        for(let p=0;p<count;p++){
          const outer=j<a.count&&(!b||k>=b.count||a.slots[j]<b.slots[k])
          const slot=outer?a.slots[j++]:b.slots[k++]
          const id=plan.batch.plants[slot].id
          digest.add([id,i])
          if(state.frame>=0&&(outer?a:b).frame===state.frame){ids.add(id);plants++}
        }
      }
    }
    const masked=clipRadius?{clipRadius,clipped:state.clipped}:{}
    if(state.shadow&&!countsOnly)masked.repeated=state.repeated
    if(state.receivers)masked.unseen=state.unseen
    if(state.envelope)masked.shadowSlack=shadowSlack
    if(shadowSlack&&state.shadow&&countsOnly)Object.assign(masked,{builds:state.builds,reuses:state.reuses})
    if(state.cutouts)masked.cutoutDraws=cutouts
    if(countsOnly)return {selected,levels,close,interior,...masked,height:state.height,draws,triangles,included:state.included,detailed:state.detailed}
    const submitted=state.frame>=0?{frame:state.frame,plants,hash:ids.hex()}:undefined
    const depth=state.prepass?{eligible:state.plans.reduce((n,p)=>n+p.depth.meshes.length,0),
      submitted:track&&state.depthFrame===state.frame?state.depthDraws:0}:null
    return {selected,levels,...masked,...(state.origin?{origin:state.origin.toArray()}:{}),...(state.fine?{matched:state.matched}:{}),...(close!==undefined?{close}:{}),...(interior?{interior}:{}),...(includeView?{included:state.included}:{}),...(state.primed!=null?{primed:state.primed}:{}),height:state.height,hash:digest.hex(),submitted,kinds,draws,triangles,depth,
      slotsAllocated,tested:state.tested,outside:state.outside,small:state.small,builds:state.builds,reuses:state.reuses,
      ...(full?{reference:{distance:full,selected:state.detailed}}:{})}
  }
  function release(camera){
    const state=views.get(camera)
    if(!state)return
    state.root.removeFromParent()
    for(const item of state.plans)releasePlan(item)
    if(last===state)last=null
    views.delete(camera)
  }
  // Identity of the immutable chunk guarantees the same matrices,
  // colours and bounds. A new chunk can share IDs with the previous one
  // (e.g. an edited page). Preserve its detail bands but force uploads.
  function history(old,batch){
    // Nearby pages stay in publication order. A new page can append
    // runs to any subset of the models without changing earlier IDs.
    if(old.cells.length<=batch.cells.length&&old.cells.every((c,i)=>c.chunk&&c.chunk===batch.cells[i].chunk))
      return null
    const from=new Int32Array(batch.plants.length).fill(-1)
    const to=new Int32Array(old.plants.length).fill(-1)
    const cells=new Map()
    for(const c of old.cells)cells.set(c.chunk,c)
    const added=[]
    for(const c of batch.cells){
      const was=cells.get(c.chunk)
      if(!was){added.push(c);continue}
      cells.delete(c.chunk)
      for(let j=c.start,k=was.start;j<c.end;j++,k++){from[j]=k;to[k]=j}
    }
    if(added.length&&cells.size){
      const ids=new Map()
      for(const {start,end} of cells.values())for(let k=start;k<end;k++)ids.set(old.plants[k].id,k)
      for(const {start,end} of added)for(let j=start;j<end;j++)from[j]=ids.get(batch.plants[j].id)??-1
    }
    return {from,to}
  }
  function replace(rows,groups){
    if(rows.length!==plans.length)throw Error('Expected one batch per plant model')
    pages=groups
    if(sways)sways.edition++
    if(resident){
      resident.makeEmpty()
      for(const {page} of pages)resident.union(page.bounds)
    }
    const remap=views.size?rows.map(({batch},i)=>history(plans[i].batch,batch)):null
    rows.forEach((row,i)=>{
      const n=row.batch.plants.length
      if(n>plans[i].capacity)plans[i].capacity=2**Math.ceil(Math.log2(n))
      Object.assign(plans[i],row)
    })
    for(const state of views.values()){
      // Revisit every view even on an append. A new cell may be in
      // range of an unchanged camera or its enlarged shadow volume.
      state.changed=true
      state.frame=-1
      for(let i=0;i<state.plans.length;i++){
        const item=state.plans[i]
        const change=remap[i]
        // For a prefix of the same immutable chunks, every input
        // index and draw slot is still valid. Keep the shadow records
        // too. repeatCell still checks scale, cuts and draw offsets.
        if(change)item.runs=null
        else if(item.runs){
          const length=plans[i].batch.cells.length*(2+item.levels.length*2)
          if(item.runs.length<length){
            const next=new Int32Array(Math.max(length,item.runs.length*2))
            next.set(item.runs)
            item.runs=next
          }
        }
        const growing=item.previous.length<plans[i].capacity
        const prior=growing||!change?item.previous:item.previous.slice(0,change.to.length)
        // Detail history belongs to the entire resident population.
        // A bigger history leaves every draw and its bindings intact.
        if(growing)item.previous=new Int16Array(plans[i].capacity)
        const {previous,levels}=item
        if(growing||change)previous.fill(-1)
        if(change){
          const {from}=change
          for(let j=0;j<from.length;j++){
            const k=from[j]
            if(k>=0)previous[j]=prior[k]
          }
        }else if(growing)previous.set(prior)
        for(const level of levels){
          const {slots,count}=level
          if(change){
            for(let j=0;j<count;j++)slots[j]=change.to[slots[j]]
            slots.fill(-1,count)
          }
          level.count=0;level.frame=-1
        }
      }
    }
  }
  // Keep the individual sun projections visible in reference reports.
  // They have different texel sizes and may not choose the same level.
  function shadows(){
    const rows=[]
    for(const [camera,state] of views)if(state.shadow)rows.push(selection(camera,true))
    return rows
  }
  return {lod,selection,shadows,release,replace,dispose(){
    for(const camera of views.keys())release(camera)
    for(const variants of materials.values())for(const material of variants.values())material.dispose()
    for(const material of casters.values())material?.dispose()
    casters.clear()
    materials.clear()
  }}
}
