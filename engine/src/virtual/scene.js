// The virtual geometry of a world on the graphics card: one set of
// buffers for every mesh and every placed object, and a view for every
// camera that draws them (the eye, each shadow map, a mirror). What several
// views need at the same time is chosen in one go (choose). Knows nothing
// of Three; src/virtual/objects.js puts the result in a scene.
import {LINE} from './table.js'
import {stretchOf} from '../mesh-numbers.js'
import {createArrivals,none} from './arrivals.js'
import {tally,foresee} from './foresee.js'
import {takenAway} from './exchange.js'
import {readVirtual,NONE,LEVEL_WORDS,CLUSTER_WORDS,GROUP_WORDS,MORPH_ROOM,LAMP_LEAST} from './mesh.js'
import {LAID_AT,LAID} from './layers.js'
import {TURNED,spreadShader,cutShader,arrangeShader,expandShader,VIEW_WORDS,ALL_WORDS,VIEWS_AT,LAMPS_AT,AT_ONCE,PLANES,LAMPS,INSTANCE_WORDS,OWN_WORDS,BONE_WORDS,MESH_WORDS,LIVE,STILL,MOVING,PAIRED,SETS,RETAINED,TOUCHES,SHELVES,ITEM_GROUPS,BLOCKS,OTHER,ROW,HEAD,COUNTS,EXPANDS,RESULTS,MOST,TOTALS,SHORT} from './shaders.js'
import {clearMarks} from '../render/shadow-marks.js'

// ROOM, FLAGS, ANEW, OWN: the words of what the card is told about a view that
// say how many items and clusters there is room for, what it leaves out, that
// begin the counts anew, and that say where its lists begin.
const FAR=3e30,ROOM=PLANES*4+37,FLAGS=PLANES*4+40,ANEW=PLANES*4+46,OWN=PLANES*4+64

// How many views a list remembers: more than a sun map has tiles. And how
// many counts can be on their way to the page at a time.
const PLACES=32,READERS=4
// Two views from no further apart than this look at about the same. For a guess
// it can be more: a fast eye is so far away before a tile has its next turn.
const NEARBY=4,GUESS=4
// How far the error allowed may be from the one that fits the load.
const PLAY=1.03
const apart=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
// Between two directions of any length.
const angle=(a,b)=>{const l=Math.hypot(a[0],a[1],a[2])*Math.hypot(b[0],b[1],b[2]);return l>0?Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1]+a[2]*b[2])/l))):0}
const beyond=(p,at)=>p[0]*at[0]+p[1]*at[1]+p[2]*at[2]+p[3]
// Two views of one kind, as fine as each other, of the same part of the
// world: from no further apart than that, turned by no more, and with each
// edge where it was. The tiles of a sun map have eye, direction and scale in
// common, and one can hold a forest and the next one nothing.
const alike=(a,b,far,turned)=>a.kind===b.kind&&apart(a.eye,b.eye)<far&&a.edges.length===b.edges.length&&
  a.sizes.every((x,i)=>Math.abs(x-b.sizes[i])<=b.sizes[i]*.05)&&
  a.edges.every((p,i)=>apart(p,b.edges[i])<turned&&Math.abs(beyond(p,a.eye)-beyond(b.edges[i],b.eye))<far)
// How different two views of one kind are, one and more for too much to tell
// one from the other: the eye elsewhere, turned, with edges elsewhere. A
// piece of a map stays where it is until the map moves, and that by a tenth of
// it, so there it goes by how wide the piece is. From `most` on it does not
// matter how much more.
function difference(a,b,most=1){
  if(a.kind!==b.kind||a.edges.length!==b.edges.length||a.sizes.some((x,i)=>x>b.sizes[i]*2||b.sizes[i]>x*2))return most
  let off=apart(a.eye,b.eye)/NEARBY
  for(let i=0;i<a.edges.length&&off<most;i++)off=Math.max(off,apart(a.edges[i],b.edges[i])*5,Math.abs(beyond(a.edges[i],a.eye)-beyond(b.edges[i],b.eye))/(a.wide?.[i]?a.wide[i]*.2+.5:NEARBY))
  return off
}
// Its edges come in pairs that face each other, after the front.
const widths=(edges,eye)=>edges.map((p,i)=>{
  const q=i?edges[(i-1^1)+1]:null
  return q&&Math.hypot(p[0]+q[0],p[1]+q[1],p[2]+q[2])<1e-6?beyond(p,eye)+beyond(q,eye):0
})

// A buffer of equal items that hands out ranges and grows when it is full: a
// small one by more than half, one of many megabytes by an eighth, or as far
// as it will have to. ahead: how many there will be with what is on its way, if
// so many are in use now. What is known to the last item of what comes next
// (`expect`) always has room then. `changed` is told when the buffer is another
// one. Every time
// both are there for a moment, so this is not to happen often. It begins small
// all the same: a world with nothing in it is to take next to nothing.
// Pieces of a few items go back and forth by the thousand in one frame, as when a
// wall breaks. They are kept by their size, and joined to what is free beside
// them only when there is no other room.
const GROWTH=2**25,AHEAD=1.2,FEW=4
function pool(device,label,words,items,changed,ahead,usage=0){
  const U=GPUBufferUsage
  const make=n=>device.createBuffer({label,size:Math.max(16,n*words*4),usage:U.STORAGE|U.COPY_DST|U.COPY_SRC|usage})
  const most=Math.floor(Math.min(device.limits.maxStorageBufferBindingSize,device.limits.maxBufferSize)/(words*4))
  const small=Array.from({length:FEW+1},()=>[])
  let buffer=make(items),capacity=items,free=[[0,items]],used=0,top=0,given=false,coming=0
  function grow(least){
    // A device can allow less than a world needs. Whoever asks goes without.
    if(least>most)throw RangeError(label+' would need '+Math.round(least*words*4/2**20)+' MB, more than this device can bind')
    resize(Math.min(most,Math.max(least+coming,Math.ceil(Math.max(ahead(used)*AHEAD,capacity+Math.min(capacity*.6,Math.max(capacity/8,GROWTH/(words*4))))))))
  }
  function resize(next,empty=false){
    const old=buffer
    buffer=make(next)
    if(!empty){
      const encoder=device.createCommandEncoder()
      encoder.copyBufferToBuffer(old,0,buffer,0,Math.max(16,Math.min(capacity,next)*words*4))
      device.queue.submit([encoder.finish()])
    }
    const last=free.at(-1)
    if(last&&last[0]+last[1]===capacity){last[1]+=next-capacity;if(!last[1])free.pop()}
    else free.push([capacity,next-capacity])
    capacity=next
    device.queue.onSubmittedWorkDone().then(()=>old.destroy())
    changed()
  }
  // What is free at its end, where it can grow.
  const tail=()=>{const last=free.at(-1);return last&&last[0]+last[1]===capacity?last[1]:0}
  // The most that can be had in one piece.
  const largest=()=>Math.max(tail()+Math.max(0,most-capacity),...free.map(f=>f[1]))
  // All that is free in one list again, each piece as long as it can be. False if
  // no small one has been given back since the last time.
  function join(){
    if(!given)return false
    given=false
    small.forEach((list,n)=>{for(const at of list)free.push([at,n]);list.length=0})
    const all=free.sort((a,b)=>a[0]-b[0])
    free=[]
    for(const f of all){const last=free.at(-1);if(last&&last[0]+last[1]===f[0])last[1]+=f[1];else free.push(f)}
    const end=tail()
    if(end)top=capacity-end
    // (Whoever wants a small one again gets the first.)
    for(let i=free.length-(end?2:1);i>=0;i--)if(free[i][1]<=FEW)small[free[i][1]].push(free[i][0])
    free=free.filter((f,i)=>f[1]>FEW||end&&i===free.length-1)
    return true
  }
  const have=(at,n)=>{used+=n;top=Math.max(top,at+n);return at}
  // Where there is room for so many, or -1.
  function find(n){
    if(n<=FEW&&small[n].length)return have(small[n].pop(),n)
    for(let i=0;i<free.length;i++){
      const f=free[i]
      if(f[1]<n)continue
      const at=f[0]
      f[0]+=n;f[1]-=n
      if(!f[1])free.splice(i,1)
      return have(at,n)
    }
    for(let m=n+1;m<=FEW;m++)if(small[m].length){const at=small[m].pop();small[m-n].push(at+n);return have(at,n)}
    return -1
  }
  function take(n){
    if(!n)return 0
    let at=find(n)
    if(at<0&&join())at=find(n)
    if(at>=0)return at
    grow(capacity+n-tail())
    return find(n)
  }
  return {get buffer(){return buffer},get used(){return used},get largest(){return largest()},get top(){return top},get bytes(){return capacity*words*4},get size(){return capacity},take,
    // So many more are certain to come, or with a minus are here or will not.
    expect(n){coming+=n},
    // Several ranges at once: [where, how many] of each. The buffer is made
    // anew for all of them together. Where the device does not allow that much
    // the last ones get less.
    takeAll(sizes){
      const got=sizes.map(n=>[find(n),n])
      if(got.some(g=>g[0]<0)&&join())for(const g of got)if(g[0]<0)g[0]=find(g[1])
      const more=got.reduce((s,[at,n])=>at<0?s+n:s,0)
      if(more&&capacity+more-tail()<=most)grow(capacity+more-tail())
      for(const one of got)if(one[0]<0)one[0]=take(one[1]=Math.max(2,Math.min(one[1],largest())))
      return got
    },
    give(at,n){
      if(!n)return
      used-=n
      if(n<=FEW){
        small[n].push(at);given=true
        if(!used)join()
        return
      }
      let i=0
      while(i<free.length&&free[i][0]<at)i++
      free.splice(i,0,[at,n])
      if(i+1<free.length&&at+n===free[i+1][0]){free[i][1]+=free[i+1][1];free.splice(i+1,1)}
      if(i&&free[i-1][0]+free[i-1][1]===at){free[i-1][1]+=free[i][1];free.splice(i,1)}
      const last=free.at(-1)
      if(last&&last[0]+last[1]===capacity)top=last[0]
    },
    // Down to what is in use and a little, if that gives back enough.
    // loose: nobody needs what is in it any more, and all ranges are given back.
    fit(loose=false){
      join()
      const next=Math.max(items,Math.ceil((loose?used:top)*33/32))
      if(capacity-next<Math.max(capacity/8,GROWTH/4/(words*4)))return false
      if(loose){free=[[0,capacity]];used=top=0}
      resize(next,loose)
      return true
    },
    write(at,data){if(data.byteLength)device.queue.writeBuffer(buffer,at*words*4,data.buffer,data.byteOffset,data.byteLength)},
    destroy(){buffer.destroy()}}
}

const half=new Float32Array(1),bits=new Uint32Array(half.buffer)
export function toHalf(x){
  half[0]=x
  const b=bits[0],s=b>>>16&0x8000,e=(b>>>23&255)-112,m=b&0x7fffff
  if(e<=0)return e<-10?s:s|(m|0x800000)>>(14-e)
  if(e>=31)return s|0x7bff
  return s|e<<10|m>>13
}

// A browser looks over what an indirect draw or dispatch asks for in a step of
// its own, and builds that when the first of them comes: 74 and 25 ms on a
// first visit (Chrome, D3D12), in which no picture moves. So one of each, of
// nothing at all, goes ahead while the game is still loading.
const begun=new WeakSet()
export async function firstIndirect(device){
  if(begun.has(device))return
  begun.add(device)
  const label='virtual first',module=device.createShaderModule({label,code:`
@vertex fn nowhere()->@builtin(position) vec4f{return vec4f(0);}
@compute @workgroup_size(1) fn nothing(){}`}),format='depth16unorm',layout='auto'
  const [draw,step]=await Promise.all([
    device.createRenderPipelineAsync({label,layout,vertex:{module},depthStencil:{format,depthWriteEnabled:false,depthCompare:'always'}}),
    device.createComputePipelineAsync({label,layout,compute:{module}})])
  const empty=device.createBuffer({label,size:32,usage:GPUBufferUsage.INDIRECT|GPUBufferUsage.INDEX}),target=device.createTexture({label,size:[1,1],format,usage:GPUTextureUsage.RENDER_ATTACHMENT})
  const encoder=device.createCommandEncoder({label})
  const pass=encoder.beginRenderPass({label,colorAttachments:[],depthStencilAttachment:{view:target.createView(),depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}})
  pass.setPipeline(draw);pass.setIndexBuffer(empty,'uint32');pass.drawIndexedIndirect(empty,0);pass.end()
  const work=encoder.beginComputePass({label})
  work.setPipeline(step);work.dispatchWorkgroupsIndirect(empty,0);work.end()
  device.queue.submit([encoder.finish()])
  empty.destroy();target.destroy()
}

// ahead: how many times the triangles that are here are asked for. awaited: how
// many objects are on their way.
export async function virtualScene(device,{clusters=1<<10,instances=1<<10,ahead:times=()=>1,awaited=()=>0}={}){
  const changed=()=>{generation++},ahead=used=>used*Math.min(8,times()),expected=used=>used+awaited(),alone=()=>0
  let generation=0,revision=0
  const pools={
    clusters:pool(device,'Virtual clusters',CLUSTER_WORDS,clusters,changed,ahead),
    groups:pool(device,'Virtual groups',GROUP_WORDS,clusters>>2,changed,ahead),
    vertices:pool(device,'Virtual vertices',2,clusters*80,changed,ahead),
    triangles:pool(device,'Virtual triangles',1,clusters*96,changed,ahead),
    rows:pool(device,'Virtual attributes',LINE,clusters*100,changed,ahead),
    meshes:pool(device,'Virtual meshes',MESH_WORDS,256,changed,alone),
    levels:pool(device,'Virtual levels',LEVEL_WORDS,4096,changed,alone),
    instances:pool(device,'Virtual objects',INSTANCE_WORDS,instances,changed,expected),
    bones:pool(device,'Virtual bones',BONE_WORDS,256,changed,alone)}
  const stage=GPUShaderStage.COMPUTE
  const kinds={u:'uniform',r:'read-only-storage',w:'storage'}
  const layoutOf=types=>device.createBindGroupLayout({entries:[...types].map((t,binding)=>({binding,visibility:stage,buffer:{type:kinds[t]}}))})
  const layouts={spread:layoutOf('urwrrw'),cut:layoutOf('urrrrrwwr'),arrange:layoutOf('urwwwwr'),expand:layoutOf('urrrrrrw')}
  // The first three also as they run for the second time. They are compiled
  // while the game goes on loading, and nobody has to wait for them here: who
  // chooses before one of them is there has it made on the spot.
  const steps={},made=[]
  for(const [name,code] of Object.entries({spread:spreadShader,cut:cutShader,arrange:arrangeShader,expand:expandShader})){
    const module=device.createShaderModule({label:'virtual '+name,code}),layout=device.createPipelineLayout({bindGroupLayouts:[layouts[name]]})
    steps[name]=(name==='expand'?[false]:[false,true]).map(again=>{
      const what={label:'virtual '+name,layout,compute:{module,entryPoint:name,...again?{constants:{again:1}}:{}}},step={what,pipeline:null}
      made.push(device.createComputePipelineAsync(what).then(pipeline=>{step.pipeline=pipeline}))
      return step
    })
  }
  const ready=Promise.all(made)
  ready.catch(()=>{})
  // shapes: of each mesh by its number, for a view that reckons with what comes.
  const meshes=new Set(),shapes=[]
  const arrivals=createArrivals()
  // From x, y, z and a size to others, as nothing gets there by moving.
  const jumped=(x,y,z,size,X,Y,Z,now)=>(X-x)**2+(Y-y)**2+(Z-z)**2>NEARBY**2||now>size*2
  // The bin of every part of every model, one list for all views.
  // `table` counts their changes; views follow without new buffers as long
  // as there is room.
  let parts=[],bins=1,table=0
  const depthKinds=[],spare=new Map()
  const touch=()=>{revision++}

  // words: a cooked mesh; table: its attribute rows (table.js), `stride`
  // words each, after `extra` lines and the one with their box. The card
  // counts in lines of four words, and finds the box through the cluster.
  // same: a name for all that is in it, if it has one. What is there already is
  // not put there again, as of a model that a game loads for each place.
  // coming: what `expect` has given for it.
  const holding=new Map(),holds=same=>holding.has(same)
  const sizeOf=(v,table)=>({clusters:v.count,groups:v.groups.length/GROUP_WORDS,vertices:v.vertices.length/2,triangles:v.triangles.length,rows:table.length/LINE,levels:v.levels.length,meshes:1})
  const reckon=(size,sign)=>{for(const k in size)pools[k].expect(sign*size[k])}
  // Many are done in the time of one frame and have to wait for their turn. A
  // pool that is full by then is made anew for all of them and not for each: it
  // is some hundred megabytes, all of it is copied, and both are there meanwhile.
  function expect(words,table){
    const size=sizeOf(readVirtual(words),table)
    reckon(size,1)
    return size
  }
  // The clusters that have come since somebody last looked, [the first, how many]
  // for each mesh, once there is somebody (hidden-parts.js).
  const arrived={list:null}
  function addMesh(words,table,stride,extra=0,same=null,coming=null){
    if(coming)reckon(coming,-1)
    const had=same&&holding.get(same)
    if(had){had.holders++;return had}
    const v=readVirtual(words),size=coming??sizeOf(v,table),at={}
    try{for(const [k,n] of Object.entries(size))at[k]=pools[k].take(n)}catch(e){
      for(const [k,from] of Object.entries(at))pools[k].give(from,size[k])
      throw e
    }
    const records=v.clusters.slice()
    for(let b=0;b<records.length;b+=CLUSTER_WORDS){
      records[b+4]+=at.vertices;records[b+5]+=at.triangles
      records[b+6]=(records[b+6]&0xffff0000|records[b+7]&0xffff)>>>0;records[b+7]=at.rows+extra
      if(records[b+8]!==NONE)records[b+8]+=at.groups
      if(records[b+9]!==NONE)records[b+9]+=at.groups
    }
    pools.clusters.write(at.clusters,records)
    arrived.list?.push([at.clusters,v.count])
    const groups=v.groups.slice()
    for(let b=7;b<groups.length;b+=GROUP_WORDS)groups[b]+=at.clusters
    if(at.clusters+v.count>=1<<24)throw RangeError('Too many clusters for one world')
    pools.groups.write(at.groups,groups)
    const rows=new Uint32Array(v.vertices.length)
    for(let i=0;i<rows.length;i++)rows[i]=v.vertices[i]*stride/LINE+at.rows+extra+1
    pools.vertices.write(at.vertices,rows)
    pools.triangles.write(at.triangles,v.triangles)
    pools.rows.write(at.rows,table)
    const levels=new Uint32Array(v.levels.length*LEVEL_WORDS),f=new Float32Array(levels.buffer)
    v.levels.forEach((l,i)=>{
      levels.set([l.first+at.groups,l.count],i*4)
      f[i*4+2]=l.own;f[i*4+3]=Math.min(FAR,l.up)
    })
    pools.levels.write(at.levels,levels)
    // Those of its groups that the finest clusters are in come first.
    let finest=size.groups
    while(finest>1&&v.groupFloats[(finest-1)*GROUP_WORDS+5]>0)finest--
    const record=new Uint32Array(MESH_WORDS),r=new Float32Array(record.buffer)
    r.set(v.sphere);record.set([at.levels,v.levels.length,at.groups,finest],4)
    pools.meshes.write(at.meshes,record)
    let source=0,fine=0
    for(let c=0;c<v.count;c++)if(v.clusters[c*CLUSTER_WORDS+8]===NONE){fine++;source+=v.clusters[c*CLUSTER_WORDS+6]>>>16}
    const mesh={at,id:at.meshes,parts:v.parts,sphere:v.sphere,triangles:source,clusters:v.count,levels:v.levels.length,fine,groups:v.levels.reduce((n,l)=>n+Math.ceil(l.count/ITEM_GROUPS),0),
      bytes:words.byteLength+table.byteLength,size,same,holders:1}
    meshes.add(mesh);shapes[mesh.id]={sphere:v.sphere,tally:tally(v)}
    if(same)holding.set(same,mesh)
    touch()
    return mesh
  }
  function removeMesh(mesh){
    if(!meshes.has(mesh)||--mesh.holders)return
    meshes.delete(mesh);delete shapes[mesh.id];holding.delete(mesh.same)
    for(const [k,n] of Object.entries(mesh.size))pools[k].give(mesh.at[k],n)
    touch()
  }
  // What a bin's depth depends on (the kinds in shaders.js). parted: whether its
  // clusters are looked at part by part where a view asks for that (PARTED).
  function setBin(i,kind,parted=false){depthKinds[i]=kind|(parted?128:0);bins=Math.max(bins,i+1);table++;touch()}
  // Which bin draws each part of a mesh. The answer goes with its objects.
  function addModel(list){
    const at=spare.get(list.length)?.pop()??parts.length
    list.forEach((b,i)=>{parts[at+i]=b})
    bins=Math.max(bins,...list.map(b=>b+1))
    table++;touch()
    return at
  }
  function removeModel(at,length){
    if(!spare.has(length))spare.set(length,[])
    spare.get(length).push(at)
  }
  // Objects and bones as the card holds them. What changes in a frame is
  // written here and goes to the card in as few pieces as possible before
  // the next choice is made.
  const copyOf=(pool,words)=>{
    const dirty=[],copy={words:new Uint32Array(pool.size*words),reals:null,
      room(){
        if(copy.words.length>=pool.size*words)return
        const next=new Uint32Array(pool.size*words)
        next.set(copy.words)
        copy.words=next;copy.reals=new Float32Array(next.buffer)
      },
      stale(at,count){
        const last=dirty.at(-1)
        if(last&&last[1]===at)last[1]+=count;else dirty.push([at,at+count])
        touch()
      },
      flush(){
        if(!dirty.length)return
        dirty.sort((a,b)=>a[0]-b[0])
        let [from,to]=dirty[0]
        const send=()=>pool.write(from,copy.words.subarray(from*words,to*words))
        for(const [a,b] of dirty){
          if(a>to+64){send();from=a}
          to=Math.max(to,b)
        }
        send()
        dirty.length=0
      }}
    copy.reals=new Float32Array(copy.words.buffer)
    return copy
  }
  const objects=copyOf(pools.instances,INSTANCE_WORDS),bones=copyOf(pools.bones,BONE_WORDS)
  const flush=()=>{objects.flush();bones.flush()}
  // (Written out, for there can be a hundred thousand of them in one frame.)
  const rowsAt=(at,m,o=0)=>{
    const {reals}=objects,b=at*INSTANCE_WORDS
    reals[b]=m[o];reals[b+1]=m[o+4];reals[b+2]=m[o+8];reals[b+3]=m[o+12]
    reals[b+4]=m[o+1];reals[b+5]=m[o+5];reals[b+6]=m[o+9];reals[b+7]=m[o+13]
    reals[b+8]=m[o+2];reals[b+9]=m[o+6];reals[b+10]=m[o+10];reals[b+11]=m[o+14]
  }
  // A place that is no number, as physics that has gone wrong leaves it, or one
  // too far off for any: nothing of the thing is to be seen then, as when Three
  // draws it. On the card a single one of those would take all others with it.
  // So it is a thing without a size that stays where it was last.
  const isNumber=x=>x-x===0
  function sound(b,x=0,y=0,z=0){
    const r=objects.reals
    if(isNumber(r[b]+r[b+1]+r[b+2]+r[b+3]+r[b+4]+r[b+5]+r[b+6]+r[b+7]+r[b+8]+r[b+9]+r[b+10]+r[b+11]))return true
    r.fill(0,b,b+12)
    r[b+3]=x;r[b+7]=y;r[b+11]=z
    return false
  }
  // Is it a mirror image of its mesh? Then its triangles go the other way round.
  const over=b=>{
    const r=objects.reals
    return r[b]*(r[b+5]*r[b+10]-r[b+6]*r[b+9])-r[b+1]*(r[b+4]*r[b+10]-r[b+6]*r[b+8])+r[b+2]*(r[b+4]*r[b+9]-r[b+5]*r[b+8])<0
  }
  const wind=b=>{const w=objects.words;w[b+18]=(w[b+18]&~TURNED|(over(b)?TURNED:0))>>>0}
  // Objects: {mesh, model, count, matrices (16 floats each, column major),
  // flags, reach (metres, 0 for no end), tints (3 floats each) or null,
  // own (up to fifteen lists of a number each, whole ones in a Uint32Array), ease: false for what ends at once,
  // or the share of its reach at which it starts to shrink away where that is
  // not the usual one, kept as a negative `full`}. Of a posed object the matrix is
  // that of its scale alone. turned: all of them are mirror images (true) or none
  // (false), or each goes by its own matrix. Returns what takes them away. counts: how many belong
  // together, of what comes in one go and leaves in parts. Then it is a list, one
  // for each of these parts, and costs a fraction of as many calls. hidden: they
  // are there, but no view shows them before `showObjects`.
  function addObjects({mesh,model,count,counts=null,matrices,flags=0,reach=0,reaches=null,tints=null,full=0,slack=0,ease=true,own=null,turned=null,hidden=false}){
    if(!count)return counts?counts.map(()=>null):null
    const step=flags&PAIRED||own?.length>4?2:1,at=pools.instances.take(count*step)
    objects.room()
    const {words:mirror,reals}=objects,wide=step*INSTANCE_WORDS,first=at*INSTANCE_WORDS,end=first+count*wide
    const live=(LIVE|flags)>>>0,word=hidden?flags>>>0:live,sign=ease?1:-1,whole=toHalf(full||(ease===true?0:-ease)),loose=toHalf(slack)<<16
    for(let b=first,i=0,m=0,t=0;b<end;b+=wide,i++,m+=16,t+=3){
      rowsAt(b/INSTANCE_WORDS,matrices,m)
      mirror[b+12]=mesh.id;mirror[b+13]=model;mirror[b+14]=word
      reals[b+15]=sound(b)?stretchOf(matrices,m):0
      reals[b+16]=(reaches?reaches[i]:reach)*sign
      mirror[b+17]=tints?(toHalf(tints[t])|toHalf(tints[t+1])<<16)>>>0:0x3c003c00
      mirror[b+18]=((tints?toHalf(tints[t+2]):0x3c00)|loose|((turned??over(b))?TURNED:0))>>>0
      mirror[b+19]=whole
      mirror[b+20]=mirror[b+21]=mirror[b+22]=mirror[b+23]=0
    }
    if(step===2)for(let b=first;b<end;b+=wide){mirror.copyWithin(b+INSTANCE_WORDS,b,b+12);mirror.fill(0,b+INSTANCE_WORDS+12,b+wide)}
    own?.forEach((list,k)=>{
      if(!list)return
      const into=list instanceof Uint32Array?mirror:reals
      for(let b=first+OWN_WORDS[k],i=0;b<end;b+=wide,i++)into[b]=list[i]
    })
    objects.stale(at,count*step)
    const turns=turned===null,all={at,count:count*step,step,flags:live,mesh,turns}
    if(hidden)arrivals.hold(all);else arrivals.add(all)
    if(!counts)return all
    let from=at
    return counts.map(n=>{
      if(!n)return null
      const one={at:from,count:n*step,step,flags:live,mesh,turns}
      from+=n*step
      return one
    })
  }
  // A new place for object `i` of a handle, and where it was a frame ago
  // if it was placed with room for that. sphere: around a pose, in the
  // world. Column-major, sixteen floats each.
  function moveObject(handle,i,matrix,before=null,sphere=null){
    if(!(i*handle?.step<handle?.count))return
    const at=handle.at+i*handle.step,b=at*INSTANCE_WORDS,{reals}=objects,x=reals[b+3],y=reals[b+7],z=reals[b+11]
    rowsAt(at,matrix)
    const size=sound(b,x,y,z)?stretchOf(matrix):0
    if(handle.turns)wind(b)
    if(sphere?jumped(reals[b+20],reals[b+21],reals[b+22],reals[b+15],sphere[0],sphere[1],sphere[2],size)
      :jumped(x,y,z,reals[b+15],reals[b+3],reals[b+7],reals[b+11],size))arrivals.came(handle,1,at,handle.step)
    if(before&&handle.step===2){
      rowsAt(at+1,before)
      if(!sound(b+INSTANCE_WORDS))reals.copyWithin(b+INSTANCE_WORDS,b,b+12)
    }
    reals[b+15]=size
    if(sphere&&isNumber(sphere[0]+sphere[1]+sphere[2]+sphere[3]))reals.set(sphere,b+20)
    objects.stale(at,handle.step)
  }
  // All objects of a handle in one go, for hosts that move every one of them
  // in every frame. matrices: sixteen floats each, in the space of `world`
  // (sixteen floats) if that is given. Where each was is kept beside it.
  function moveAll(handle,matrices,world=null,n=handle.count/handle.step){
    const {at,count,step}=handle,{reals}=objects,w=world
    let jumps=0
    for(let i=0,b=at*INSTANCE_WORDS,m=0;i<n;i++,b+=step*INSTANCE_WORDS,m+=16){
      if(step===2)reals.copyWithin(b+INSTANCE_WORDS,b,b+12)
      const x=reals[b+3],y=reals[b+7],z=reals[b+11]
      let most=0
      for(let c=0;c<4;c++){
        const x=matrices[m+c*4],y=matrices[m+c*4+1],z=matrices[m+c*4+2],t=c===3?1:0
        const X=w?w[0]*x+w[4]*y+w[8]*z+w[12]*t:x,Y=w?w[1]*x+w[5]*y+w[9]*z+w[13]*t:y,Z=w?w[2]*x+w[6]*y+w[10]*z+w[14]*t:z
        reals[b+c]=X;reals[b+4+c]=Y;reals[b+8+c]=Z
        if(c<3)most=Math.max(most,X*X+Y*Y+Z*Z)
      }
      most=sound(b,x,y,z)?Math.sqrt(most):0
      if(handle.turns)wind(b)
      if(jumped(x,y,z,reals[b+15],reals[b+3],reals[b+7],reals[b+11],most))jumps++
      reals[b+15]=most
    }
    arrivals.came(handle,jumps)
    objects.stale(at,count)
  }
  // Where they are is where they were.
  function settle({at,count,step}){
    if(step!==2)return
    for(let b=at*INSTANCE_WORDS,end=(at+count)*INSTANCE_WORDS;b<end;b+=2*INSTANCE_WORDS)objects.reals.copyWithin(b+INSTANCE_WORDS,b,b+12)
    objects.stale(at,count)
  }
  // Room beside each for where it was a frame ago (`moveObject`, `moveAll`), for
  // what begins to move in a model that was made for what stands still. True if
  // its records lie elsewhere now. Where the device has no room for that they go on
  // without it.
  function pairObjects(handle){
    if(!handle?.count||handle.flags&PAIRED)return false
    const {at,count,step}=handle,n=count/step
    let to=at
    if(step!==2)try{to=pools.instances.take(n*2)}catch(e){if(e instanceof RangeError)return false;throw e}
    objects.room()
    const {words}=objects
    // (Written out, for there can be a hundred thousand of them in one frame.)
    for(let i=0;i<n;i++){
      const a=(at+i*step)*INSTANCE_WORDS,b=(to+i*2)*INSTANCE_WORDS,c=b+INSTANCE_WORDS
      if(to!==at)for(let k=0;k<INSTANCE_WORDS;k++){words[b+k]=words[a+k];words[c+k]=0;words[a+k]=0}
      for(let k=0;k<12;k++)words[c+k]=words[b+k]
      words[b+14]=(words[b+14]|PAIRED)>>>0
    }
    handle.flags=(handle.flags|PAIRED)>>>0
    if(to!==at){
      objects.stale(at,count)
      pools.instances.give(at,count)
      Object.assign(handle,{at:to,count:n*2,step:2})
      arrivals.shifted(handle)
    }
    objects.stale(to,n*2)
    return to!==at
  }
  // They have been turned over: mirror images from now on, or no more.
  function turnOver(handle,is){
    if(!handle?.count)return
    for(let i=0,b=handle.at*INSTANCE_WORDS+18;i<handle.count;i+=handle.step,b+=handle.step*INSTANCE_WORDS)objects.words[b]=(is?objects.words[b]|TURNED:objects.words[b]&~TURNED)>>>0
    objects.stale(handle.at,handle.count)
  }
  // The same objects in another model of the same mesh, which has them stand still
  // or move (`addModel`).
  function intoModel(handle,model,flags){
    const other=had=>(had&~(STILL|MOVING)|flags&(STILL|MOVING))>>>0,{words}=objects
    arrivals.remove(handle)
    handle.flags=other(handle.flags)
    arrivals.add(handle)
    for(let i=0,b=handle.at*INSTANCE_WORDS;i<handle.count;i+=handle.step,b+=handle.step*INSTANCE_WORDS){
      words[b+13]=model
      words[b+14]=other(words[b+14])
    }
    objects.stale(handle.at,handle.count)
  }
  // Those of `to` stand where those of `from` do, which are about to be removed:
  // the next move takes them on from there.
  function carryOn(from,to){
    const {words}=objects,n=Math.min(from.count/from.step,to.count/to.step)
    for(let i=0;i<n;i++){
      const a=(from.at+i*from.step)*INSTANCE_WORDS,b=(to.at+i*to.step)*INSTANCE_WORDS
      for(let k=0;k<12;k++)words[b+k]=words[a+k]
      words[b+15]=words[a+15]
    }
    objects.stale(to.at,to.count)
  }
  // Three floats each.
  function tintAll({at,count,step},tints,n=count/step){
    for(let i=0,b=at*INSTANCE_WORDS;i<n;i++,b+=step*INSTANCE_WORDS){
      objects.words[b+17]=(toHalf(tints[i*3])|toHalf(tints[i*3+1])<<16)>>>0
      objects.words[b+18]=(toHalf(tints[i*3+2])|objects.words[b+18]&0xffff0000)>>>0
    }
    objects.stale(at,count)
  }
  // New numbers of their own, from the `from`th on: {size, whole, at(i, k)}.
  function ownAll({at,count,step},from,{size,whole,at:read},n=count/step){
    const into=whole?objects.words:objects.reals
    for(let i=0,b=at*INSTANCE_WORDS;i<n;i++,b+=step*INSTANCE_WORDS)
      for(let k=0;k<size;k++)into[b+OWN_WORDS[from+k]]=read(i,k)
    objects.stale(at,count)
  }
  // How they lie on what is under them, for all of a handle (layers.js): in
  // the upper half of the word that begins with how far they are drawn in
  // full, and in some bits of their flags.
  function layObjects(handle,{word,rest}){
    const lay=flags=>(flags&~(LAID<<LAID_AT)|rest<<LAID_AT)>>>0
    handle.flags=lay(handle.flags)
    for(let i=0,b=handle.at*INSTANCE_WORDS;i<handle.count;i+=handle.step,b+=handle.step*INSTANCE_WORDS){
      objects.words[b+14]=lay(objects.words[b+14])
      objects.words[b+19]=(objects.words[b+19]&0xffff|word<<16)>>>0
    }
    objects.stale(handle.at,handle.count)
  }
  // A mesh in some place that is never drawn, only looked at.
  function addTwin(mesh,matrix){
    const at=pools.instances.take(1),b=at*INSTANCE_WORDS
    objects.room()
    objects.words.fill(0,b,b+INSTANCE_WORDS)
    rowsAt(at,matrix)
    const there=sound(b)
    if(mesh){
      objects.words[b+12]=mesh.id
      objects.reals[b+15]=there?stretchOf(matrix):0
    }
    objects.stale(at,1)
    return {at}
  }
  const moveTwin=({at},matrix)=>{rowsAt(at,matrix);sound(at*INSTANCE_WORDS);objects.stale(at,1)}
  const removeTwin=({at})=>pools.instances.give(at,1)
  const recordOf=i=>objects.reals.subarray(i*INSTANCE_WORDS,(i+1)*INSTANCE_WORDS)
  // Around all the objects of a handle, where they are in the world: x, y, z,
  // radius, and the scale of the largest. Plain numbers, there can be 100,000.
  function ballOf({at,count,step,mesh:{sphere}}){
    const {reals}=objects,sx=sphere[0],sy=sphere[1],sz=sphere[2],sr=sphere[3],wide=step*INSTANCE_WORDS
    let ax=Infinity,ay=Infinity,az=Infinity,bx=-Infinity,by=-Infinity,bz=-Infinity,most=0
    for(let b=at*INSTANCE_WORDS,end=(at+count)*INSTANCE_WORDS;b<end;b+=wide){
      const s=reals[b+15],r=sr*s
      const x=reals[b]*sx+reals[b+1]*sy+reals[b+2]*sz+reals[b+3],y=reals[b+4]*sx+reals[b+5]*sy+reals[b+6]*sz+reals[b+7],z=reals[b+8]*sx+reals[b+9]*sy+reals[b+10]*sz+reals[b+11]
      if(count===step)return [x,y,z,r,s]
      if(s>most)most=s
      if(x-r<ax)ax=x-r
      if(y-r<ay)ay=y-r
      if(z-r<az)az=z-r
      if(x+r>bx)bx=x+r
      if(y+r>by)by=y+r
      if(z+r>bz)bz=z+r
    }
    return [(ax+bx)/2,(ay+by)/2,(az+bz)/2,Math.hypot(bx-ax,by-ay,bz-az)/2,most]
  }
  // One object of a handle once more, by itself and as it is at this moment. It
  // stands still, and nobody sees it before `showObjects`.
  function copyObject({at,step,flags,mesh,turns},i){
    const to=pools.instances.take(step),b=to*INSTANCE_WORDS,from=(at+i*step)*INSTANCE_WORDS
    objects.room()
    const {words}=objects
    words.copyWithin(b,from,from+step*INSTANCE_WORDS)
    if(flags&PAIRED)words.copyWithin(b+INSTANCE_WORDS,b,b+12)
    words[b+14]=(flags&~LIVE)>>>0
    objects.stale(to,step)
    const one={at:to,count:step,step,flags,mesh,turns}
    arrivals.hold(one)
    return one
  }
  // Which of the first `shown` of them are taken away by what `moveAll` is about to
  // set (exchange.js)? Their numbers.
  const leaving=({at,step,flags,mesh:{sphere}},shown,left,matrices,world,box)=>takenAway({reals:objects.reals,at,step,words:INSTANCE_WORDS,paired:!!(flags&PAIRED),sphere},shown,left,matrices,world,box)
  // Only the first `n` of them are there.
  function showFirst(handle,n){
    let more=0
    for(let i=0;i<handle.count/handle.step;i++){
      const w=(handle.at+i*handle.step)*INSTANCE_WORDS+14
      if(i<n&&!(objects.words[w]&LIVE))more++
      objects.words[w]=i<n?handle.flags:handle.flags&~LIVE
    }
    arrivals.came(handle,more)
    objects.stale(handle.at,handle.count)
  }
  // Room for `count` bones, now and a frame ago.
  const addBones=count=>{const at=pools.bones.take(count*2);bones.room();return {at,count,side:0}}
  const removeBones=pose=>pools.bones.give(pose.at,pose.count*2)
  // Where to put the bones of this frame: rows of a matrix into the world,
  // twelve floats a bone. What was there stays as the frame before.
  function nextBones(pose){
    pose.side^=1
    const at=pose.at+pose.side*pose.count
    bones.stale(at,pose.count)
    return bones.reals.subarray(at*BONE_WORDS,(at+pose.count)*BONE_WORDS)
  }
  // From which bone of the list on that will be, for whoever makes them before that.
  const comingBones=pose=>pose.at+(pose.side^1)*pose.count
  // An object takes a pose: its bones, a sphere around it in the world, and
  // the largest scale of any bone. False if those are nowhere (`sound`).
  // even: what its own scale does to normals that bones have turned (adopt.js).
  function poseObject(handle,pose,sphere,scale,even=null){
    const b=handle.at*INSTANCE_WORDS,{words,reals}=objects,found=isNumber(sphere[0]+sphere[1]+sphere[2]+sphere[3]+scale)
    if(!found){sphere=[reals[b+20],reals[b+21],reals[b+22],0];scale=0}
    if(jumped(reals[b+20],reals[b+21],reals[b+22],reals[b+15],sphere[0],sphere[1],sphere[2],scale))arrivals.came(handle,1)
    words[b]=(pose.at+pose.side*pose.count)*3;words[b+1]=(pose.at+(pose.side^1)*pose.count)*3
    if(even)reals.set(even,b+2)
    reals[b+15]=scale
    reals.set(sphere,b+20)
    objects.stale(handle.at,1)
    return found
  }
  // Leave a handle's objects out for a while, or bring them back.
  function showObjects(handle,shown){
    for(let i=0;i<handle.count;i+=handle.step)objects.words[(handle.at+i)*INSTANCE_WORDS+14]=shown?handle.flags:handle.flags&~LIVE
    if(shown)arrivals.came(handle,handle.count/handle.step)
    objects.stale(handle.at,handle.count)
  }
  // Into another of the sets that a view can leave out (`without`).
  function putInto(handle,set){
    const other=flags=>(flags&~(31<<SETS)|set<<SETS)>>>0
    if(other(handle.flags)===handle.flags)return
    arrivals.remove(handle)
    handle.flags=other(handle.flags)
    arrivals.add(handle)
    for(let i=0;i<handle.count;i+=handle.step){const w=(handle.at+i)*INSTANCE_WORDS+14;objects.words[w]=other(objects.words[w])}
    objects.stale(handle.at,handle.count)
  }
  function removeObjects(handle){
    // Gone already: another may be in its place.
    if(!handle?.count)return
    objects.words.fill(0,handle.at*INSTANCE_WORDS,(handle.at+handle.count)*INSTANCE_WORDS)
    objects.stale(handle.at,handle.count)
    pools.instances.give(handle.at,handle.count)
    arrivals.remove(handle)
    handle.count=0
  }

  // The lists of all views, each a range of buffers they share (shaders.js
  // says why). They grow with what is in them, so what a view has chosen
  // stays. Of `counts`, `bins` and `draws` every view has an equal part, by
  // its number; which bin draws which part of a model is the same for all.
  const U=GPUBufferUsage,relaid=()=>{laid++}
  let laid=0
  const lists={visible:pool(device,'Virtual visible',4,1<<12,relaid,alone),items:pool(device,'Virtual items',2,1<<12,relaid,alone),indices:pool(device,'Virtual indices',1,1<<16,relaid,alone,U.INDEX)}
  const numbered=[],fixed={},sent=new Uint32Array(ALL_WORDS),sentReals=new Float32Array(sent.buffer),returned=[]
  const viewsBuffer=device.createBuffer({label:'Virtual views',size:ALL_WORDS*4,usage:U.UNIFORM|U.COPY_DST})
  let tabled=-1,places={views:0,bins:0,parts:0},groups=null,grouped='',passes=0,chosen=0,ordered=new Uint32Array(0)
  function models(){
    if(tabled===table&&numbered.length<=places.views)return
    tabled=table
    if(bins>places.bins||parts.length>places.parts||numbered.length>places.views){
      const room=(n,had,least=64)=>n>had?Math.max(least,2**Math.ceil(Math.log2(n*1.25))):had
      places={views:room(numbered.length,places.views,8),bins:room(bins,places.bins),parts:room(parts.length,places.parts)}
      // Something may still be drawn from the old ones in this frame.
      const old=Object.values(fixed),make=(name,words,usage=0)=>{fixed[name]=device.createBuffer({label:'Virtual '+name,size:Math.max(16,words*4),usage:U.STORAGE|U.COPY_DST|U.COPY_SRC|usage})}
      device.queue.onSubmittedWorkDone().then(()=>old.forEach(b=>b.destroy()))
      make('counts',places.views*COUNTS)
      make('bins',places.views*(HEAD+places.bins*SHELVES*2))
      make('draws',places.views*(places.bins+BLOCKS)*5,U.INDIRECT)
      make('parts',places.parts)
      make('order',places.bins)
      laid++
      for(const view of numbered)view?.anew()
    }
    const of=i=>depthKinds[i]??OTHER,order=Uint32Array.from({length:bins},(_,i)=>i).sort((a,b)=>(of(a)&127)-(of(b)&127)||a-b)
    const placed=new Uint32Array(bins)
    ordered=order
    order.forEach((b,i)=>{placed[b]=i})
    device.queue.writeBuffer(fixed.parts,0,Uint32Array.from(parts,b=>placed[b]))
    device.queue.writeBuffer(fixed.order,0,order.map(b=>b|of(b)<<24))
  }
  function bind(){
    if(grouped===(grouped=generation+' '+laid))return
    const g=(layout,...list)=>device.createBindGroup({layout,entries:list.map((buffer,binding)=>({binding,resource:{buffer}}))})
    const p=pools,of=(name,...rest)=>g(layouts[name],viewsBuffer,p.instances.buffer,fixed.counts,...rest)
    const items=lists.items.buffer,visible=lists.visible.buffer
    groups={spread:of('spread',p.meshes.buffer,p.levels.buffer,items),
      cut:of('cut',p.clusters.buffer,p.groups.buffer,items,visible,fixed.bins,fixed.parts),
      arrange:of('arrange',fixed.bins,fixed.draws,items,fixed.order),
      expand:of('expand',p.clusters.buffer,p.triangles.buffer,visible,fixed.bins,lists.indices.buffer)}
  }
  const common={from:{},had:none(),size:none(),parts:new Map(),users:0,peak:none(),calm:0,turns:0}
  function divide(jobs){
    const pieces=jobs.filter(j=>j.needs)
    if(!pieces.length)return jobs
    const {parts,size,peak}=common,at=none(),now=[]
    for(const {view,needs,guessed} of pieces){
      parts.delete(view)
      if(guessed)for(const k in peak)peak[k]=Math.max(peak[k],needs[k])
    }
    for(const p of parts.values())for(const k in at)at[k]=Math.max(at[k],p.at[k]+p.size[k])
    for(const job of pieces){
      const {view,needs}=job,fits=()=>Object.keys(at).every(k=>at[k]+needs[k]<=size[k])
      // The first of all is drawn right away. It gets what others have there
      // for later, and they choose again then.
      if(!fits()&&(job===jobs[0]||!now.length&&!parts.size)){
        for(const other of [...parts.keys()])other.leave()
        for(const k in at){at[k]=0;if(size[k]<needs[k])size[k]=Math.min(caps[k],Math.ceil(needs[k]/grain(k))*grain(k))}
      }
      // They come in the order in which they are drawn. One that has no room
      // beside those before it chooses when it is its turn, and so do all
      // after it.
      if(!fits())break
      parts.set(view,{at:{...at},size:{...needs}});now.push(job)
      for(const k in at)at[k]+=needs[k]
    }
    for(const job of pieces.slice(now.length))job.view.putOff(job)
    // What is left over they get as well, for it may be more than expected.
    if(now.length)for(const k in at){
      const more=1+(size[k]-at[k])/now.reduce((s,j)=>s+j.needs[k],0)
      let next=parts.get(now[0].view).at[k]
      for(const {view,needs,wish} of now){
        const part=parts.get(view)
        part.at[k]=next
        next+=part.size[k]=Math.max(needs[k],Math.min(wish[k],Math.floor(needs[k]*more)))
      }
    }
    return jobs.filter(j=>!j.needs||now.includes(j))
  }
  // A new frame: what was chosen in the last one has been drawn. What nobody
  // has needed for half a minute goes back.
  function turn(){
    for(const view of [...common.parts.keys()])view.leave()
    if(++common.calm<1800)return
    for(const k in common.size)if(common.peak[k]<common.size[k]*.4)common.size[k]=Math.max(2,Math.ceil(common.peak[k]/grain(k))*grain(k))
    common.calm=0;common.peak=none()
  }
  // The lists of those that are about to choose, as long as they want them by
  // now. All at once: the buffer they are in would be made anew for one after
  // the other, and the card holds all of those until the frame is drawn (scene
  // checker, G21).
  function seat(jobs){
    const owners=[...new Set(jobs.map(j=>j.view.own))],changed=new Set()
    for(const k in lists){
      const asking=owners.filter(o=>o.size[k]!==o.had[k]).sort((a,b)=>b.size[k]-a.size[k])
      if(!asking.length)continue
      for(const o of asking)lists[k].give(o.from[k],o.had[k])
      lists[k].takeAll(asking.map(o=>o.size[k])).forEach(([at,n],i)=>{const o=asking[i];o.from[k]=at;o.had[k]=o.size[k]=n;changed.add(o)})
    }
    for(const o of changed)o.turns++
    // Less than it asked for? Then its parts end earlier too.
    for(const {at,size} of common.parts.values())for(const k in at){
      at[k]=Math.min(at[k],common.had[k]-2);size[k]=Math.min(size[k],common.had[k]-at[k])
    }
    for(const {view:{room},words,threads} of jobs)words.set([Math.min(room.items,threads.items+1),Math.min(room.visible,threads.visible),room.indices],ROOM)
  }
  // What several views have prepared (view.prepare), in one pass. The lamps
  // are the same for all that is drawn for one eye.
  function choose(jobs){
    jobs=divide(jobs)
    seat(jobs)
    while(jobs.length){
      const [first]=jobs,own=first.bulbs*4,now=jobs.filter(j=>j===first||j.bulbs===first.bulbs&&!j.lamps.subarray(0,own).some((x,i)=>x!==first.lamps[i])).slice(0,AT_ONCE)
      jobs=jobs.filter(j=>!now.includes(j))
      send(now)
    }
  }
  function send(jobs){
    flush();bind()
    passes++;chosen+=jobs.length
    // Those that may have to choose again come first.
    jobs.sort((a,b)=>b.rounds-a.rounds)
    let cuts=0,expands=0
    sentReals.set(jobs[0].lamps.subarray(0,jobs[0].bulbs*4),LAMPS_AT)
    jobs.forEach((job,i)=>{
      const at=VIEWS_AT+i*VIEW_WORDS,{items,visible,indices,bins,draws,counts}=job.view.places
      sent.set(job.words,at)
      sent.set([items,visible,indices,bins,draws,counts,cuts,expands],at+OWN)
      cuts+=Math.ceil(job.threads.items/(64/ITEM_GROUPS));expands+=Math.ceil(job.threads.visible/EXPANDS)
      job.cuts=cuts
    })
    // As many side by side as a dispatch may have, or few enough that no row of
    // them is left half empty.
    const across=n=>n?Math.ceil(n/Math.ceil(n/device.limits.maxComputeWorkgroupsPerDimension)):1
    sent.set([jobs.length,across(cuts),across(expands)],0)
    device.queue.writeBuffer(viewsBuffer,0,sent,0,VIEWS_AT+jobs.length*VIEW_WORDS)
    const encoder=device.createCommandEncoder({label:'virtual cut'})
    for(const {view,words} of jobs)if(words[FLAGS]&TOUCHES)clearMarks(encoder,fixed.bins,view.marks.at)
    const pass=encoder.beginComputePass({label:'virtual cut'})
    // Nothing may be there yet, and browsers complain of no threads.
    const step=(name,again,n,row,views=1)=>{
      if(!n)return
      const s=steps[name][+again]
      pass.setPipeline(s.pipeline??=device.createComputePipeline(s.what));pass.setBindGroup(0,groups[name])
      pass.dispatchWorkgroups(Math.min(n,row),Math.ceil(n/row),views)
    }
    for(let k=0;k<=jobs[0].rounds;k++){
      const some=jobs.filter(j=>j.rounds>=k)
      step('spread',k>0,Math.ceil(pools.instances.top/64),ROW,some.length)
      step('cut',k>0,some.at(-1).cuts,sent[1])
      step('arrange',k>0,some.length,AT_ONCE)
    }
    step('expand',false,expands,sent[2])
    pass.end()
    const heard=count(encoder,jobs.filter(j=>j.read))
    device.queue.submit([encoder.finish()])
    heard()
  }
  // The counts of some views on their way back, once this has been submitted.
  // Of each: its view, and the ticket it gets back with the counts.
  function count(encoder,list){
    if(!list.length)return ()=>null
    const reader=returned.pop()??device.createBuffer({label:'Virtual counts',size:AT_ONCE*COUNTS*4,usage:U.MAP_READ|U.COPY_DST})
    const mine=list.map(({view,ticket=null},i)=>{
      encoder.copyBufferToBuffer(fixed.counts,view.places.counts*4,reader,i*COUNTS*4,COUNTS*4)
      return view.expect(ticket)
    })
    return async()=>{
      const gone=reader.mapAsync(GPUMapMode.READ).then(()=>false,()=>true),failed=await gone
      const all=failed?null:new Uint32Array(reader.getMappedRange().slice(0))
      if(all){reader.unmap();returned.push(reader)}
      return mine.map((hear,i)=>hear(all?.subarray(i*COUNTS,(i+1)*COUNTS)??null))
    }
  }

  // A camera's own lists. Sizes start modest and follow what is needed;
  // `counts` of a few frames ago say how much that was. With a budget of
  // triangles, or where the device allows no longer lists, the error
  // allowed is raised until the view fits. It moves a little a frame, and
  // as every version slides into the next, that is not seen either.
  //
  // ample: so many triangles show all there is to see in such a view, 0 for
  // no such number. With more of them the error allowed grows as well, but
  // only as fast as they do: `give`, up to `coarsest`. Half as much again for
  // three times too many, say. With fewer it shrinks, down to `finest`, for there
  // is room to show more. What cannot become simpler does not count.
  // In the map of a lamp only what the map itself allows grows so: a shadow
  // from a coarser version than the eye is shown would fall on that version.
  const most=Math.min(device.limits.maxStorageBufferBindingSize,device.limits.maxBufferSize)
  const caps={visible:Math.min(2**24,Math.floor(most/16)),items:Math.floor(most/8),indices:Math.floor(most/4)}
  const bytesOf=({visible,items,indices})=>+((visible*16+items*8+indices*4)/2**20).toFixed(1)
  // In what steps they grow.
  const grain=k=>k==='indices'?2**18:8192
  // A sudden look at another place asks for much more than the last one did.
  // So there is room for all there is from the start, up to `visible` clusters,
  // `items` and `indices` (corners, of which there are many more, see `again` in
  // shaders.js), and beyond that for what the counts say. A small world has short
  // lists, an empty one none. What comes all at once has room before it has been
  // counted (`reckon`). foresight: false to do without that. once: what it
  // chooses is drawn once, before anything else is chosen for the same place in
  // a frame, and never again (`common`). Whoever draws says when that is over
  // (view.leave, turn).
  function createView({visible=1<<18,items=1<<18,indices=1<<20,budget=0,foresight=true,once=false,regrown=null}={}){
    const start={visible:Math.min(visible,caps.visible),items:Math.min(items,caps.items),indices:Math.min(indices,caps.indices)}
    const strain=new Float32Array(24)
    const floor=none()
    // The last cuts that were counted, the latest first, and those that are
    // being counted, each with the largest object that has been added since.
    // `mine.largest`: the largest that none of them knows of yet. `total`,
    // `come`: the most that this view can be asked for, every object it shows at
    // its finest, and the same of all that has come so far.
    const known=[],asked=new Set(),mine={flags:0,without:0,largest:none()}
    let {total,come}=arrivals.sums(mine)
    arrivals.watch(mine)
    // Whoever had this number before has left its counts behind.
    let counted=true
    // How many of the next choices are not to rely on what they expect.
    let wary=0
    const marks=new Set()
    let threads={items:0,visible:0},peak={},quiet=0,at24=0,seen=-1,last=null,lastLamps=null,lastRevision=-1,unread=null,ampleAt=0,closed=false,rounds=0,guess=null,latest=null
    // How long its lists are to be, and its parts of them: where they begin, and
    // how long they are now.
    const size={visible:2,items:2,indices:2},own=once?common:{from:{},had:none(),size,turns:0}
    if(once&&!common.users++)Object.assign(common.size,size)
    const words=new Uint32Array(VIEW_WORDS),f=new Float32Array(words.buffer),lamp=new Float32Array(LAMPS*4)
    const number=numbered.includes(null)?numbered.indexOf(null):numbered.length
    // As long as a list can become now, beside those of the other views.
    const roomFor=k=>Math.min(caps[k],Math.max(own.had[k],lists[k].largest))
    const view=numbered[number]={own,get generation(){return own.turns},get size(){return size},counts:null,cuts:0,kept:0,checked:0,overflow:0,holes:0,loosen:1,give:1,ample:0,finest:1,coarsest:2,piece:false,get budget(){return budget},set budget(n){budget=n},
      get buffers(){return {visible:lists.visible.buffer,items:lists.items.buffer,indices:lists.indices.buffer,...fixed}},
      // Of lists that are its own.
      get megabytes(){return once?0:bytesOf(own.had)},
      // How much of each of them it has at the moment, and where its own part
      // begins, in entries: words, for `counts` and `bins`.
      get room(){return once?common.parts.get(view)?.size??none():own.had},
      // How many of its items and clusters the last choice had threads for.
      get threads(){return threads},
      get places(){
        const {from}=own,part=once?common.parts.get(view)?.at??none():none()
        return {visible:from.visible+part.visible,items:from.items+part.items,indices:from.indices+part.indices,counts:number*COUNTS,bins:number*(HEAD+places.bins*SHELVES*2),draws:number*(places.bins+BLOCKS)}
      },
      // Where the tiles of a map are marked that it touches, in bytes.
      marks:{get buffer(){return fixed.bins},get at(){return number*(HEAD+places.bins*SHELVES*2)*4}},
      anew(){last=null},
      // What it has chosen has been drawn, or somebody else needs the room.
      leave(){if(common.parts.delete(view))last=null},
      // Nobody will look for long. Its lists go back, and when it chooses again
      // it has new ones, as long as these were.
      rest(){
        view.leave()
        if(once||!own.had.items)return
        last=null
        for(const k in own.had){lists[k].give(own.from[k],own.had[k]);own.had[k]=0}
      },
      // It is to choose again when it is drawn, as if it had not.
      putOff({words,ticket,sure}){
        last=null
        if(words[ANEW])counted=true
        if(unread===ticket)unread=null
        view.cuts--
        if(!sure)view.checked--
      },
      // {planes (up to 16 of [x, y, z, w], positive inside), kept (four
      // planes around what need not be drawn again, or null), front (a plane
      // whose distance orders near and far), eye, scale
      // (pixels a unit at distance one, over the error allowed, or zero),
      // still (least error, a length), texel (the same, for a map that
      // holds no more, however near a lamp is), light, lightScale, sight and
      // soft (four planes around what the eye sees, or null, and how much
      // error a caster may have for every unit it is outside), near, focus,
      // full, least, flags, without (a bit for every set left out), lamps
      // (x, y, z and a weight from 0 to 1 of each, up to 256), piece (of a map that is
      // kept; the next choice is for another piece of it), mark (whatever the
      // caller wants to hear again if there was no room for all of it), enough
      // (as many triangles as such a piece can show: with more of them it is
      // coarser at once, up to `coarsest`), spread (how far from `eye` the
      // cameras are that it stands for, if they are several), entire (all
      // of a kept map, not a piece)}.
      // Submits the choice unless nothing it depends on has changed.
      run(inputs){
        const job=view.prepare(inputs)
        if(job)choose([job])
        return !!job
      },
      // The same choice, to be submitted with those of other views (choose),
      // or null if the last one still holds. held: the last one has to stay
      // for now. Then it is false if another one were needed.
      prepare({held=false,planes,kept=null,front,eye,scale,still=0,texel=0,light=eye,lightScale=0,sight=null,soft=0,near=.05,room=MORPH_ROOM,focus=eye,full=0,least=0,flags=0,without=0,lamps=[],piece=false,entire=!piece,mark=null,enough=0,spread=0}){
        models()
        view.piece=piece
        mine.flags=flags;mine.without=without
        ;({total,come}=arrivals.sums(mine))
        const what={}
        for(const k in total){
          const n=floor[k]=Math.min(roomFor(k),start[k],total[k])
          if(size[k]>=n)continue
          if(held)return false
          size[k]=Math.max(2,Math.min(roomFor(k),start[k],Math.ceil(n*1.5/8192)*8192));what[k]=true
        }
        if(any(what))last=null
        if(seen!==generation){if(held)return false;seen=generation;last=null}
        const n=Math.min(planes.length,PLANES),bulbs=Math.min(lamps.length>>2,LAMPS)
        f.fill(0,0,PLANES*4)
        for(let i=0;i<n;i++)f.set(planes[i],i*4)
        let b=PLANES*4
        f.fill(0,b,b+16)
        if(kept)for(let i=0;i<4;i++)f.set(kept[i],b+i*4)
        f.set(front,b+16)
        b+=20
        const edges=[front,...planes.slice(0,n),...kept??[]].map(p=>[...p])
        const about=()=>({eye:[...eye],front:[...front],edges,wide:piece?widths(edges,eye):null,sizes:[scale,still,texel,lightScale,sight?soft:0],
          kind:[flags,!!kept,without,full,least,bulbs].join()})
        // What one piece had too much of says nothing about the next, which
        // would stay as coarse for good. So each gives
        // way by what it needed itself when it was last drawn.
        const here=piece?about():null
        if(piece)view.loosen=likest(here).was?.loosen??1
        if(!view.ample)view.give=1
        f.set(eye,b);f.set(focus,b+4);f[b+7]=full
        f.set(light,b+8)
        f[b+13]=near;f[b+14]=room;f[b+15]=least
        words.set([pools.instances.top,size.items,size.visible,size.indices,flags|(kept?RETAINED:0),bins,n,without,bulbs,0,0,0],b+16)
        // What depends on how much more is allowed at present.
        const allow=()=>{
          const {give}=view,loosen=view.loosen*give,eyes=texel||lightScale?view.loosen:loosen
          f[b+3]=scale/eyes;f[b+11]=lightScale/loosen;f[b+12]=still*eyes;f[b+25]=texel*loosen
          return {give,loosen:view.loosen,error:loosen}
        }
        const by=allow()
        f.fill(0,b+28,b+44)
        if(sight){f[b+27]=soft;for(let i=0;i<4;i++)f.set(sight[i],b+28+i*4)}
        f[OWN+8]=enough;f[OWN+9]=view.coarsest;f[OWN+10]=spread
        for(let i=0;i<bulbs*4;i++)lamp[i]=i%4<3?lamps[i]:1-lamps[i]*(1-LAMP_LEAST)
        const lit=lamp.subarray(0,bulbs*4)
        if(last&&lastRevision===revision&&last.every((x,i)=>x===words[i])&&lit.every((x,i)=>x===lastLamps[i])&&view.ample===ampleAt){
          view.kept++
          look()
          return null
        }
        if(held)return false
        const at={...here??about(),total,come,then:arrivals.now(),largest:none(),...by}
        const fits=n=>Object.keys(total).every(k=>n[k]<size[k])
        let {most,more,sameAs,likely}=expected(at)
        // Sure to have room? If all there is would fit, or all that can
        // have been chosen. The first item is none.
        const roomy=()=>fits(total)||!wary&&!!most&&fits(most)
        const reckoned=()=>reckon(at,{planes,kept,eye,scale:f[b+3],still:f[b+12],texel:f[b+25],light,lightScale:f[b+11],sight,soft:sight?soft:0,spread,near,focus,full,flags,without},enough,piece&&!entire)
        let need=foresight&&!roomy()?reckoned():null
        // Nobody has seen it finer or coarser yet: then it is from the start as
        // fine as it is going to be.
        if(view.ample&&anew(at))for(let i=0;need&&i<4;i++){
          const want=giveFor(need.yielding,at)
          if(Math.abs(want/at.give-1)<.05)break
          view.give=want
          Object.assign(at,allow());({most,more,sameAs,likely}=expected(at))
          need=reckoned()
        }
        latest=at
        if(need)widen(need.room,what)
        words.set([size.items,size.visible,size.indices],b+17)
        last=words.slice();lastLamps=lit.slice();lastRevision=revision;ampleAt=view.ample
        const sure=roomy(),longest=k=>once?Math.max(size[k],common.size[k]):size[k]
        if(wary)wary--
        // Or to be fewer than it can show?
        const few=!enough||Math.min(total.indices,sameAs?sameAs.need.indices*1.2+more.indices+sameAs.largest.indices:Infinity)<enough*3
        // Threads for all of it, and some more: those without work are cheap.
        // So what has come has them as if all of it were in full view, up to
        // two or three million triangles. What has no thread has no room, and
        // the card says so if it happens.
        const given=(k,each)=>Math.ceil(Math.min(total[k],longest(k),most?most[k]*1.2+2048+Math.min(more[k],32768):Infinity)/each)*each
        threads={items:given('items',64/ITEM_GROUPS),visible:given('visible',EXPANDS)}
        const told=words.slice()
        // The first choice since the counts were read.
        told[ANEW]=+counted
        counted=false
        if(mark!=null)marks.add(mark)
        // What gives way can do so in steps, all of it at once, and then once
        // more may change nothing. Twice more has always been enough in the
        // scenes; sixty equal rocks at one distance took three (check-virtual).
        rounds=sure?+!few:3
        // Without a second choice nothing gives way to what it can show.
        if(!rounds)told[OWN+8]=0
        // One count at a time will do for a view that goes on as it was.
        const read=asked.size<(sameAs?1:READERS)
        view.cuts++
        if(!sure)view.checked++
        unread=read?null:at
        const job={view,words:told,lamps:lastLamps,bulbs,threads,rounds,read,ticket:at,sure}
        if(!once)return job
        // How much of what all pieces share it takes: what is enough for sure, or
        // else what can be expected. All of it, if nobody can tell, or if this is
        // more than a piece: then it has that for itself, when it is drawn.
        const guessed=sure||!!need||!entire&&!!likely,each=of=>Object.fromEntries(Object.keys(total).map(k=>[k,Math.max(2,Math.ceil(of(k)))]))
        const enoughOf=k=>sure?Math.min(total[k],most?.[k]??Infinity)+1:Math.min(longest(k),need?need.room[k]*1.25:guessed?likely[k]:Infinity)
        return Object.assign(job,{guessed,needs:each(enoughOf),wish:each(longest)})
      },
      // The same choice once more, to time it.
      again(rounds=0){if(last)choose([{view,words:last.slice(),lamps:lastLamps,bulbs:lastLamps.length/4,threads,rounds,read:false}])},
      // The counts of the cut last submitted, after the card has done it.
      async measure(){
        const encoder=device.createCommandEncoder(),heard=count(encoder,[{view}])
        device.queue.submit([encoder.finish()])
        return (await heard())[0]
      },
      // Counts are on their way: what to do with them when they are here. A
      // ticket says what they are counts of.
      expect(at){
        counted=true
        const ticket=at??{largest:{}},drawn=[...marks]
        // What was drawn since the count before this one.
        marks.clear()
        asked.add(ticket)
        return all=>{asked.delete(ticket);return all&&!closed?hear(all,at,drawn):null}
      },
      dispose(){
        if(closed)return
        closed=true;arrivals.leave(mine);numbered[number]=null
        view.leave()
        if(once&&--common.users)return
        for(const k in own.had){lists[k].give(own.from[k],own.had[k]);own.had[k]=0}
      }}
    // Room for what is needed and half as much again, but not for more than the
    // budget. what: which lists have changed.
    const any=what=>!!(what.visible||what.items||what.indices),roof=()=>({visible:roomFor('visible'),items:roomFor('items'),indices:Math.min(roomFor('indices'),Math.floor(budget*3.6)||Infinity)})
    const fitting=(k,n)=>Math.ceil(n*1.5/grain(k))*grain(k)
    function widen(need,what,roofs=roof()){
      for(const k in need){
        const next=need[k]>size[k]*.8?Math.min(roofs[k],fitting(k,need[k])):0
        if(next>size[k]){size[k]=next;what[k]=true}
      }
    }
    // Is what it shows now something else than what was counted last: another
    // place, or a world of which more than half has come since?
    const elsewhere=(at,was)=>!was||angle(at.front,was.front)>.64||apart(at.eye,was.eye)>NEARBY
    const anew=at=>elsewhere(at,known[0])||at.come.indices-known[0].come.indices>total.indices/2
    // What this needs before it has been counted: what it took when it was last
    // looked at and what has come since then, or all there is where it has not
    // been or that is too long ago. null where there is room for that whatever it
    // is, or no more to be had, or where little is new: what goes on as it was
    // grows by what is counted. So does an eye in fast flight, that is always
    // where it has not been, and a map whose pieces (`part`) are in a new place:
    // there is one in every other frame of a walk.
    function reckon(at,inputs,enough,part){
      const {was,off}=likest(at),names=Object.keys(total),goes=part||latest&&difference(at,latest)<1
      if(was?names.every(k=>at.come[k]===was.come[k]):goes&&known.length&&at.come.indices-known[0].come.indices<total.indices/8)return null
      const news=was&&off<.3?arrivals.since(was.then,mine):null,had=news?was:null,roofs=roof()
      if(names.every(k=>size[k]>=roofs[k]||Math.min(total[k],had?had.need[k]+at.come[k]-had.come[k]:Infinity)<=size[k]*.8))return null
      if(guess&&guess.at.then===at.then&&guess.had===had&&alike(at,guess.at,1,.05)&&Math.abs(at.error/guess.error-1)<.05)return guess
      let {yielding,...room}=foresee(objects,shapes,news??[[0,pools.instances.top]],inputs)
      // A piece of a map gives way to what it can show (arrange in shaders.js),
      // and what it had has done so already.
      const give=enough?Math.min(view.coarsest,Math.max(1,((room.indices+(had?.need.indices??0))/3/enough)**.42))**-1.36:1
      room.indices*=give;room.visible*=give
      if(had){
        const as=(had.error/at.error)**1.36
        for(const k in room)room[k]+=had.need[k]*(k==='items'?1:as)
        yielding+=had.yielding*as
      }
      return guess={at,error:at.error,had,room,yielding}
    }
    // What was counted of the view most like this one, if any is, and how much
    // they differ.
    function likest(at,most=1){
      let was=null,off=most
      for(const p of known){const now=difference(at,p,off);if(now<off){was=p;off=now}}
      return {was,off}
    }
    // The most that can be chosen now, or null for anything up to all there
    // is. Known where a view that looks at nearly the same has been counted,
    // up to what is new: plants that come and go at the rim of a world need
    // next to nothing. Of the new as much is expected as of the old, eight
    // times over, and the largest of them in full, right before the eye. A
    // view that had nothing to show, or less in all the world than has come,
    // says nothing about that: then all of it is expected. (A wood that came
    // into an empty world had no near trees in its first pictures: scene
    // checker, G16.)
    // Where it only looks at about the same, much more is allowed for. If it
    // is allowed less error now, there are more of them (see yieldTo).
    function expected(at){
      for(const k in mine.largest){
        if(!mine.largest[k])continue
        for(const p of [...known,...asked])p.largest[k]=Math.max(p.largest[k],mine.largest[k])
        mine.largest[k]=0
      }
      const {was,off}=likest(at,once?GUESS:1)
      if(!was)return {}
      const sameAs=alike(at,was,1,.05)?was:null,[scale,still,texel,lamp,soft]=at.sizes.map((x,i)=>x?x/was.sizes[i]:1)
      const of=f=>Object.fromEntries(Object.keys(total).map(k=>[k,f(k)])),more=of(k=>at.come[k]-was.come[k]),finer=Math.max(1,was.error/at.error*Math.max(scale,lamp,1/still,1/texel,1/soft))**1.36
      const share=k=>was.need[k]&&more[k]<=was.total[k]?Math.min(1,8*was.need[k]/was.total[k]):1
      const likely=of(k=>was.need[k]*finer*(1.25+off*.5)+more[k]*Math.min(1,2*was.need[k]/(was.total[k]||1))+1024)
      if(off>=1)return {likely}
      return {sameAs,more,likely,most:of(k=>(sameAs?was.need[k]*(1.15+off):was.need[k]*(at.wide?2:3)+8192)*finer+more[k]*share(k)+was.largest[k])}
    }
    // Nobody has counted the last cut yet: earlier ones were still being
    // read. Of a kept map it can be the last for a long time.
    function look(){
      if(!unread||asked.size||closed)return
      const encoder=device.createCommandEncoder(),heard=count(encoder,[{view,ticket:unread}])
      device.queue.submit([encoder.finish()])
      unread=null
      heard()
    }
    // Triangles go down with the error allowed to the power of 1.36, over
    // all the scenes tried. From what was drawn with one `give` follows the
    // one at which both agree. Close is good enough (PLAY): a view that stands
    // still has to come to rest. One that goes on takes `give` along as if on
    // a leash, a little with every count. With a stride every few metres all
    // versions in the picture would move at once, and in a slow shot that is
    // seen. Where `give` can go no further the leash gets shorter and is none.
    // Each count takes away a small part of the way, so that a little of it goes
    // unseen and a lot is soon over; as fast as the view turns where it does,
    // and at once if this is another place altogether.
    let settling=false
    const giveFor=(triangles,at)=>Math.min(view.coarsest,Math.max(view.finest,at.give*(triangles/(view.ample*at.give))**.42))
    function yieldTo(triangles,at){
      const want=giveFor(triangles,at),was=known[0],other=elsewhere(at,was)
      const to=other?want:Math.min(want*Math.min(PLAY,want/view.finest),Math.max(want/Math.min(PLAY,view.coarsest/want),view.give)),off=to/view.give
      if(!other&&!settling&&Math.abs(off-1)<.005)return
      const pace=1+(other?0:angle(at.front,was.front))+Math.min(.015,Math.max(.001,.03*Math.abs(Math.log(off))))
      const next=other||Math.abs(off-1)<pace-1?to:view.give*(off>1?pace:1/pace)
      settling=next!==to
      if(next!==view.give){view.give=next;last=null}
    }
    function hear(all,at,drawn){
      const of=from=>Object.fromEntries(TOTALS.map((k,i)=>[k,all[from+i]])),now=of(RESULTS),top=of(MOST)
      if(unread)setTimeout(look,100)
      const need={visible:top.clusters,items:top.items,indices:top.indices},most=top.triangles,what={}
      const {items,clusters,triangles,objects,yielding}=now
      view.counts={items,clusters,triangles,objects,yielding}
      // Some of what was asked for since then had no room, or no thread. And
      // some of that was not chosen again: it has holes.
      const short=!!(all[SHORT]&1),torn=!!(all[SHORT]&6),full=Object.keys(need).some(k=>need[k]>size[k])
      if(short)view.overflow++
      if(torn)view.holes++
      if(at&&view.ample)yieldTo(top.yielding,at)
      if(at){
        at.need=need;at.yielding=top.yielding
        // One a place, or a map drawn piece by piece forgets a piece before
        // its turn comes again.
        const before=known.findIndex(p=>alike(at,p,1,.05))
        if(before>=0)known.splice(before,1)
        known.unshift(at)
        known.length=Math.min(known.length,PLACES)
      }
      // Leave room for a view half as heavy again, but not for more than
      // the budget. A list that has long been far too large shrinks.
      widen(need,what)
      for(const k in need){
        peak[k]=Math.max(peak[k]??0,need[k])
        const next=quiet>240?Math.max(floor[k],fitting(k,peak[k])):size[k]
        if(next<size[k]*.4){size[k]=Math.max(2,next);what[k]=true}
      }
      if(++quiet>241||short)quiet=0,peak={}
      const other=any(what)
      if(other)last=null
      // What was drawn then was not all there is. It came out too coarse, so
      // `regrown` is told what it was. Where no list can
      // grow any more the error allowed has to, and that is all there will be
      // to see. But nothing stays with holes in it, and what comes in their
      // place is chosen twice if it takes that.
      if(torn)wary=Math.max(1,drawn.length)
      if(torn||short&&(other||!full)){last=null;regrown?.(drawn)}
      const over=Math.max(budget?most/budget:0,...Object.keys(need).map(k=>need[k]/(roomFor(k)*.95)))
      // A piece of a kept map does so for itself, and at once: nobody sees
      // it change.
      if(view.piece){
        if(at)at.loosen*=over>1?Math.min(4,over**.6):over<.92?Math.max(1/at.loosen,(over/.95)**.5):1
        return view.counts
      }
      const before=view.loosen
      // A list that is cut short shows at once, so then it goes in one step.
      if(over>1)view.loosen*=Math.min(short?4:1.04,over**.6)
      // One view can look at busy and empty places in turn, like the tiles
      // of a shadow map. It eases off only when none of them was busy.
      strain[at24=(at24+1)%strain.length]=over
      const worst=Math.max(...strain)
      if(before>1&&worst<.92)view.loosen=Math.max(1,before*Math.max(.97,(worst/.95)**.5))
      // Go on choosing while it could still become finer.
      if(view.loosen!==before||view.loosen>1)last=null
      return view.counts
    }
    models()
    return view
  }
  // What the lists had too much of once a world has been built, one list a
  // call. Is there more? The ranges of the views are put side by side again as
  // well: whoever draws next chooses anew.
  function fit(){
    // What has changed is sent while there is room for all of it: a write that
    // reaches beyond the end is refused, the whole of it.
    flush()
    if(Object.values(pools).some(p=>p.fit()))return true
    const views=numbered.filter(Boolean)
    return Object.entries(lists).some(([k,list])=>{
      if(!list.fit(true))return false
      const owners=[...new Set(views.map(v=>v.own))].filter(o=>o.had[k])
      list.takeAll(owners.map(o=>o.had[k])).forEach(([at],i)=>{owners[i].from[k]=at;owners[i].turns++})
      for(const v of views){v.leave();v.anew()}
      return true
    })
  }
  return {device,ready,pools,lists,fit,turn,choose,expect,addMesh,removeMesh,holds,addModel,removeModel,setBin,addObjects,moveObject,moveAll,settle,pairObjects,turnOver,intoModel,carryOn,copyObject,leaving,tintAll,ownAll,showFirst,showObjects,putInto,removeObjects,layObjects,addTwin,moveTwin,removeTwin,recordOf,ballOf,flush,addBones,removeBones,nextBones,comingBones,get boneList(){return bones.reals},poseObject,createView,touch,
    get fixed(){return fixed},get laid(){return laid},get generation(){return generation},get revision(){return revision},get bins(){return bins},
    // The bins in the order in which a cluster's shelf counts them.
    get order(){return ordered},arrived,
    stats:()=>({meshes:meshes.size,objects:pools.instances.used,clusters:pools.clusters.used,
      megabytes:Object.values(pools).reduce((s,p)=>s+p.bytes,0)/2**20,lists:Object.values(lists).reduce((s,p)=>s+p.bytes,0)/2**20,
      // Of those, what all pieces of kept maps have together.
      pieces:bytesOf(common.had),choices:{passes,views:chosen}}),
    dispose(){for(const p of [...Object.values(pools),...Object.values(lists)])p.destroy();for(const b of [...Object.values(fixed),viewsBuffer,...returned])b.destroy()}}
}
