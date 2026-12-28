// GPU side of the distance fields: an atlas of the mesh fields the cook
// wrote (tools/engine/scene-core/field.rs) and the global field built
// from them, a clipmap of `levels` cubes of `size` samples around a
// centre, each twice as coarse as the one before. Raw WebGPU, lab only.
import {tiledSplats} from './field-tiles.js'
import {placedFields,splatBlock} from './field-splats.js'
import {levelOrigin,levelDue,partOf,foresight} from './field-levels.js'
import {readField} from './dag.js'
import {relaxShader,analyticShader,fieldText} from './field-wgsl.js'
export {levelOrigin,levelDue}

// Boxes into a width x height x depth atlas: rows along x, shelves along
// y, slabs along z, deepest first, one texel between neighbours. With a
// limit on a side (the device's maxTextureDimension3D), an atlas deeper
// than that is packed again on a slab twice as wide or high, so thousands
// of meshes fit at the resolution they were cooked at (gpu-46; before
// that the atlas only grew in depth and a large scene did not fit).
export function packAtlas(boxes,width=256,height=256,limit=Infinity){
  for(const [w,h] of boxes){while(w>width)width*=2;while(h>height)height*=2}
  for(;;){
    const packed=packSlabs(boxes,width,height)
    if(packed.size[2]<=limit||(width>=limit&&height>=limit))return packed
    if(width<=height&&width<limit)width*=2;else if(height<limit)height*=2;else width*=2
  }
}
function packSlabs(boxes,width,height){
  const order=boxes.map((_,i)=>i).sort((a,b)=>boxes[b][2]-boxes[a][2]||boxes[b][1]-boxes[a][1]||a-b)
  const at=new Array(boxes.length)
  let x=0,y=0,z=0,row=0,slab=0
  for(const i of order){
    const [w,h,d]=boxes[i]
    if(x+w>width){x=0;y+=row+1;row=0}
    if(y+h>height){x=0;y=0;z+=slab+1;row=0;slab=0}
    at[i]=[x,y,z]
    x+=w+1;row=Math.max(row,h);slab=Math.max(slab,d)
  }
  return {at,size:[width,height,z+slab]}
}

// The samples a mesh's distance field will have when cooked with
// {voxel, maxDim}: the rule of tools/engine/scene-core/field.rs (the voxel
// grows until the longest side fits maxDim samples, two of padding a side).
const FIELD_PAD=2
export function fieldDims({positions,indices},voxel,maxDim){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  const add=i=>{for(let a=0;a<3;a++){const v=Math.fround(positions[i*3+a]);if(v<lo[a])lo[a]=v;if(v>hi[a])hi[a]=v}}
  if(indices)for(let i=0;i<indices.length;i++)add(indices[i]);else for(let i=0;i<positions.length/3;i++)add(i)
  const extent=Math.max(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2],1e-6),room=Math.max(maxDim,2*FIELD_PAD+2)-2*FIELD_PAD
  const v=Math.max(voxel>0&&Number.isFinite(voxel)?voxel:0,extent/room)
  return lo.map((l,a)=>Math.max(1,Math.ceil((hi[a]-l)/v))+2*FIELD_PAD)
}
// The largest field size a mesh (maxDim, at most `most`) at which the
// fields of these meshes fit one atlas of `bytes` and of `limit` texels a
// side. A scene of thousands of meshes is cooked once at the size that
// fits, instead of cooked, found too large and cooked again.
// Small meshes keep the wanted voxel at any size: only the meshes longer
// than maxDim voxels get coarser.
export const FIELD_SIZES=[96,80,64,56,48,40,32,24,16,12,8]
export function fieldBudget(meshes,{voxel,most=96,bytes=256*2**20,limit=2048}={}){
  let last=null
  for(const maxDim of FIELD_SIZES.filter(s=>s<=most)){
    const size=packAtlas(meshes.map(m=>fieldDims(m,voxel,maxDim)),256,256,limit).size
    last={maxDim,atlas:size,bytes:size[0]*size[1]*size[2]*2,fits:false}
    if(Math.max(...size)<=limit&&last.bytes<=bytes)return {...last,fits:true}
  }
  return last
}

// How much a placement stretches its shape. Math.hypot also guards against
// overflow, which takes several times as long.
const longest=(x,y,z)=>Math.sqrt(x*x+y*y+z*z)
const stretch=m=>Math.max(longest(m[0],m[1],m[2]),longest(m[4],m[5],m[6]),longest(m[8],m[9],m[10]))
// The splat jobs of a level, computed afresh for every instance: the
// reference that the typed rows (field-splats.js) are tested against.
export function splatJobsEach(fields,instances,[ox,oy,oz,w],size){
  const list=[]
  instances.forEach(({mesh,matrix:m})=>{
    const f=fields[mesh],scale=stretch(m)
    const lo=[1e30,1e30,1e30],hi=[-1e30,-1e30,-1e30]
    for(let k=0;k<8;k++){
      const p=[0,1,2].map(a=>f.origin[a]+(k>>a&1)*f.dims[a]*f.voxel)
      for(let a=0;a<3;a++){
        const q=m[a]*p[0]+m[4+a]*p[1]+m[8+a]*p[2]+m[12+a]
        lo[a]=Math.min(lo[a],q);hi[a]=Math.max(hi[a],q)
      }
    }
    const grow=f.range*f.voxel*scale+w,o=[ox,oy,oz]
    const first=lo.map((v,a)=>Math.max(0,Math.floor((v-grow-o[a])/w)))
    const last=hi.map((v,a)=>Math.min(size-1,Math.floor((v+grow-o[a])/w)))
    if(first.some((v,a)=>v>last[a]))return
    list.push({mesh,inverse:invert3x4(m),scale,first,count:last.map((v,a)=>v-first[a]+1)})
  })
  return list
}
function invert3x4(m){
  // Inverse of a column-major affine 4x4, as three rows of four.
  const a=m[0],b=m[4],c=m[8],d=m[1],e=m[5],f=m[9],g=m[2],h=m[6],i=m[10]
  const A=e*i-f*h,B=f*g-d*i,C=d*h-e*g,det=a*A+b*B+c*C
  const r=[[A/det,(c*h-b*i)/det,(b*f-c*e)/det],[B/det,(a*i-c*g)/det,(c*d-a*f)/det],[C/det,(b*g-a*h)/det,(a*e-b*d)/det]]
  return r.map(q=>[...q,-(q[0]*m[12]+q[1]*m[13]+q[2]*m[14])])
}

// Kit boxes as the analytic pass reads them. `rows` are those of
// src/lighting/box-field.js: centre, three unit axes each with a half
// extent, albedo; a negative first extent marks the cylinder about the
// second axis. slots[i] is the material slot of row i. Also world bounds,
// for binning.
export const ROW=18
export function boxRecords(rows,slots){
  const count=rows.length/ROW,records=new Float32Array(Math.max(1,count)*20),bounds=new Float32Array(count*6)
  for(let i=0;i<count;i++){
    const r=i*ROW,c=[rows[r],rows[r+1],rows[r+2]],round=rows[r+6]<0
    const half=[Math.abs(rows[r+6]),rows[r+10],rows[r+14]]
    for(let k=0;k<3;k++){
      const a=[rows[r+3+k*4],rows[r+4+k*4],rows[r+5+k*4]]
      records.set([...a,-(a[0]*c[0]+a[1]*c[1]+a[2]*c[2])],i*20+k*4)
    }
    records.set([...half,round?1:0,slots?.[i]??0,0,0,0],i*20+12)
    for(let a=0;a<3;a++){
      const e=Math.abs(rows[r+3+a])*half[0]+Math.abs(rows[r+7+a])*half[1]+Math.abs(rows[r+11+a])*half[2]
      bounds[i*6+a]=c[a]-e;bounds[i*6+3+a]=c[a]+e
    }
  }
  return {records,bounds,count}
}
// Boxes into the cells (span voxels a side) of a level at `origin`, each
// grown by `grow` voxels: the band the analytic pass writes around a box
// (relaxation carries the distance on from there) plus its fattening.
export function binBoxes({bounds,count},[ox,oy,oz,w],size,span,grow=3){
  const grid=Math.ceil(size/span),cell=span*w,o=[ox,oy,oz],counts=new Uint32Array(grid**3),hits=[],g=grow*w
  const lo=[0,0,0],hi=[0,0,0]
  for(let i=0;i<count;i++){
    let out=false
    for(let a=0;a<3;a++){
      lo[a]=Math.max(0,Math.floor((bounds[i*6+a]-g-o[a])/cell))
      hi[a]=Math.min(grid-1,Math.floor((bounds[i*6+3+a]+g-o[a])/cell))
      if(lo[a]>hi[a])out=true
    }
    if(out)continue
    for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
      const c=(z*grid+y)*grid+x
      counts[c]++;hits.push(c,i)
    }
  }
  const cells=new Uint32Array(grid**3*2),list=new Uint32Array(Math.max(1,hits.length/2))
  let at=0
  for(let c=0;c<counts.length;c++){cells[c*2]=at;at+=counts[c]}
  for(let k=0;k<hits.length;k+=2){const c=hits[k];list[cells[c*2]+cells[c*2+1]++]=hits[k+1]}
  return {cells,list,grid,used:hits.length/2}
}
// The same lists for any placement of a level, made once: boxes into a
// world-aligned grid of cells `cell` metres wide (span voxels of the
// level; a level's origin is always a whole number of them), each box
// grown by `grow` metres. `binGrid` then only gathers the lists of the
// cells a level (or the parts of it being built) covers.
const cellKey=(x,y,z)=>(x+32768)+(y+32768)*65536+(z+32768)*4294967296
export function gridBoxes({bounds,count},cell,grow){
  const lists=new Map()
  for(let i=0;i<count;i++){
    const lo=[0,1,2].map(a=>Math.floor((bounds[i*6+a]-grow)/cell)),hi=[0,1,2].map(a=>Math.floor((bounds[i*6+3+a]+grow)/cell))
    for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
      const key=cellKey(x,y,z),list=lists.get(key)
      if(list)list.push(i)
      else lists.set(key,[i])
    }
  }
  return {lists,cell}
}
// parts: [{base, count}] in voxels, the regions whose cells are wanted;
// none means the whole level.
export function binGrid({lists,cell},[ox,oy,oz,w],size,span,parts){
  const grid=Math.ceil(size/span),first=[ox,oy,oz].map(v=>Math.round(v/cell)),cells=new Uint32Array(grid**3*2),found=[]
  let used=0
  for(let z=0;z<grid;z++)for(let y=0;y<grid;y++)for(let x=0;x<grid;x++){
    const c=((z*grid+y)*grid+x)*2
    cells[c]=used
    if(parts&&!parts.some(({base,count})=>[x,y,z].every((v,a)=>(v+1)*span>base[a]&&v*span<base[a]+count[a])))continue
    const list=lists.get(cellKey(first[0]+x,first[1]+y,first[2]+z))
    if(!list)continue
    cells[c+1]=list.length
    used+=list.length
    found.push(list)
  }
  const list=new Uint32Array(Math.max(1,used))
  let at=0
  for(const l of found){list.set(l,at);at+=l.length}
  return {cells,list,grid,used}
}

// Lowest and highest ground per tile of 2^m heights, each tile also
// covering the tiles around it, as [lo, hi] pairs for m = 0 .. levels-1:
// what the analytic pass reads to skip voxels far from the ground.
export function heightRanges(heights,nx,nz,levels=5){
  const out=[]
  // The lowest and highest ground of each tile by itself. A tile is made of
  // four of the level before, the last one of a row of what is left over.
  let low=heights,high=heights,w=nx,h=nz
  for(let m=0;m<levels;m++){
    if(m){
      const tx=Math.max(1,nx>>m),tz=Math.max(1,nz>>m),lo=new Float32Array(tx*tz).fill(Infinity),hi=new Float32Array(tx*tz).fill(-Infinity)
      for(let j=0,at=0;j<h;j++){
        const row=Math.min(tz-1,j>>1)*tx
        for(let i=0;i<w;i++,at++){
          const k=row+Math.min(tx-1,i>>1),a=low[at],b=high[at]
          if(a<lo[k])lo[k]=a
          if(b>hi[k])hi[k]=b
        }
      }
      low=lo;high=hi;w=tx;h=tz
    }
    out.push({data:withNeighbours(low,high,w,h),width:w,height:h})
  }
  return out
}
// Each tile with the eight around it: three beside each other first, and of
// those the three behind each other.
function withNeighbours(low,high,w,h){
  const lo=new Float32Array(w*h),hi=new Float32Array(w*h),wide=new Float32Array(w*h*2)
  for(let j=0;j<h;j++){
    const last=(j+1)*w-1
    let a=low[j*w],b=a,A=high[j*w],B=A
    for(let i=j*w;i<=last;i++){
      const c=i<last?low[i+1]:b,C=i<last?high[i+1]:B
      lo[i]=a<b?(a<c?a:c):(b<c?b:c)
      hi[i]=A>B?(A>C?A:C):(B>C?B:C)
      a=b;b=c;A=B;B=C
    }
  }
  for(let j=0,k=0;j<h;j++){
    const up=j?-w:0,down=j<h-1?w:0
    for(let i=j*w,end=i+w;i<end;i++){
      const a=lo[i+up],b=lo[i],c=lo[i+down],A=hi[i+up],B=hi[i],C=hi[i+down]
      wide[k++]=a<b?(a<c?a:c):(b<c?b:c)
      wide[k++]=A>B?(A>C?A:C):(B>C?B:C)
    }
  }
  return wide
}
// Which cells of a grid ({origin, cell, size}) have their centre inside a
// box grown by `slack` metres: 1 per such cell, x fastest. Each box visits
// only the cells of its own bounds, so a town of boxes takes milliseconds
// (the walls of a media volume, src/media.js). Deterministic.
export function boxMask({origin,cell,size},boxes,slack=0,mask=new Uint8Array(size[0]*size[1]*size[2])){
  const r=boxes?.records,[nx,ny,nz]=size
  for(let i=0;i<(boxes?.count??0);i++){
    const b=i*20,round=r[b+15]>.5
    const half=round?[r[b+12]+slack,r[b+13]+slack,r[b+12]+slack]:[r[b+12]+slack,r[b+13]+slack,r[b+14]+slack]
    // The records hold world -> local, a rotation and a shift.
    const lo=[],hi=[]
    for(let a=0;a<3;a++){
      let c=0,e=0
      for(let k=0;k<3;k++){c-=r[b+k*4+a]*r[b+k*4+3];e+=Math.abs(r[b+k*4+a])*half[k]}
      lo[a]=Math.max(0,Math.floor((c-e-origin[a])/cell-.5));hi[a]=Math.min(size[a]-1,Math.ceil((c+e-origin[a])/cell-.5))
    }
    for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
      const px=origin[0]+(x+.5)*cell,py=origin[1]+(y+.5)*cell,pz=origin[2]+(z+.5)*cell
      const l0=r[b]*px+r[b+1]*py+r[b+2]*pz+r[b+3],l1=r[b+4]*px+r[b+5]*py+r[b+6]*pz+r[b+7],l2=r[b+8]*px+r[b+9]*py+r[b+10]*pz+r[b+11]
      if(round?Math.hypot(l0,l2)<half[0]&&Math.abs(l1)<half[1]:Math.abs(l0)<half[0]&&Math.abs(l1)<half[1]&&Math.abs(l2)<half[2])mask[x+nx*(y+ny*z)]=1
    }
  }
  return mask
}
// The analytic pass in plain numbers: distance in metres from p to the
// nearest of the boxes and the terrain ({heights, nx, nz, origin: [x, z],
// cell}) at a level whose voxel is w. The twin of `analytic` in
// field-wgsl.js, for tests and checks.
export function analyticDistance(p,boxes,terrain,w){
  let best=Infinity
  if(terrain){
    const {heights,nx,nz,origin,cell}=terrain,band=2.5*w
    const h=(i,j)=>heights[Math.min(nz-1,Math.max(0,j))*nx+Math.min(nx-1,Math.max(0,i))]
    const at=(gx,gz)=>{
      const cx=Math.floor(gx),cz=Math.floor(gz),fx=gx-cx,fz=gz-cz
      const h00=h(cx,cz),h10=h(cx+1,cz),h01=h(cx,cz+1),h11=h(cx+1,cz+1)
      return [(h00+(h10-h00)*fx)*(1-fz)+(h01+(h11-h01)*fx)*fz,((h10-h00)*(1-fz)+(h11-h01)*fz)/cell,((h01-h00)*(1-fx)+(h11-h10)*fx)/cell]
    }
    const gx=(p[0]-origin[0])/cell,gz=(p[2]-origin[1])/cell,[height,dx,dz]=at(gx,gz)
    if(p[1]<height)best=(p[1]-height)/Math.sqrt(1+dx*dx+dz*dz)
    else{
      let d2=band*band
      for(let j=-5;j<=5;j++)for(let i=-5;i<=5;i++){
        const rise=Math.max(p[1]-at(gx+i*w/2/cell,gz+j*w/2/cell)[0],0)
        d2=Math.min(d2,(i*i+j*j)*w*w/4+rise*rise)
      }
      if(d2<band*band)best=Math.sqrt(d2)
    }
  }
  const fat=w/2,r=boxes?.records
  for(let i=0;i<(boxes?.count??0);i++){
    const b=i*20,l=[0,1,2].map(k=>r[b+k*4]*p[0]+r[b+k*4+1]*p[1]+r[b+k*4+2]*p[2]+r[b+k*4+3])
    const half=[0,1,2].map(k=>Math.max(r[b+12+k],fat))
    const q=r[b+15]>.5?[Math.hypot(l[0],l[2])-half[0],Math.abs(l[1])-half[1]]:l.map((v,k)=>Math.abs(v)-half[k])
    const d=Math.hypot(...q.map(v=>Math.max(v,0)))+Math.min(Math.max(...q),0)
    if(d<best)best=d
  }
  return best
}

// The open blocks of a level in plain numbers, a word a row of blocks, from its
// voxels as `readLevel` gives them: those that look at nothing nearer than the
// greatest distance. The twin of `mark_open` in field-wgsl.js, for tests and checks.
export function openRows(voxels,size){
  const blocks=size/4,rows=new Uint32Array(blocks**2)
  // The least of the six in a row that a block looks at, along one axis after the other.
  let least=Uint8Array.from({length:size**3},(_,i)=>voxels[i*4]),shape=[size,size,size]
  for(const a of [0,1,2]){
    const from=least,step=[1,shape[0],shape[0]*shape[1]][a],to=shape.map((n,k)=>k===a?blocks:n)
    least=Uint8Array.from({length:to[0]*to[1]*to[2]},(_,i)=>{
      const at=[i%to[0],Math.floor(i/to[0])%to[1],Math.floor(i/to[0]/to[1])],b=at[a]*4
      at[a]=0
      const line=(at[2]*shape[1]+at[1])*shape[0]+at[0]
      let low=255
      for(let k=Math.max(0,b-1);k<Math.min(size,b+5);k++)low=Math.min(low,from[line+k*step])
      return low
    })
    shape=to
  }
  least.forEach((v,i)=>{if(v===255)rows[Math.floor(i/blocks)]|=1<<i%blocks})
  return rows
}

// Whether an atlas of this size can be made on a device of these limits.
// The fields are written into it one at a time, and before the first write
// the browser clears the whole texture through one buffer of its full
// size: above the device's largest buffer the device is lost (Chrome on
// Direct3D 12, measured at 1,122 MiB against a 1,024 MiB limit and at
// 280 MiB against 256 MiB). So the bytes count, not only the side.
export function atlasFits(size,limits){
  return Math.max(...size)<=limits.maxTextureDimension3D&&size[0]*size[1]*size[2]*2<=(limits.maxBufferSize??Infinity)
}

// How the field lies on this card and how rays go through it (field-wgsl.js).
// bytes: a byte a voxel in two stacks of up to four levels, where the card can
// write such a texture; else four bytes a voxel in one.
// open: by the bits of the open blocks, a word a row of at most 32 blocks.
// asked: 'wide' is four bytes and a read at every step, as it was; 'bytes' has
// the first of the two and not the second. A ray ends at the same place in all.
export function fieldForm(device,size,asked='open'){
  if(!['open','bytes','wide'].includes(asked))throw TypeError('Use fieldform=open, bytes or wide')
  return {bytes:asked!=='wide'&&!!device.features?.has('texture-formats-tier1')&&size*8<=device.limits.maxTextureDimension3D,open:asked==='open'&&size<=128}
}
// The blocks of a level that look at anything in a part of it: at their own
// four voxels a side and at one beyond them (`mark_open` in field-wgsl.js).
export function blocksOf({base,count},size){
  const from=base.map(v=>Math.max(0,Math.ceil((v-4)/4))),to=base.map((v,a)=>Math.min(size/4-1,Math.floor((v+count[a])/4)))
  return {base:from,count:to.map((v,a)=>v-from[a]+1)}
}

// The passes that write the field, and how the card binds them: a part of a
// level is a row of one buffer.
const REGION=48,STRIDE=256
async function fieldPasses(device,form){
  const C=GPUShaderStage.COMPUTE,entry=(binding,kind)=>({binding,visibility:C,...kind})
  const uniform={buffer:{type:'uniform'}},region={buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:REGION}}
  const read={buffer:{type:'read-only-storage'}},write={buffer:{type:'storage'}}
  const flat=sampleType=>({texture:{sampleType}}),floats=flat('unfilterable-float')
  const module=device.createShaderModule({code:fieldText(relaxShader,form)}),levels={texture:{viewDimension:'3d'}}
  const pass=async(entryPoint,entries,from=module)=>{
    const layout=device.createBindGroupLayout({entries:Object.entries(entries).map(([b,kind])=>entry(+b,kind))})
    const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module:from,entryPoint}})
    return {pipeline,group:resources=>device.createBindGroup({layout,entries:Object.entries(resources).map(([b,r])=>({binding:+b,
      resource:r instanceof GPUBuffer?entries[b]===region?{buffer:r,size:REGION}:{buffer:r}:r}))})}
  }
  const [load,analytic,relax,publish,mark]=await Promise.all([
    pass('load',{0:uniform,2:write,5:region,6:levels}),
    pass('analytic',{0:uniform,1:uniform,2:read,3:read,4:read,5:floats,6:write,7:floats,8:region,9:flat('uint')},device.createShaderModule({code:analyticShader})),
    pass('relax',{0:uniform,1:read,2:write,5:region}),
    pass('publish',{0:uniform,1:read,3:{storageTexture:{format:form.bytes?'r8unorm':'rgba8unorm',viewDimension:'3d'}},5:region}),
    form.open?pass('mark_open',{0:uniform,4:write,5:region,6:levels}):null])
  return {load,analytic,relax,publish,mark}
}

// fields: per mesh {dims, voxel, origin, range} from the scene manifest. form:
// see fieldForm.
export async function gpuFields(device,{fields,size=128,levels=4,voxel=0.25,relax=14,span=8,form:asked}){
  const U=GPUBufferUsage,T=GPUTextureUsage
  const packed=packAtlas(fields.map(f=>f.dims),256,256,device.limits.maxTextureDimension3D),at=packed.at,atlasSize=packed.size.map(v=>Math.max(1,v))
  if(!atlasFits(atlasSize,device.limits))throw RangeError('Field atlas too large')
  const atlas=device.createTexture({label:'Mesh fields',dimension:'3d',size:atlasSize,format:'rg8unorm',usage:T.TEXTURE_BINDING|T.COPY_DST})
  const form=fieldForm(device,size,asked),each=form.bytes?1:4,stacks=form.bytes?2:1
  const field=device.createTexture({label:'Global field',dimension:'3d',size:[size,size,size*levels*stacks],format:form.bytes?'r8unorm':'rgba8unorm',usage:T.TEXTURE_BINDING|T.STORAGE_BINDING|T.COPY_SRC})
  const bilinear=device.createSampler({magFilter:'linear',minFilter:'linear',addressModeU:'clamp-to-edge',addressModeV:'clamp-to-edge',addressModeW:'clamp-to-edge'})
  const cells=size**3
  const make=(bytes,usage)=>device.createBuffer({size:bytes,usage:usage|U.COPY_DST})
  // Where the levels stand, for whoever reads the field, and where they will
  // stand, for the passes that write it.
  const clipBuffer=make(80,U.UNIFORM),workBuffer=make(80,U.UNIFORM),scratch=[0,1].map(()=>make(cells*4,U.STORAGE|U.COPY_SRC))
  const regionBuffer=make(64*STRIDE,U.UNIFORM),openBuffer=make((size/4)**2*levels*4,U.STORAGE|U.COPY_SRC)
  const gpuBytes=atlasSize[0]*atlasSize[1]*atlasSize[2]*2+cells*levels*each*stacks+cells*8+openBuffer.size
  const passes=await fieldPasses(device,form),fieldView=field.createView()
  const loadGroup=passes.load.group({0:workBuffer,2:scratch[0],5:regionBuffer,6:fieldView})
  const relaxGroups=[0,1].map(r=>passes.relax.group({0:workBuffer,1:scratch[r],2:scratch[1-r],5:regionBuffer}))
  const publishGroup=passes.publish.group({0:workBuffer,1:scratch[0],3:fieldView,5:regionBuffer})
  const markGroup=passes.mark?.group({0:workBuffer,4:openBuffer,5:regionBuffer,6:fieldView})
  const tiles=fields.length?await tiledSplats(device,{clip:workBuffer,atlas:atlas.createView(),sampler:bilinear,scratch:scratch[0],regions:regionBuffer}):null
  let loaded=0
  // Words of one mesh's HWF1 blob into its place in the atlas.
  function setField(i,words){
    drop()
    const f=readField(words),[nx,ny,nz]=f.dims,n=nx*ny*nz,texels=new Uint8Array(n*2)
    if(f.dims.some((d,a)=>d!==fields[i].dims[a]))throw Error('Field does not match the manifest')
    for(let k=0;k<n;k++){texels[k*2]=f.distance[k];texels[k*2+1]=f.material[k]}
    device.queue.writeTexture({texture:atlas,origin:at[i]},texels,{bytesPerRow:nx*2,rowsPerImage:ny},[nx,ny,nz])
    loaded++
  }

  // Analytic shapes: boxes binned per level, one height grid.
  const levelBuffers=Array.from({length:levels},()=>({job:make(48,U.UNIFORM),cells:make(Math.ceil(size/span)**3*8,U.STORAGE),list:null,group:null}))
  let boxes=null,grids=[],boxBuffer=make(80,U.STORAGE),terrain=null
  const groundGrid=(nx,nz)=>device.createTexture({label:'Terrain colours',size:[nx,nz],format:'r8uint',usage:T.TEXTURE_BINDING|T.COPY_DST})
  let ground=groundGrid(1,1)
  let heights=device.createTexture({label:'Terrain heights',size:[1,1],format:'r32float',usage:T.TEXTURE_BINDING|T.COPY_DST})
  let ranges=device.createTexture({label:'Terrain ranges',size:[1,1],format:'rg32float',usage:T.TEXTURE_BINDING|T.COPY_DST})
  // rows: Float32Array of ROW floats per box; slots: material slot per box.
  function setBoxes(rows,slots){
    drop()
    boxes=boxRecords(rows,slots)
    // Three voxels of each level around a box: the band the analytic pass
    // writes and the fattening (as `binBoxes`).
    grids=Array.from({length:levels},(_,l)=>span===8?gridBoxes(boxes,span*voxel*2**l,3*voxel*2**l):null)
    boxBuffer.destroy()
    boxBuffer=make(boxes.records.byteLength,U.STORAGE)
    device.queue.writeBuffer(boxBuffer,0,boxes.records)
    for(const b of levelBuffers)b.group=null
  }
  // heights: Float32Array of nx * nz, row j along z; origin: world x and z
  // of the first; cell: spacing in metres; slot: the ground's material.
  // Optional local offsets into consecutive palette rows, one per height.
  function setTerrain({heights:data,nx,nz,origin,cell,slot=0,slots}){
    drop()
    terrain={heights:data,nx,nz,origin,cell,slot,slots}
    ground.destroy()
    ground=slots?groundGrid(nx,nz):groundGrid(1,1)
    if(slots)device.queue.writeTexture({texture:ground},slots,{bytesPerRow:nx,rowsPerImage:nz},[nx,nz])
    heights.destroy()
    heights=device.createTexture({label:'Terrain heights',size:[nx,nz],format:'r32float',usage:T.TEXTURE_BINDING|T.COPY_DST})
    device.queue.writeTexture({texture:heights},data,{bytesPerRow:nx*4,rowsPerImage:nz},[nx,nz])
    const mips=heightRanges(data,nx,nz,Math.min(5,Math.floor(Math.log2(Math.min(nx,nz)))+1))
    terrain.mips=mips.length
    ranges.destroy()
    ranges=device.createTexture({label:'Terrain ranges',size:[nx,nz],mipLevelCount:mips.length,format:'rg32float',usage:T.TEXTURE_BINDING|T.COPY_DST})
    mips.forEach((m,mipLevel)=>device.queue.writeTexture({texture:ranges,mipLevel},m.data,{bytesPerRow:m.width*8,rowsPerImage:m.height},[m.width,m.height]))
    for(const b of levelBuffers)b.group=null
    first=null
  }
  // The ground between two corners [x0, z0, x1, z1] changed in play: change(x,
  // z, y) gives how high it stands now that stood at y as it was given. `follow`
  // brings it into the levels; false: none of that is in the terrain.
  let first=null
  function changeTerrain([x0,z0,x1,z1],change){
    if(!terrain)return false
    const {nx,nz,cell,origin:[ox,oz]}=terrain,a=Math.max(0,Math.ceil((x0-ox)/cell)),b=Math.max(0,Math.ceil((z0-oz)/cell)),c=Math.min(nx-1,Math.floor((x1-ox)/cell)),d=Math.min(nz-1,Math.floor((z1-oz)/cell))
    if(a>c||b>d)return false
    if(!first){first=terrain.heights;terrain.heights=first.slice()}
    const now=terrain.heights,rows=new Float32Array((c-a+1)*(d-b+1))
    let low=Infinity,high=-Infinity
    for(let j=b,k=0;j<=d;j++)for(let i=a;i<=c;i++,k++){
      const was=now[j*nx+i]
      low=Math.min(low,was);high=Math.max(high,was)
      rows[k]=now[j*nx+i]=change(ox+i*cell,oz+j*cell,first[j*nx+i])
    }
    // (As far as the next ones that stay, for the ground between them changes too.)
    for(let j=Math.max(0,b-1);j<=Math.min(nz-1,d+1);j++)for(let i=Math.max(0,a-1);i<=Math.min(nx-1,c+1);i++){const y=now[j*nx+i];low=Math.min(low,y);high=Math.max(high,y)}
    device.queue.writeTexture({texture:heights,origin:[a,b]},rows,{bytesPerRow:(c-a+1)*4,rowsPerImage:d-b+1},[c-a+1,d-b+1])
    for(let m=0;m<terrain.mips;m++){
      // (As heightRanges: a tile covers those around it too, the last one of a
      // row what is left over.)
      const tx=Math.max(1,nx>>m),tz=Math.max(1,nz>>m),of=(v,n)=>Math.min(n-1,v>>m),end=(t,n,all)=>t>=n-1?all:(t+1)<<m
      const u0=Math.max(0,of(a,tx)-1),v0=Math.max(0,of(b,tz)-1),u1=Math.min(tx-1,of(c,tx)+1),v1=Math.min(tz-1,of(d,tz)+1),data=new Float32Array((u1-u0+1)*(v1-v0+1)*2)
      for(let v=v0,k=0;v<=v1;v++)for(let u=u0;u<=u1;u++,k+=2){
        let lo=Infinity,hi=-Infinity
        for(let j=Math.max(0,v-1)<<m;j<end(Math.min(tz-1,v+1),tz,nz);j++)for(let i=Math.max(0,u-1)<<m;i<end(Math.min(tx-1,u+1),tx,nx);i++){const y=now[j*nx+i];if(y<lo)lo=y;if(y>hi)hi=y}
        data[k]=lo;data[k+1]=hi
      }
      device.queue.writeTexture({texture:ranges,mipLevel:m,origin:[u0,v0]},data,{bytesPerRow:(u1-u0+1)*8,rowsPerImage:v1-v0+1},[u1-u0+1,v1-v0+1])
    }
    // Ground is seen from two and a half voxels away (`analytic` in field-wgsl.js).
    owed.forEach((own,l)=>{
      const wide=cell+3*voxel*2**l
      own.anew=joined(own.anew,[ox+a*cell-wide,low-wide,oz+b*cell-wide,ox+c*cell+wide,high+wide,oz+d*cell+wide])
    })
    changes.ground++
    return true
  }
  // The analytic shapes near these parts of level l, which will stand at `origin`.
  const shaped=()=>boxes||terrain
  function shapes(l,origin,parts){
    const own=levelBuffers[l],bins=grids[l]?binGrid(grids[l],origin,size,span,parts):binBoxes(boxes??{bounds:[],count:0},origin,size,span)
    if(!own.list||own.list.size<bins.list.byteLength){
      own.list?.destroy()
      own.list=make(bins.list.byteLength*2,U.STORAGE)
      own.group=null
    }
    device.queue.writeBuffer(own.cells,0,bins.cells)
    device.queue.writeBuffer(own.list,0,bins.list)
    const job=new ArrayBuffer(48),jf=new Float32Array(job),ju=new Uint32Array(job)
    ju.set([l,bins.grid,span,terrain?.slot??0])
    // Tiles as wide as the search for ground around a voxel: two and a half voxels and a height.
    if(terrain){jf.set([...terrain.origin,terrain.cell,terrain.slots?2:1],4);ju.set([terrain.nx,terrain.nz,Math.min(terrain.mips-1,Math.ceil(Math.log2(2.5*origin[3]/terrain.cell+1)))],8)}
    device.queue.writeBuffer(own.job,0,job)
    own.group??=passes.analytic.group({0:workBuffer,1:own.job,2:boxBuffer,3:own.cells,4:own.list,5:heights.createView(),6:scratch[0],
      7:ranges.createView(),8:regionBuffer,9:ground.createView()})
  }

  // The card sees of every buffer only what it holds last, so a call first
  // plans all its passes, then sends what they read, then encodes them.
  const block=splatBlock(),reached=Array.from({length:5},()=>({}))
  const regionWords=new Uint32Array(regionBuffer.size/4),regionInts=new Int32Array(regionWords.buffer)
  let regions=0,plan=[]
  function region({base,count},level,moved){
    const row=regions++*STRIDE/4
    if(row>=regionWords.length)throw Error('Too many parts of a field at once')
    regionWords.set(base,row);regionWords[row+3]=level
    regionWords.set(count,row+4)
    regionInts.set(moved??[0,0,0],row+8)
    return {offset:row*4,reach:count.map(c=>Math.ceil(c/4))}
  }
  const run=(pass,{pipeline},group,{offset,reach})=>{pass.setPipeline(pipeline);pass.setBindGroup(0,group,[offset]);pass.dispatchWorkgroups(...reach)}
  function start(){regions=0;plan=[];block.length=0;tiles?.start()}
  function finish(encoder){
    if(!plan.length)return
    device.queue.writeBuffer(regionBuffer,0,regionWords,0,regions*STRIDE/4)
    tiles?.send(block)
    for(const step of plan)step(encoder)
  }

  const clip={origin:[],size,levels}
  const clipData=new Float32Array(20)
  new Uint32Array(clipData.buffer).set([size,levels],16)
  const cube={base:[0,0,0],count:[size,size,size]}
  const isCube=({count})=>count.every(c=>c===size)
  // What is placed, and what of it a level does not hold yet: the rows of what
  // came, and the box of the world around what is gone, to be written anew.
  const placed=placedFields(fields,at),owed=Array.from({length:levels},()=>({came:new Set(),anew:null}))
  const owes=({came,anew})=>came.size>0||!!anew,joined=(a,b)=>a&&b?a.map((v,k)=>k<3?Math.min(v,b[k]):Math.max(v,b[k])):a??b
  const stats={begun:0,used:0,dropped:0,hurried:0},changes={lists:0,reaching:0,ground:0,levels:0,dropped:0}
  // What is in work in the scratch buffers (see `begin`).
  let ahead=null,calls=0
  function take(instances){
    if(instances===placed.list)return
    let reaching=false
    const touches=(row,l,beside)=>placed.touches(row,clip.origin[l],size,beside)||ahead?.level===l&&placed.touches(row,ahead.next,size,beside)
    placed.take(instances,{
      // (A level may know the distance to something that it has moved away from.)
      left(row){for(let l=0;l<levels;l++)if(!owed[l].came.delete(row)&&touches(row,l,relax)){owed[l].anew=placed.around([row],owed[l].anew);reaching=true}},
      came(row){for(let l=0;l<levels;l++)if(touches(row,l)){owed[l].came.add(row);reaching=true}}})
    if(!ahead)placed.reuse()
    changes.lists++
    if(reaching)changes.reaching++
  }

  // In samples of a mesh field: what the ground and the boxes cost a voxel, and
  // a round of relaxation. (Fitted like the samples, see field-splats.js.)
  const SHAPE=.4,ROUND=.25
  // What is to be done so that level l stands at `next` and holds what is
  // placed now, in parts one after the other. Around what is gone everything is
  // written anew; what came is only added, it can only make distances shorter.
  // A level that moves keeps what it held, and only the slab that came in on
  // each axis is written, with as many voxels beside it as relaxation reaches:
  // those knew nothing of what lay past the old edge. All of that happens in
  // the scratch buffers, a share at a time if there is time, and is seen when
  // it is published.
  function begin(l,next,whole=false){
    const old=clip.origin[l],shift=[0,1,2].map(a=>Math.round((next[a]-old[a])/next[3])),moves=shift.some(Boolean)
    const {came,anew}=owed[l]
    owed[l]={came:new Set(),anew:null}
    const job={level:l,next,shift,moves,came,anew,parts:[],part:0,units:0,by:Infinity,ready:false}
    const add=(part,what)=>{
      const [nx,ny,nz]=part.count,axis=nz>=ny&&nz>=nx?2:ny>=nx?1:0,layers=part.count[axis]/4
      const voxels=nx*ny*nz,shape=what.shapes&&shaped()?voxels/layers*SHAPE:0
      // It is filled in layers of four voxels across its longest side.
      const cost=new Float64Array(layers).fill(shape)
      const hits=placed.reaching(next,part,reached[job.parts.length],{axis,cost,only:what.only})
      job.parts.push({...part,...what,axis,layers,layer:0,round:0,cost,hits,each:voxels*ROUND})
      job.units+=cost.reduce((a,b)=>a+b)+voxels*ROUND*relax
    }
    let fresh=whole||shift.some(s=>Math.abs(s)>=size)?cube:anew&&partOf(anew,next,size,{relax})
    const box=placed.around(came),part=box&&partOf(box,next,size,{relax}),room=({count:[x,y,z]})=>x*y*z
    // What came close to where something went is written with that.
    const both=fresh&&part&&!isCube(fresh)?partOf(placed.around(came,[...anew]),next,size,{relax}):null,one=both&&room(both)<=room(fresh)+room(part)
    if(one)fresh=both
    if(fresh)add(fresh,{empty:true,shapes:true})
    if(!fresh||!isCube(fresh)){
      if(part&&!one)add(part,{only:[...came]})
      shift.forEach((s,a)=>{
        if(!s)return
        const thick=Math.min(size,Math.ceil((Math.abs(s)+relax)/4)*4),base=[0,0,0],count=[size,size,size]
        base[a]=s>0?size-thick:0;count[a]=thick
        add({base,count},{shapes:true})
      })
    }
    if(!job.parts.length)return job
    // What is seen in the end: everything if the level moves.
    const lo=[0,1,2].map(a=>Math.min(...job.parts.map(p=>p.base[a]))),hi=[0,1,2].map(a=>Math.max(...job.parts.map(p=>p.base[a]+p.count[a])))
    job.seen=moves?cube:{base:lo,count:hi.map((v,a)=>v-lo[a])}
    if(shaped()&&job.parts.some(p=>p.shapes))shapes(l,next,job.parts)
    if(!(fresh&&isCube(fresh))){
      // Relaxation also looks at the voxels just outside a part.
      const base=job.seen.base.map(v=>Math.max(0,v-1)),count=job.seen.base.map((v,a)=>Math.min(size,v+job.seen.count[a]+1)-base[a])
      const all=region({base,count},l,shift)
      plan.push(encoder=>{const pass=encoder.beginComputePass();run(pass,passes.load,loadGroup,all);pass.end()})
    }
    return job
  }
  // Where the levels will stand when these jobs are done.
  function stand(jobs){
    const data=clipData.slice()
    for(const {next,level} of jobs)data.set(next,level*4)
    device.queue.writeBuffer(workBuffer,0,data)
  }
  // Does its share of what is left to do if there are `turns` calls for it, at
  // least one layer or round; everything if this is the last.
  function advance(job,turns){
    const all=turns<=1
    let left=all?Infinity:job.units/turns,idle=true
    while(job.part<job.parts.length&&(left>0||idle)){
      const part=job.parts[job.part],first=!part.layer,from=part.round,own=region(part,job.level)
      let piece=null,batches=[]
      idle=false
      if(part.layer<part.layers){
        let end=part.layer,cost=0
        do cost+=part.cost[end++];while(end<part.layers&&cost+part.cost[end]<=left)
        const box={base:[...part.base],count:[...part.count]}
        box.base[part.axis]+=part.layer*4;box.count[part.axis]=(end-part.layer)*4
        const rows=block.put(placed,part.hits,job.level,box)
        batches=tiles?.plan(box,block.u32,rows)??[]
        piece=region(box,job.level,part.empty?[size,0,0]:null)
        part.layer=end;left-=cost;job.units-=cost
      }
      if(part.layer===part.layers){
        part.round=all?relax:Math.min(relax,part.round+Math.max(piece?0:1,Math.floor(left/part.each)))
        const cost=(part.round-from)*part.each
        left-=cost;job.units-=cost
      }
      const to=part.round,group=part.shapes&&shaped()?levelBuffers[job.level].group:null
      plan.push(encoder=>{
        if(first){
          // Around the part both scratch buffers must hold the same.
          const z=Math.max(0,part.base[2]-1),end=Math.min(size,part.base[2]+part.count[2]+1),slice=size*size*4
          encoder.copyBufferToBuffer(scratch[0],z*slice,scratch[1],z*slice,(end-z)*slice)
        }
        const pass=encoder.beginComputePass()
        if(piece){
          if(part.empty)run(pass,passes.load,loadGroup,piece)
          tiles?.encode(pass,batches,piece.offset,piece.reach)
          if(group)run(pass,passes.analytic,group,piece)
        }
        // (`relax` is even, so the result is back in the first scratch buffer.)
        for(let r=from;r<to;r++)run(pass,passes.relax,relaxGroups[r&1],own)
        pass.end()
      })
      if(part.round<relax)break
      job.part++
    }
    job.ready=job.part===job.parts.length
  }
  // The level is seen as it is now, at its new place if it moved.
  function arrive(job){
    const {level,shift,next}=job
    clip.origin[level]=next
    clipData.set(next,level*4)
    device.queue.writeBuffer(clipBuffer,0,clipData)
    const all=region(job.seen,level),blocks=markGroup&&region(blocksOf(job.seen,size),level)
    plan.push(encoder=>{
      const pass=encoder.beginComputePass()
      run(pass,passes.publish,publishGroup,all)
      if(blocks)run(pass,passes.mark,markGroup,blocks)
      pass.end()
    })
    const changed=owes(job)
    if(changed)changes.levels++
    ahead=null
    placed.reuse()
    return {level,shift,changed}
  }
  // What is in work is of no use any more: the level still owes what it was to hold.
  function drop(){
    if(!ahead)return
    const {level,came,anew,moves}=ahead,own=owed[level]
    for(const row of came)if(placed.touches(row,clip.origin[level],size))own.came.add(row)
    own.anew=joined(own.anew,anew)
    ;(moves?stats:changes).dropped++
    ahead=null
    placed.reuse()
  }
  // Write every level anew at once, from the placed instances ({mesh, matrix}),
  // the boxes and the terrain. Returns the number of mesh splats, for the record.
  function place(encoder,instances,origins){
    ahead=null
    placed.take(instances)
    placed.reuse()
    for(const own of owed){own.came.clear();own.anew=null}
    clip.origin=origins
    start()
    const jobs=[]
    for(let l=0;l<levels;l++){
      const job=begin(l,origins[l],true)
      advance(job,0)
      jobs.push(job)
      arrive(job)
    }
    stand(jobs)
    finish(encoder)
    return block.length
  }
  const build=(encoder,instances,centre)=>place(encoder,instances,Array.from({length:levels},(_,l)=>levelOrigin(centre,l,{voxel,size})))
  // The same where the levels stand.
  const rebuild=(encoder,instances)=>place(encoder,instances,clip.origin.slice())

  const sight=foresight({voxel,size})
  // How many calls before a level is due its move is begun, and how many it
  // may be late when another one is still in work.
  const LEAD=32,LATE=4
  // A change that does not come with a move is spread over calls that each cost
  // no more than so many samples, but over no more than so many calls, and never
  // so many that the next move has fewer than ROOM left.
  const PACE=2**19,TURNS=16,ROOM=8
  let served=-1
  // Brings the levels up to date with `centre` (null: they stay where they are)
  // and with what is placed, one level a call: the finest one that has fallen
  // behind, else the next one that something has changed in. A level that moves
  // takes its changes with it.
  // With `early` the work is done in the calls before a level is due, from how
  // the centre has moved lately, and a change by itself a share at a time; a
  // level that is due without (a jump, the first step) is made at once.
  // `whole` writes the level anew instead.
  // Returns null or {level, shift, changed}: which level is seen anew, how many
  // of its voxels it has moved (a multiple of eight on each axis), and whether
  // what it holds has changed. Whoever keeps volumes laid out like the field
  // moves them by the same shift.
  function follow(encoder,instances,centre,{whole=false,early=false}={}){
    if(!clip.origin.length)return null
    calls++
    take(instances)
    if(centre)sight.see(centre)
    const due=centre?clip.origin.findIndex(o=>levelDue(centre,o,{size})):-1
    const left=clip.origin.map(o=>centre?sight.left(o):Infinity)
    start()
    const seen=next(centre,left,due,whole,early)
    finish(encoder)
    return seen
  }
  function next(centre,left,due,whole,early){
    if(whole||!early)drop()
    if(ahead){
      const own=left[ahead.level],other=Math.min(...left.filter((_,l)=>l!==ahead.level))
      if(!ahead.moves){
        // A level that is due now takes its changes along.
        if(!own)drop()
        else{
          ahead.by=Math.min(ahead.by,calls+Math.max(0,Math.floor(Math.min(own,other)-ROOM)))
          advance(ahead,ahead.by-calls)
          return ahead.ready?arrive(ahead):null
        }
      }else{
        const fits=!levelDue(centre,ahead.next,{size}),turned=own>2*LEAD,waits=owes(ahead)||owed.some(owes)
        // The centre goes elsewhere by now, or something else needs the room first.
        if(turned?other<LEAD||waits&&!fits:levelDue(sight.then(own),ahead.next,{size})||!other&&!fits)drop()
        else{
          ahead.by=Math.min(ahead.by,calls+Math.floor(Math.min(own,Math.max(LATE,other-LATE))))
          if(!ahead.ready)advance(ahead,ahead.by-calls)
          // It moves when it is due, or before if another one is next or something has changed.
          if(!ahead.ready||!fits||own&&other>=LEAD&&!waits)return null
          stats.used++
          return arrive(ahead)
        }
      }
    }
    if(due>=0){
      const job=begin(due,levelOrigin(centre,due,{voxel,size}),whole)
      stand([job])
      advance(job,0)
      if(!whole)stats.hurried++
      return arrive(job)
    }
    const soonest=Math.min(...left)
    if(early&&soonest<LEAD){
      const l=left.indexOf(soonest),to=levelOrigin(sight.then(soonest),l,{voxel,size}),shift=to.slice(0,3).map((v,a)=>Math.round((v-clip.origin[l][a])/to[3]))
      if(shift.some(Boolean)&&shift.every(s=>Math.abs(s)<size)){
        ahead=begin(l,to)
        stand([ahead])
        stats.begun++
        ahead.by=calls+Math.floor(soonest)
        advance(ahead,ahead.by-calls)
      }
      return null
    }
    // Nothing is to move: one that something has changed in, in turn.
    for(let k=1;k<=levels;k++){
      const l=(served+k)%levels
      if(!owes(owed[l]))continue
      const job=begin(l,clip.origin[l],whole)
      if(!job.parts.length)continue
      served=l
      stand([job])
      const turns=early?Math.min(TURNS,Math.ceil(job.units/PACE),soonest-ROOM):0
      advance(job,turns)
      if(job.ready)return arrive(job)
      job.by=calls+Math.floor(turns)
      ahead=job
      return null
    }
    served=-1
    return null
  }
  // The published field of one level for checks, four bytes a voxel: the
  // distance, the slot and two that say nothing.
  async function readLevel(l){
    const row=Math.ceil(size*each/256)*256,stack=row*size*size
    const buffer=make(stack*stacks,U.MAP_READ),encoder=device.createCommandEncoder()
    for(let s=0;s<stacks;s++)encoder.copyTextureToBuffer({texture:field,origin:[0,0,(l+s*levels)*size]},{buffer,offset:s*stack,bytesPerRow:row,rowsPerImage:size},[size,size,size])
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    const held=new Uint8Array(buffer.getMappedRange()),bytes=new Uint8Array(cells*4),slot=form.bytes?stack:1
    for(let v=0;v<cells;v++){
      const at=Math.floor(v/size)*row+v%size*each
      bytes[v*4]=held[at];bytes[v*4+1]=held[at+slot]
    }
    buffer.destroy()
    return bytes
  }
  // The open blocks of one level, a word a row of blocks, for checks.
  async function readOpen(l){
    const bytes=(size/4)**2*4,buffer=make(bytes,U.MAP_READ),encoder=device.createCommandEncoder()
    encoder.copyBufferToBuffer(openBuffer,l*bytes,buffer,0,bytes)
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    const words=new Uint32Array(buffer.getMappedRange().slice(0))
    buffer.destroy()
    return words
  }
  return {atlas,atlasAt:at,atlasSize,field,fieldView,bilinear,clipBuffer,openBuffer,clip,setField,setBoxes,setTerrain,changeTerrain,build,rebuild,follow,readLevel,readOpen,
    // How the field lies, and a shader that reads it written for that (field-wgsl.js).
    form,text:code=>fieldText(code,form),
    get boxes(){return boxes},get terrain(){return terrain},
    // Whether every level holds what was placed last.
    get settled(){return !owed.some(owes)&&!(ahead&&owes(ahead))},
    get stats(){return {gpuBytes:gpuBytes+(tiles?.stats.bytes??0)+(terrain?.slots?.length??0),tiles:tiles?{...tiles.stats}:null,scrolls:{...stats},changes:{...changes},
      loaded,atlas:atlasSize,size,levels,voxel,form:{...form},boxes:boxes?.count??0,terrain:terrain?[terrain.nx,terrain.nz]:null}}}
}
