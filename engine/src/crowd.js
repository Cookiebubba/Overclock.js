// Crowds of skinned characters without a skeleton each.
//
// Two hundred characters as two hundred SkinnedMeshes cost 40 to 90 ms a
// frame, nearly all of it on the main thread: a mixer and a bone hierarchy
// for each, walked once for the frame and once more for every shadow pass.
// Here a body's clips are baked once into a texture of bone matrices (a row
// a frame, three texels a bone), and any number of copies are drawn as one
// instanced mesh a part. A copy is a matrix and four numbers (clip, phase,
// rate); the vertex shader reads its two frames and blends them. The CPU
// does nothing a frame but advance one clock.
//
// bakeCrowd(root, clips, {fps}): root is a posed-at-will skinned subtree
//   (it is animated while baking and left in its last pose).
// crowd(baked, capacity): {object, set(i, {matrix, clip, phase, rate}),
//   count, update(dt), time, state(), apply(state), cull(camera, options)}.
// state/apply are the replication hooks: the placements and the clock.
//
// Detail levels and culling, both optional:
// crowdLevels(baked, {ratios}) gives each part coarser index buffers over
//   the same vertices and records each level's error in the body's units.
// cull(camera, {height, pixels, pad}) once a frame keeps the copies whose
//   bounding sphere (grown by pad, for shadows that reach into view)
//   touches the frustum, and draws each at the coarsest level whose error
//   stays under `pixels` on a screen `height` pixels tall. It is view
//   state, derived from the placements: not part of state().
//
// A change of level without a pop, both optional:
// crowd(baked, capacity, {fade: true}) builds materials that can dissolve
//   a copy; cull(camera, {fade: seconds, now}) then draws a copy that
//   changes level at both levels for that long, each pixel from one of
//   them (a fixed screen pattern, no blending, no sorting).
// cull(camera, {hold}) keeps a copy at its level until the coarser one's
//   error is under pixels x (1 - hold): no flicker at a boundary.
// crowdLevels(baked, {normal, uv}) weighs normals and texture coordinates
//   in the simplifier (meshoptimizer's attribute weights; 0.5 and 1 are
//   sensible), which keeps shading and texture seams at some cost in shape.
import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,attribute,instancedBufferAttribute,textureLoad,uniform,ivec2,int,float,vec2,vec3,vec4,mix,positionGeometry,normalGeometry,normalLocal,screenCoordinate,varying,select} from "../node_modules/three/build/three.tsl.js"
import {browserMeshoptCore,SIMPLIFY} from './scene/meshopt-core.js'

export const BONE_TEXELS=3
// The frame pair and blend of a copy at a time: anim = [start, frames, phase, rate].
export function crowdFrame(time,[start,frames,phase,rate]){
  const turn=time*rate+phase,f=(turn-Math.floor(turn))*frames,k=Math.min(frames-1,Math.floor(f))
  return {first:start+k,second:start+(k+1)%frames,blend:f-k}
}

export function bakeCrowd(root,clips,{fps=30}={}){
  root.updateMatrixWorld(true)
  const parts=[]
  root.traverse(o=>{if(o.isSkinnedMesh)parts.push(o)})
  if(!parts.length)throw Error('No skinned mesh under the root')
  let width=0
  const columns=parts.map(p=>{const at=width;width+=p.skeleton.bones.length*BONE_TEXELS;return at})
  const mixer=new T.AnimationMixer(root),ranges=[]
  let rows=0
  for(const clip of clips){
    const frames=Math.max(1,Math.round(clip.duration*fps))
    ranges.push({name:clip.name,start:rows,frames,duration:clip.duration})
    rows+=frames
  }
  const data=new Float32Array(width*rows*4)
  const rootInverse=new T.Matrix4(),m=new T.Matrix4()
  clips.forEach((clip,c)=>{
    mixer.stopAllAction()
    const action=mixer.clipAction(clip)
    action.play()
    const {start,frames,duration}=ranges[c]
    for(let k=0;k<frames;k++){
      mixer.setTime(duration*k/frames)
      root.updateMatrixWorld(true)
      rootInverse.copy(root.matrixWorld).invert()
      parts.forEach((part,p)=>{
        const {bones,boneInverses}=part.skeleton
        bones.forEach((bone,b)=>{
          // Root space from the part's bind space: what Three's skinning
          // does around the weighted sum, and the part's own place under the root.
          m.copy(rootInverse).multiply(part.matrixWorld).multiply(part.bindMatrixInverse).multiply(bone.matrixWorld).multiply(boneInverses[b]).multiply(part.bindMatrix)
          const e=m.elements,at=((start+k)*width+columns[p]+b*BONE_TEXELS)*4
          for(let r=0;r<3;r++){data[at+r*4]=e[r];data[at+r*4+1]=e[4+r];data[at+r*4+2]=e[8+r];data[at+r*4+3]=e[12+r]}
        })
      })
    }
    action.stop()
    mixer.uncacheAction(clip)
  })
  const texture=new T.DataTexture(data,width,rows,T.RGBAFormat,T.FloatType)
  texture.minFilter=texture.magFilter=T.NearestFilter
  texture.generateMipmaps=false
  texture.needsUpdate=true
  const baked={texture,data,width,rows,clips:ranges,parts:parts.map((p,i)=>({geometry:p.geometry,material:p.material,column:columns[i],bones:p.skeleton.bones.length,castShadow:p.castShadow,receiveShadow:p.receiveShadow}))}
  baked.bounds=crowdBounds(baked)
  return baked
}

// Where the baked matrices put vertex v of a part at a row, in the root's space.
export function crowdVertex(baked,part,v,row,out=[0,0,0]){
  const {position,skinIndex,skinWeight}=part.geometry.attributes,{data,width}=baked
  const x=position.getX(v),y=position.getY(v),z=position.getZ(v)
  let total=0
  out[0]=out[1]=out[2]=0
  for(let j=0;j<4;j++){
    const w=skinWeight.getComponent(v,j)
    if(!w)continue
    total+=w
    const at=(row*width+part.column+skinIndex.getComponent(v,j)*BONE_TEXELS)*4
    for(let r=0;r<3;r++)out[r]+=w*(data[at+r*4]*x+data[at+r*4+1]*y+data[at+r*4+2]*z+data[at+r*4+3])
  }
  total=Math.max(total,1e-6)
  out[0]/=total;out[1]/=total;out[2]/=total
  return out
}

// A sphere around the body in every baked frame, in the root's space: from
// a sample of vertices and rows, then widened by a twentieth.
export function crowdBounds(baked,{vertices=400,rows=120}={}){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],p=[0,0,0]
  const rowStep=Math.max(1,Math.ceil(baked.rows/rows))
  const each=fn=>{
    for(const part of baked.parts){
      const n=part.geometry.attributes.position.count,step=Math.max(1,Math.ceil(n/vertices))
      for(let row=0;row<baked.rows;row+=rowStep)for(let v=0;v<n;v+=step)fn(crowdVertex(baked,part,v,row,p))
    }
  }
  each(q=>{for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],q[a]);hi[a]=Math.max(hi[a],q[a])}})
  const centre=lo.map((v,a)=>(v+hi[a])/2)
  let radius=0
  each(q=>{radius=Math.max(radius,Math.hypot(q[0]-centre[0],q[1]-centre[1],q[2]-centre[2]))})
  return {centre,radius:radius*1.05}
}

// Coarser index buffers for each part, over the same vertices (so the same
// skin and the same bake). ratios are shares of the full triangle count.
// A level's error is the largest any part reports, in the root's units.
// lib: a meshoptCore of scene/meshopt-core.js; the browser's unless given.
function partScale(baked,part){
  // The part's units in the root's: the first bone's matrix in the first row.
  const at=part.column*4,d=baked.data
  return Math.hypot(d[at],d[at+4],d[at+8])
}

export async function crowdLevels(baked,{ratios=[.25,.06],lib,normal=0,uv=0}={}){
  lib??=await browserMeshoptCore()
  let attributes=null,weights=null
  const simplify=(indices,positions,target,options)=>{
    const [index,,error]=lib.simplify(indices,positions,attributes,attributes?5:0,weights,null,target,3e38,SIMPLIFY.ErrorAbsolute|options)
    return [index,error]
  }
  const levels=ratios.map(()=>({error:0,index:[],triangles:0}))
  let full=0
  for(const part of baked.parts){
    const g=part.geometry,position=g.attributes.position,n=position.count
    const positions=new Float32Array(n*3)
    for(let v=0;v<n;v++){positions[v*3]=position.getX(v);positions[v*3+1]=position.getY(v);positions[v*3+2]=position.getZ(v)}
    const indices=g.index?Uint32Array.from(g.index.array):Uint32Array.from({length:n},(_,i)=>i)
    full+=indices.length/3
    attributes=null
    if(normal>0||uv>0){
      const nn=g.attributes.normal,tt=g.attributes.uv
      attributes=new Float32Array(n*5);weights=[normal,normal,normal,uv,uv]
      for(let v=0;v<n;v++){
        if(nn){attributes[v*5]=nn.getX(v);attributes[v*5+1]=nn.getY(v);attributes[v*5+2]=nn.getZ(v)}
        if(tt){attributes[v*5+3]=tt.getX(v);attributes[v*5+4]=tt.getY(v)}
      }
    }
    const unit=partScale(baked,part)
    ratios.forEach((ratio,l)=>{
      const target=Math.max(3,Math.floor(indices.length*ratio/3)*3)
      let [index,error]=simplify(indices,positions,target,0)
      // Seams between texture islands stop the plain pass early: let them go.
      if(index.length>target*1.5)[index,error]=simplify(indices,positions,target,SIMPLIFY.Permissive)
      levels[l].index.push(new T.BufferAttribute(n>65535?index:Uint16Array.from(index),1))
      levels[l].error=Math.max(levels[l].error,error*unit)
      levels[l].triangles+=index.length/3
    })
  }
  for(let l=1;l<levels.length;l++)levels[l].error=Math.max(levels[l].error,levels[l-1].error)
  baked.levels=levels
  baked.triangles=full
  return baked
}

const COPIED=['color','map','normalMap','normalScale','roughness','metalness','roughnessMap','metalnessMap','emissive','emissiveMap','emissiveIntensity',
  'aoMap','aoMapIntensity','alphaMap','alphaTest','side','transparent','opacity','envMapIntensity','flatShading','name']
function crowdMaterial(source,surface,mask){
  const material=new T.MeshStandardNodeMaterial()
  if(source?.userData?.cookedTextures)material.userData.cookedTextures=source.userData.cookedTextures
  for(const key of COPIED){
    const v=source?.[key]
    if(v===undefined)continue
    if(v?.isColor||v?.isVector2)material[key].copy(v);else material[key]=v
  }
  material.positionNode=surface
  if(mask)material.maskNode=mask
  return material
}

// An optional pose supplies extra floats per slot and binds a local vertex
// deformation. Pack them alongside the animation data to stay within the
// WebGPU vertex buffer budget, even during a dissolve between levels.
export function crowd(baked,capacity,{fade:fading=false,pose}={}){
  const time=uniform(0)
  // A copy: its matrix (four columns) and anim = [start, frames, phase, rate].
  // These hold every copy in slot order; a level draws from its own pair,
  // which is the same data until cull() starts sorting copies into levels.
  const matrices=new Float32Array(capacity*16),anims=new Float32Array(capacity*4)
  for(let i=0;i<capacity;i++){matrices[i*16]=matrices[i*16+5]=matrices[i*16+10]=matrices[i*16+15]=1;anims[i*4+1]=1}
  const object=new T.Group()
  object.name='Crowd'
  const stride=4+(pose?.stride??0)
  const errors=[0,...(baked.levels??[]).map(l=>l.error)]
  const lists=errors.map((error,l)=>{
    const m=matrices.slice(),a=pose?new Float32Array(capacity*stride):anims.slice()
    const animAttribute=pose?new T.InstancedInterleavedBuffer(a,stride,1):new T.InstancedBufferAttribute(a,4)
    return {matrices:m,anims:a,matrixBuffer:new T.InstancedInterleavedBuffer(m,16,1),animAttribute,meshes:[],count:0}
  })
  lists.forEach((list,l)=>baked.parts.forEach((part,p)=>{
    const columns=[0,4,8,12].map(o=>instancedBufferAttribute(list.matrixBuffer,'vec4',16,o))
    const geometry=new T.InstancedBufferGeometry()
    geometry.index=l?baked.levels[l-1].index[p]:part.geometry.index
    for(const [name,a] of Object.entries(part.geometry.attributes))geometry.setAttribute(name,a)
    // Some glTFs omit normals. Skin one full-detail normal stream at
    // every level without writing into the caller's source geometry.
    if(!geometry.attributes.normal){
      if(l===0)geometry.computeVertexNormals()
      else geometry.setAttribute('normal',lists[0].meshes[p].geometry.attributes.normal)
    }
    geometry.instanceCount=0
    if(pose)geometry.setAttribute('crowdAnim',new T.InterleavedBufferAttribute(list.animAttribute,4,0))
    const anim=pose?attribute('crowdAnim','vec4'):instancedBufferAttribute(list.animAttribute,'vec4')
    const deform=pose?.bind(geometry,p,list.animAttribute)
    const surface=Fn(()=>{
      const turn=time.mul(anim.w).add(anim.z),f=turn.fract().mul(anim.y),k=f.floor().min(anim.y.sub(1))
      // A float remainder can miss the wrap when the backend implements
      // division as a reciprocal multiply (75 % 75 sampled row 75).
      const next=k.add(1),wrapped=select(next.lessThan(anim.y),next,float(0))
      const first=int(anim.x.add(k)),second=int(anim.x.add(wrapped)),blend=f.sub(k)
      const index=attribute('skinIndex','uvec4'),weight=attribute('skinWeight','vec4')
      const rows=[0,1,2].map(()=>vec4(0).toVar())
      for(let j=0;j<4;j++){
        const column=int(index.element(j)).mul(BONE_TEXELS).add(part.column),w=weight.element(j)
        rows.forEach((row,r)=>{
          const at=column.add(r)
          row.addAssign(mix(textureLoad(baked.texture,ivec2(at,first)),textureLoad(baked.texture,ivec2(at,second)),blend).mul(w))
        })
      }
      // Weights that do not sum to one are evened out, as Three's skinning leaves them.
      const total=weight.x.add(weight.y).add(weight.z).add(weight.w).max(1e-6)
      const p=vec4(positionGeometry,1),n=vec4(normalGeometry,0)
      let normal=vec3(rows[0].dot(n),rows[1].dot(n),rows[2].dot(n))
      let skinned=vec3(rows[0].dot(p),rows[1].dot(p),rows[2].dot(p)).div(total)
      if(deform)[skinned,normal]=deform(skinned,normal)
      normalLocal.assign(columns[0].xyz.mul(normal.x).add(columns[1].xyz.mul(normal.y)).add(columns[2].xyz.mul(normal.z)).normalize())
      return columns[0].xyz.mul(skinned.x).add(columns[1].xyz.mul(skinned.y)).add(columns[2].xyz.mul(skinned.z)).add(columns[3].xyz)
    })()
    // A copy's share of the screen: the fourth number of its last column.
    // 1 draws it whole; t in (0,1) the pixels whose pattern value is under
    // t; -t the others, so two levels of one copy fill each pixel once.
    let mask=null
    if(fading){
      const share=varying(columns[3].w),at=screenCoordinate.xy
      const pattern=at.dot(vec2(.06711056,.00583715)).fract().mul(52.9829189).fract()
      mask=select(share.greaterThan(0),pattern.lessThan(share.add(1e-3)),pattern.greaterThanEqual(share.negate()))
    }
    const material=crowdMaterial(part.material,surface,mask)
    // The two levels of a change differ by no more than the coarser one's error.
    const mesh=new T.Mesh(geometry,material)
    mesh.name=`Crowd level ${l}`
    mesh.frustumCulled=false
    mesh.castShadow=part.castShadow;mesh.receiveShadow=part.receiveShadow
    mesh.visible=false
    object.add(mesh)
    list.meshes.push(mesh)
  }))
  const meshes=lists.flatMap(l=>l.meshes)
  let count=0,culling=false,projected=0
  function drawn(list,n,all=false){
    list.count=n
    for(const m of list.meshes){m.geometry.instanceCount=n;m.visible=n>0}
    if(!n&&!all)return
    list.matrixBuffer.clearUpdateRanges();list.animAttribute.clearUpdateRanges()
    if(!all){list.matrixBuffer.addUpdateRange(0,n*16);list.animAttribute.addUpdateRange(0,n*stride)}
    list.matrixBuffer.needsUpdate=true;list.animAttribute.needsUpdate=true
  }
  function copyAnimation(list,i,to){
    list.anims.set(anims.subarray(i*4,i*4+4),to*stride)
    if(pose)for(let j=0;j<pose.stride;j++)list.anims[to*stride+4+j]=pose.data[i*pose.stride+j]
  }
  // Every copy at full detail, in slot order.
  function whole(){
    culling=false
    lists[0].matrices.set(matrices)
    if(pose)for(let i=0;i<count;i++)copyAnimation(lists[0],i,i)
    else lists[0].anims.set(anims)
    drawn(lists[0],count,true)
    for(let l=1;l<lists.length;l++)drawn(lists[l],0)
  }
  const frustum=new T.Frustum(),view=new T.Matrix4(),eye=new T.Vector3(),fills=new Int32Array(lists.length)
  const {centre,radius}=baked.bounds??{centre:[0,0,0],radius:Infinity}
  // A copy's level in the last cull (-1: not drawn), the level it is
  // leaving (-1: none) and when it began to.
  const at=new Int8Array(capacity).fill(-1),leaving=new Int8Array(capacity).fill(-1),began=new Float64Array(capacity)
  function place(level,i,share){
    const list=lists[level],to=fills[level]++
    list.matrices.set(matrices.subarray(i*16,i*16+16),to*16)
    if(fading)list.matrices[to*16+15]=share
    copyAnimation(list,i,to)
  }
  function cull(camera,{height=1080,pixels=1,pad=0,hold=0,fade=0,now=performance.now()/1000,omit}={}){
    projected=0
    if(!camera){if(culling)whole();at.fill(-1);leaving.fill(-1);return null}
    culling=true
    const dissolve=fading&&fade>0,held=pixels*(1-hold)
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem,camera.reversedDepth)
    eye.setFromMatrixPosition(camera.matrixWorld)
    // Pixels a unit of error covers at a unit of distance (at any distance, without perspective).
    const flat=camera.isOrthographicCamera===true,spread=camera.projectionMatrix.elements[5]*height/2,planes=frustum.planes
    fills.fill(0)
    copies:for(let i=0;i<count;i++){
      // A game can promote nearby slots to independently posed rigs.
      if(omit?.[i]){at[i]=leaving[i]=-1;continue}
      const e=i*16,m=matrices
      const x=m[e]*centre[0]+m[e+4]*centre[1]+m[e+8]*centre[2]+m[e+12]
      const y=m[e+1]*centre[0]+m[e+5]*centre[1]+m[e+9]*centre[2]+m[e+13]
      const z=m[e+2]*centre[0]+m[e+6]*centre[1]+m[e+10]*centre[2]+m[e+14]
      const scale=Math.sqrt(Math.max(m[e]*m[e]+m[e+1]*m[e+1]+m[e+2]*m[e+2],m[e+4]*m[e+4]+m[e+5]*m[e+5]+m[e+6]*m[e+6],m[e+8]*m[e+8]+m[e+9]*m[e+9]+m[e+10]*m[e+10]))
      const r=radius*scale,reach=r+pad
      for(let k=0;k<6;k++){const pl=planes[k],n=pl.normal;if(n.x*x+n.y*y+n.z*z+pl.constant<-reach){at[i]=leaving[i]=-1;continue copies}}
      const far=flat?1:Math.max(Math.hypot(x-eye.x,y-eye.y,z-eye.z)-r,1e-3),size=scale*spread/far
      projected=Math.max(projected,size)
      let level=0
      while(level+1<errors.length&&errors[level+1]*size<=pixels)level++
      const last=at[i]
      // Coarser than last time only once the error is under the held share.
      if(hold>0&&last>=0&&level>last){level=last;while(level+1<errors.length&&errors[level+1]*size<=held)level++}
      if(!dissolve||last<0){at[i]=level;leaving[i]=-1;place(level,i,1);continue}
      // One change at a time: a copy half-way keeps going to where it was headed.
      if(leaving[i]>=0&&now-began[i]>=fade)leaving[i]=-1
      if(leaving[i]<0&&level!==last){leaving[i]=last;at[i]=level;began[i]=now}
      if(leaving[i]<0){place(last,i,1);continue}
      const t=Math.min(Math.max((now-began[i])/fade,1e-3),1)
      place(at[i],i,t);place(leaving[i],i,-t)
    }
    for(let i=count;i<capacity;i++)at[i]=leaving[i]=-1
    projected/=height
    lists.forEach((list,l)=>drawn(list,fills[l]))
    return Array.from(fills)
  }
  const byName=new Map(baked.clips.map((c,i)=>[c.name,i]))
  function set(i,{matrix,clip,phase,rate}={}){
    if(!(i>=0&&i<capacity))throw RangeError('A crowd holds '+capacity+' copies')
    const list=lists[0],live=!culling
    if(matrix){
      matrices.set(matrix.elements??matrix,i*16)
      if(live){list.matrices.set(matrix.elements??matrix,i*16);list.matrixBuffer.needsUpdate=true}
    }
    if(clip!==undefined||phase!==undefined||rate!==undefined){
      if(clip!==undefined){
        const c=baked.clips[typeof clip==='number'?clip:byName.get(clip)]
        if(!c)throw Error('Unknown clip '+clip)
        anims[i*4]=c.start;anims[i*4+1]=c.frames
        // A rate is in cycles a second: one play of the clip unless told otherwise.
        if(rate===undefined&&anims[i*4+3]===0)anims[i*4+3]=1/c.duration
      }
      if(phase!==undefined)anims[i*4+2]=phase
      if(rate!==undefined)anims[i*4+3]=rate
      if(live){copyAnimation(list,i,i);list.animAttribute.needsUpdate=true}
    }
    if(i>=count){
      count=i+1
      if(live){list.count=count;for(const m of list.meshes){m.geometry.instanceCount=count;m.visible=true}}
    }
  }
  return {object,meshes,set,time,cull,errors,
    // A batch sits at the origin. Use the largest visible instance for
    // streaming decisions, converting its projection to each part's units.
    texturePixels(mesh,height){
      return projected*height*partScale(baked,baked.parts[meshes.indexOf(mesh)%baked.parts.length])
    },
    get count(){return count},
    // Copies drawn at each level in the last frame culled (all at level 0 without cull()).
    get drawn(){return lists.map(l=>l.count)},
    // The share of the screen each copy drawn at a level has (1 whole, t arriving, -t leaving).
    shares(level){const l=lists[level];return Array.from({length:l.count},(_,k)=>l.matrices[k*16+15])},
    update(dt){time.value+=dt},
    // Replication: the clock and each copy's sixteen and four numbers.
    state(){return {time:time.value,count,matrices:matrices.slice(0,count*16),anims:anims.slice(0,count*4)}},
    apply(s){
      if(s.count>capacity)throw RangeError('A crowd holds '+capacity+' copies')
      time.value=s.time;count=s.count
      matrices.set(s.matrices);anims.set(s.anims)
      // A culled crowd sorts the new placements at its next cull().
      if(!culling)whole()
    }}
}
