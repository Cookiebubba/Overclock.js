// A part of a level can intersect thousands of mesh fields. Each 4x4x4
// workgroup is given only the splats that touch it, so that all of them are
// one dispatch: one after the other, each waits for the one before. The
// original order is significant: a distance tie keeps the earlier material.
import {splatShader,regionStruct} from './field-wgsl.js'

// At most so many splats a workgroup and so many words a dispatch, including
// the offsets. What does not fit goes into another dispatch after it.
const PER_TILE=512,WORDS=1<<20
let cursor=new Uint32Array(0),spans=new Int32Array(0)

// Words that are sent to the card together, the lists of one dispatch after
// the other.
export function wordList(){
  const list={u32:new Uint32Array(1<<14),length:0}
  list.room=n=>{
    // (A binding begins at a multiple of 256 bytes.)
    const at=Math.ceil(list.length/64)*64
    if(at+n>list.u32.length){
      const grown=new Uint32Array(Math.max(at+n,list.u32.length*2))
      grown.set(list.u32.subarray(0,list.length))
      list.u32=grown
    }
    list.length=at+n
    return at
  }
  return list
}
// Appends to `out` which of the splats `from` to `to` touch each workgroup of
// `part` ({base, count} in voxels). rows: the words the shaders read, 64 a
// splat (field-splats.js). Gives back the dispatches, [{at, length}] in words:
// first where the list of each workgroup begins and the last one ends.
export function tileLists(out,{base,count},rows,from,to,{perTile=PER_TILE,words=WORDS}={}){
  const [nx,ny,nz]=count.map(v=>Math.ceil(v/4)),cells=nx*ny*nz,found=[]
  if(cursor.length<cells)cursor=new Uint32Array(cells)
  if(spans.length<(to-from)*6)spans=new Int32Array((to-from)*6)
  for(let next=from;next<to;){
    const first=next
    let length=cells+1,full=false
    cursor.fill(0,0,cells)
    for(;next<to&&!full;next++){
      const p=(next-from)*6,row=next*64+24
      let volume=1
      for(let a=0;a<3;a++){
        const lo=rows[row+a]-base[a],n=[nx,ny,nz][a]
        spans[p+a]=Math.max(0,lo>>2)
        spans[p+3+a]=Math.min(n,(lo+rows[row+4+a]+3)>>2)
        volume*=Math.max(0,spans[p+3+a]-spans[p+a])
      }
      if(next>first&&length+volume>words)break
      length+=volume
      for(let z=spans[p+2];z<spans[p+5];z++)for(let y=spans[p+1];y<spans[p+4];y++)
        for(let c=(z*ny+y)*nx+spans[p],end=c+spans[p+3]-spans[p];c<end;c++)if(++cursor[c]===perTile)full=true
    }
    const at=out.room(length),list=out.u32
    let k=cells+1
    for(let c=0;c<cells;c++){
      const many=cursor[c]
      list[at+c]=cursor[c]=k
      k+=many
    }
    list[at+cells]=k
    for(let n=first;n<next;n++){
      const p=(n-from)*6
      for(let z=spans[p+2];z<spans[p+5];z++)for(let y=spans[p+1];y<spans[p+4];y++)
        for(let c=(z*ny+y)*nx+spans[p],end=c+spans[p+3]-spans[p];c<end;c++)list[at+cursor[c]++]=n
    }
    found.push({at,length})
  }
  return found
}

// A cell has a single writer, so it needs no atomics or intermediate reduction.
export const tiledShader=splatShader+regionStruct+/* wgsl */`
struct FieldJob { @size(256) value: Splat }
@group(0) @binding(1) var<storage, read> jobs: array<FieldJob>;
@group(0) @binding(5) var<storage, read> tiles: array<u32>;
@group(0) @binding(6) var<uniform> part: Region;
@compute @workgroup_size(4, 4, 4) fn splat_tiles(
    @builtin(global_invocation_id) id: vec3u,
    @builtin(workgroup_id) group: vec3u,
    @builtin(num_workgroups) grid: vec3u) {
  if (any(id >= part.count)) { return; }
  let cell = part.base + id;
  let i = (group.z * grid.y + group.y) * grid.x + group.x;
  let end = tiles[i + 1u];
  for (var j = tiles[i]; j < end; j++) {
    let n = tiles[j];
    let delta = cell - jobs[n].value.base;
    if (all(delta < jobs[n].value.count)) {
      splat_cell(jobs[n].value, cell);
    }
  }
}`

// clip, atlas, sampler and scratch as the shader binds them; regions: a buffer
// of `Region`s 256 bytes apart. A round is: `start`, any number of `plan`s,
// `send` with the rows they are about, then `encode` in the same order.
export async function tiledSplats(device,{clip,atlas,sampler,scratch,regions}){
  const C=GPUShaderStage.COMPUTE
  const layout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:C,buffer:{type:'uniform'}},{binding:1,visibility:C,buffer:{type:'read-only-storage'}},
    {binding:2,visibility:C,texture:{viewDimension:'3d'}},{binding:3,visibility:C,sampler:{}},
    {binding:4,visibility:C,buffer:{type:'storage'}},{binding:5,visibility:C,buffer:{type:'read-only-storage'}},
    {binding:6,visibility:C,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:48}}]})
  const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
    compute:{module:device.createShaderModule({code:tiledShader}),entryPoint:'splat_tiles'}})
  const words=wordList(),stats={batches:0,jobs:0,bytes:0}
  let list=null,jobs=null
  function hold(old,length,buffer){
    if(old&&old.size>=length*4)return old
    old?.destroy()
    const size=Math.max(1<<14,(length+(length>>2))*4)
    stats.bytes+=size-(old?.size??0)
    return device.createBuffer({label:buffer,size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST})
  }
  function send(block){
    if(!words.length)return
    list=hold(list,words.length,'Field splat lists');jobs=hold(jobs,block.length*64,'Field splats')
    device.queue.writeBuffer(list,0,words.u32,0,words.length)
    device.queue.writeBuffer(jobs,0,block.buffer,0,block.length*256)
  }
  function encode(pass,batches,region,reach){
    if(!batches.length)return
    pass.setPipeline(pipeline)
    for(const {at,length} of batches){
      pass.setBindGroup(0,device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:clip}},{binding:1,resource:{buffer:jobs}},
        {binding:2,resource:atlas},{binding:3,resource:sampler},{binding:4,resource:{buffer:scratch}},
        {binding:5,resource:{buffer:list,offset:at*4,size:length*4}},{binding:6,resource:{buffer:regions,size:48}}]}),[region])
      pass.dispatchWorkgroups(...reach)
      stats.batches++
    }
  }
  return {start(){words.length=0},plan(part,rows,[from,to]){stats.jobs+=to-from;return to>from?tileLists(words,part,rows,from,to):[]},send,encode,stats}
}
