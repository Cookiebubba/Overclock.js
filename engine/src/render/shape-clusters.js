// Partition triangles, never vertices. Equal centroids split by source
// order, so degenerate input still terminates and repeated cooks agree.
export function sectionIndices(positions,index,limit=128){
  if(!Number.isInteger(limit)||limit<1||index.length%3||positions.length%3||
     !(index instanceof Uint16Array||index instanceof Uint32Array))throw Error('Invalid shape')
  const N=index.length/3
  const centres=new Float64Array(N*3),ids=new Uint32Array(N)
  for(let t=0;t<N;t++){
    ids[t]=t
    for(let a=0;a<3;a++){
      const x=positions[index[3*t]*3+a]+positions[index[3*t+1]*3+a]+positions[index[3*t+2]*3+a]
      if(!Number.isFinite(x))throw Error('Invalid triangle')
      centres[t*3+a]=x
    }
  }
  const output=[]
  function visit(rows){
    if(rows.length<=limit){
      const section=new index.constructor(rows.length*3)
      for(let t=0;t<rows.length;t++)for(let a=0;a<3;a++)section[3*t+a]=index[3*rows[t]+a]
      output.push(section)
      return
    }
    let axis=0,width=-1
    for(let a=0;a<3;a++){
      let lo=Infinity,hi=-Infinity
      for(const t of rows){
        const x=centres[3*t+a]
        lo=Math.min(lo,x);hi=Math.max(hi,x)
      }
      if(hi-lo>width){axis=a;width=hi-lo}
    }
    rows.sort((a,b)=>centres[3*a+axis]-centres[3*b+axis]||a-b)
    const mid=Math.floor(rows.length/2)
    visit(rows.subarray(0,mid));visit(rows.subarray(mid))
  }
  if(N)visit(ids)
  return output
}

// Rejection uses the same affine support as the CPU cell boundary test.
// The storage table is a read-only alias of the renderer's vertex table.
export const compactShapeWGSL=`
struct View {
  planes: array<vec4f,6>,
  low: vec4f,
  high: vec4f,
  count: u32,
}
struct Command {
  indices: u32, instances: atomic<u32>, firstIndex: u32, baseVertex: i32, firstInstance: u32
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage,read> table: array<vec4f>;
@group(0) @binding(2) var<storage,read> candidates: array<u32>;
@group(0) @binding(3) var<storage,read_write> live: array<u32>;
@group(0) @binding(4) var<storage,read_write> cmd: Command;
@compute @workgroup_size(64)
fn compact(@builtin(global_invocation_id) id: vec3u){
  if(id.x>=view.count){return;}
  let row=candidates[id.x];
  let a=table[row+2u]; let b=table[row+3u]; let c=table[row+4u];
  for(var i=0u;i<6u;i++){
    let p=view.planes[i];
    let axes=vec3f(dot(a.xyz,p.xyz),dot(b.xyz,p.xyz),dot(c.xyz,p.xyz));
    let support=select(view.high.xyz,view.low.xyz,axes<vec3f(0));
    if(dot(p.xyz,vec3f(a.w,b.w,c.w))+p.w+dot(axes,support) < -0.0001){return;}
  }
  live[atomicAdd(&cmd.instances,1u)]=row;
}`
