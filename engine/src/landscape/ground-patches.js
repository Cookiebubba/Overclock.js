import {BufferAttribute,BufferGeometry,Group,Mesh,Vector2,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,attribute,materialColor,mix,normalLocal,positionLocal,positionPrevious,smoothstep,storage,uint,uniform,varying,vec3} from "../../node_modules/three/build/three.tsl.js"
import {perRender,previousFrame} from '../render/per-render.js'
import {streamedDepth} from '../render/merged-draw.js'
import {drawRanges,drawsTogether} from '../render/draw-ranges.js'
import {geometryPool,rowLike} from '../render/geometry-pool.js'
import {compileSamples} from '../render/compile-samples.js'
import {coverageMask} from '../render/coverage-mask.js'
import {castsWhole} from '../render/bare-shadows.js'
import {liftedVisibility,patchGeometry,patchSample} from './patch-geometry.js'
import {patchBytes,patchRefinement} from './patch-refinement.js'
import {patchTransition} from './patch-transition.js'
import {pageRegion} from './region.js'

function destinations(sample,indexed){
  if(!indexed)return {position:attribute('farPosition','vec3'),rise:attribute('farRise','vec3'),
    normal:attribute('farNormal','vec3'),color:attribute('farColor','vec3')}
  // Both the early depth mesh and the shadow caster use the same
  // geometry as the colour draw. Bind its own rows on every draw.
  const rows=storage(sample.attributes.position.data,'vec4').toReadOnly()
    .onObjectUpdate(({object})=>object.geometry.attributes.position.data)
  const offset=attribute('farIndex','uint').mul(uint(3))
  const a=rows.element(offset),b=rows.element(offset.add(uint(1))),c=rows.element(offset.add(uint(2)))
  return {position:a.xyz,rise:vec3(a.w,b.xy),color:vec3(b.zw,c.x),normal:c.yzw,rows}
}

// Ease the last exposed centimetres into the ground before retiring a
// patch. Use the visitor's position in every pass, including shadows and
// mirrors. Project last frame's displacement for temporal reconstruction.
function burial(eye,near,far,relief,liftedFade=null,weights=null,target=null){
  const now=perRender(eye),before=previousFrame(eye,v=>v.copy(eye))
  const drop=liftedFade?attribute('rise','vec3'):attribute('burial','float')
  // Retract each endpoint into its original triangle before blending.
  // A fixed vertex (especially a shared edge) must not move by even
  // one float step as neighbouring patches advance at different rates.
  const lift=(base,rise,p)=>{
    const fade=smoothstep(near,far,base.distance(p))
    const retraction=liftedFade==='late'?fade.pow2():fade
    return base.add(rise.mul(retraction.oneMinus()))
  }
  const at=p=>{
    if(liftedFade){
      const fine=lift(positionLocal,drop,p)
      if(!weights)return fine
      const weight=p===now?weights.x:weights.y
      const coarse=lift(target.position,target.rise,p)
      if(p===now)normalLocal.assign(mix(target.normal,normalLocal,weight))
      return weight.equal(1).select(fine,coarse.add(fine.sub(coarse).mul(weight)))
    }
    const d=positionLocal.distance(p)
    const fade=smoothstep(near,far,d)
    const base=positionLocal.sub(vec3(0,fade.mul(drop),0))
    if(!relief)return base
    const weight=smoothstep(relief.radius,relief.radius+relief.fade,d).oneMinus()
    if(p===now)normalLocal.assign(mix(normalLocal,attribute('raisedNormal','vec3'),weight).normalize())
    return base.add(attribute('rise','vec3').mul(weight))
  }
  return Fn(builder=>{
    if(builder.needsPreviousData())positionPrevious.assign(at(before))
    return at(now)
  })()
}

// A worker returns an array of indexed meshes, one for each material
// used in the page. Pass owned node materials, of surfaces without holes. All meshes use absolute
// world coordinates, including the distance used by the shadow pass.
export function groundPatches({name,size,extent,near,far,materials,counters,loader,refinement,transition,publish,renderer=null,padding=size*1.5,uv=false,lifted=false,liftedFade='smooth',vertexColors=true,depthRadius=0}){
  if(!Number.isFinite(depthRadius)||depthRadius<0)throw RangeError('Invalid ground patch depthRadius')
  if(liftedFade!=='smooth'&&(!lifted||liftedFade!=='late'))throw RangeError('Invalid liftedFade')
  if(depthRadius&&refinement)throw Error('A refining ground patch can replace its geometry during the depth pass')
  if(lifted&&refinement)throw Error('A lifted patch already owns the displacement')
  if(transition&&!lifted)throw Error('Expected a lifted patch transition')
  if(!Number.isFinite(padding)||padding<0)throw RangeError('Invalid ground patch padding')
  const region=pageRegion({size,radius:far+padding,extent,workers:1,...loader})
  const totals=Object.fromEntries(counters.map(k=>[k,0]))
  const eye=new Vector3(),positionNode=burial(eye,near,far,null,lifted?liftedFade:null)
  const detail=refinement?patchRefinement(refinement,burial(eye,near,far,refinement)):null
  const close=transition&&patchTransition(transition,size,extent,region.resident)
  const morph=transition?.morph
  const coverage=close&&!morph&&coverageMask()
  const moving=new Map()
  const zero=new Vector2()
  const weights=morph&&uniform(zero).onObjectUpdate(({object})=>{
    const mesh=object.userData.depthOnly?object.parent:object
    return mesh.userData.patchWeights??zero
  })
  const indexed=transition?.indexed
  const movingSample=morph?patchSample({uv,lifted,morph,indexed}):null
  const target=morph&&destinations(movingSample,indexed)
  const motion=weights&&burial(eye,near,far,null,liftedFade,weights,target)
  for(const [asset,m] of materials){
    if(coverage){
      const shadow=m.maskShadowNode??m.maskNode
      m.maskShadowNode=shadow?shadow.and(coverage):coverage
      m.maskNode=m.maskNode?m.maskNode.and(coverage):coverage
    }
    m.vertexColors=vertexColors
    m.positionNode=positionNode
    m.name=name+' '+asset
    if(morph){
      const active=m.clone()
      active.name=m.name+' moving'
      active.positionNode=motion
      if(vertexColors){
        active.vertexColors=false
        const tint=varying(mix(target.color,attribute('color','vec3'),weights.x))
        active.colorNode=(m.colorNode??materialColor).mul(tint)
      }
      moving.set(asset,active)
    }
    if(!coverage)castsWhole(m)
  }
  const object=new Group(),pages=new Map()
  object.name=name
  const plain=patchSample({uv,lifted}),raised=detail&&patchSample({uv,relief:true})
  // Draw opaque patches into the existing camera depth before
  // shading the ground underneath. The same geometry, displacement
  // and culling apply to both draws. Only the colour mesh casts a shadow.
  const batches=new Map(),detach=depthRadius?new WeakMap():null
  let depthTarget=null
  function early(frustum){
    // Only the optional depth draw can be skipped. In the ordinary
    // opaque sort, a patch in front of the template centre shades
    // first anyway. Use each view's forward direction. Other sorting
    // policies can affect the benefit but never the colour draw.
    const forward=frustum.planes?.[5]?.normal
    if(depthTarget&&forward&&forward.dot(this.geometry.boundingSphere.center)<forward.dot(depthTarget))return false
    return this.parent.intersectsFrustum(frustum)
  }
  function prime(mesh){
    const m=mesh.material
    if(!batches.has(m))batches.set(m,streamedDepth(m))
    const release=batches.get(m).attach(mesh)
    Object.assign(mesh.userData.depthTwin.userData,{noField:true,noDag:true,noMerge:true})
    if(mesh.frustumCulled)mesh.userData.depthTwin.intersectsFrustum=early
    detach.set(mesh,release)
  }
  const samples=[]
  function sample(geometry,material){
    const mesh=new Mesh(geometry,material)
    mesh.name=material.name+' sample'
    mesh.castShadow=mesh.receiveShadow=true
    if(depthRadius){mesh.frustumCulled=false;prime(mesh)}
    samples.push(mesh)
  }
  for(const [asset,m] of materials){
    sample(plain,m)
    if(morph)sample(movingSample,moving.get(asset))
    if(detail&&(!refinement.assets||refinement.assets.includes(asset)))sample(raised,detail.raisedMaterial(m))
  }
  const unregister=compileSamples(object,samples)
  let bytes=0,triangles=0,visible=0,depthPatches=0,depthTriangles=0

  // The patches themselves, in the scene or not. By material what draws
  // them together, if anything does.
  // Transitions keep their base page and bind weights per mesh. Static
  // ranges only share a buffer where the whole group uses one material.
  const patches=new Set(),shared=!close&&drawsTogether(renderer)?new Map():null
  function gather(asset,like){
    const g=new BufferGeometry(),rows=Object.keys(like.attributes)
    for(const k of rows)g.setAttribute(k,rowLike(like.attributes[k]))
    g.setIndex(new BufferAttribute(new Uint32Array(3),1))
    g.setDrawRange(0,0)
    const pool=geometryPool(renderer,g,{rows,indices:true,name:name+' '+asset})
    const ranges=drawRanges(),whole=on=>g.setDrawRange(0,on?pool.whole().indices:0)
    const mesh=new Mesh(g,materials.get(asset))
    mesh.name=mesh.material.name
    mesh.castShadow=mesh.receiveShadow=true
    mesh.raycast=()=>{}
    mesh.userData={noDag:true,noField:true,noMerge:true}
    ranges.drive(mesh,{whole})
    if(depthRadius){
      prime(mesh)
      ranges.drive(mesh.userData.depthTwin,{whole,only:p=>p.close})
    }
    object.add(mesh)
    return {pool,ranges,mesh}
  }
  // From here on the card has its triangles. Their number and their bounds
  // are all that is needed here, unless a finer version is made of them.
  function join(mesh,asset,patch){
    const g=mesh.geometry,{min,max}=g.boundingBox
    if(!shared.has(asset))shared.set(asset,gather(asset,g))
    const group=shared.get(asset),part=group.pool.add(g)
    Object.assign(part,{box:[min.x,min.y,min.z,max.x,max.y,max.z],hidden:true,close:false,
      ...patch.liftedBoxes&&{sees:f=>mesh.intersectsFrustum(f)}})
    Object.assign(mesh.userData,{group,part:group.ranges.add(part),plain:g})
    if(!detail||!patch.strength&&!patch.refine)for(const a of [...Object.values(g.attributes),g.index])a.array=null
  }
  // A refined patch has a shape of its own and is an object for as long.
  function settle(mesh,close){
    const {group,part,plain}=mesh.userData,alone=mesh.geometry!==plain,hidden=alone||!mesh.visible
    if(alone&&!mesh.parent)object.add(mesh)
    else if(!alone&&mesh.parent)mesh.removeFromParent()
    if(part.hidden===hidden&&part.close===close)return
    Object.assign(part,{hidden,close})
    group.ranges.changed()
  }

  function remove(key){
    for(const m of pages.get(key)??[]){
      detach?.get(m)?.()
      detail?.remove(m)
      m.removeFromParent()
      patches.delete(m)
      const {group,part}=m.userData
      if(group){
        group.ranges.remove(part)
        group.pool.give(part)
      }
      for(const k of counters)totals[k]-=m.userData[k]
      bytes-=m.userData.bytes
      triangles-=m.geometry.index.count/3
      if(indexed&&target.rows.value===m.geometry.attributes.position.data)
        target.rows.value=movingSample.attributes.position.data
      m.geometry.dispose()
      // Three keeps the mesh itself, with its arrays and a few small
      // buffers for each pass, until the mesh is disposed of as well.
      // The samples above keep the pipelines. (Scene checker.)
      m.dispose()
    }
    pages.delete(key)
  }
  function add(key,data,withTargets=false){
    const group=[]
    for(const patch of data){
      const {asset}=patch,material=(withTargets?moving:materials).get(asset)
      if(!material)throw Error('Missing '+name+' material for '+asset)
      const g=patchGeometry(patch,withTargets,withTargets&&indexed)
      const mesh=new Mesh(g,material)
      if(lifted&&patch.liftedBoxes)mesh.intersectsFrustum=liftedVisibility(patch.liftedBoxes)
      mesh.name=material.name+' '+key
      mesh.castShadow=mesh.receiveShadow=true
      mesh.userData={noDag:true,noField:true,noMerge:true,
        bytes:patchBytes(patch)}
      detail?.add(mesh,patch)
      patches.add(mesh)
      if(shared)join(mesh,asset,patch)
      else object.add(mesh)
      group.push(mesh)
      for(const k of counters){
        mesh.userData[k]=patch[k]??0
        totals[k]+=mesh.userData[k]
      }
      triangles+=g.index.count/3
      bytes+=mesh.userData.bytes
    }
    if(group.length||close)pages.set(key,group)
  }

  // Returns what that changes (render/changes.js). A patch that is further
  // away than `far` lies in the ground.
  function update(p,sortCentre=null){
    depthTarget=sortCentre
    const moved=!eye.equals(p),news=[]
    let changed=moved
    eye.copy(p)
    const tell=key=>{
      for(const {geometry:g,userData:{plain=g}} of pages.get(key)??[])if(plain.boundingBox.distanceToPoint(eye)<far)news.push(plain.boundingBox)
    }
    region.update(p.x,p.z,p.y)
    region.flush(page=>{
      const {key,data,removed}=page
      tell(key)
      remove(key)
      if(!removed){
        add(key,data)
        tell(key)
      }
      publish?.(key,removed?null:data)
      if(shared)page.data=null
      changed=true
    })
    const finer=detail?.update(eye)
    if(finer){
      changed=true
      news.push(...finer)
    }
    const transitioning=close?.update(eye,pages,add,remove)
    if(transitioning)changed=true
    if(changed){
      visible=depthPatches=depthTriangles=0
      for(const mesh of patches){
        const d=mesh.geometry.boundingBox.distanceToPoint(eye)
        mesh.visible=d<=far&&mesh.userData.coverage!==0
        if(mesh.visible)visible++
        const nearby=depthRadius>0&&mesh.visible&&d<=depthRadius
        if(nearby){
          depthPatches++
          depthTriangles+=mesh.geometry.index.count/3
        }
        if(shared)settle(mesh,nearby)
        else if(depthRadius){
          // Create the second draw only when a patch gets close.
          // Keep it until eviction so crossing the radius is cheap.
          if(nearby&&!detach.has(mesh))prime(mesh)
          if(mesh.userData.depthTwin)mesh.userData.depthTwin.visible=nearby
        }
      }
    }
    return transitioning?true:news.length?news:moved&&'walked'
  }
  return {object,update,get settled(){return region.settled&&(!detail||detail.settled)&&(!close||close.settled)},
    stats(){
      const relief=detail?.stats()
      return {...region.stats(),...totals,bytes:bytes+(relief?.bytes??0),triangles:triangles+(relief?.extraTriangles??0),
        visible,near,far,...lifted&&{fade:liftedFade},...depthRadius&&{depthRadius,depthPatches,depthTriangles},...relief&&{relief},
        ...close&&{transition:close.stats()},
        ...shared&&{together:Object.fromEntries([...shared].map(([asset,s])=>[asset,s.pool.stats()]))}}
    },
    dispose(){
      unregister()
      plain.dispose();raised?.dispose();movingSample?.dispose()
      for(const key of pages.keys())remove(key)
      for(const {mesh,pool} of shared?.values()??[]){
        detach?.get(mesh)?.()
        mesh.removeFromParent()
        pool.dispose()
      }
      shared?.clear()
      for(const batch of batches.values())batch.restore()
      for(const m of materials.values())m.dispose()
      for(const m of moving.values())m.dispose()
      object.removeFromParent()
      detail?.dispose()
      close?.dispose()
      region.dispose()
    }}
}
