const edge=8

// Two consecutive triangles per cell. Detect the first row break by
// connectivity. The data structure also covers one-row and narrow grids.
export function gridColumns(index){
  if(!index.length||index.length%6)throw Error('Expected pairs of triangles')
  for(let start=6;start<index.length;start+=6){
    let shared=false
    for(let i=start;i<start+6&&!shared;i++)for(let j=start-6;j<start;j++){
      if(index[i]===index[j]){shared=true;break}
    }
    if(!shared)return start/6
  }
  return index.length/6
}

export function gridClusters(position,index,columns=gridColumns(index)){
  const rows=index.length/(6*columns)
  if(!Number.isSafeInteger(columns)||columns<=0||!Number.isSafeInteger(rows)||rows<=0||
     !position.length||position.length%3)throw Error('Invalid cell grid')
  const count=Math.ceil(columns/edge)*Math.ceil(rows/edge)
  const bounds=new Float32Array(count*8),words=new Uint32Array(bounds.buffer)
  let offset=0
  for(let y=0;y<rows;y+=edge)for(let x=0;x<columns;x+=edge){
    const width=Math.min(edge,columns-x),height=Math.min(edge,rows-y),start=(y*columns+x)*6
    bounds.fill(Infinity,offset,offset+3)
    bounds.fill(-Infinity,offset+4,offset+7)
    for(let row=0;row<height;row++){
      const base=start+row*columns*6
      for(let i=base;i<base+6*width;i++){
        const p=index[i]*3
        for(let k=0;k<3;k++){
          const v=position[p+k]
          if(!Number.isFinite(v))throw Error('Invalid grid vertex')
          if(v<bounds[offset+k])bounds[offset+k]=v
          if(v>bounds[offset+4+k])bounds[offset+4+k]=v
        }
      }
    }
    words[offset+3]=start
    words[offset+7]=(width*height<<8)|width
    offset+=8
  }
  return {bounds,columns,count}
}

// Reference for tests and diagnostics only. Use the same single-precision
// bounds and planes, with a small outward allowance for grazing contacts.
export const slack=.002
export function gridReference({bounds,columns},planes,visit){
  const words=new Uint32Array(bounds.buffer,bounds.byteOffset,bounds.length)
  let cells=0
  tile:for(let i=0;i<bounds.length;i+=8){
    for(let j=0;j<24;j+=4){
      let d=planes[j+3]
      for(let k=0;k<3;k++){
        const n=planes[j+k]
        d+=n*bounds[i+k+(n<0?0:4)]
      }
      if(d < -slack)continue tile
    }
    const span=words[i+7],width=span&255
    cells+=span>>>8
    if(visit)for(let k=0;k<(span>>>8);k++){
      visit(words[i+3]+6*(Math.floor(k/width)*columns+k%width))
    }
  }
  return cells*2
}

export const compactGridWGSL=`
struct Tile { lo: vec3f, first: u32, hi: vec3f, span: u32 }
struct Command { count: atomic<u32>, instances: u32, first: u32, base: i32, instance: u32 }
override columns: u32;
@group(0) @binding(0) var<storage,read> tiles: array<Tile>;
@group(0) @binding(1) var<storage,read> indices: array<u32>;
@group(0) @binding(2) var<storage,read_write> visible: array<u32>;
@group(0) @binding(3) var<storage,read_write> command: Command;
@group(0) @binding(4) var<uniform> planes: array<vec4f,6>;
var<workgroup> begin: u32;

@compute @workgroup_size(64)
fn compact(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let tile = tiles[group.x];
  let cells = tile.span >> 8u;
  if(lane == 0u){
    var keep = true;
    for(var i=0u;i<6u;i++){
      let p = planes[i];
      let corner = select(tile.lo,tile.hi,p.xyz >= vec3f(0.0));
      if(dot(p.xyz,corner)+p.w < -${slack}){ keep=false; break; }
    }
    begin = 0xffffffffu;
    if(keep){ begin=atomicAdd(&command.count,cells*6u); }
  }
  workgroupBarrier();
  if(begin == 0xffffffffu || lane >= cells){return;}
  let width = tile.span & 255u;
  let src = tile.first + 6u * (lane/width*columns + lane%width);
  let dst = begin + 6u*lane;
  for(var j=0u;j<6u;j++){ visible[dst+j] = indices[src+j]; }
}`
