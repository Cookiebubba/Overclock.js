// Static geometry of a binary glTF for the scene core: unique meshes with
// welded-attribute vertices and a material per triangle, and the flattened
// node placements. No images, skins, morphs, cameras or external buffers.
const sizes={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4},widths={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}
const types={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}

export function readGlb(buffer){
  const view=new DataView(buffer),word=i=>view.getUint32(i,true)
  if(buffer.byteLength<28||word(0)!==0x46546c67||word(4)!==2||word(8)>buffer.byteLength||word(16)!==0x4e4f534a)throw Error('Invalid GLB')
  const start=20+word(12)
  const g=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,word(12))))
  const bin=start+8<=buffer.byteLength&&word(start+4)===0x004e4942?[start+8,word(start)]:null
  function read(id,want){
    const a=g.accessors[id],b=g.bufferViews[a.bufferView],w=widths[a.type],size=sizes[a.componentType]
    if(!bin||!b||b.buffer!==0||g.buffers[0].uri||a.sparse||!w||!size)throw Error('Unsupported accessor')
    const stride=b.byteStride||w*size,from=bin[0]+(b.byteOffset??0)+(a.byteOffset??0)
    if((a.byteOffset??0)+stride*(a.count-1)+w*size>b.byteLength||(b.byteOffset??0)+b.byteLength>bin[1])throw Error('Accessor out of range')
    const out=new want(a.count*w),get={5120:'getInt8',5121:'getUint8',5122:'getInt16',5123:'getUint16',5125:'getUint32',5126:'getFloat32'}[a.componentType]
    if(stride===w*size&&from%size===0&&types[a.componentType]===want)return new want(buffer,from,a.count*w)
    const scale=a.normalized?({5120:1/127,5121:1/255,5122:1/32767,5123:1/65535})[a.componentType]??1:1
    for(let i=0;i<a.count;i++)for(let k=0;k<w;k++)out[i*w+k]=view[get](from+i*stride+k*size,true)*scale
    return out
  }
  const meshes=(g.meshes??[]).map(mesh=>{
    const parts=[]
    for(const p of mesh.primitives){
      if((p.mode??4)!==4||p.attributes.POSITION===undefined)continue
      const positions=read(p.attributes.POSITION,Float32Array),n=positions.length/3
      const indices=p.indices===undefined?Uint32Array.from({length:n},(_,i)=>i):read(p.indices,Uint32Array)
      parts.push({positions,indices:indices.subarray(0,indices.length-indices.length%3),material:p.material??-1,
        normals:p.attributes.NORMAL===undefined?null:read(p.attributes.NORMAL,Float32Array),
        uvs:p.attributes.TEXCOORD_0===undefined?null:read(p.attributes.TEXCOORD_0,Float32Array)})
    }
    const nv=parts.reduce((s,p)=>s+p.positions.length/3,0),nt=parts.reduce((s,p)=>s+p.indices.length/3,0)
    const out={name:mesh.name??'',positions:new Float32Array(nv*3),indices:new Uint32Array(nt*3),materials:new Uint32Array(nt),
      normals:parts.length&&parts.every(p=>p.normals)?new Float32Array(nv*3):null,uvs:parts.length&&parts.every(p=>p.uvs)?new Float32Array(nv*2):null}
    let v=0,t=0
    for(const p of parts){
      out.positions.set(p.positions,v*3)
      out.normals?.set(p.normals,v*3)
      out.uvs?.set(p.uvs,v*2)
      for(let i=0;i<p.indices.length;i++)out.indices[t*3+i]=p.indices[i]+v
      out.materials.fill(p.material+1,t,t+p.indices.length/3)
      v+=p.positions.length/3;t+=p.indices.length/3
    }
    return out
  })
  // Slot 0 is the glTF default material.
  const materials=[{name:'',color:[1,1,1,1],emissive:[0,0,0],roughness:1,metallic:1},...(g.materials??[]).map(m=>({name:m.name??'',
    color:m.pbrMetallicRoughness?.baseColorFactor??[1,1,1,1],emissive:(m.emissiveFactor??[0,0,0]).map(e=>e*(m.extensions?.KHR_materials_emissive_strength?.emissiveStrength??1)),
    roughness:m.pbrMetallicRoughness?.roughnessFactor??1,metallic:m.pbrMetallicRoughness?.metallicFactor??1,
    blend:m.alphaMode==='BLEND',doubleSided:!!m.doubleSided}))]
  const instances=[]
  function walk(id,parent,depth){
    if(depth>64)throw Error('Node cycle')
    const n=g.nodes[id],m=multiply(parent,n.matrix??compose(n.translation,n.rotation,n.scale))
    if(n.mesh!==undefined&&n.skin===undefined&&meshes[n.mesh]?.indices.length)instances.push({mesh:n.mesh,name:n.name??'',matrix:m})
    for(const c of n.children??[])walk(c,m,depth+1)
  }
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  for(const id of g.scenes?.[g.scene??0]?.nodes??[])walk(id,identity,0)
  return {meshes,materials,instances}
}

function compose(t=[0,0,0],[x,y,z,w]=[0,0,0,1],s=[1,1,1]){
  const l=Math.hypot(x,y,z,w)||1
  x/=l;y/=l;z/=l;w/=l
  return [(1-2*(y*y+z*z))*s[0],2*(x*y+z*w)*s[0],2*(x*z-y*w)*s[0],0,
    2*(x*y-z*w)*s[1],(1-2*(x*x+z*z))*s[1],2*(y*z+x*w)*s[1],0,
    2*(x*z+y*w)*s[2],2*(y*z-x*w)*s[2],(1-2*(x*x+y*y))*s[2],0,t[0],t[1],t[2],1]
}
function multiply(a,b){
  const o=new Array(16)
  for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3]
  return o
}
