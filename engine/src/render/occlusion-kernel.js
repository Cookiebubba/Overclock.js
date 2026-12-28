// One static occluder pass and one conservative far-depth level. WebGPU
// NDC depth is 0..1 and texture rows start at the upper left.
const camera=`
struct Camera {
  clip: mat4x4f, extent: vec2u, columns: u32,
}
@group(0) @binding(0) var<uniform> view: Camera;
@group(0) @binding(1) var<storage,read> table: array<vec4f>;
fn project(row:u32,local:vec3f)->vec4f{
  let a=table[row+2u]; let b=table[row+3u]; let c=table[row+4u];
  let world=mat3x3f(a.xyz,b.xyz,c.xyz)*local+vec3f(a.w,b.w,c.w);
  return view.clip*vec4f(world,1);
}
`
export const blockerWGSL=camera+`
@vertex fn main(@location(0) position:vec3f,@location(1) row:u32)->@builtin(position) vec4f{
  return project(row,position*0.995);
}`

export const reduceWGSL=`
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var<storage,read_write> tiles: array<f32>;
var<workgroup> block: array<f32,64>;
@compute @workgroup_size(8,8)
fn reduce(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) i:u32,
  @builtin(workgroup_id) cell:vec3u,@builtin(num_workgroups) grid:vec3u){
  let size=textureDimensions(depth);
  block[i]=1;
  if(all(id.xy<size)){block[i]=textureLoad(depth,id.xy,0);}
  for(var n=32u;n>0u;n>>=1u){
    workgroupBarrier();
    if(i<n){block[i]=max(block[i],block[i+n]);}
  }
  if(i==0u){tiles[cell.y*grid.x+cell.x]=block[0];}
}`

export const rejectWGSL=camera+`
struct Bounds {low:vec4f,high:vec4f}
struct Batch {count:u32,sections:u32,words:u32,pad:u32,boxes:array<Bounds,16>}
struct Word {bits:atomic<u32>,first:u32}
@group(0) @binding(2) var<storage,read> tiles:array<f32>;
@group(0) @binding(3) var<uniform> batch:Batch;
@group(0) @binding(4) var<storage,read> saved:array<u32>;
@group(0) @binding(5) var<storage,read_write> words:array<Word>;
@group(0) @binding(6) var<storage,read_write> rows:array<u32>;
@group(0) @binding(7) var<storage,read_write> cmd:array<u32>;

fn hidden(row:u32,box:Bounds)->bool{
  var lo=vec3f(1);
  var hi=vec2f(-1);
  for(var i=0u;i<8u;i++){
    let p=project(row,select(box.low.xyz,box.high.xyz,(vec3u(i)&vec3u(1,2,4))!=vec3u(0)));
    if(p.w<=0.0||p.z<=0.0){return false;}
    let ndc=p.xyz/p.w;
    lo=min(lo,ndc);hi=max(hi,ndc.xy);
  }
  if(any(lo.xy>=vec2f(1))||any(hi<=vec2f(-1))||lo.z>=1.0){return false;}
  let scale=vec2f(view.extent)*0.5;
  let last=vec2f(view.extent)-1;
  let a=vec2u(clamp((vec2f(lo.x,-hi.y)+1)*scale-2,vec2f(0),last))/8u;
  let b=vec2u(clamp((vec2f(hi.x,-lo.y)+1)*scale+2,vec2f(0),last))/8u;
  let span=b-a+1u;
  if(span.x*span.y>128u){return false;}
  // Bias toward visibility, including roundoff in the depth attachment.
  let near=lo.z-0.000004;
  for(var y=a.y;y<=b.y;y++){
    for(var x=a.x;x<=b.x;x++){
      if(tiles[y*view.columns+x]>=near){return false;}
    }
  }
  return true;
}

@compute @workgroup_size(64)
fn classify(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=batch.count){return;}
  for(var k=0u;k<batch.sections;k++){
    if(!hidden(saved[i],batch.boxes[k])){
      atomicOr(&words[i/32u].bits,1u<<(i%32u));
      return;
    }
  }
}

// Prefix the small array of bit masks. Atomic append would change the
// winner of equal-depth fragments from frame to frame.
@compute @workgroup_size(1)
fn prefix(){
  var total=0u;
  for(var i=0u;i<batch.words;i++){
    words[i].first=total;
    total+=countOneBits(atomicLoad(&words[i].bits));
  }
  cmd[1]=total;
}

@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=batch.count){return;}
  let bit=1u<<(i%32u);
  let mask=atomicLoad(&words[i/32u].bits);
  if((mask&bit)!=0u){
    let rank=countOneBits(mask&(bit-1u));
    rows[words[i/32u].first+rank]=saved[i];
  }
}`
