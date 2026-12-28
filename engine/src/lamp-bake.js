// Bake static light visibility once at map load. All six views share one
// depth attachment. Leave a guard band so each cube face can filter across
// its edges without borrowing texels from a different lamp.
import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"

const border=6
const near=.018

export function casters(root,distant=new Set(),emitting,options){
  const result=[]
  function visit(o){
    if(distant.has(o)||o.userData.noLampShadow)return
    if(movingObject(o)||options&&(!o.visible||o.isLOD)){
      options?.skip('moving or hidden')
      return
    }
    if(!options&&o.isInstancedMesh)return
    if(o.isMesh)addMesh(o)
    for(const child of o.children)visit(child)
  }
  function addMesh(o){
    const g=o.geometry,position=g.attributes.position
    if(!position||!o.castShadow&&(options||!g.attributes.tone))return
    if(options&&(g.isInstancedBufferGeometry||g.indirect)){options.skip('custom draw');return}
    if(!g.boundingBox)g.computeBoundingBox()
    const box=g.boundingBox.clone().applyMatrix4(o.matrixWorld)
    const size=g.index?.count??position.count
    const start=Math.max(g.drawRange.start,0)
    const end=Math.min(size,start+g.drawRange.count)
    const add=(m,first,count)=>{
      if(!m||emitting?.get(o)?.has(m)||m.userData.lanternPane||m.userData.engine?.glass||!m.visible)return
      let mask=null
      if(options){
        if(options.ignore.has(m.name))return
        if(m.transparent||m.alphaHash||m.transmission>0){options.skip('blend or transmission');return}
        if(m.positionNode||m.vertexNode||m.displacementMap){options.skip('deformation');return}
        if(m.opacityNode||m.alphaTestNode||m.maskNode||m.castShadowNode){options.skip('custom shadow');return}
        if(m.alphaTest>0){
          if(m.opacity<m.alphaTest)return
          if(m.alphaMap||m.map&&(!g.attributes.uv||m.map.channel!==0)){options.skip('unsupported UV or alpha map');return}
          if(m.map)mask=m
        }
      }else if(m.transparent)return
      const a=Math.max(first,start),b=Math.min(first+count,end)
      if(b-a<3)return
      if(!o.isInstancedMesh)result.push({g,box,matrix:o.matrixWorld,start:a,count:b-a,mask,unpacked:!!options})
      else for(let i=0;i<o.count;i++){
        const matrix=new T.Matrix4()
        o.getMatrixAt(i,matrix)
        matrix.premultiply(o.matrixWorld)
        result.push({g,box:g.boundingBox.clone().applyMatrix4(matrix),matrix,start:a,count:b-a,mask,unpacked:!!options})
      }
    }
    if(Array.isArray(o.material)){
      for(const group of g.groups)add(o.material[group.materialIndex],group.start,group.count)
    }else add(o.material,0,size)
  }
  visit(root)
  return result
}

// Keep meshes that overlap the lamp's sphere, then cull boxes against
// the four side planes of each enlarged, axis-aligned face.
export function faceMask(box,point,range,scale){
  const {min,max}=box
  if(box.distanceToPoint(point)>range)return 0
  const {x,y,z}=point
  const a=Math.max(min.x-x,x-max.x,0),b=Math.max(min.y-y,y-max.y,0),c=Math.max(min.z-z,z-max.z,0)
  const u=Math.max(near,Math.max(b,c)*scale)
  const v=Math.max(near,Math.max(a,c)*scale)
  const w=Math.max(near,Math.max(a,b)*scale)
  return +(max.x-x>=u) | (x-min.x>=u)<<1 | (max.y-y>=v)<<2 | (y-min.y>=v)<<3 |
    (max.z-z>=w)<<4 | (z-min.z>=w)<<5
}

function bakeSource(n,columns){
  const size=n+2*border
  return `
struct Lamp { centre:vec3f, halfHeight:f32 }
@group(0) @binding(0) var<storage,read> lamps: array<Lamp>;
@group(0) @binding(1) var<storage,read> models: array<mat4x4f>;

fn projectLamp(vertex:vec4f,id:u32)->vec4f {
  let sheet=id&2047u;
  let face=sheet%6u;
  let p=(models[id>>11u]*vec4f(vertex.xyz,1.)).xyz-lamps[sheet/6u].centre;
  let q=select(select(p.xyz,p.xzy,face<4u),p.zyx,face<2u);
  let w=select(q.z,-q.z,(face&1u)==1u);
  // Packed ward panels emit the light. The opaque bars can cast.
  if(vertex.w>0.5){return vec4f(0.,0.,-1.,1.);}
  return vec4f(q.xy*vec2f(1.,-1.)*${(n-2)/size},w-${near},w);
}

@vertex fn raster(@location(0) vertex:vec4f,@builtin(instance_index) id:u32)->@builtin(position) vec4f {
  return projectLamp(vertex,id);
}
struct Cutout {
  @builtin(position) position:vec4f,
  @location(0) mask:vec3f,
}
@group(0) @binding(4) var paint:texture_2d<f32>;
@group(0) @binding(5) var filterPaint:sampler;
@vertex fn masked(@location(0) vertex:vec4f,@location(1) mask:vec3f,@builtin(instance_index) id:u32)->Cutout {
  return Cutout(projectLamp(vertex,id),mask);
}
@fragment fn clipMask(vertex:Cutout){
  if(textureSample(paint,filterPaint,vertex.mask.xy).a<vertex.mask.z){discard;}
}

@group(0) @binding(2) var atlas:texture_depth_2d;
@group(0) @binding(3) var<storage,read_write> visibility:array<u32>;
fn radial(origin:vec2i,q:vec2i)->f32 {
  let d=textureLoad(atlas,origin+q,0);
  let slope=(vec2f(q)+vec2f(.5)-vec2f(${size/2}.))/${(n-2)/2}.;
  return ${near}*sqrt(1.+dot(slope,slope))/max(.0001,1.-d);
}
@compute @workgroup_size(8,8)
fn filterLamps(@builtin(global_invocation_id) id:vec3u){
  let face=id.z;
  let origin=vec2i(vec2u(face%${columns}u,face/${columns}u))*${size};
  let point=vec2i(id.xy)+vec2i(${border});
  let reach=lamps[face/6u].halfHeight*1.64;
  // A bare emitter needs only the central distance. The pane path below
  // accounts for occluding bars very close to the light source.
  if(reach==0.){
    let depth=radial(origin,point);
    let far=u32(round(clamp(depth*4095.,0.,65535.)));
    visibility[(face*${n}u+id.y)*${n}u+id.x]=far<<16u;
    return;
  }
  // Keep the local metalwork as an angular opacity with its own depth.
  // Blur ONLY that part. A window bar should not spread a metre on a wall.
  var blocked=0.;
  var depth=0.;
  var weight=0.;
  for(var y=-5;y<=5;y++){
    for(var x=-5;x<=5;x++){
      let r=vec2i(x,y);
      let d=radial(origin,point+r);
      let fall=max(0.,1.-f32(x*x+y*y)*.03125);
      let a=fall*fall;
      weight+=a;
      if(d<reach){blocked+=a;depth+=d*a;}
    }
  }
  let centre=radial(origin,point);
  let base=select(centre,16.,centre<reach);
  let local=clamp(depth/max(.0001,blocked),0.,1.);
  let veil=u32(round(blocked/weight*255.))|(u32(round(local*255.))<<8u);
  let far=u32(round(clamp(base*4095.,0.,65535.)));
  visibility[(face*${n}u+id.y)*${n}u+id.x]=veil|(far<<16u);
}`
}

function opacityUV(material,uv,allocate){
  const map=material.map
  if(map.matrixAutoUpdate)map.updateMatrix()
  const v=allocate(uv.count*12,GPUBufferUsage.VERTEX)
  const dst=new Float32Array(v.getMappedRange()),p=new T.Vector2()
  for(let k=0;k<uv.count;k++){
    p.fromBufferAttribute(uv,k).applyMatrix3(map.matrix)
    dst[3*k]=p.x
    dst[3*k+1]=p.y
    dst[3*k+2]=material.alphaTest/material.opacity
  }
  v.unmap()
  return v
}
function textureAddress(mode){
  return mode===T.RepeatWrapping?'repeat':mode===T.MirroredRepeatWrapping?'mirror-repeat':'clamp-to-edge'
}

export function bakeLamps(device,target,n,sources,geometry,renderer){
  const owned=[]
  const size=n+border*2,faces=sources.length*6
  const columns=Math.max(1,Math.min(32,faces,Math.floor(device.limits.maxTextureDimension2D/size)))
  if(faces>2048||geometry.length>2**21||!Number.isInteger(n)||n<8||n%8||faces*n*n>2**24||
    size*columns>device.limits.maxTextureDimension2D||Math.ceil(faces/columns)*size>device.limits.maxTextureDimension2D)
    throw RangeError('Lamp atlas exceeds address or texture limits')
  const allocate=(bytes,usage)=>{
    const buf=device.createBuffer({size:Math.ceil(bytes/4)*4,usage,mappedAtCreation:true})
    owned.push(buf)
    return buf
  }
  const data=(length,fill)=>{
    const b=allocate(length*4,GPUBufferUsage.STORAGE)
    fill(new Float32Array(b.getMappedRange()))
    b.unmap()
    return {buffer:b}
  }
  const resource=new Map()
  let triangles=0,calls=0
  try{
    const depth=device.createTexture({size:[size*columns,Math.ceil(faces/columns)*size],format:'depth32float',
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING})
    owned.push(depth)
    const view=depth.createView()
    const module=device.createShaderModule({label:'Lantern opacity',code:bakeSource(n,columns)})
    const position={arrayStride:16,attributes:[{shaderLocation:0,offset:0,format:'float32x4'}]}
    const texcoord={arrayStride:12,attributes:[{shaderLocation:1,offset:0,format:'float32x3'}]}
    const pipeline=mask=>device.createRenderPipeline({label:'Lantern occluders',layout:'auto',
      vertex:{module,entryPoint:mask?'masked':'raster',buffers:mask?[position,texcoord]:[position]},
      fragment:mask?{module,entryPoint:'clipMask',targets:[]}:undefined,
      primitive:{topology:'triangle-list',cullMode:'none'},
      depthStencil:{format:'depth32float',depthCompare:'less',depthWriteEnabled:true}})
    const draw=pipeline(false),cutout=geometry.some(o=>o.mask)?pipeline(true):null
    const pack=device.createComputePipeline({label:'Lantern angular penumbra',layout:'auto',compute:{module,entryPoint:'filterLamps'}})
    const lamps=data(sources.length*4,arr=>sources.forEach((l,i)=>arr.set(l.pane,i*4)))
    const models=data(Math.max(geometry.length,1)*16,arr=>geometry.forEach(({matrix},i)=>matrix.toArray(arr,16*i)))
    const binding=(pipe,entries)=>device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries})
    const encode=device.createCommandEncoder()
    const pass=encode.beginRenderPass({colorAttachments:[],depthStencilAttachment:{
      view,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}})
    const common=[{binding:0,resource:lamps},{binding:1,resource:models}]
    const opaque=binding(draw,common),masked=new Map()
    function bindMask(map){
      if(!masked.has(map)){
        renderer.initTexture(map)
        const tex=renderer.backend.get(map).texture
        const sampler=device.createSampler({addressModeU:textureAddress(map.wrapS),addressModeV:textureAddress(map.wrapT),
          minFilter:'linear',magFilter:'linear',mipmapFilter:'linear'})
        masked.set(map,binding(cutout,[...common,{binding:4,resource:tex.createView()},{binding:5,resource:sampler}]))
      }
      return masked.get(map)
    }
    let previous
    const p=new T.Vector3()
    for(let j=0;j<geometry.length;j++){
      const {g,box,count,start}=geometry[j]
      let bound=false
      for(let i=0;i<sources.length;i++){
        const light=sources[i]
        p.fromArray(light.pane)
        const mask=faceMask(box,p,Math.min(light.limit??12,light.radius),(n-2)/size)
        if(!mask)continue
        if(!bound){
          if(!resource.has(g)){
            const {position,tone}=g.attributes
            const v=allocate(position.count*16,GPUBufferUsage.VERTEX)
            const dst=new Float32Array(v.getMappedRange())
            for(let k=0;k<position.count;k++){
              const offset=k*4
              dst[offset]=position.getX(k)
              dst[offset+1]=position.getY(k)
              dst[offset+2]=position.getZ(k)
              dst[offset+3]=+(!geometry[j].unpacked&&tone?.array[offset+3]===31)
            }
            v.unmap()
            let index,format
            if(g.index){
              const raw=g.index.array,is32=raw instanceof Uint32Array,Type=is32?Uint32Array:Uint16Array
              index=allocate(raw.length*Type.BYTES_PER_ELEMENT,GPUBufferUsage.INDEX)
              new Type(index.getMappedRange()).set(raw)
              index.unmap()
              format=is32?'uint32':'uint16'
            }
            resource.set(g,{v,index,format,uv:new Map()})
          }
          const {v,index,format,uv}=resource.get(g)
          const material=geometry[j].mask
          const group=material?bindMask(material.map):opaque
          if(group!==previous){
            pass.setPipeline(material?cutout:draw)
            pass.setBindGroup(0,group)
            previous=group
          }
          if(material){
            if(!uv.has(material))uv.set(material,opacityUV(material,g.attributes.uv,allocate))
            pass.setVertexBuffer(1,uv.get(material))
          }
          pass.setVertexBuffer(0,v)
          if(index)pass.setIndexBuffer(index,format)
          bound=true
        }
        for(let f=0;f<6;f++)if(mask&(1<<f)){
          const sheet=6*i+f,instance=j*2048+sheet
          pass.setViewport(sheet%columns*size,Math.floor(sheet/columns)*size,size,size,0,1)
          if(g.index)pass.drawIndexed(count,1,start,0,instance)
          else pass.draw(count,1,start,instance)
          triangles+=count/3
          calls++
        }
      }
    }
    pass.end()
    const filter=encode.beginComputePass()
    filter.setPipeline(pack)
    filter.setBindGroup(0,binding(pack,[{binding:0,resource:lamps},{binding:2,resource:view},{binding:3,resource:{buffer:target}}]))
    filter.dispatchWorkgroups(n/8,n/8,faces)
    filter.end()
    device.queue.submit([encode.finish()])
    return {calls,triangles,masks:masked.size}
  }finally{for(const item of owned)item.destroy()}
}
