// Many still objects, few draws.
//
// A renderer that walks a scene pays for every object every frame, in every
// view that draws it (the eye, each shadow map): sorting it, checking what
// changed, binding its buffers, one draw call. A town of two thousand props
// spends more of its frame there than its graphics card spends drawing it.
// What never moves need not be an object at all: `mergeStatic` moves the
// triangles of every still mesh that shares a material into one geometry
// in world space, drawn once per view, and hides the meshes it took. The
// picture is the same: the same triangles, materials and shadows.
//
// What is taken: plain meshes (not skinned, instanced, batched or morphed)
// with one opaque material, their whole geometry drawn as triangles, no
// hooks of their own (onBeforeRender, a depth material), and whatever
// `accept(mesh)` allows. Transparent meshes stay: they are sorted by
// distance, one object at a time. Meshes are grouped by material, shadow
// flags, layers, render order and the attributes they carry.
//
// A mesh mirrored by its transform has its triangles turned round, so the
// same side faces out. Attributes are written as floats; positions,
// normals and tangents in world space, the rest as they were.
//
// Not kept: a material that reads the object's own space (positionLocal,
// modelWorldMatrix) sees world space here; say so with `accept`.
//
// Each group remembers its parts (which mesh, where in the index buffer,
// its bounds), for culling them on the graphics card.
//
// Shadows care even less: a shadow map holds depth, so every opaque caster
// can share one mesh whatever its material. With `shadowLayer` the casters
// (merged or not) stop casting themselves, and one position-only mesh per
// facing casts for them, on that layer alone: the eye never draws it, and
// each light named in `lights` is told to look at that layer as well as
// layer 0. Casters with a cut-out (alphaTest, alphaMap) or shadow nodes of
// their own keep casting themselves. Requires renderer.shadowMap.transmitted
// to be off (three's default), as coloured shadows read the material.
import {movingObject} from '../scene/motion.js'
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {context} from "../../node_modules/three/build/three.tsl.js"
import {plantTest} from './plant-cutout.js'
import {inAnyPicture} from './three-adapter.js'
import {valuesOf} from '../mesh-numbers.js'

const still=T.Object3D.prototype.onBeforeRender
function plain(o){
  if(!o.isMesh||o.isInstancedMesh||movingObject(o)||o.userData.depthOnly||o.userData.depthTwin)return false
  const m=o.material,g=o.geometry
  if(!m||Array.isArray(m)||m.transparent||m.visible===false)return false
  if(!g?.attributes?.position||g.attributes.position.isInterleavedBufferAttribute&&g.attributes.position.data.isInstancedInterleavedBuffer)return false
  if(g.morphAttributes&&Object.keys(g.morphAttributes).length)return false
  const count=g.index?g.index.count:g.attributes.position.count
  if(g.drawRange.start!==0||g.drawRange.count<count||count%3)return false
  if(o.onBeforeRender!==still||o.onAfterRender!==T.Object3D.prototype.onAfterRender||o.customDepthMaterial||o.customDistanceMaterial)return false
  for(let p=o;p;p=p.parent)if(!p.visible)return false
  return true
}
const signature=g=>Object.keys(g.attributes).sort().map(k=>k+g.attributes[k].itemSize).join(',')

const solidCaster=m=>!m.alphaTest&&!m.alphaMap&&!m.displacementMap&&!m.castShadowNode&&!m.maskShadowNode&&!m.maskNode&&
  !m.depthNode&&!m.positionNode&&!m.castShadowPositionNode&&!(m.transmission>0)&&!m.transmissionNode&&!m.backdropNode

// One geometry in world space from `list`, holding the attributes `names`.
function gather(list,names){
  let vertices=0,indices=0
  for(const o of list){const g=o.geometry,n=g.attributes.position.count;vertices+=n;indices+=g.index?g.index.count:n}
  const first=list[0],out={},index=new Uint32Array(indices),parts=[]
  for(const k of names)out[k]=new Float32Array(vertices*first.geometry.attributes[k].itemSize)
  const v=new T.Vector3(),normal=new T.Matrix3(),box=new T.Box3(),whole=new T.Box3()
  let base=0,at=0
  for(const o of list){
    const g=o.geometry,n=g.attributes.position.count,w=o.matrixWorld
    const flip=w.determinant()<0
    normal.getNormalMatrix(w)
    box.makeEmpty()
    for(const k of names){
      const a=g.attributes[k],size=a.itemSize,dst=out[k]
      if(k==='position')for(let i=0;i<n;i++){v.fromBufferAttribute(a,i).applyMatrix4(w);box.expandByPoint(v);dst[(base+i)*3]=v.x;dst[(base+i)*3+1]=v.y;dst[(base+i)*3+2]=v.z}
      else if(k==='normal')for(let i=0;i<n;i++){v.fromBufferAttribute(a,i).applyMatrix3(normal).normalize();dst[(base+i)*3]=v.x;dst[(base+i)*3+1]=v.y;dst[(base+i)*3+2]=v.z}
      else if(k==='tangent')for(let i=0;i<n;i++){
        v.fromBufferAttribute(a,i).transformDirection(w)
        dst[(base+i)*4]=v.x;dst[(base+i)*4+1]=v.y;dst[(base+i)*4+2]=v.z;dst[(base+i)*4+3]=a.getW(i)
      }else if(!a.isInterleavedBufferAttribute&&!a.normalized&&a.array instanceof Float32Array)dst.set(a.array.subarray(0,n*size),base*size)
      else dst.set(valuesOf(a),base*size)
    }
    const start=at,ix=g.index,count=ix?ix.count:n
    if(ix){const src=ix.array;for(let i=0;i<count;i++)index[at+i]=src[i]+base}
    else for(let i=0;i<count;i++)index[at+i]=base+i
    // Mirrored: turned round, so the same side faces out.
    if(flip)for(let i=start;i<start+count;i+=3){const t=index[i+1];index[i+1]=index[i+2];index[i+2]=t}
    at+=count
    parts.push({mesh:o,start,count,base,vertices:n,box:box.clone(),sphere:box.getBoundingSphere(new T.Sphere())})
    whole.union(box)
    base+=n
  }
  const geometry=new T.BufferGeometry()
  for(const k of names)geometry.setAttribute(k,new T.BufferAttribute(out[k],first.geometry.attributes[k].itemSize))
  geometry.setIndex(new T.BufferAttribute(index,1))
  // The mesh's own space is the world at the time of the merge.
  geometry.boundingBox=whole.clone()
  geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new T.Sphere())
  return {geometry,parts}
}
// Runs of `all` that stay within `most` vertices each.
function* runs(all,most){
  for(let from=0;from<all.length;){
    let vertices=0,to=from
    for(;to<all.length;to++){
      const n=all[to].geometry.attributes.position.count
      if(to>from&&vertices+n>most)break
      vertices+=n
    }
    yield all.slice(from,to);from=to
  }
}

// root: the scene, or a part of it (world matrices up to date).
// Returns {group, meshes, taken, parts, casters, restore()}: `group` is
// added to `root` and holds the merged meshes (userData.parts on each) and
// the shadow casters' meshes (`casters`, userData.shadowOnly); `restore`
// puts everything back and frees the merged ones.
// most: no merged mesh holds more vertices than this.
// shadowLayer, lights: see above; off when shadowLayer is not given.
export function mergeStatic(root,{accept=null,most=1<<24,name='merged',shadowLayer=null,lights=[]}={}){
  root.updateMatrixWorld(true)
  const bins=new Map(),shade=new Map(),taken=[]
  root.traverse(o=>{
    if(!plain(o)||accept&&!accept(o))return
    const m=o.material,key=[m.uuid,o.castShadow?1:0,o.receiveShadow?1:0,o.userData.receiveDecals!==false,o.layers.mask,o.renderOrder,signature(o.geometry)].join('|')
    let bin=bins.get(key)
    if(!bin)bins.set(key,bin=[])
    bin.push(o)
    if(shadowLayer!==null&&o.castShadow&&solidCaster(m)){
      const k=m.side+'|'+m.shadowSide
      if(!shade.has(k))shade.set(k,[])
      shade.get(k).push(o)
    }
  })
  const group=new T.Group();group.name=name
  // The group sits under the root: its own world matrix is undone, so that
  // what is written in world space is drawn there.
  const back=new T.Matrix4().copy(root.matrixWorld).invert()
  group.matrixAutoUpdate=false
  const meshes=[],parts=[],casters=[],cast=[]
  for(const all of bins.values()){
    // Singles gain nothing.
    if(all.length<2)continue
    for(const list of runs(all,most)){
      if(list.length<2)continue
      const first=list[0],made=gather(list,Object.keys(first.geometry.attributes))
      const mesh=new T.Mesh(made.geometry,first.material)
      mesh.name=name+':'+(first.material.name||first.material.uuid.slice(0,8))
      mesh.castShadow=first.castShadow;mesh.receiveShadow=first.receiveShadow
      mesh.layers.mask=first.layers.mask;mesh.renderOrder=first.renderOrder
      mesh.matrixAutoUpdate=false
      if(first.userData.receiveDecals===false)mesh.userData.receiveDecals=false
      mesh.userData.parts=made.parts;mesh.userData.merged=true
      group.add(mesh);meshes.push(mesh)
      for(const p of made.parts){p.mesh.visible=false;taken.push(p.mesh);parts.push(p)}
    }
  }
  for(const all of shade.values()){
    if(all.length<2)continue
    for(const list of runs(all,most)){
      const first=list[0].material,made=gather(list,['position'])
      const material=new T.MeshBasicNodeMaterial()
      material.side=first.side;material.shadowSide=first.shadowSide;material.name=name+':shadow'
      const mesh=new T.Mesh(made.geometry,material)
      mesh.name=name+':shadow'
      mesh.castShadow=true;mesh.receiveShadow=false
      mesh.layers.set(shadowLayer)
      mesh.matrixAutoUpdate=false
      mesh.userData.parts=made.parts;mesh.userData.shadowOnly=true
      group.add(mesh);casters.push(mesh)
      for(const o of list){o.castShadow=false;cast.push(o)}
    }
  }
  if(cast.length){
    const quiet=new Set(cast)
    for(const m of meshes)if(quiet.has(m.userData.parts[0].mesh))m.castShadow=false
    for(const l of lights)l.shadow?.camera.layers.enable(shadowLayer)
  }
  group.matrix.copy(back)
  root.add(group)
  group.updateMatrixWorld(true)
  return {group,meshes,taken,parts,casters,
    restore(){
      for(const o of taken)o.visible=true
      for(const o of cast)o.castShadow=true
      if(cast.length)for(const l of lights)l.shadow?.camera.layers.disable(shadowLayer)
      root.remove(group)
      for(const m of meshes)m.geometry.dispose()
      for(const m of casters){m.geometry.dispose();m.material.dispose()}
    }}
}

// A merged mesh is one object, so the renderer draws all of it or none: a
// street's worth of one material is sent to the graphics card whichever way
// the camera looks, in the order it was merged. `cullStatic` cuts each
// merged mesh into pieces that are close together (its triangles are put in
// a new order; no vertex moves) and makes each view draw only the pieces
// its frustum touches, nearest first, so that what is in front hides what
// is behind before that is shaded. Every view decides for itself: the eye,
// each shadow map, a probe.
//
// How: the pieces' draw arguments sit in one buffer shared by every mesh,
// written once; a view picks pieces by listing their places in it
// (three's geometry.indirectOffset), so a piece that is not seen costs no
// draw call and nothing is uploaded per frame. The mesh's two hooks do it:
// intersectsFrustum (three asks it before sorting a view's objects) and
// onBeforeRender (just before the draw, where it is checked again, as a
// shadow map drawn in between has asked for its own view by then).
//
// Meshes are drawn nearest first among themselves as well, by their
// nearest piece in view: `order` moves each mesh's renderOrder down by less
// than a half, more the nearer it is, so they come before other objects of
// the same renderOrder and after those of a lower one.
//
// A mesh no larger than one piece is tested by its box and ordered, but
// drawn as before. Meshes inside a BundleGroup are left alone (a recording
// is replayed for any view), and so are see-through ones.
// After this a part's `start` and `count` no longer say where it is in the
// index buffer (they are null); its mesh, bounds and vertices still hold.
//
// merged: what mergeStatic returned, or an array of meshes.
// triangles: the most one piece holds.
// Returns {meshes, pieces, ms, seen(), restore()}: `meshes` are those now
// drawn in pieces (userData.pieces on each), `seen()` what the last view of
// each drew, `restore` gives the meshes back their hooks and whole draws.
const DRAW=20
const bits=new Float32Array(1),asInt=new Uint32Array(bits.buffer),SLOT=2097152
const view=new T.Frustum(),clip=new T.Matrix4(),planes=new Float64Array(24)

// order[lo..hi) so that the `k`th is in its sorted place by key, smaller before it.
function nth(order,key,lo,hi,k){
  let l=lo,r=hi-1
  while(l<r){
    const p=key[order[(l+r)>>>1]]
    let i=l,j=r
    while(i<=j){
      while(key[order[i]]<p)i++
      while(key[order[j]]>p)j--
      if(i<=j){const t=order[i];order[i]=order[j];order[j]=t;i++;j--}
    }
    if(k<=j)r=j
    else if(k>=i)l=i
    else return
  }
}
// Puts the triangles of `index` in runs of at most `most` that are close
// together (halving the longest side of what is left, as a k-d tree does);
// inside a run they keep the order they had. Returns where each run ends
// (in triangles, from 0) and its bounds.
function cut(position,index,most){
  const n=index.length/3,cx=new Float32Array(n),cy=new Float32Array(n),cz=new Float32Array(n),order=new Uint32Array(n)
  for(let t=0;t<n;t++){
    const a=index[3*t]*3,b=index[3*t+1]*3,c=index[3*t+2]*3
    cx[t]=position[a]+position[b]+position[c];cy[t]=position[a+1]+position[b+1]+position[c+1];cz[t]=position[a+2]+position[b+2]+position[c+2]
    order[t]=t
  }
  const ends=[0],stack=[0,n]
  while(stack.length){
    const hi=stack.pop(),lo=stack.pop(),count=hi-lo
    if(count<=most){order.subarray(lo,hi).sort();ends.push(hi);continue}
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity
    for(let i=lo;i<hi;i++){
      const t=order[i],x=cx[t],y=cy[t],z=cz[t]
      if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;if(z<z0)z0=z;if(z>z1)z1=z
    }
    const dx=x1-x0,dy=y1-y0,dz=z1-z0,runs=Math.ceil(count/most),mid=lo+Math.round(count*(runs>>1)/runs)
    nth(order,dx>=dy&&dx>=dz?cx:dy>=dz?cy:cz,lo,hi,mid)
    stack.push(mid,hi,lo,mid)
  }
  const next=new Uint32Array(index.length)
  for(let j=0;j<n;j++){const t=order[j]*3;next[3*j]=index[t];next[3*j+1]=index[t+1];next[3*j+2]=index[t+2]}
  index.set(next)
  const box=new Float32Array(6*(ends.length-1))
  for(let c=0;c<ends.length-1;c++){
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity
    for(let i=3*ends[c];i<3*ends[c+1];i++){
      const v=index[i]*3,x=position[v],y=position[v+1],z=position[v+2]
      if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;if(z<z0)z0=z;if(z>z1)z1=z
    }
    box.set([x0,y0,z0,x1,y1,z1],6*c)
  }
  return {ends,box}
}
// The planes of `frustum` in the space of an object at `matrixWorld`, four
// numbers each; what they give for a point there is still its distance in
// the world.
function planesIn(frustum,matrixWorld,out){
  const e=matrixWorld.elements
  for(let i=0;i<6;i++){
    const p=frustum.planes[i],x=p.normal.x,y=p.normal.y,z=p.normal.z
    out[4*i]=e[0]*x+e[1]*y+e[2]*z
    out[4*i+1]=e[4]*x+e[5]*y+e[6]*z
    out[4*i+2]=e[8]*x+e[9]*y+e[10]*z
    out[4*i+3]=e[12]*x+e[13]*y+e[14]*z+p.constant
  }
  return out
}
// Which pieces of `s` the planes `P` touch, nearest first, into s.list (as
// places in the draw buffer), s.n, s.near and s.triangles. The answer is
// kept while the planes stay the same.
function choose(s,P){
  const mine=s.planes
  let same=s.known
  for(let i=0;same&&i<24;i++)same=mine[i]===P[i]
  if(same)return
  mine.set(P);s.known=true
  const box=s.box,keys=s.keys,size=s.size
  let n=0,triangles=0
  for(let c=0;c<s.count;c++){
    const o=6*c,x0=box[o],y0=box[o+1],z0=box[o+2],x1=box[o+3],y1=box[o+4],z1=box[o+5]
    let out=false
    for(let p=0;p<24&&!out;p+=4){
      const a=P[p],b=P[p+1],d=P[p+2]
      out=a*(a>0?x1:x0)+b*(b>0?y1:y0)+d*(d>0?z1:z0)+P[p+3]<0
    }
    if(out)continue
    // How far past the near plane its nearest corner is; a float's bits
    // sort as the float does, so they share a number with the piece.
    const a=P[20],b=P[21],d=P[22],depth=a*(a>0?x0:x1)+b*(b>0?y0:y1)+d*(d>0?z0:z1)+P[23]
    bits[0]=depth>0?depth:0
    keys[n++]=asInt[0]*SLOT+c
    triangles+=size[c]
  }
  if(n>1)keys.subarray(0,n).sort()
  const list=s.list
  list.length=n
  for(let i=0;i<n;i++){const k=keys[i];list[i]=s.first+DRAW*(k-Math.floor(k/SLOT)*SLOT)}
  s.n=n;s.triangles=triangles
  if(n){asInt[0]=Math.floor(keys[0]/SLOT);s.near=bits[0]}else s.near=Infinity
}
// Gives `mesh` the two hooks that draw the pieces of `s` a view can see.
// Several meshes may share one geometry and so one set of pieces (a mesh
// and its depth-only twin). Returns what takes the hooks off again.
const rested=new WeakMap()
function follow(mesh,s,ordered){
  const base=mesh.renderOrder
  rested.set(mesh,base)
  mesh.intersectsFrustum=function(frustum){
    choose(s,planesIn(frustum,this.matrixWorld,planes))
    if(ordered&&s.n)this.renderOrder=base-.5/(1+s.near)
    return s.n>0
  }
  if(s.split)mesh.onBeforeRender=function(renderer,scene,camera){
    let whole=camera.isArrayCamera===true
    for(let p=this.parent;p&&!whole;p=p.parent)whole=p.isBundleGroup===true
    const g=this.geometry,counted=renderer?.info?.render
    if(whole){
      g.indirectOffset=s.every
      if(counted){counted.drawCalls+=s.count;counted.triangles+=g.index.count/3}
      return
    }
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    view.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth)
    choose(s,planesIn(view,this.matrixWorld,planes))
    g.indirectOffset=s.list
    if(counted){counted.drawCalls+=s.n;counted.triangles+=s.triangles}
  }
  if(s.split)inAnyPicture.add(mesh.onBeforeRender)
  mesh.userData.pieces=s
  return ()=>{
    delete mesh.intersectsFrustum;delete mesh.onBeforeRender;delete mesh.userData.pieces
    mesh.renderOrder=base;rested.delete(mesh)
  }
}
export function cullStatic(merged,{triangles=4096,order=true}={}){
  const t0=performance.now()
  const all=Array.isArray(merged)?merged:[...(merged.meshes??[]),...(merged.casters??[]),...(merged.depth??[])]
  const states=[],shared=new Map()
  let total=0
  for(const mesh of all){
    const g=mesh.geometry
    if(!mesh.isMesh||!g?.index||!g.attributes.position||mesh.material.transparent||mesh.userData.pieces)continue
    let bundled=false
    for(let p=mesh.parent;p;p=p.parent)if(p.isBundleGroup)bundled=true
    if(bundled)continue
    const ordered=order&&!mesh.userData.shadowOnly&&!mesh.userData.depthOnly
    // A second mesh on a geometry (a depth-only twin) draws the same pieces.
    if(shared.has(g)){shared.get(g).users.push([mesh,ordered]);continue}
    const count=g.index.count/3,split=count>triangles
    let ends,box
    if(split){
      ({ends,box}=cut(g.attributes.position.array,g.index.array,triangles))
      g.index.needsUpdate=true
      for(const p of mesh.userData.parts??[])p.start=p.count=null
    }else{
      if(!g.boundingBox)g.computeBoundingBox()
      ends=[0,count];box=new Float32Array([...g.boundingBox.min.toArray(),...g.boundingBox.max.toArray()])
    }
    const n=ends.length-1
    if(n>=SLOT)throw new Error('cullStatic: '+n+' pieces in one mesh')
    const s={mesh,split,count:n,ends,box,size:Uint32Array.from({length:n},(_,c)=>ends[c+1]-ends[c]),first:DRAW*total,
      keys:new Float64Array(n),planes:new Float64Array(24),known:false,list:[],every:[],n:0,near:Infinity,triangles:0,
      users:[[mesh,ordered]],undo:[]}
    if(split)total+=n
    states.push(s);shared.set(g,s)
  }
  // One buffer of draw arguments for all: index count, one instance, first index.
  const args=new Uint32Array(5*Math.max(1,total))
  const indirect=new T.IndirectStorageBufferAttribute(args,1)
  for(const s of states){
    if(s.split){
      for(let c=0;c<s.count;c++){
        const at=s.first/4+5*c
        args[at]=3*s.size[c];args[at+1]=1;args[at+2]=3*s.ends[c]
        s.every.push(s.first+DRAW*c)
      }
      s.mesh.geometry.setIndirect(indirect,s.every)
    }
    for(const [mesh,ordered] of s.users)s.undo.push(follow(mesh,s,ordered))
  }
  const cutMeshes=states.filter(s=>s.split).map(s=>s.mesh)
  return {meshes:cutMeshes,pieces:total,indirect,ms:Math.round(performance.now()-t0),
    seen(){
      let pieces=0,drawn=0
      for(const s of states)if(s.split){pieces+=s.n;drawn+=s.triangles}
      return {pieces,triangles:drawn}
    },
    restore(){
      for(const s of states){
        for(const undo of s.undo.splice(0))undo()
        if(s.split)s.mesh.geometry.setIndirect(null,0)
      }
    }}
}

// Where surfaces lie behind one another, each pixel is shaded once for
// every surface drawn there before a nearer one arrives. Drawing nearest
// first avoids most of that for separate objects; a merged mesh cannot be
// put in order against another merged mesh, as both reach from the camera
// to the far end of the scene. `depthFirst` takes the order out of it: each
// mesh is drawn twice, first by a twin that writes depth alone (position
// only, no colour, no shading), then as before, when only the surface that
// is finally seen passes the depth test and is shaded.
//
// The twin is a child of its mesh and shares its geometry, so it costs no
// memory, follows the mesh when that is hidden, moved or removed, and its
// vertices are the very same numbers; both materials are told to compute
// the clip position invariantly (three: contextNode {invariant:true}; WGSL
// @invariant), which is what makes the two depths equal bit for bit.
// The mesh's own material is marked that way too, and with it every other
// object using it; `restore` takes the mark off again.
//
// A material that cuts holes with `alphaTest` gets a twin that cuts the
// same holes from the same textures (`cutouts`, on by default): leaves lie
// many deep, and each layer was shaded in full. The twin takes the
// material's textures, `alphaTest` and `opacity` as they are at the call;
// after changing one of them, restore and call again.
//
// Left as they were: materials that move vertices, write their own depth
// or decide their alpha in custom nodes, see-through ones, any depth test but
// the default "less or equal", materials with a context node of their own,
// and skinned, instanced, batched or morphing meshes. Twins cast no shadow
// and are drawn before everything else of the mesh's render order
// (renderOrder - 1). A mesh with a twin is no longer taken by `mergeStatic`
// or `bundleStatic`. Not for a logarithmic depth buffer (untried).
// Call it before `cullStatic`, or after: a twin draws its mesh's pieces.
//
// merged: what mergeStatic returned (the twins are also listed in
// `merged.depth`), or an array of any meshes.
// Returns {meshes, materials, restore()}.
const writesDepth=(m,placed,masked=false)=>!m.transparent&&!m.alphaHash&&!m.alphaToCoverage&&!m.displacementMap&&
  m.depthTest!==false&&m.depthWrite!==false&&m.colorWrite!==false&&m.depthFunc===T.LessEqualDepth&&
  !m.polygonOffset&&!m.wireframe&&!(m.transmission>0)&&!(m.clippingPlanes?.length)&&
  (placed||!m.positionNode)&&!m.vertexNode&&!m.geometryNode&&!m.depthNode&&(masked||!m.maskNode)&&!m.opacityNode&&
  (!m.alphaTestNode||plantTest(m))&&!m.backdropNode
const solidDepth=m=>!m.alphaTest&&!m.alphaMap
// A material that cuts holes by its texture's alpha and nothing else.
const cutOut=m=>m.alphaTest>0&&!m.colorNode&&!m.fragmentNode&&!m.outputNode
// The depth-only stand-in of a cut-out material: the same alpha from the
// same textures, tested a hair more strictly, so that it never keeps a
// pixel its material drops (that pixel would stay empty). A pixel only the
// material keeps is drawn by the material as it always was.
// Owned view batches can instead require an exact match. Use the
// unmodified cutoff in both passes, even on a fitted transition.
function cutTwin(m,equal){
  const only=new T.MeshBasicNodeMaterial()
  only.name='depth-first:'+(m.name||m.uuid)
  only.map=m.map;only.alphaMap=m.alphaMap;only.opacity=m.opacity;only.vertexColors=m.vertexColors
  only.alphaTest=equal?m.alphaTest:Math.min(m.alphaTest+1/512,1)
  if(m.alphaTestNode)only.alphaTestNode=equal?m.alphaTestNode:m.alphaTestNode.add(1/512)
  return only
}
function equalColour(material){
  const colour=material.clone()
  if(material.reflectorNode)colour.reflectorNode=material.reflectorNode
  colour.depthFunc=T.EqualDepth
  colour.depthWrite=false
  colour.contextNode=context({invariant:true})
  return colour
}
const marks=new WeakMap()
export function depthFirst(merged,options={}){
  return depthBatch(merged,options)
}

// An explicit opt-in by a streaming renderer that owns both nodes.
// The placement and mask must depend only on shared vertex data,
// uniforms and the current view. Do not infer this from a material.
// With equal enabled, the stream must always draw depth and colour
// together, with the exact same coverage. Keep the original material
// usable for detached meshes. Share settings through the nodes.
export function streamedDepth(material,{equal=false}={}){
  if(typeof equal!=='boolean')throw TypeError('Expected equal depth to be true or false')
  if(!material?.isNodeMaterial||!material.positionNode||!writesDepth(material,true,true)||
    !solidDepth(material)||material.alphaTestNode||material.fragmentNode||material.outputNode||
    material.contextNode&&!marks.has(material))
    throw TypeError('Expected a shared placed depth material')
  return depthBatch([],{},material,equal?equalColour(material):null)
}

function detachDepth(twin){
  const mesh=twin.parent
  if(mesh?.userData.depthTwin===twin)delete mesh.userData.depthTwin
  twin.removeFromParent()
  // Three keeps a mesh it has drawn until it is told. (Scene checker.)
  twin.dispose()
  delete twin.intersectsFrustum;delete twin.onBeforeRender;delete twin.userData.pieces
}

function depthBatch(merged,{accept=null,cutouts=true,placed=false,instancePosition=null,equalCutouts=false},stream=null,colour=null){
  if(typeof equalCutouts!=='boolean'||equalCutouts&&!instancePosition)
    throw TypeError('Exact cutout depth requires a view instance stream')
  const exact=equalCutouts?new Map():null
  const all=Array.isArray(merged)?merged:merged.meshes??[]
  const depth=new Map(),marked=[],twins=[],undo=[]
  let disposed=false
  function add(mesh){
    const m=mesh.material,g=mesh.geometry
    if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isBatchedMesh||!m||Array.isArray(m))return
    // View lists own the instance count and bind one immutable stream
    // for the duration of this render. Reject other instancing paths.
    if(mesh.isInstancedMesh&&(!instancePosition||!mesh.userData.viewInstance||
      m.positionNode!==instancePosition||mesh.instanceColor||mesh.morphTexture))return
    if(mesh.userData.depthOnly||mesh.userData.shadowOnly||mesh.userData.depthTwin||!g?.attributes?.position)return
    if(g.morphAttributes&&Object.keys(g.morphAttributes).length)return
    // The cluster converter supplies the same placement node and vertex
    // tables to both passes. Do not accept an arbitrary displacement.
    const placement=stream?m.positionNode:mesh.isInstancedMesh?instancePosition:placed&&mesh.userData.pulled&&m.positionNode
    if(!writesDepth(m,placement,!!stream))return
    const cut=cutouts&&cutOut(m)
    if(exact&&(!cut||!mesh.isInstancedMesh||!m.isNodeMaterial))return
    if(!cut&&!solidDepth(m)||m.contextNode&&!marks.has(m)||accept&&!accept(mesh))return
    let bundled=false
    for(let p=mesh.parent;p;p=p.parent)if(p.isBundleGroup)bundled=true
    if(bundled)return
    if(!m.contextNode){
      m.contextNode=context({invariant:true})
      marks.set(m,0)
      m.needsUpdate=true
    }
    if(!marked.includes(m)){marked.push(m);marks.set(m,marks.get(m)+1)}
    // One depth material for each facing of the solid ones, one for each cut-out material.
    const key=cut||placement?m:m.side
    if(!depth.has(key)){
      const only=cut?cutTwin(m,equalCutouts):new T.NodeMaterial()
      if(!cut)only.name='depth-first'
      if(placement)only.positionNode=placement
      if(stream)only.maskNode=m.maskNode
      only.colorWrite=false;only.fog=false;only.lights=false;only.side=m.side
      only.contextNode=context({invariant:true})
      depth.set(key,only)
    }
    const twin=mesh.isInstancedMesh?new T.InstancedMesh(g,depth.get(key),0):new T.Mesh(g,depth.get(key))
    if(mesh.isInstancedMesh){
      twin.instanceMatrix=mesh.instanceMatrix
      twin.count=mesh.count
      twin.userData.viewInstance=true
      twin.raycast=()=>{}
    }
    twin.name=mesh.name+':depth'
    twin.castShadow=false;twin.receiveShadow=false
    twin.layers.mask=mesh.layers.mask
    twin.frustumCulled=mesh.frustumCulled
    twin.renderOrder=(rested.get(mesh)??mesh.renderOrder)-1
    twin.matrixAutoUpdate=false
    twin.userData.depthOnly=true
    if(mesh.userData.pulled){
      twin.userData.pulled=mesh.userData.pulled
      twin.userData.dagSlot=mesh.userData.dagSlot
      twin.raycast=()=>{}
    }
    // The sun and a second camera can share the source material.
    // Bind equality only to the instance draw that owns this twin.
    if(exact){
      if(!exact.has(m))exact.set(m,equalColour(m))
      const matched=exact.get(m)
      mesh.material=matched
      undo.push(()=>{if(mesh.material===matched)mesh.material=m})
    }
    mesh.userData.depthTwin=twin
    mesh.add(twin)
    twin.updateMatrixWorld(true)
    const s=mesh.userData.pieces
    if(s){const u=follow(twin,s,false);s.undo.push(u);undo.push(u)}
    twins.push(twin)
    return twin
  }
  for(const mesh of all)add(mesh)
  function detach(twin){
    if(colour&&twin.parent?.material===colour)twin.parent.material=stream
    detachDepth(twin)
  }
  function attach(mesh){
    if(disposed||mesh?.material!==stream||mesh.userData.pieces||mesh.isInstancedMesh)
      throw TypeError('Expected a mesh of this stream')
    const twin=add(mesh)
    if(!twin)throw TypeError('Ineligible depth mesh')
    if(colour)mesh.material=colour
    twin.raycast=()=>{}
    return ()=>{
      const i=twins.indexOf(twin)
      if(i<0)return
      twins.splice(i,1)
      detach(twin)
    }
  }
  if(!Array.isArray(merged))merged.depth=[...(merged.depth??[]),...twins]
  return {meshes:twins,materials:marked,...stream&&{attach},
    restore(){
      if(disposed)return
      disposed=true
      for(const u of undo.splice(0))u()
      for(const twin of twins)detach(twin)
      colour?.dispose()
      if(exact){
        for(const matched of exact.values())matched.dispose()
        exact.clear()
      }
      if(!Array.isArray(merged)&&merged.depth)merged.depth=merged.depth.filter(t=>!twins.includes(t))
      for(const m of marked){
        const left=marks.get(m)-1
        if(left>0)marks.set(m,left)
        else{marks.delete(m);m.contextNode=null;m.needsUpdate=true}
      }
      marked.length=0;twins.length=0
      for(const only of depth.values())only.dispose()
    }}
}

// What is left after merging (a still mesh with a material to itself) can
// still skip most of the renderer's per-object work: three records the draw
// calls of a BundleGroup once for each camera and pass and replays them,
// only refreshing the uniforms of members that changed. The members keep
// their materials and stay separate objects, so anything may be bundled
// that `mergeStatic` would take, and its merged meshes as well.
// A member that moves or changes material afterwards must be reported with
// `group.needsUpdate = true`; members are no longer culled one by one.
// A recording of the shadow pass does not keep each member's own cut-out
// (leaves drew as solid cards), so a member that casts a shadow through
// anything but a plain solid material is left out, or, when `shadowLayer`
// is given (with the `lights` whose shadow cameras should see it), stays
// in for the eye and casts through a copy outside the bundle that only
// the shadow cameras see.
// Returns {group, taken, twins, restore()}.
export function bundleStatic(root,{accept=null,name='bundled',shadowLayer=null,lights=[]}={}){
  root.updateMatrixWorld(true)
  const taken=[],twins=[],cast=[]
  root.traverse(o=>{
    if(!plain(o)||accept&&!accept(o))return
    // Left out to be safe: glass that shows the scene behind it has not been tried in a recording.
    const m=o.material
    if(m.transmission>0||m.transmissionNode||m.backdropNode)return
    if(o.castShadow&&!solidCaster(m)&&shadowLayer==null)return
    for(let p=o.parent;p;p=p.parent)if(p.isBundleGroup)return
    taken.push(o)
  })
  const group=new T.BundleGroup();group.name=name
  const homes=taken.map(o=>o.parent)
  root.add(group)
  group.updateMatrixWorld(true)
  const back=new T.Matrix4().copy(root.matrixWorld).invert()
  for(const o of taken){
    if(o.castShadow&&!solidCaster(o.material)){
      const t=new T.Mesh(o.geometry,o.material)
      t.name=o.name;t.userData.shadowOnly=true
      t.matrix.multiplyMatrices(back,o.matrixWorld);t.matrixAutoUpdate=false
      t.frustumCulled=o.frustumCulled;t.receiveShadow=false;t.castShadow=true
      t.layers.set(shadowLayer)
      root.add(t);twins.push(t);cast.push(o);o.castShadow=false
    }
    group.attach(o)
  }
  root.updateMatrixWorld(true)
  const opened=twins.length?lights.filter(l=>l?.shadow&&!l.shadow.camera.layers.isEnabled(shadowLayer)):[]
  for(const l of opened)l.shadow.camera.layers.enable(shadowLayer)
  return {group,taken,twins,
    restore(){
      for(const l of opened)l.shadow.camera.layers.disable(shadowLayer)
      for(const t of twins)root.remove(t)
      for(const o of cast)o.castShadow=true
      taken.forEach((o,i)=>homes[i].attach(o))
      root.remove(group)
    }}
}

export function bundlesBeforeGlass(renderer){
  const backend=renderer?.backend
  if(!backend?.isWebGPUBackend||typeof backend.get!=='function'||typeof renderer._renderTransparents!=='function')return null
  const was=renderer._renderTransparents
  renderer._renderTransparents=function(...args){
    const context=this._currentRenderContext,data=context&&!this._currentRenderBundle?backend.get(context):null
    if(data?.currentPass&&data.currentSets&&data.renderBundles?.length){
      data.currentPass.executeBundles(data.renderBundles)
      data.renderBundles=[]
      data.currentSets={attributes:{},bindingGroups:[],pipeline:null,index:null}
    }
    return was.apply(this,args)
  }
  return()=>{renderer._renderTransparents=was}
}
