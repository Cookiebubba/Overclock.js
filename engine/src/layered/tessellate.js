// Divides patches (patches.js) on the graphics card, every frame, as finely as
// the eye can tell and no finer, and moves the vertices to where the layers
// are. What comes out is one list of vertices and one of triangles in plain
// buffers. The picture, its depth and its shadows all draw those, so a stone
// that sticks out of the wall does so in each of them.
//
//   begin   every patch: how fine must it be
//   split   too fine for one go: up to 64 smaller pieces each, three times
//   weigh   would it all fit? If not, everything a little coarser
//   sort    pieces that are to be cut as often side by side
//   dice    a piece to at most 16 parts along a side: its vertices, which of
//           them are there yet, and the triangles between those. Up to 16 small
//           ones at once
//   finish  how much there is to draw
//
// The card's own tessellation is not to be had in a browser. Compute shaders
// are the better way in any case: done once and used by all passes.
//
// All layered materials of a renderer share one room for what comes out, each a
// part of it, so ten of them hold no more memory than one. While only the eye
// moves they are made anew in turns, a third of the work for each picture, for
// from one picture to the next hardly anything of them changes. Where neither
// the eye nor anything else has moved, nothing is done at all.
//
// How much there will be of a thing is known only when it has been made, and
// what finds no room is not drawn. So each goes by what there was of what was
// asked for the last time, and where that says nothing, as after a leap of the
// eye, it is counted first and made after that, in the same picture.
import {BufferAttribute,BufferGeometry,DataTexture,FloatType,IndirectStorageBufferAttribute,Matrix4,Mesh,Quaternion,RGBAFormat,Sphere,Vector2,Vector3,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {Break,Fn,If,Loop,bool,atomicAdd,atomicLoad,atomicMax,atomicOr,atomicStore,countOneBits,countTrailingZeros,float,floatBitsToUint,instanceIndex,int,invocationLocalIndex,ivec2,mix,packHalf2x16,packSnorm2x16,storage,texture,uint,uintBitsToFloat,uniform,uniformArray,unpackHalf2x16,unpackSnorm2x16,unpackUnorm4x8,uvec2,uvec4,vec2,vec3,vec4,vertexIndex,workgroupArray,workgroupBarrier,workgroupId} from "../../node_modules/three/build/three.tsl.js"
import {adopt} from '../virtual/nodes.js'
import {serveVirtual} from '../virtual/hooks.js'
import {EXACT} from '../render/lean-shaders.js'
import {DEEPEST,EASE,FINEST,ROUND,SEAM,WALLS,unhalf,unocta} from './patches.js'

const LANES=64
const WIDE=128                  // pieces side by side in one dispatch, whose sides are 65535 at most
const MOST=262144               // pieces in the end, all materials' turns apart
const COARSE=Math.ceil(MOST/3)  // and those still to be divided: each becomes four or more
const PLACE=11                  // rows of four that say where a thing stands
const COUNT=8                   // where in `load` the lengths of the lists stand
const KINDS=16,GROUPS=21,FROM=26 // and by how often pieces are cut: how many there are, where the workgroups for them end, and where they begin in the sorted list
const LESS=5                    // and where it says how many levels are given up from the start
const TOLD=32                   // numbers read back of each material: its load, what it draws, and what is known of it

// A mesh of small triangles has no pieces but small ones, and a card works
// through 32 or 64 lanes at once whether they have anything to do or not. So a
// piece gets as many lanes as suit it, and others the rest. By how often its
// sides are halved: lanes, vertices, triangles, and words with a bit for each.
const PIECE=[4,8,16,16,64].map((lanes,d)=>{const n=1<<d,v=(n+1)*(n+2)/2,f=n*n;return {lanes,v,f,vw:Math.ceil(v/32),fw:Math.ceil(f/32)}})
const mostOf=f=>Math.max(...PIECE.map(p=>LANES/p.lanes*f(p)))

// A buffer that can be exchanged for a larger one.
export function boundTo(type,read,only=true){
  const node=storage(read(),type,1)
  if(only)node.toReadOnly()
  Object.defineProperty(node,'value',{get:read,set(){},configurable:true})
  return node
}

// A direction on a square and back.
const fold=n=>{
  const s=n.x.abs().add(n.y.abs()).add(n.z.abs()).max(1e-9),x=n.x.div(s),y=n.y.div(s)
  const low=n.z.lessThan(0),sx=x.lessThan(0).select(float(-1),float(1)),sy=y.lessThan(0).select(float(-1),float(1))
  return packSnorm2x16(vec2(low.select(y.abs().oneMinus().mul(sx),x),low.select(x.abs().oneMinus().mul(sy),y)))
}
const unfoldAt=(x,y)=>{
  const z=x.abs().add(y.abs()).oneMinus(),k=z.negate().max(0)
  return vec3(x.sub(x.sign().mul(k)),y.sub(y.sign().mul(k)),z)
}
export const unfold=w=>{const v=unpackSnorm2x16(w);return unfoldAt(v.x,v.y).normalize()}
// Fifteen bits each way, and which way down goes (patches.js, frame).
const unfoldFrame=w=>unfoldAt(float(w.bitAnd(0x7fff)).div(16383.5).sub(1),float(w.shiftRight(15).bitAnd(0x7fff)).div(16383.5).sub(1))
const handOf=w=>w.bitAnd(1<<30).equal(0).select(float(1),float(-1))
const turnBy=(q,v)=>v.add(q.xyz.cross(q.xyz.cross(v).add(v.mul(q.w))).mul(2))
// Two ways square to a direction and to each other.
const waysAcross=n=>{
  const a=n.y.abs().lessThan(.9).select(vec3(n.z,0,n.x.negate()),vec3(0,n.z.negate(),n.y)).normalize().toVar()
  return [a,n.cross(a).toVar()]
}

// ---- how fine all of it may be
// full: how much of the room was asked for, 1 is all of it. pieces: the same of
// the list of pieces. share: how much of the room there is by now. strain: how
// many times as long all sides are as they should be. tight: at which strain
// there was too little room the last time.
//   First there is more room, and when that is all there is, all sides grow
// until about four fifths of it are in use, and shrink back once there is some
// again. Twice as long is a quarter as many, but pieces are cut in whole
// steps, so a little finer can be a good deal more: what was too much once is
// not tried again unless half of the room is free.
export function steer({share,strain,tight},full,pieces=0){
  const wide=Math.max(full,pieces),by=Math.sqrt(wide/.8)
  if(full>.85&&share<1&&pieces<.9)return {share:Math.min(1,share*Math.max(1.5,full*1.35)),strain,tight}
  if(wide>.9)return {share,strain:strain*Math.min(1.25,by),tight:strain}
  if(wide<.7&&strain>1){const finer=Math.max(1,strain*Math.max(.75,by));if(finer>tight*1.05||wide<.5)return {share,strain:finer,tight}}
  return {share,strain,tight}
}

// Which of the versions of a mesh does: of those that are off by no more than is
// allowed the one that comes to the fewest triangles. That is not always the
// coarsest: where its own are long and thin they are divided more often. squares:
// the squares of the longest side of each, together. Steps are halves, so a triangle
// comes to 2.2 times as many as that says in the mean. One that it has not been
// before has to be better by some, or it would go to and fro.
export function versionFor(levels,{now=0,allowed,spacing}){
  let best=0,least=Infinity
  levels.forEach(({shape:{count,squares},error},i)=>{
    if(error>allowed*(i>now?.7:1))return
    const many=(count+2.2*squares/spacing**2)*(i===now?.75:1)
    if(many<least){least=many;best=i}
  })
  return best
}

// Whose turn it is. all: [{old,due,cost}]; old: 0 it is as it should be, 1 the
// eye has moved since it was made, 2 something else has changed. due: by which
// part of its distance the eye has moved, and by how much it has turned
// (radians). cost: how much work it is. Those that must be made are, and then
// those that wait for something that begins to show, as long as it is no more
// than a part of all work. What has changed by less than that waits for more, or
// for the eye to come to rest.
const SOON=.01,LATE=.05,LEAP=.3
export function turnOf(all,{turns=3,rest=false}={}){
  const must=all.filter(u=>u.old===2||u.old&&u.due>LATE),others=all.filter(u=>u.old===1&&u.due<=LATE&&(rest||u.due>=SOON)).sort((a,b)=>b.due-a.due),work=list=>list.reduce((s,u)=>s+u.cost,0)
  let left=work(all)/turns-work(must)
  for(const u of others){if(must.length&&left<u.cost/2)break;must.push(u);left-=u.cost}
  return must
}

// How the room is handed out. all: [[want,least]]: which part of it each of them
// would fill, with something to spare, and what its own triangles need however
// coarse all of it gets. What is left over goes half by that and half to all
// alike, so that something the eye suddenly turns to has room at once. Is it too
// little for all of them, nobody gets less than the least.
export function sharesOf(all){
  const sum=k=>all.reduce((s,v)=>s+v[k],0),wanted=sum(0),least=sum(1),left=Math.max(0,1-wanted)/2
  if(wanted<=1)return all.map(([w])=>w+left*w/wanted+left/all.length)
  return least<1?all.map(([w,l])=>l+(1-least)*(w-l)/(wanted-least)):all.map(([,l])=>l/least)
}
// Whether it has to be handed out anew: somebody could not do with the share it
// has and would get more now.
export function unfair(all,shares){
  const now=sharesOf(all)
  return all.some(([w],i)=>w>shares[i]*.92&&now[i]>shares[i]*1.05)
}

// ---- what all of them share
// vertices, triangles: the most there may be. It begins with a part of that and
// grows as it is needed. turns: in how many pictures everything has its turn
// while the eye moves slowly, 1 is all of it for each picture.
export function createRoom(renderer,{vertices=1200000,triangles=2200000,turns=3,start=1/8,name='layered'}={}){
  const {backend}=renderer,{device}=backend,U=GPUBufferUsage,largest=device.limits.maxStorageBufferBindingSize
  const make=(label,bytes,usage=0)=>device.createBuffer({label:name+' '+label,size:Math.max(16,Math.ceil(bytes/4)*4),usage:U.STORAGE|U.COPY_DST|U.COPY_SRC|usage})
  const lists=[COARSE,COARSE,COARSE,MOST].map((size,i)=>({size,list:adopt(backend,make('list '+i,size*16),4)}))
  const taken=adopt(backend,make('taken',16),1),sorted=adopt(backend,make('sorted',MOST*4),1),rows={value:0},corners={value:0},members=[],bufferOf=a=>backend.get(a).buffer
  // order: those the room is handed out to now. passes: the kernels of some of
  // them, one after the other.
  // unread: something was made whose counts nobody has asked for yet.
  let pool=null,index=null,share=0,wish=start,order=[],asked=false,unread=false,quiet=0,seen=null,strain=1,tight=0,gone=false,sizes=0,calm=false,times=0,last=0,twice=0,passes=new Map()
  const where=new Float64Array(16)
  // Rows of four numbers for the vertices, and three numbers a triangle.
  function resize(){
    const old=[pool,index];share=wish
    rows.value=Math.min(Math.floor(largest/16),Math.ceil(vertices*3*share));corners.value=3*Math.min(Math.floor(largest/12),Math.ceil(triangles*share))
    pool=adopt(backend,make('vertices',rows.value*16),4);index=adopt(backend,make('triangles',corners.value*4,U.INDEX),1)
    for(const m of members)m.indexed(index)
    for(const a of old)if(a)bufferOf(a).destroy()
    quiet=0;order=[];sizes++
  }
  // Each gets as much of the room as it wanted last time and a twentieth more, for
  // the card fills none of them to the brim, and that stays its own until one of
  // them needs more.
  const part=(r,c)=>Math.max(r/rows.value,c/corners.value),leastOf=m=>1.15*part(m.least*m.rows*3,m.least*3)
  const wants=at=>at.map(m=>{const least=leastOf(m);return [Math.max(.01,least,m.wanted?1.05*part(m.wanted.rows,m.wanted.corners):1/at.length),least]})
  function hand(at){
    let row=0,corner=0
    sharesOf(wants(at)).forEach((share,i)=>{
      const r=Math.floor(share*rows.value),c=3*Math.floor(share*corners.value/3)
      at[i].share=share;at[i].takes(row,r,corner,c);row+=r;corner+=c
    })
    order=at
  }
  const passesOf=some=>{
    const key=some.map(m=>members.indexOf(m)).join()
    if(!passes.has(key)){if(passes.size>99)passes.clear();passes.set(key,some.flatMap(m=>m.kernels))}
    return passes.get(key)
  }
  resize()
  // A mesh of a hundred thousand triangles fills much of the room before anything
  // of it is divided. So things that have coarser versions are seen as the one
  // that is off by no more than half of what is allowed, or by as much more as it
  // takes for all of them to stay below a third of the room.
  let ease=1
  function levels(at){
    for(let e=1;;e*=1.25){
      const much=at.map(m=>m.levelsFor(e)),all=much.reduce((s,m)=>s+m.rows,0),most=e<ease?.8:1
      if(e<100&&(all>rows.value/3*most||much.some(m=>m.pieces>MOST*.7*most)))continue
      ease=e;break
    }
    // A thing that has no coarser versions needs what it needs.
    const least=at.reduce((s,m)=>s+leastOf(m),0)
    if(least>.8&&share<1){wish=Math.min(1,Math.max(wish,share*least/.6));resize()}
  }
  function listen(at){
    const bytes=at.length*TOLD*4,enc=device.createCommandEncoder()
    if(!seen||seen.size<bytes){seen?.destroy();seen=device.createBuffer({label:name+' counts',size:bytes*2,usage:U.COPY_DST|U.MAP_READ})}
    // rest: this is what the last picture had, too, so it is no guess.
    const rest=quiet>0
    asked=true;unread=false
    at.forEach((m,i)=>m.tell(enc,seen,i*TOLD*4));device.queue.submit([enc.finish()])
    seen.mapAsync(GPUMapMode.READ).then(()=>{
      const d=new Uint32Array(seen.getMappedRange().slice(0));seen.unmap();asked=false
      let full=0,p=0
      at.forEach((m,i)=>{const w=m.told(d.slice(i*TOLD,(i+1)*TOLD),rest);p=Math.max(p,w.pieces);m.wanted=w;full+=part(w.rows,w.corners)})
      const next=steer({share,strain,tight},full,p)
      calm=next.share===share&&next.strain===strain
      strain=next.strain;tight=next.tight;if(next.share>share)wish=Math.max(wish,next.share)
    }).catch(()=>{asked=false})
  }
  return {name,make,lists,taken,sorted,rows,corners,get pool(){return pool},get index(){return index},
    // How many times it was filled.
    get times(){return times},
    join(m){members.push(m);order=[];passes.clear()},
    leave(m){const i=members.indexOf(m);if(i>=0)members.splice(i,1);order=[];passes.clear()},
    // last: how many of them were made anew for the last picture.
    get stats(){return {vertices:Math.floor(rows.value/3),triangles:corners.value/3,sizes,last,strain:+strain.toFixed(2),still:quiet>2&&calm,twice,megabytes:+([pool,index,taken,sorted,...lists.map(l=>l.list)].reduce((s,a)=>s+bufferOf(a).size,0)/2**20).toFixed(1)}},
    // The shaders of whatever is new, ahead of its first time and beside all
    // other work: made only when they are needed, each of them holds up the
    // whole card. Until they are there nothing of it is to be seen.
    async compile(){
      const some=members.filter(m=>!m.begun)
      if(some.length){
        const done=renderer.compileComputeAsync(some.flatMap(m=>m.kernels)).finally(()=>{for(const m of some)m.waits=null})
        for(const m of some){m.begun=true;m.waits=done}
      }
      await Promise.all(members.map(m=>m.waits))
    },
    // Fill it with everything there is, as finely as seen from there.
    update(camera,{height=null}={}){
      const at=members.filter(m=>m.busy&&!m.waits)
      last=twice=0
      if(gone||!at.length)return
      if(wish>share)resize()
      camera.updateMatrixWorld()
      const H=height??renderer.domElement.height
      const eye=camera.matrixWorld.elements,rest=eye.every((v,i)=>v===where[i])
      where.set(eye)
      for(const m of at)m.look(camera,H,strain)
      // What stands on something goes by that.
      for(const m of at)if(m.on?.old===2&&at.includes(m.on))m.old=2
      if(at.some(m=>m.old))levels(at)
      // That somebody has too little is known only some pictures later, and the eye
      // may have come to rest by then.
      const anew=order.length!==at.length||at.some((m,i)=>order[i]!==m)||unfair(wants(at),at.map(m=>m.share)),still=!anew&&at.every(m=>!m.old)
      quiet=still?quiet+1:0;if(!still)calm=false
      // Three more times: what was read back can still change something.
      if(quiet>2){if(!asked&&(unread||quiet%30===3))listen(at);return}
      let some=at
      if(anew)hand(at)
      else if(!still&&turns>1){
        // What makes up one model stays together, or it would come apart.
        const units=new Map()
        for(const m of at){const key=m.together??m,u=units.get(key)??{all:[],old:0,due:0,cost:0};u.all.push(m);u.old=Math.max(u.old,m.old);u.due=Math.max(u.due,m.due);u.cost+=m.cost;units.set(key,u)}
        const now=new Set(turnOf([...units.values()],{turns,rest}).flatMap(u=>u.all))
        some=at.filter(m=>now.has(m))
      }
      if(!some.length)return
      if(!still)for(const m of some)m.takeLevels()
      const first=some.filter(m=>m.unsure);twice=first.length
      if(first.length){for(const m of first)m.reset(true);renderer.compute(passesOf(first))}
      for(const m of some)m.reset()
      if(first.length){const enc=device.createCommandEncoder();for(const m of first)m.goBy(enc);device.queue.submit([enc.finish()])}
      renderer.compute(passesOf(some));times++;last=some.length;for(const m of some)m.begun=true
      unread=true;if(!asked)listen(at)
    },
    // One material alone, for a shape that is wanted as a mesh. All of it is
    // under way when this returns.
    alone(m){
      if(wish>share)resize()
      m.look();m.takes(0,rows.value,0,corners.value);m.forget();m.reset();renderer.compute(m.kernels);quiet=0;order=[];m.begun=true
      return m.lists()
    },
    // More room, if there is any to be had.
    larger(by=2){if(share>=1)return false;wish=Math.min(1,Math.max(wish,share*by));return true},
    dispose(){gone=true;for(const m of [...members])m.dispose();for(const a of [pool,index,taken,sorted,...lists.map(l=>l.list)])bufferOf(a).destroy();seen?.destroy()}}
}

// ---- one material
// height(at): how far the surface rises, what a triangle that long would miss
// of it, how far it follows the evened shape, and, if things stand on something,
// how far above the ground that is and what else pixels want to know about what
// gathers there: `told` numbers in all (evaluate.js), inside a Fn.
// pixels: how long a side may be on the screen. error: how far the shape may
// be off, in pixels: where it is flat, sides stay longer than `pixels`.
// finest: metres. outside: how much coarser it is beside the picture, and back:
// where it faces away from the eye. smooth:
// some layer asks how the shape looks evened out. bend: a way, and pixels are
// told how fast that shape turns towards it. edges: how far an edge is. painted:
// some layer goes by the colours of the mesh.
// drawn(place,around): how many times as long what lies on the shape is there.
// walls(place,around,spacing): and how many times as close vertices may have to
// lie because it gets steep there, {around} metres about the place, WALLS at most.
// It has to say no less for a piece than for any place in it.
// rim(at): how many metres it is to the edge of a coat, along the surface, and
// which way, for vertices to lie on that edge.
// moving: things can move and take their layers along. changed: whether any
// number of the layers is another than the last time it was asked. aside: whether
// anything of it goes to the side and not only up. on: the divided ground these
// things stand on. together: what is the same for all that has to be made at once.
export function tessellator(renderer,{room,height,name='layered',pixels=8,error=1,finest=.002,outside=4,back=outside,edges=false,painted=false,smooth=false,bend=null,told=0,drawn=null,walls=null,aside=told>0,rim=null,moving=false,changed=()=>false,on=null,together=null}={}){
  serveVirtual()
  // What a vertex has in the pool: three rows of four, and whatever else there
  // is to tell in more rows.
  const above=told>0,around=smooth||edges,words=[...(smooth?['even','go']:[]),...(smooth||above?['last']:[]),...(bend?['bend']:[]),...(told>1?['ground']:[]),...(told>3?['ground2']:[]),...(edges?['edges']:[]),...(moving?['at']:[])],ROWS=3+Math.ceil(words.length/4)
  const {backend}=renderer,{device}=backend,U=GPUBufferUsage,bufferOf=a=>backend.get(a).buffer
  const buffers=new Set(),make=(label,bytes,usage=0)=>{const b=room.make(name+' '+label,bytes,usage);buffers.add(b);return b}
  // What there is to divide: filled by add(). One buffer with a section for
  // each kind, as a shader is sure of eight buffers and no more.
  let shapes=[],begins=new Map(),held=adopt(backend,make('source',256),4),version=0,stale=false
  // How far each of the things that can move has gone since the last picture, for
  // whoever smooths over time: how it has turned about its own middle, where that
  // is, and how far that has come. Four rows of four each, and small numbers, so
  // that they are exact far from the middle of the world as well.
  const trail=n=>Object.assign(new DataTexture(new Float32Array(n*16),4,n,RGBAFormat,FloatType),{name:name+' went',needsUpdate:true}),went=moving?texture(trail(16)):null
  let going=false
  const parts={corners:new Uint32Array(16),patches:new Uint32Array(4),seams:new Uint32Array(4),bends:new Uint32Array(4),roots:new Uint32Array(4),places:new Uint32Array(PLACE*4)}
  const starts=Object.fromEntries(Object.keys(parts).map(k=>[k,uniform(0,'uint')])),source=boundTo('uvec4',()=>held)
  const send=()=>{
    let at=0
    for(const [k,v] of Object.entries(parts)){starts[k].value=at/4;at+=v.length}
    if(bufferOf(held).size<at*4){
      const old=bufferOf(held);buffers.delete(old)
      held=adopt(backend,make('source',at*5),4);old.destroy()
    }
    for(const [k,v] of Object.entries(parts))device.queue.writeBuffer(bufferOf(held),starts[k].value*16,v)
  }
  const read=(key,i)=>source.element(starts[key].add(i))

  // ---- lists between the passes. How long they are stands in `load`; the
  // passes are WIDE pieces wide and as many deep as it takes. In the last one
  // every lane has a piece, and it counts how many are cut how often.
  const load=adopt(backend,make('load',128),1),loadOut=storage(load,'uint',32).toAtomic(),loadIn=storage(load,'uint',32).toReadOnly()
  const [first,second,third,last]=room.lists.map(({size,list},i)=>{
    const args=adopt(backend,make('pieces '+i,16,U.INDIRECT),4,IndirectStorageBufferAttribute),deep=storage(args,'uint',4).toAtomic(),put=storage(list,'uvec4',size),count=uint(COUNT+i)
    return {args,count,get:storage(list,'uvec4',size).toReadOnly(),
      add(line){
        const slot=atomicAdd(loadOut.element(count),uint(1)).toVar()
        If(slot.lessThan(uint(size)),()=>{
          put.element(slot).assign(line);If(slot.bitAnd((i<3?WIDE:WIDE*LANES)-1).equal(0),()=>{atomicAdd(deep.element(uint(1)),uint(1))})
          if(i===3)atomicAdd(loadOut.element(line.w.add(KINDS)),uint(1))
        })
      }}
  })
  // How many workgroups the last pass has.
  const ways=adopt(backend,make('ways',16,U.INDIRECT),4,IndirectStorageBufferAttribute),waysOut=storage(ways,'uint',4),sortedOut=storage(room.sorted,'uint',MOST),sortedIn=storage(room.sorted,'uint',MOST).toReadOnly()
  // Which line a workgroup is for. In the last row of them some are for none.
  const lineOf=()=>workgroupId.y.mul(WIDE).add(workgroupId.x).toVar()
  // draw: how much to draw, by the list of triangles (0-4) and without one
  // (8-11), where its rows begin, how many there are and how many corners there
  // would be (5-7), and which of all layered materials it is (12; once.js).
  const draw=adopt(backend,make('draw',64,U.INDIRECT),1,IndirectStorageBufferAttribute),drawOut=storage(draw,'uint',16),taken=storage(room.taken,'uint',4).toAtomic()
  // known: what there was of the corners asked for (0), which the next run goes by
  // before anybody has read it back, in how many pictures something found no room
  // (1), how many levels have to be given up for the pieces alone to find some (2),
  // and how many corners, triangles and pieces there would be with all of them (3-5).
  const known=adopt(backend,make('known',32),1),knownOut=storage(known,'uint',8),trial=uniform(0,'uint')
  const poolOut=boundTo('uvec4',()=>room.pool,false),poolIn=boundTo('uvec4',()=>room.pool),indexOut=boundTo('uint',()=>room.index,false)

  // ---- the eye
  const eye=uniform(new Vector3()),grow=uniform(new Vector4()),sides=uniformArray([0,1,2,3].map(()=>new Vector4()),'vec4'),total=uniform(0,'uint'),loose=uniform(outside),behind=uniform(1),missed=uniform(new Vector4()),yields=uniform(1),mine=uniform(new Vector2())
  // Its part of the room: rows of the pool and corners of triangles.
  const [firstRow,endRow,firstCorner,endCorner]=[0,1,2,3].map(()=>uniform(0,'uint'))
  // How far apart vertices should be there: as far as `pixels` look from the
  // eye, and further where it does not look: beside the picture, and where the
  // thing faces away. Shadows come from there, so it is still what it is, only
  // coarser. beyond: metres outside the view. facing: how squarely it faces the
  // eye, -1 to 1. far: the furthest it can be from the eye, when `distance` is
  // the nearest.
  const beyondOf=p=>{
    const d=p.sub(eye),out=float(0).toVar()
    for(let i=0;i<4;i++){const s=sides.element(int(i));out.assign(out.max(s.xyz.dot(d).add(s.w)))}
    return out
  }
  const spacingOf=(distance,beyond,facing,far=distance)=>{
    const s=v=>{const x=v.clamp(0,1).toVar();return x.mul(x).mul(x.mul(-2).add(3))}
    const more=s(beyond.div(far.mul(.3).add(.02))).mul(loose.sub(1)).max(s(facing.negate().sub(.15).div(.35)).mul(behind.sub(1))).add(1)
    return distance.mul(grow.x).add(grow.y).mul(more).max(grow.z)
  }
  const spacingAt=(p,out)=>{const v=eye.sub(p).toVar(),d=v.length().toVar();return spacingOf(d,beyondOf(p),out.dot(v).div(out.length().mul(d).max(1e-9)))}

  // ---- a place on a patch: corners in order, so that a side two patches
  // share is worked out from the same numbers by the same sums.
  const corner=(id,row)=>read('corners',id.mul(4).add(row))
  const real=v=>uintBitsToFloat(v)
  const weigh=(a,b,c,w)=>a.mul(w.x).add(b.mul(w.y)).add(c.mul(w.z))
  // Where a thing stands: rows 0-2 bring it to where its layers are worked
  // out, 3-5 its normals, 6 says how large it is, 7-9 bring it from there to
  // where it is now, and 10 is how that turns it.
  const placeRow=(at,k)=>real(read('places',at.mul(PLACE).add(k)))
  const rows=(at,from=0)=>[0,1,2].map(k=>placeRow(at,from+k).toVar())
  const moved=(m,p)=>vec3(m[0].xyz.dot(p).add(m[0].w),m[1].xyz.dot(p).add(m[1].w),m[2].xyz.dot(p).add(m[2].w))
  const along=(m,v)=>vec3(m[0].xyz.dot(v),m[1].xyz.dot(v),m[2].xyz.dot(v))
  const turned=(at,n)=>vec3(...[3,4,5].map(k=>placeRow(at,k).xyz.dot(n)))
  const nowOf=at=>{if(!moving)return {to:p=>p,turn:v=>v};const m=rows(at,7);return {to:p=>moved(m,p),turn:v=>along(m,v)}}
  // One part of a patch: which level, upright or turned round, and where.
  const level=z=>z.bitAnd(15),isDown=z=>z.shiftRight(4).bitAnd(1).equal(1),cellOf=z=>uvec2(z.shiftRight(5).bitAnd(4095),z.shiftRight(17).bitAnd(4095))
  const named=(l,down,cell)=>l.bitOr(down.select(uint(16),uint(0))).bitOr(cell.x.shiftLeft(5)).bitOr(cell.y.shiftLeft(17))

  // How many levels a part needs before the longest of its sides is short
  // enough at the closest it comes.
  const wants=(patch,at,z)=>Fn(()=>{
    const ids=read('patches',patch).toVar(),m=rows(at),now=nowOf(at),l=level(z).toVar(),cell=cellOf(z).toVar(),down=isDown(z).toVar(),n=uint(1).shiftLeft(l).toVar(),step=float(1).div(float(n)).toVar()
    const c=[0,1,2].map(k=>real(corner(ids[['x','y','z'][k]],uint(0))).toVar())
    const at3=(p,q)=>{const x=float(p).mul(step).toVar(),y=float(q).mul(step).toVar();return weigh(c[0],c[1],c[2],vec3(x.add(y).oneMinus(),x,y)).toVar()}
    const x=cell.x,y=cell.y,x1=x.add(1),y1=y.add(1)
    const a=at3(down.select(x1,x),down.select(y1,y)),b=at3(down.select(x,x1),down.select(y1,y)),d=at3(down.select(x1,x),down.select(y,y1))
    const [A,B,D]=[a,b,d].map(v=>now.to(moved(m,v.xyz)).toVar()),middle=A.add(B).add(D).div(3).toVar()
    const radius=A.sub(middle).length().max(B.sub(middle).length()).max(D.sub(middle).length()).toVar()
    const away=middle.sub(eye).length().toVar(),near=away.sub(radius).max(0),beyond=beyondOf(middle).sub(radius).max(0)
    // The most that any of it can face the eye: what it does in the middle, and
    // by how much both ways can turn from there.
    const o=[0,1,2].map(k=>real(corner(ids[['x','y','z'][k]],uint(1))).xyz.toVar()),out3=(p,q)=>{const x=float(p).mul(step).toVar(),y=float(q).mul(step).toVar();return now.turn(turned(at,weigh(o[0],o[1],o[2],vec3(x.add(y).oneMinus(),x,y)))).normalize().toVar()}
    const O=[out3(down.select(x1,x),down.select(y1,y)),out3(down.select(x,x1),down.select(y1,y)),out3(down.select(x1,x),down.select(y,y1))],mean=O[0].add(O[1]).add(O[2]).toVar(),mid=mean.div(mean.length().max(1e-3)).toVar()
    const facing=mid.dot(eye.sub(middle)).div(away.max(1e-6)).add(O.map(v=>v.sub(mid).length()).reduce((a,b)=>a.max(b)).add(radius.div(away.max(radius).max(1e-6))).mul(1.6))
    let long=a.w.max(b.w).max(d.w).mul(placeRow(at,6).x);if(drawn)long=long.mul(drawn(middle,radius))
    const spacing=spacingOf(near,beyond,facing,away.add(radius)).toVar()
    // What a vertex asks about reaches a little beyond the piece it is in.
    if(walls)long=long.mul(walls(moving?moved(m,a.add(b).add(d).div(3).xyz).toVar():middle,radius.mul(1.5),spacing,true))
    const want=long.div(spacing).log2().ceil()
    return want.clamp(0,DEEPEST).toInt()
  })()
  // Hand a part on: to be divided further, or to be diced. Whoever divides
  // takes the room for all of its pieces first. Is there none left, the part
  // is diced as it is, and everything has to be that much coarser.
  const hand=(next,patch,at,z,want)=>{
    const l=level(z).toInt(),left=want.sub(atomicLoad(loadOut.element(uint(LESS))).toInt()).sub(l).max(0).toVar(),more=(next?left.sub(FINEST).clamp(0,3):int(0)).toUint().toVar()
    if(next)If(more.greaterThan(0),()=>{
      const rest=uint(1).shiftLeft(more.mul(2)).sub(1).toVar()
      If(atomicAdd(loadOut.element(uint(3)),rest).add(rest).add(total).greaterThan(uint(MOST)),()=>{more.assign(0)})
      If(more.greaterThan(0),()=>{next.add(uvec4(patch,at,z,more))})
    })
    If(more.equal(0),()=>{
      const deep=left.min(FINEST).toUint().toVar(),n=uint(1).shiftLeft(deep).toVar()
      last.add(uvec4(patch,at,z,deep))
      // How many vertices and triangles it can become, at most.
      atomicAdd(loadOut.element(uint(0)),n.add(1).mul(n.add(2)).shiftRight(1));atomicAdd(loadOut.element(uint(1)),n.mul(n))
      atomicMax(loadOut.element(uint(4)),left.sub(FINEST).max(0).toUint())
    })
  }
  const begin=Fn(()=>{
    If(instanceIndex.lessThan(total),()=>{
      const r=read('roots',instanceIndex).toVar(),want=wants(r.x,r.y,uint(0)).toVar()
      hand(first,r.x,r.y,uint(0),want)
    })
  })().computeKernel([LANES]).setName(EXACT+name+' begin')
  const splitter=(from,next,label)=>{
    const kernel=Fn(()=>{
      const line=lineOf(),it=from.get.element(line).toVar(),lane=invocationLocalIndex,z=it.z.toVar(),steps=it.w.toVar()
      If(line.lessThan(atomicLoad(loadOut.element(from.count))).and(lane.lessThan(uint(1).shiftLeft(steps.mul(2)))),()=>{
        const cell=cellOf(z).toVar(),down=isDown(z).toVar(),rest=lane.toVar()
        Loop({start:uint(0),end:steps,type:'uint',condition:'<'},()=>{
          // Four halves of a triangle: at its corners, and turned round between.
          const k=rest.bitAnd(3).toVar(),twice=cell.mul(2).toVar()
          rest.assign(rest.shiftRight(2))
          If(down,()=>{
            cell.assign(twice.add(uvec2(k.equal(1).select(uint(0),uint(1)),k.equal(2).select(uint(0),uint(1)))))
            down.assign(k.notEqual(3))
          }).Else(()=>{
            cell.assign(twice.add(uvec2(k.equal(1).select(uint(1),uint(0)),k.equal(2).select(uint(1),uint(0)))))
            down.assign(k.equal(3))
          })
        })
        const part=named(level(z).add(steps),down,cell).toVar(),want=wants(it.x,it.y,part).toVar()
        hand(next,it.x,it.y,part,want)
      })
    })().computeKernel([LANES]).setName(EXACT+name+' '+label)
    kernel.dispatchSize=from.args
    return kernel
  }
  const splits=[splitter(first,second,'split'),splitter(second,third,'split again'),splitter(third,null,'split once more')]
  const piecesOf=()=>float(atomicLoad(loadOut.element(last.count)).min(uint(MOST)))
  // By how much the distance between vertices has to grow for all of them to
  // find room: the same everywhere, so that nothing comes apart. Goes with
  // the square root, and in steps of whole levels where parts are small.
  const weigher=Fn(()=>{
    // yields: how much of what was asked for there was in the last pictures.
    const share=uintBitsToFloat(knownOut.element(uint(0))).mul(1.1).max(yields).min(1).toVar(),pieces=piecesOf().toVar()
    // Each piece has three corners whatever happens. The others can become fewer.
    const over=[mine.x,mine.y].map((most,k)=>{const least=pieces.mul(k?1:3);return float(atomicLoad(loadOut.element(uint(k)))).mul(share).sub(least).div(most.mul(.97).sub(least).max(1))}).reduce((a,b)=>a.max(b)).toVar()
    const times=k=>float(uint(1).shiftLeft(atomicLoad(loadOut.element(uint(k)))))
    atomicStore(loadOut.element(uint(2)),floatBitsToUint(over.greaterThan(1).select(over.sqrt().mul(1.5),float(1)).max(times(4)).mul(times(LESS))))
    const groups=uint(0).toVar(),start=uint(0).toVar()
    PIECE.forEach(({lanes},d)=>{
      const many=atomicLoad(loadOut.element(uint(KINDS+d))).toVar()
      groups.addAssign(many.mul(lanes).add(LANES-1).div(LANES));atomicStore(loadOut.element(uint(GROUPS+d)),groups);atomicStore(loadOut.element(uint(FROM+d)),start);start.addAssign(many)
    })
    ;[uint(WIDE),groups.add(WIDE-1).div(WIDE),uint(1),uint(0)].forEach((v,k)=>waysOut.element(uint(k)).assign(v))
    atomicStore(taken.element(uint(0)),firstRow);atomicStore(taken.element(uint(1)),firstCorner)
    drawOut.element(uint(2)).assign(firstCorner);drawOut.element(uint(5)).assign(firstRow)
  })().computeKernel([1]).setName(EXACT+name+' weigh')
  const sort=Fn(()=>{
    const i=lineOf().mul(LANES).add(invocationLocalIndex).toVar()
    If(i.lessThan(atomicLoad(loadOut.element(last.count)).min(uint(MOST))),()=>{sortedOut.element(atomicAdd(loadOut.element(last.get.element(i).w.add(FROM)),uint(1))).assign(i)})
  })().computeKernel([LANES]).setName(EXACT+name+' sort')
  sort.dispatchSize=last.args

  // ---- dice
  const dice=Fn(()=>{
    // All pieces of a workgroup lie in these one behind the other.
    const held=workgroupArray('vec4',mostOf(p=>p.v+9)),slides=rim?workgroupArray('vec4',mostOf(p=>p.v+9)):null,footing=above?workgroupArray('vec4',mostOf(p=>p.v+9)):null,name3=workgroupArray('uint',mostOf(()=>3)),alive=workgroupArray('uint',mostOf(p=>p.vw)).toAtomic(),good=workgroupArray('uint',mostOf(p=>p.fw)).toAtomic(),three=workgroupArray('uint',mostOf(p=>p.f)),begins=workgroupArray('uint',mostOf(p=>p.vw+p.fw+3))
    // How often the pieces of this workgroup are cut, and which of them this lane
    // is for. By now the list says where they end.
    const group=lineOf(),deep=uint(0).toVar(),before=uint(0).toVar()
    for(let d=0;d<FINEST;d++){const end=loadIn.element(uint(GROUPS+d)).toVar();If(group.greaterThanEqual(end),()=>{deep.assign(d+1);before.assign(end)})}
    const by=key=>PIECE.map(p=>uint(p[key])).reduceRight((rest,v,d)=>deep.equal(uint(d)).select(v,rest)).toVar()
    const lanes=by('lanes'),seat=invocationLocalIndex.div(lanes).toVar(),lane=invocationLocalIndex.sub(seat.mul(lanes)).toVar()
    const many=loadIn.element(deep.add(KINDS)).toVar(),nth=group.sub(before).mul(uint(LANES).div(lanes)).add(seat).toVar(),here=nth.lessThan(many).toVar()
    const it=last.get.element(sortedIn.element(loadIn.element(deep.add(FROM)).sub(many).add(nth))).toVar()
    const ids=read('patches',it.x).toVar(),at=it.y.toVar(),l=level(it.z).toVar(),cell=cellOf(it.z).toVar(),down=isDown(it.z).toVar()
    const n=uint(1).shiftLeft(deep).toVar(),ni=n.toInt().toVar(),m=l.add(deep).toVar(),step=float(1).div(float(uint(1).shiftLeft(m))).toVar()
    const count=by('v'),faces=by('f'),vw=by('vw'),fw=by('fw'),ofHeld=seat.mul(count.add(9)).toVar(),ofAlive=seat.mul(vw).toVar(),ofGood=seat.mul(fw).toVar(),ofThree=seat.mul(faces).toVar(),ofBegins=seat.mul(vw.add(fw).add(3)).toVar(),ofNames=seat.mul(3).toVar()
    const heldAt=i=>held.element(ofHeld.add(i)),slideAt=i=>slides.element(ofHeld.add(i)),footAt=i=>footing.element(ofHeld.add(i)),nameAt=k=>name3.element(ofNames.add(k)),none=uint(0)
    const M=rows(at),now=nowOf(at),its=placeRow(at,6).toVar(),big=its.x,perUV=its.y,seam=ids.w.shiftRight(1).toVar()
    const pick=['x','y','z'],c0=pick.map(k=>corner(ids[k],uint(0)).toVar()),c1=pick.map(k=>corner(ids[k],uint(1)).toVar()),c2=pick.map(k=>corner(ids[k],uint(2)).toVar()),c3=pick.map(k=>corner(ids[k],uint(3)).toVar())
    // The rows of vertices of this part, and the patch's own lattice.
    const latticeOf=v=>{
      const a=float(ni.mul(2).add(3)).toVar(),q=a.sub(a.mul(a).sub(float(v).mul(8)).max(0).sqrt()).mul(.5).add(1e-3).floor().toInt().toVar()
      const p=v.toInt().sub(q.mul(ni.mul(2).add(3).sub(q)).div(2)).toVar(),x=cell.x.toInt().mul(ni).toVar(),y=cell.y.toInt().mul(ni).toVar()
      return {P:down.select(x.add(ni).sub(p),x.add(p)).toVar(),Q:down.select(y.add(ni).sub(q),y.add(q)).toVar()}
    }
    const localOf=(P,Q)=>{
      const x=cell.x.toInt().mul(ni),y=cell.y.toInt().mul(ni),p=down.select(x.add(ni).sub(P),P.sub(x)).toVar(),q=down.select(y.add(ni).sub(Q),Q.sub(y)).toVar()
      return q.mul(ni.mul(2).add(3).sub(q)).div(2).add(p)
    }
    // Which level a vertex came in at, and the way to its two parents. The
    // first lies at +way (patches.js, originOf).
    const originOf=(P,Q)=>{
      const t=countTrailingZeros(P.bitOr(Q).toUint()).toVar(),old=P.bitOr(Q).equal(0).or(t.greaterThanEqual(m)).toVar()
      const s=int(1).shiftLeft(t.min(uint(15))).toVar(),oddP=P.toUint().shiftRight(t.min(uint(15))).bitAnd(1).equal(1).toVar(),oddQ=Q.toUint().shiftRight(t.min(uint(15))).bitAnd(1).equal(1).toVar()
      const x=oddP.select(oddQ.select(s,s.negate()),int(0)).toVar(),y=oddQ.select(oddP.or(P.equal(0)).select(s.negate(),s),int(0)).toVar()
      return {old,level:m.sub(t),x,y}
    }
    const shares=(P,Q)=>{const x=float(P).mul(step).toVar(),y=float(Q).mul(step).toVar();return vec3(x.add(y).oneMinus(),x,y).toVar()}
    const baseOf=w=>weigh(real(c0[0]),real(c0[1]),real(c0[2]),w).toVar()
    const outOf=w=>turned(at,weigh(real(c1[0]).xyz,real(c1[1]).xyz,real(c1[2]).xyz,w))
    const paintOf=w=>weigh(unpackUnorm4x8(c1[0].w),unpackUnorm4x8(c1[1].w),unpackUnorm4x8(c1[2].w),w)
    // How fast each of them changes on this patch, for each metre.
    const paints=painted&&(()=>{
      const [a,b,c]=c0.map(c=>moved(M,real(c).xyz).toVar()),e=b.sub(a).toVar(),f=c.sub(a).toVar(),N=e.cross(f).toVar(),per=float(1).div(N.dot(N).max(1e-20)).toVar(),p=f.cross(N).mul(per).toVar(),q=N.cross(e).mul(per).toVar()
      const first=unpackUnorm4x8(c1[0].w).toVar(),x=unpackUnorm4x8(c1[1].w).sub(first).toVar(),y=unpackUnorm4x8(c1[2].w).sub(first).toVar()
      return x.mul(x).mul(p.dot(p)).add(x.mul(y).mul(p.dot(q).mul(2))).add(y.mul(y).mul(q.dot(q))).max(0).sqrt().toVar()
    })()
    // Which way the shape faces once evened out, how far it moves for that,
    // up and aside, and how far the next sharp edges are, out and in
    // (patches.js).
    //
    // It is smooth across patches too. How thick snow lies goes by how level the
    // shape is, and would show every triangle of the mesh if that went straight
    // from corner to corner. So each corner says what it knows of its
    // surroundings, a bent sheet through itself and the other two, and how much
    // it counts falls to nothing at the side across, slowly at the end: there
    // only the two know that the next patch has as well.
    const turned3=smooth?pick.map(k=>{const v=read('bends',ids[k]).toVar();return pick.map(c=>unpackHalf2x16(v[c]).toVar())}):[],turns=turned3.map(([p,q,r])=>d=>vec3(vec3(p.x,p.y,q.x).dot(d),vec3(p.y,q.y,r.x).dot(d),vec3(q.x,r.x,r.y).dot(d)))
    const others=[[1,2],[2,0],[0,1]],evenedOf=smooth?(()=>{
      const N=c2.map(c=>unfold(c.x).toVar()),E=c2.map((c,i)=>real(c0[i]).xyz.add(vec3(unpackHalf2x16(c.y),unpackHalf2x16(c.w).x)).toVar())
      const sheets=[E,N].map((v,which)=>{
        // How it sets out from a corner to each other one, what is missing when it
        // gets there, and the same for the way between those two.
        const out=others.map((o,i)=>o.map(j=>{const d=E[j].sub(E[i]);return (which?turns[i](d):d.sub(N[i].mul(N[i].dot(d)))).toVar()}))
        const rest=others.map((o,i)=>o.map((j,k)=>v[j].sub(v[i]).sub(out[i][k]).toVar()))
        const both=others.map(([j,k],i)=>rest[i][0].add(rest[i][1]).sub(rest[j][0].add(rest[k][1]).mul(.5)).toVar())
        return {v,out,rest,both}
      })
      return w=>{
        const q=w.mul(w).toVar(),share=q.div(q.x.add(q.y).add(q.z)).toVar(),b=pick.map(k=>w[k])
        return sheets.map(({v,out,rest,both})=>others.map(([j,k],i)=>v[i].add(out[i][0].mul(b[j])).add(out[i][1].mul(b[k])).add(rest[i][0].mul(q[pick[j]])).add(rest[i][1].mul(q[pick[k]])).add(both[i].mul(b[j].mul(b[k]))).mul(share[pick[i]])).reduce((a,b)=>a.add(b)).toVar())
      }
    })():null
    const aroundOf=w=>{
      const smoothly=evenedOf?.(w),even=turned(at,smoothly?smoothly[1]:weigh(unfold(c2[0].x),unfold(c2[1].x),unfold(c2[2].x),w)).normalize().toVar()
      const go=along(M,smoothly?smoothly[0].sub(baseOf(w).xyz):weigh(...c2.map(c=>vec3(unpackHalf2x16(c.y),unpackHalf2x16(c.w).x)),w)).toVar(),sunk=go.dot(even).toVar()
      // How the evened shape turns towards a way along itself, and how much it
      // bends at most, for each metre: goes evenly from corner to corner.
      const turning=smooth&&(v=>{const u=M[0].xyz.mul(v.x).add(M[1].xyz.mul(v.y)).add(M[2].xyz.mul(v.z)).toVar();return along(M,weigh(...turns.map(f=>f(u)),w)).div(big.mul(big).mul(big)).toVar()})
      const bent=smooth&&weigh(...turned3.map(([p,q,r])=>vec3(p.x,q.y,r.y).dot(vec3(p.x,q.y,r.y)).add(vec3(p.y,q.x,r.x).dot(vec3(p.y,q.x,r.x)).mul(2)).sqrt()),w).div(big).toVar()
      return {even,go,sunk,turning,bent,aside:go.sub(even.mul(sunk)).toVar(),edges:weigh(...c2.map(c=>vec2(c.z.bitAnd(0xffff).toFloat(),c.z.shiftRight(16).toFloat())),w).div(16000).toVar()}
    }
    // Where a vertex goes, from how high the surface is there. A thick layer
    // stands on the evened shape and rises from that: a rough stone's own
    // ways out lead in all directions.
    const riseBy=({r,aside},out,near)=>{const p=(near?mix(out,near.even,r.z):out).mul(r.x);return aside?p.add(aside):p}

    // Whether it lies on a seam or a hard edge, and how many sides meet there.
    const row=k=>read('seams',seam.sub(1).mul(SEAM).add(k))
    const sewnAt=w=>{
      const rounds=uint(1).toVar(),mode=uint(0).toVar(),side=uint(0).toVar(),whole=[w.x.greaterThanEqual(1),w.y.greaterThanEqual(1),w.z.greaterThanEqual(1)],none=[w.x.equal(0),w.y.equal(0),w.z.equal(0)]
      If(seam.notEqual(0),()=>{
        const atEnd=whole[0].or(whole[1]).or(whole[2]).toVar()
        If(atEnd,()=>{
          side.assign(whole[0].select(uint(0),whole[1].select(uint(1),uint(2))))
          const from=side.mul(ROUND).add(6),n=uint(0).toVar()
          for(let k=0;k<ROUND;k++)n.addAssign(row(from.add(k)).w.shiftRight(31))
          If(n.notEqual(0),()=>{rounds.assign(n);mode.assign(1)})
        }).ElseIf(none[0].or(none[1]).or(none[2]),()=>{
          side.assign(none[2].select(uint(0),none[0].select(uint(1),uint(2))))
          If(row(side.mul(2)).w.notEqual(0),()=>{rounds.assign(2);mode.assign(2)})
        })
      })
      return {rounds,mode,side}
    }
    // Where something ends, an even grid of vertices makes saw teeth of its edge.
    // So those that are close to it move onto it, along the patch. Is it a step,
    // as at a flake that has lifted, all on the inside that have one outside next
    // to them have to stand on it: they are what one sees against the ground. One
    // on a side of its patch stays on that, as the patch beyond moves it too, no
    // other leaves the patch, and the corners stay where they are. Returns its new
    // shares of the corners.
    const slideOf=(w,spacing,sewn)=>{
      const to=w.toVar()
      If(sewn.mode.equal(0).and(w.x.max(w.y).max(w.z).lessThan(1)),()=>{
        const [A,B,C]=c0.map(c=>moved(M,real(c).xyz).toVar()),e=B.sub(A).toVar(),f=C.sub(A).toVar(),N=e.cross(f).toVar(),per=N.dot(N).max(1e-20).toVar(),bound=w.x.min(w.y).min(w.z).equal(0).toVar()
        const by=w.x.equal(0).select(vec3(0,-1,1),w.y.equal(0).select(vec3(-1,0,1),vec3(-1,1,0))).toVar(),side=w.x.equal(0).select(C.sub(B),w.y.equal(0).select(f,e)).toVar(),long=side.length().max(1e-9).toVar()
        const first=float(1).toVar(),much=float(0).toVar(),least=float(0).toVar()
        Loop(4,({i})=>{
          const {away,way,steep}=rim({place:moved(M,baseOf(to).xyz).toVar(),normal:turned(at,weigh(unfold(c3[0].w),unfold(c3[1].w),unfold(c3[2].w),to)).normalize().toVar(),spacing,...around?aroundOf(to):{}})
          If(i.equal(0),()=>{
            // Two vertices side by side are up to twice as far apart as they should,
            // and up to three times while the one between them is on its way.
            const far=away.abs().div(spacing.mul(2)).toVar(),inside=away.greaterThan(0)
            first.assign(inside.select(1,-1));least.assign(steep.mul(spacing.mul(.02).max(2e-5)))
            much.assign(steep.greaterThan(.5).select(inside.select(far.sub(1.5).div(.5),far.sub(.5).div(.4)),far.sub(.35).div(.3)).clamp(0,1).oneMinus())
            If(much.equal(0),()=>{Break()})
          }).Else(()=>{
            const off=away.mul(first).toVar()
            If(steep.greaterThan(.5).select(off.greaterThan(0).and(off.lessThan(least.mul(3))),off.abs().lessThan(spacing.mul(.05))),()=>{Break()})
            If(i.equal(3),()=>{much.assign(0);Break()})
          })
          const go=first.mul(least).mul(1.5).sub(away).clamp(spacing.mul(-3),spacing.mul(3)).toVar(),d=way.mul(go).toVar(),straight=way.dot(side).div(long).toVar()
          to.addAssign(bound.select(by.mul(straight.abs().greaterThan(.3).select(go.div(straight).div(long),0)),vec3(0,d.cross(f).dot(N),e.cross(d).dot(N)).div(per).mul(vec3(0,1,1)).toVar()))
          If(bound.not(),()=>{to.x.assign(to.y.add(to.z).oneMinus())})
        })
        // Not past a side of the patch, nor past the end of one.
        const by3=to.sub(w).mul(much).toVar(),left=(v,d)=>d.lessThan(0).select(v.div(d.negate().max(1e-9)),1)
        to.assign(w.add(by3.mul(left(w.x,by3.x).min(left(w.y,by3.y)).min(left(w.z,by3.z)).clamp(0,1))))
      })
      return to
    }

    // How high the surface is there, how far a straight line misses it, and
    // how much of it lies on the evened shape. Along a seam or a hard edge the
    // mean of what every side says.
    const rise=(place,w,spacing,length,near,{rounds,mode,side})=>{
      const sum=vec3(0).toVar(),beside=aside?vec3(0).toVar():null,foot=above?vec4(0).toVar():null
      // The way it faces from its bits, as the other side of a seam has it.
      const N=[0,1,2].map(k=>unfold(c3[k].w).toVar()),T=[0,1,2].map(k=>unfoldFrame(c3[k].z).toVar()),uvs=[0,1,2].map(k=>real(c3[k].xy).toVar()),hand=handOf(c3[0].z).toVar()
      Loop({start:uint(0),end:rounds,type:'uint',condition:'<'},({i})=>{
        const put=(k,r)=>{uvs[k].assign(real(r.xy));N[k].assign(unfold(r.z));T[k].assign(unfoldFrame(r.w))}
        If(mode.equal(1),()=>{
          const r=row(side.mul(ROUND).add(6).add(i)).toVar()
          for(let k=0;k<3;k++)put(k,r)
          hand.assign(handOf(r.w))
        }).ElseIf(mode.equal(2).and(i.equal(1)),()=>{
          const a=row(side.mul(2)).toVar(),b=row(side.mul(2).add(1)).toVar()
          If(side.equal(0),()=>{put(0,a);put(1,b)}).ElseIf(side.equal(1),()=>{put(1,a);put(2,b)}).Else(()=>{put(2,a);put(0,b)})
          hand.assign(handOf(a.w))
        })
        const normal=turned(at,weigh(N[0],N[1],N[2],w)).normalize().toVar(),right=weigh(T[0],T[1],T[2],w).toVar()
        const across=along(M,right).toVar(),flat=across.sub(normal.mul(across.dot(normal))).toVar()
        const R=flat.div(flat.length().max(1e-9)).toVar()
        const h=height({place,normal,uv:weigh(uvs[0],uvs[1],uvs[2],w).toVar(),right:R,down:normal.cross(R).mul(hand).toVar(),paint:paintOf(w).toVar(),...(painted?{painted:paints}:{}),perUV,spacing,...near})
        sum.addAssign(vec3(h.height,h.uneven(length),h.lean??0));if(h.aside)beside.addAssign(h.aside);if(foot)foot.addAssign(h.above)
      })
      return {r:sum.div(float(rounds)).toVar(),aside:beside&&beside.div(float(rounds)),foot:foot&&foot.div(float(rounds))}
    }

    // A place of the lattice, and how far a vertex there could be there yet, 0
    // to 1, going by how far away it is.
    const coarser=uintBitsToFloat(loadIn.element(uint(2))).toVar()
    const presence=(P,Q)=>{
      const {old,level:own}=originOf(P,Q),w=shares(P,Q),base=baseOf(w),place=moved(M,base.xyz).toVar(),spacing=spacingAt(now.to(place),now.turn(outOf(w))).mul(coarser).toVar(),there=float(1).toVar(),half=float(0).toVar()
      If(old.not(),()=>{
        half.assign(base.w.mul(big).div(float(uint(1).shiftLeft(own.sub(1)))));if(drawn)half.mulAssign(drawn(place))
        const long=half.toVar()
        if(walls)If(half.lessThan(spacing.mul(EASE)).and(half.greaterThan(spacing.div(WALLS))),()=>{long.mulAssign(walls(place,half,spacing))})
        there.assign(long.div(spacing).sub(1).div(EASE-1).clamp(0,1))
      })
      return {w,place,spacing,there,half}
    }
    // How far off the shape may be there: more where relief points at the eye
    // than where it is seen from the side.
    const allowed=(place,out)=>{
      const v=now.to(place).sub(eye).toVar(),d=v.length().max(1e-4).toVar(),facing=v.dot(now.turn(out)).div(d.mul(out.length().max(1e-4))).clamp(-1,1)
      return d.mul(missed.x).add(missed.y).mul(coarser).div(facing.mul(facing).oneMinus().sqrt().max(missed.z))
    }
    const step1=(P,Q,k=1)=>{const {x,y}=originOf(P,Q);P.addAssign(x.mul(k));Q.addAssign(y.mul(k))}
    const ends=[uint(0),n,count.sub(1)],endOf=k=>k.equal(0).select(ends[0],k.equal(1).select(ends[1],ends[2]))
    // Every vertex where it belongs, as far as it is there at all: not where
    // it would be closer to others than anybody can see, nor where the
    // surface is as good as straight without it.
    //
    // One that is not there lies on its first parent, and that is in this
    // part too, unless it is a corner of the part. A part can be cut finer
    // than is needed all over it, so its corners may lie on places outside.
    // The second round is for that: for each corner the place it stands on,
    // and the two parents of that.
    Loop(2,({i:round})=>{
      const second=round.equal(1).toVar()
      Loop({start:second.select(count.add(lane),lane),end:here.select(second.select(count.add(9),count),none),type:'uint',condition:'<',update:lanes,name:'v'},({v:i})=>{
        const e=i.sub(count).toVar(),k=e.div(3).toVar(),which=e.sub(k.mul(3)).toVar(),{P,Q}=latticeOf(second.select(endOf(k),i))
        const place=vec3(0).toVar(),stood=rim?vec3(0).toVar():null,foot=above?vec4(0).toVar():null,there=float(0).toVar(),forced=bool(false).toVar(),idle=second.and(heldAt(endOf(k)).w.greaterThanEqual(1)).toVar()
        If(idle.and(which.equal(0)),()=>{nameAt(k).assign(P.toUint().bitOr(Q.toUint().shiftLeft(16)))})
        If(idle.not(),()=>{Loop(DEEPEST+2,()=>{
          const now=presence(P,Q)
          place.assign(now.place);there.assign(now.there);if(rim)stood.assign(now.w)
          If(there.greaterThan(0),()=>{
            const sewn=sewnAt(now.w);let {w}=now
            if(rim){w=slideOf(w,now.spacing,sewn);stood.assign(w);place.assign(moved(M,baseOf(w).xyz))}
            const out=outOf(w).toVar(),near=around?aroundOf(w):null,r=rise(place.toVar(),w,now.spacing,now.half.mul(2),near,sewn)
            If(now.half.greaterThan(0),()=>{there.assign(there.min(r.r.y.div(allowed(place,out)).sub(1).mul(2).clamp(0,1)))})
            place.addAssign(riseBy(r,out,near));if(above)foot.assign(r.foot)
          })
          If(second.not().or(forced),()=>{Break()})
          If(there.greaterThan(0),()=>{
            If(which.equal(0),()=>{nameAt(k).assign(P.toUint().bitOr(Q.toUint().shiftLeft(16)))})
            If(which.equal(0).or(there.greaterThanEqual(1)),()=>{Break()})
            step1(P,Q,which.equal(1).select(int(1),int(-1)));forced.assign(true)
          }).Else(()=>{step1(P,Q)})
        })})
        heldAt(i).assign(vec4(place,there));if(rim)slideAt(i).assign(vec4(stood,0));if(above)footAt(i).assign(foot)
        const v=second.select(endOf(k),i).toVar()
        If(second.select(which.equal(0),there.greaterThan(0)),()=>{atomicOr(alive.element(ofAlive.add(v.shiftRight(5))),uint(1).shiftLeft(v.bitAnd(31)))})
      })
      workgroupBarrier()
    })
    // Whom a vertex lies on in the end. Two corners can lie on the same.
    const stands=v=>{
      const id=v.toVar()
      Loop(FINEST+1,()=>{
        If(heldAt(id).w.greaterThan(0).or(id.equal(ends[0])).or(id.equal(ends[1])).or(id.equal(ends[2])),()=>{Break()})
        const {P,Q}=latticeOf(id),{x,y}=originOf(P,Q)
        id.assign(localOf(P.add(x),Q.add(y)).toUint())
      })
      If(id.equal(ends[2]),()=>{
        If(nameAt(2).equal(nameAt(1)),()=>{id.assign(ends[1])})
        If(nameAt(2).equal(nameAt(0)),()=>{id.assign(ends[0])})
      })
      If(id.equal(ends[1]).and(nameAt(1).equal(nameAt(0))),()=>{id.assign(ends[0])})
      return id
    }
    Loop({start:lane,end:here.select(faces,none),type:'uint',condition:'<',update:lanes},({i})=>{
      const f=float(ni),q=f.sub(f.mul(f).sub(float(i)).max(0).sqrt()).add(1e-3).floor().toInt().toVar(),j=i.toInt().sub(q.mul(ni.mul(2).sub(q))).toVar(),p=j.shiftRight(uint(1)).toVar(),odd=j.bitAnd(1).equal(1).toVar()
      const local=(p,q)=>q.mul(ni.mul(2).add(3).sub(q)).div(2).add(p).toUint()
      const a=stands(odd.select(local(p.add(1),q),local(p,q))),b=stands(odd.select(local(p.add(1),q.add(1)),local(p.add(1),q))),c=stands(local(p,q.add(1)))
      If(a.notEqual(b).and(b.notEqual(c)).and(c.notEqual(a)),()=>{
        three.element(ofThree.add(i)).assign(a.bitOr(b.shiftLeft(8)).bitOr(c.shiftLeft(16)))
        atomicOr(good.element(ofGood.add(i.shiftRight(5))),uint(1).shiftLeft(i.bitAnd(31)))
      })
    })
    workgroupBarrier()
    // Room for what there is, for all of the part at once.
    const beginsAt=i=>begins.element(ofBegins.add(i)),ofGoods=vw,ofRoom=vw.add(fw).toVar()
    If(lane.equal(0).and(here),()=>{
      const v=uint(0).toVar(),t=uint(0).toVar()
      Loop({start:none,end:vw,type:'uint',condition:'<'},({i})=>{beginsAt(i).assign(v);v.addAssign(countOneBits(atomicLoad(alive.element(ofAlive.add(i)))))})
      Loop({start:none,end:fw,type:'uint',condition:'<'},({i})=>{beginsAt(i.add(ofGoods)).assign(t);t.addAssign(countOneBits(atomicLoad(good.element(ofGood.add(i)))))})
      const from=atomicAdd(taken.element(uint(0)),v.mul(ROWS)).toVar(),to=atomicAdd(taken.element(uint(1)),t.mul(3)).toVar()
      beginsAt(ofRoom).assign(from);beginsAt(ofRoom.add(1)).assign(to)
      beginsAt(ofRoom.add(2)).assign(from.add(v.mul(ROWS)).lessThanEqual(endRow).and(to.add(t.mul(3)).lessThanEqual(endCorner)).select(uint(1),uint(0)))
    })
    workgroupBarrier()
    const rank=(bits,first,offset,i)=>{const word=i.shiftRight(5);return beginsAt(word.add(offset)).add(countOneBits(atomicLoad(bits.element(first.add(word))).bitAnd(uint(1).shiftLeft(i.bitAnd(31)).sub(1))))}
    const from=beginsAt(ofRoom).toVar(),to=beginsAt(ofRoom.add(1)).toVar(),fits=beginsAt(ofRoom.add(2)).equal(1).toVar(),over=ids.w.bitAnd(1).equal(1).toVar()
    // A vertex goes by the first of its rows.
    const rowOf=i=>from.add(rank(alive,ofAlive,none,i).mul(ROWS))
    Loop({start:lane,end:here.select(count,none),type:'uint',condition:'<',update:lanes},({i})=>{
      If(atomicLoad(alive.element(ofAlive.add(i.shiftRight(5)))).bitAnd(uint(1).shiftLeft(i.bitAnd(31))).notEqual(0).and(fits),()=>{
        const its3=heldAt(i).toVar(),stood=rim?slideAt(i).xyz.toVar():null,both=rim?vec3(0).toVar():null,foot=above?footAt(i).toVar():null,feet=above?vec4(0).toVar():null,{P,Q}=latticeOf(i),{x,y}=originOf(P,Q),place=its3.xyz.toVar()
        If(its3.w.lessThan(1),()=>{
          const k=i.equal(ends[0]).select(uint(0),i.equal(ends[1]).select(uint(1),i.equal(ends[2]).select(uint(2),uint(3)))).toVar(),a=vec3(0).toVar(),b=vec3(0).toVar()
          If(k.lessThan(3),()=>{
            const s=count.add(k.mul(3)).toVar(),stand=nameAt(k).toVar() // set in the second round
            its3.assign(heldAt(s));place.assign(its3.xyz);a.assign(heldAt(s.add(1)).xyz);b.assign(heldAt(s.add(2)).xyz)
            if(rim){stood.assign(slideAt(s).xyz);both.assign(slideAt(s.add(1)).xyz.add(slideAt(s.add(2)).xyz))}
            if(above){foot.assign(footAt(s));feet.assign(footAt(s.add(1)).add(footAt(s.add(2))))}
            P.assign(stand.bitAnd(0xffff).toInt());Q.assign(stand.shiftRight(16).toInt())
          }).Else(()=>{
            const u=localOf(P.add(x),Q.add(y)).toUint().toVar(),v=localOf(P.sub(x),Q.sub(y)).toUint().toVar()
            a.assign(heldAt(u).xyz);b.assign(heldAt(v).xyz);if(rim)both.assign(slideAt(u).xyz.add(slideAt(v).xyz));if(above)feet.assign(footAt(u).add(footAt(v)))
          })
          If(its3.w.lessThan(1),()=>{place.assign(mix(a.add(b).mul(.5),place,its3.w));if(rim)stood.assign(mix(both.mul(.5),stood,its3.w));if(above)foot.assign(mix(feet.mul(.5),foot,its3.w))})
        })
        const w=stood??shares(P,Q),base=moved(M,baseOf(w).xyz).toVar()
        const id=rowOf(i).toVar(),paint=paintOf(w)
        const normal=turned(at,weigh(unfold(c3[0].w),unfold(c3[1].w),unfold(c3[2].w),w)),right=weigh(unfoldFrame(c3[0].z),unfoldFrame(c3[1].z),unfoldFrame(c3[2].z),w).toVar()
        const across=along(M,right).toVar(),uv=weigh(real(c3[0].xy),real(c3[1].xy),real(c3[2].xy),w)
        const bytes=uvec4(paint.clamp(0,1).mul(255).add(.5)).toVar()
        poolOut.element(id).assign(uvec4(floatBitsToUint(now.to(place)),fold(normal)))
        poolOut.element(id.add(1)).assign(uvec4(floatBitsToUint(base),fold(across)))
        poolOut.element(id.add(2)).assign(uvec4(floatBitsToUint(uv),bytes.x.bitOr(bytes.y.shiftLeft(8)).bitOr(bytes.z.shiftLeft(16)).bitOr(bytes.w.shiftLeft(24)),packHalf2x16(vec2(perUV.mul(handOf(c3[0].z)),its.z))))
        if(ROWS>3){
          const near=around?aroundOf(w):null,over=above?foot.clamp(-9,9).toVar():vec4(0)
          const says={even:()=>fold(near.even),go:()=>packHalf2x16(near.go.xy),last:()=>packHalf2x16(vec2(smooth?near.go.z:0,over.x)),bend:()=>{const n=unfold(fold(near.even)).toVar(),[a,b]=waysAcross(n),v=near.turning(bend);return packHalf2x16(vec2(v.dot(a),v.dot(b)))},ground:()=>packHalf2x16(over.yz),ground2:()=>packHalf2x16(vec2(over.w,0)),edges:()=>packHalf2x16(near.edges),at:()=>at}
          for(let r=0;r<ROWS-3;r++)poolOut.element(id.add(3+r)).assign(uvec4(...[0,1,2,3].map(k=>says[words[r*4+k]]?.()??uint(0))))
        }
      })
    })
    Loop({start:lane,end:here.select(faces,none),type:'uint',condition:'<',update:lanes},({i})=>{
      If(atomicLoad(good.element(ofGood.add(i.shiftRight(5)))).bitAnd(uint(1).shiftLeft(i.bitAnd(31))).notEqual(0),()=>{
        const t=three.element(ofThree.add(i)).toVar(),into=to.add(rank(good,ofGood,ofGoods,i).mul(3)).toVar()
        const v=k=>fits.select(rowOf(t.shiftRight(k*8).bitAnd(255)),uint(0))
        If(into.add(2).lessThan(endCorner),()=>{
          const a=v(0).toVar(),b=v(1).toVar(),c=v(2).toVar()
          indexOut.element(into).assign(a);indexOut.element(into.add(1)).assign(over.select(c,b));indexOut.element(into.add(2)).assign(over.select(b,c))
        })
      })
    })
  })().computeKernel([LANES]).setName(EXACT+name+' dice')
  dice.dispatchSize=ways
  const finish=Fn(()=>{
    const all=atomicLoad(taken.element(uint(1))).toVar(),from=drawOut.element(uint(2)).toVar(),rows=atomicLoad(taken.element(uint(0))).sub(firstRow).toVar()
    drawOut.element(uint(0)).assign(all.min(endCorner).sub(from))
    drawOut.element(uint(6)).assign(rows);drawOut.element(uint(7)).assign(all.sub(from))
    drawOut.element(uint(8)).assign(drawOut.element(uint(0)));drawOut.element(uint(10)).assign(from)
    // Made coarser it says less exactly how much there is, so then it does not
    // make less of what is known already.
    const asked=k=>float(atomicLoad(loadOut.element(uint(k)))).max(1),less=atomicLoad(loadOut.element(uint(LESS))).toVar(),coarser=uintBitsToFloat(atomicLoad(loadOut.element(uint(2)))).div(float(uint(1).shiftLeft(less))).toVar()
    const was=uintBitsToFloat(knownOut.element(uint(0))),there=float(rows).div(ROWS).div(asked(0)).max(float(all.sub(from)).div(3).div(asked(1))).mul(coarser).mul(coarser).min(1).toVar()
    knownOut.element(uint(0)).assign(floatBitsToUint(coarser.greaterThan(1).select(there.max(was),there)))
    // If it does not find room and there are so many pieces that their own corners
    // fill most of it: a level less is a quarter of the pieces, but for those that
    // are the thing's own triangles.
    const pieces=piecesOf().toVar(),own=float(total),most=mine.x.div(3).min(mine.y).mul(.8).toVar(),next=uintBitsToFloat(knownOut.element(uint(0))).mul(1.1).max(yields).min(1).toVar()
    const fits=asked(0).mul(next).lessThanEqual(mine.x.mul(.97)).and(asked(1).mul(next).lessThanEqual(mine.y.mul(.97)))
    knownOut.element(uint(2)).assign(fits.or(pieces.lessThanEqual(most)).select(uint(0),pieces.sub(own).div(most.sub(own).max(1)).max(1).log2().mul(.5).ceil().clamp(0,DEEPEST).toUint()))
    If(less.equal(0),()=>{[0,1,last.count].forEach((k,i)=>knownOut.element(uint(3+i)).assign(atomicLoad(loadOut.element(uint(k)))))})
    knownOut.element(uint(1)).addAssign(rows.greaterThan(endRow.sub(firstRow)).or(all.greaterThan(endCorner)).select(uint(1),uint(0)).mul(uint(1).sub(trial)))
  })().computeKernel([1]).setName(EXACT+name+' finish')
  weigher.dispatchSize=finish.dispatchSize=[1,1,1]
  const kernels=[begin,...splits,weigher,sort,dice,finish]

  // ---- the mesh that draws it, for any material
  // What a vertex says, by name: how many numbers, and how they are read. row(k):
  // the k-th of its rows.
  const fields=row=>{
    const word=key=>{const i=words.indexOf(key);return row(3+(i>>2))['xyzw'[i&3]]}
    const turnOf=()=>real(read('places',word('at').mul(PLACE).add(10))),facing=v=>moving?turnBy(turnOf(),v):v
    return {
      position:[3,()=>real(row(0).xyz)],normal:[3,()=>facing(unfold(row(0).w))],uv:[2,()=>real(row(2).xy)],
      color:[4,()=>unpackUnorm4x8(row(2).z)],tangent:[4,()=>vec4(facing(unfold(row(1).w)),unpackHalf2x16(row(2).w).x.lessThan(0).select(float(-1),float(1)))],layeredPlace:[3,()=>real(row(1).xyz)],
      layeredOwn:[2,()=>{const v=unpackHalf2x16(row(2).w);return vec2(v.x.abs(),v.y)}],
      ...(smooth?{layeredEven:[3,()=>unfold(word('even'))],layeredGo:[3,()=>vec3(unpackHalf2x16(word('go')),unpackHalf2x16(word('last')).x)]}:{}),
      ...(bend?{layeredBend:[3,()=>{const v=unpackHalf2x16(word('bend')).toVar(),[a,b]=waysAcross(unfold(word('even')).toVar());return a.mul(v.x).add(b.mul(v.y))}]}:{}),
      ...(edges?{layeredEdges:[2,()=>unpackHalf2x16(word('edges'))]}:{}),
      ...(above?{layeredAbove:[4,()=>vec4(unpackHalf2x16(word('last')).y,told>1?unpackHalf2x16(word('ground')):vec2(0),told>3?unpackHalf2x16(word('ground2')).x:float(0))]}:{}),
      // What the layers were worked out with, before the thing moved, and how it
      // is turned.
      ...(moving?{layeredNormal:[3,()=>unfold(row(0).w)],layeredTangent:[4,()=>vec4(unfold(row(1).w),unpackHalf2x16(row(2).w).x.lessThan(0).select(float(-1),float(1)))],layeredTurn:[4,turnOf],
        layeredThing:[1,()=>word('at').toFloat()],
        layeredAt:[3,()=>{const at=word('at').mul(PLACE),q=turnOf().toVar(),v=real(row(0).xyz).sub(vec3(...[7,8,9].map(k=>real(read('places',at.add(k))).w)));return turnBy(vec4(q.xyz.negate(),q.w),v)}]}:{}),
    }
  }
  const own=fields(k=>poolIn.element(vertexIndex.add(k)).toVar()),attributes=Object.fromEntries(Object.entries(own).map(([key,[,f]])=>[key,f()]))
  const meshes=[]
  function mesh(material,label=''){
    const g=new BufferGeometry()
    for(const [key,[size]] of Object.entries(own))g.setAttribute(key,new BufferAttribute(new Float32Array(size*3),size))
    // Three shares a shader between meshes that bring attributes of the same names,
    // in the sun's shadow map also between materials. An ordinary mesh with the
    // same ones (bake) would go by this one's, and take its places from the pool.
    g.setAttribute('layeredLive',new BufferAttribute(new Float32Array(3),1))
    g.setIndex(room.index);g.setIndirect(draw)
    g.boundingSphere=new Sphere(new Vector3(),Infinity)
    const o=new Mesh(g,material)
    o.name=name+label;o.frustumCulled=false;o.raycast=()=>{}
    o.castShadow=o.receiveShadow=true
    o.userData={virtual:{attributes,matrix:null},noDag:true,noField:true,noMerge:true,viewInstance:true,movingShadow:true}
    meshes.push(o)
    return o
  }

  // ---- by the frame
  const START=new Uint32Array([WIDE,0,1,0]),LOAD=new Uint32Array(32),DRAW=new Uint32Array([0,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0]),view=new Matrix4(),n=new Vector3(),z=new Vector4(),EYE=26,before=new Float64Array(EYE+16),made=new Float64Array(16)
  LOAD[2]=0x3f800000
  const state={pixels,finest,error,outside,back},seen={one:0,per:0,flat:false},shown=o=>{for(let p=o;p;p=p.parent)if(!p.visible)return false;return true}
  let stats={vertices:0,triangles:0,pieces:0,split:0,asked:0,coarser:1,yields:1,full:false,lost:0},fixed=null
  // rows: how many a vertex has. least: how many triangles it has of its own.
  // leapt: the layers or the things are others than the last time, all at once.
  // doubt: the first run after such a leap, until somebody has read of it or of a
  // later one that all of it found room.
  let run=0,said=0,doubt=0
  const member={kernels,rows:ROWS,wanted:null,least:0,waits:null,begun:false,share:0,old:2,due:0,leapt:false,other:false,together,get on(){return on?.member},
    // Whether what there was the last time says nothing about how much there is now.
    get leaps(){return member.leapt||member.due>LEAP},
    get unsure(){return doubt>0||member.leaps},
    get cost(){return 1500+stats.pieces+stats.vertices/110},
    get busy(){return shapes.length>0&&(!meshes.length||meshes.some(shown))},
    indexed(index){for(const o of meshes)o.geometry.setIndex(index)},
    // Takes over where the eye is. Whether all is as it was the last time it looked.
    look(camera,H,strain){
      if(stale)place()
      if(stale||going)going=travel()
      stale=false
      if(fixed!==null){
        eye.value.set(0,0,0);behind.value=1;grow.value.set(0,fixed,fixed,0);missed.value.set(0,fixed*.05,1,0);for(const s of sides.array)s.set(0,0,0,0)
        sides.needsUpdate=true;before.fill(NaN)
        for(const s of shapes){const i=s.levels.findIndex(l=>l.shape.count<=MOST*.7);s.next=i<0?s.levels.length-1:i}
        member.takeLevels()
        return false
      }
      const p=camera.projectionMatrix.elements,now=[H,strain,state.pixels,state.finest,state.error,state.outside,state.back,version,stats.coarser>1?NaN:0,camera.isOrthographicCamera?1:0,...p,...camera.matrixWorld.elements]
      const other=changed()
      // What changes all the time changes little from one picture to the next.
      if(other&&!member.other)member.leapt=true
      member.other=other
      let same=!other,only=same
      for(let i=0;i<now.length;i++)if(before[i]!==now[i]){same=false;if(i<EYE)only=false;before[i]=now[i]}
      if(same)return true
      member.old=Math.max(member.old,only?1:2)
      eye.value.setFromMatrixPosition(camera.matrixWorld);loose.value=state.outside;behind.value=state.back
      // How many metres a pixel is, at the eye and for each metre from it.
      const one=2/(H*p[5]),per=one*state.pixels*strain,flat=camera.isOrthographicCamera
      Object.assign(seen,{one,per,flat});grow.value.set(flat?0:per,flat?per:0,state.finest,0)
      missed.value.set(flat?0:one*state.error,flat?one*state.error:0,.35,0)
      // The four sides of the view, pointing outward, from the eye.
      view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      const e=view.elements,rowAt=k=>z.set(e[k],e[k+4],e[k+8],e[k+12]),w=[e[3],e[7],e[11],e[15]]
      ;[[0,1],[0,-1],[1,1],[1,-1]].forEach(([k,s],i)=>{
        rowAt(k);n.set(w[0]+s*z.x,w[1]+s*z.y,w[2]+s*z.z);const l=n.length(),d=w[3]+s*z.w
        sides.array[i].set(-n.x/l,-n.y/l,-n.z/l,-(d+n.dot(eye.value))/l)
      })
      sides.needsUpdate=true
      const e2=camera.matrixWorld.elements,turn=3-[0,1,2,4,5,6,8,9,10].reduce((s,i)=>s+e2[i]*made[i],0)
      member.due=Math.hypot(...[12,13,14].map(i=>e2[i]-made[i]))/(flat?1/p[5]:Math.max(.2,Math.min(...shapes.map(awayFrom))))+Math.sqrt(Math.max(0,turn))
      return false
    },
    // In which of its versions each thing is seen from there, if it may be off
    // by `ease` times what is allowed. rows: how much of the room those that
    // have a choice fill before anything is divided, pieces: how many triangles
    // all of them have.
    levelsFor(ease){
      let rows=0,pieces=0
      for(const s of shapes){const {count}=s.levels[s.next=levelOf(s,ease)].shape;pieces+=count;if(s.levels.length>1)rows+=count*3*ROWS}
      member.least=pieces
      return {rows,pieces}
    },
    takeLevels(){if(shapes.some(s=>s.next!==s.level)){for(const s of shapes)s.level=s.next;enlist();member.leapt=true}},
    // Its part of the room.
    takes(row,rows,corner,corners){
      firstRow.value=row;endRow.value=row+rows;firstCorner.value=corner;endCorner.value=corner+corners;mine.value.set(rows/ROWS,corners/3)
    },
    // counting: only to know how much there is, and then it is made again.
    reset(counting=false){
      if(!counting)run++
      else if(!doubt||member.leaps)doubt=run+1
      member.old=member.due=0;member.leapt=false;made.set(before.subarray(EYE));trial.value=counting?1:0
      begin.dispatchSize=[Math.ceil(total.value/LANES),1,1]
      for(const p of [first,second,third,last])device.queue.writeBuffer(bufferOf(p.args),0,START)
      device.queue.writeBuffer(bufferOf(load),0,LOAD);device.queue.writeBuffer(bufferOf(draw),0,DRAW)
    },
    // To give up as many levels as it had to when it was counted.
    goBy(encoder){encoder.copyBufferToBuffer(bufferOf(known),8,bufferOf(load),LESS*4,4)},
    forget(){device.queue.writeBuffer(bufferOf(known),0,new Uint32Array(8))},
    tell(encoder,into,offset){said=run;for(const [from,at,size] of [[load,0,64],[draw,64,32],[known,96,32]])encoder.copyBufferToBuffer(bufferOf(from),0,into,offset+at,size)},
    told(d,rest){
      const floats=new Float32Array(d.buffer),coarser=floats[2],vertices=d[22]/ROWS,triangles=d[23]/3
      // What is asked for next time: as much as there was, and some more. On
      // the way it falls slowly, so that the next step does not take too much.
      yields.value=Math.min(1,Math.max(floats[24]*1.3,rest||coarser>1?0:yields.value*.97))
      stats={vertices,triangles,pieces:d[COUNT+3],split:d[COUNT]+d[COUNT+1]+d[COUNT+2],asked:d[27],coarser:+coarser.toFixed(2),yields:+yields.value.toFixed(2),full:d[16]<d[23]||d[22]>endRow.value-firstRow.value||d[COUNT+3]>MOST,lost:d[25]}
      if(said>=doubt&&coarser<=1&&!stats.full)doubt=0
      return {rows:d[27]*yields.value*ROWS,corners:d[28]*yields.value*3,pieces:Math.max(d[29],d[3]+total.value)/MOST}
    },
    // What it drew last, as plain numbers: rows of vertices, each `stride`
    // numbers long, and three vertices a triangle.
    async lists(){
      const room3=endRow.value-firstRow.value,from=[load,draw,room.pool,room.index].map(bufferOf),size=[64,32,room.rows.value*16,room.corners.value*4],to=size.map(s=>device.createBuffer({size:s,usage:U.COPY_DST|U.MAP_READ})),enc=device.createCommandEncoder()
      from.forEach((b,i)=>enc.copyBufferToBuffer(b,0,to[i],0,size[i]));device.queue.submit([enc.finish()])
      await Promise.all(to.map(b=>b.mapAsync(GPUMapMode.READ)))
      const [l,d]=to.slice(0,2).map(b=>new Uint32Array(b.getMappedRange().slice(0))),at=d[5]*16,wanted=d[6],lost=wanted>room3||d[0]!==d[7],whole=!lost&&l[COUNT+3]<=MOST&&new Float32Array(l.buffer)[2]<=1
      const v=to[2].getMappedRange().slice(at,Math.min(size[2],at+wanted*16)),index=new Uint32Array(to[3].getMappedRange().slice(d[2]*4,(d[2]+d[0])*4))
      for(const b of to)b.destroy()
      for(let i=0;i<index.length;i++)index[i]=(index[i]-d[5])/ROWS
      return {rows:new Uint32Array(v),floats:new Float32Array(v),stride:ROWS*4,index,whole,lost,share:Math.max(wanted/ROWS/Math.max(1,l[0]),d[7]/3/Math.max(1,l[1])),asked:l[0],coarser:new Float32Array(l.buffer)[2],vertices:wanted/ROWS,triangles:d[7]/3}
    },
    // The list of corners is everybody's: Three would take it along with a mesh.
    dispose(){room.leave(member);for(const o of meshes){o.geometry.setIndex(null);o.geometry.dispose()}for(const b of buffers)b.destroy();for(const k of kernels)k.dispose()}}
  room.join(member)

  // shape: from patchesOf, or all that levelsOf returns. matrix: where it stands.
  // Returns how to move and how to remove it.
  const thing=(shape,matrix,own)=>{const levels=Array.isArray(shape)?shape:[{shape,error:0}],last=levels.length-1;return {levels,level:last,next:last,home:matrix.clone(),now:null,own,size:1,at:null,back:null}}
  function add(shape,matrix=new Matrix4(),{own=0}={}){
    const its=thing(shape,matrix,own)
    shapes.push(its);build()
    return {
      // A thing that can move takes its layers with it. For others they stay
      // where they are in the world, and it moves under them.
      move(m){if(moving)its.now=m.clone().multiply(new Matrix4().copy(its.home).invert());else its.home.copy(m);stale=true},
      remove(){shapes=shapes.filter(s=>s!==its);build()}}
  }
  // Which of its versions a thing is seen in from there: it may be off by half of
  // what the surface may be off at all. That and how far apart vertices should lie go
  // by the place of its box that is nearest to the eye; beside the picture both
  // are coarser, as in spacingOf.
  const nearest=new Vector3(),middle=new Vector3()
  function awayFrom(s){
    const {min,max}=s.levels[0].shape.box,e=s.at.elements
    nearest.copy(eye.value).applyMatrix4(s.back)
    for(const [k,i] of [['x',0],['y',1],['z',2]])nearest[k]-=Math.min(max[i],Math.max(min[i],nearest[k]))
    return Math.hypot(...[0,1,2].map(k=>e[k]*nearest.x+e[k+4]*nearest.y+e[k+8]*nearest.z))
  }
  function levelOf(s,ease){
    if(s.levels.length<2)return 0
    const {min,max}=s.levels[0].shape.box,d=awayFrom(s)
    const radius=Math.hypot(...max.map((v,k)=>v-min[k]))/2*s.size,far=middle.set(...max.map((v,k)=>(v+min[k])/2)).applyMatrix4(s.at).sub(eye.value).length()+radius
    const beyond=Math.max(0,...sides.array.map(p=>p.x*middle.x+p.y*middle.y+p.z*middle.z+p.w))-radius,x=Math.min(1,Math.max(0,beyond/(far*.3+.02)))
    const wide=(seen.flat?1:d)*(1+x*x*(3-2*x)*(state.outside-1)),allowed=seen.one*wide*state.error*.5*ease
    return versionFor(s.levels,{now:s.level,allowed:allowed/s.size,spacing:Math.max(state.finest,seen.per*wide)*ease/s.size})
  }
  function build(){
    member.leapt=true
    const distinct=[...new Set(shapes.flatMap(s=>s.levels.map(l=>l.shape)))],sum=k=>distinct.reduce((s,x)=>s+(x[k]?.length??0),0)
    const c=new Uint32Array(Math.max(16,sum('corners'))),p=new Uint32Array(Math.max(4,sum('patches'))),m=new Uint32Array(Math.max(4,sum('seams'))),bends=new Uint32Array(smooth?Math.max(4,sum('corners')/4):4)
    let ci=0,pi=0,si=0
    begins=new Map()
    for(const s of distinct){
      begins.set(s,pi/4)
      c.set(new Uint32Array(s.corners.buffer,s.corners.byteOffset,s.corners.length),ci);m.set(s.seams,si);if(smooth&&s.bends)bends.set(s.bends,ci/4)
      for(let i=0;i<s.count;i++){
        const o=i*4,w=s.patches[o+3],r=w>>1
        p.set([s.patches[o]+ci/16,s.patches[o+1]+ci/16,s.patches[o+2]+ci/16,(w&1)|(r?r+si/4/SEAM:0)<<1],pi+o)
      }
      ci+=s.corners.length;pi+=s.count*4;si+=s.seams.length
    }
    const least=shapes.reduce((s,x)=>s+x.levels.at(-1).shape.count,0),most=shapes.reduce((s,x)=>s+x.levels[0].shape.count,0)
    if(least>MOST)throw RangeError(`${name}: ${least} triangles are too many to divide each frame, ${MOST} at most. A mesh that fine needs no dividing: see bake`)
    Object.assign(parts,{corners:c,patches:p,seams:m,bends,roots:new Uint32Array(Math.min(MOST,Math.max(1,most))*4)});enlist(false);going=true
    place(false);send()
  }
  // The list of what there is to divide: every triangle of every thing, in the
  // version it is seen in. Should they be too many, the coarser ones will do.
  function enlist(now=true){
    const {roots}=parts;let r=0
    if(shapes.reduce((s,x)=>s+x.levels[x.level].shape.count,0)>MOST)for(const s of shapes)s.level=s.next=s.levels.length-1
    shapes.forEach((s,i)=>{const {shape}=s.levels[s.level],from=begins.get(shape);for(let k=0;k<shape.count;k++,r+=4){roots[r]=from+k;roots[r+1]=i}})
    total.value=r/4
    if(now&&r)device.queue.writeBuffer(bufferOf(held),starts.roots.value*16,roots,0,r)
  }
  // Returns whether anything has moved, for then it has to be told next time that
  // it does not any more.
  function travel(){
    if(!went)return false
    if(shapes.length>went.value.image.height){went.value.dispose();went.value=trail(2**Math.ceil(Math.log2(shapes.length)))}
    const {data}=went.value.image,none=new Matrix4(),turn=new Matrix4(),a=new Vector3(),b=new Vector3();let any=false
    data.fill(0)
    shapes.forEach((s,i)=>{
      const now=s.now??none,old=s.old??now;s.old=now
      if(old.equals(now))return
      any=true;a.setFromMatrixPosition(s.home).applyMatrix4(now);b.setFromMatrixPosition(s.home).applyMatrix4(old)
      const e=turn.copy(now).invert().premultiply(old).elements
      for(let k=0;k<3;k++)data.set([0,1,2].map(j=>e[k+j*4]-(j===k?1:0)).concat(a.getComponent(k)),(i*4+k)*4)
      data.set([b.x-a.x,b.y-a.y,b.z-a.z],(i*4+3)*4)
    })
    went.value.needsUpdate=true
    return any
  }
  function place(now=true){
    const rows=new Float32Array(Math.max(1,shapes.length)*PLACE*4),inverse=new Matrix4(),v=new Vector3(),none=new Matrix4(),q=new Quaternion(),s=new Vector3(),t=new Vector3()
    shapes.forEach((thing,i)=>{
      const {home,now,own,levels:[{shape}]}=thing
      const e=home.elements,o=i*PLACE*4,l=[0,4,8].map(k=>v.fromArray(e,k).length()),large=Math.max(...l),its=now??none,g=its.elements
      for(let k=0;k<3;k++){rows.set([e[k],e[k+4],e[k+8],e[k+12]],o+k*4);rows.set([g[k],g[k+4],g[k+8],g[k+12]],o+28+k*4)}
      // What stands upright on the surface stays so, and stays one long.
      const w=inverse.copy(home).invert().elements,even=Math.cbrt(Math.abs(home.determinant()))
      for(let k=0;k<3;k++)rows.set([w[k*4]*even,w[k*4+1]*even,w[k*4+2]*even,0],o+12+k*4)
      its.decompose(t,q,s)
      thing.size=large*Math.max(s.x,s.y,s.z);thing.at=its.clone().multiply(home);thing.back=thing.at.clone().invert()
      rows.set([thing.size,shape.perUV*large,own,0],o+24);rows.set([q.x,q.y,q.z,q.w],o+40)
    })
    parts.places=new Uint32Array(rows.buffer);version++
    if(now)device.queue.writeBuffer(bufferOf(held),starts.places.value*16,parts.places)
  }
  // A shape with its layers as an ordinary mesh, a vertex every so many metres.
  // Sides are halved until none is longer than was asked for, and then they are
  // half as long as that in the mean: so it asks for twice as much.
  async function bake(shape,matrix=new Matrix4(),{spacing=.01,own=0}={}){
    await member.waits
    // It asks for as many as there can be. Is that too much, it goes by how
    // many there were.
    for(let share=1;;){
      const kept=shapes;let answer
      try{shapes=[thing(shape,matrix,own)];build();fixed=2*spacing;yields.value=share;answer=room.alone(member)}
      finally{fixed=null;yields.value=1;before.fill(NaN);shapes=kept;build()}
      const out=await answer
      if(out.whole)return meshOf(out)
      if(room.larger(2*out.coarser))continue
      if(share===1&&out.share<.8)share=out.share*1.2
      else throw RangeError(`${name}: a vertex every ${spacing} m makes ${Math.round(Math.max(out.vertices,out.share*out.asked))} of them, and there is room for ${Math.floor(room.rows.value/ROWS)}: give createLayered more vertices, or bake it coarser`)
    }
  }
  function meshOf({rows,floats,stride,index}){
    const count=rows.length/stride,g=new BufferGeometry(),take=(key,size,f)=>{const a=new Float32Array(count*size);for(let i=0;i<count;i++)a.set(f(i*stride),i*size);g.setAttribute(key,new BufferAttribute(a,size))}
    const two=w=>[unhalf(w&0xffff),unhalf(w>>>16)]
    take('position',3,i=>floats.subarray(i,i+3));take('normal',3,i=>unocta(rows[i+3]));take('uv',2,i=>floats.subarray(i+8,i+10))
    take('color',4,i=>[0,8,16,24].map(s=>(rows[i+10]>>>s&255)/255));take('tangent',4,i=>[...unocta(rows[i+7]),two(rows[i+11])[0]<0?-1:1])
    take('layeredPlace',3,i=>floats.subarray(i+4,i+7));take('layeredOwn',2,i=>two(rows[i+11]).map(Math.abs))
    const word=(i,key)=>two(rows[i+12+words.indexOf(key)])
    if(smooth){take('layeredEven',3,i=>unocta(rows[i+12+words.indexOf('even')]));take('layeredGo',3,i=>[...word(i,'go'),word(i,'last')[0]])}
    if(bend)take('layeredBend',3,i=>{
      const n=unocta(rows[i+12+words.indexOf('even')]),v=word(i,'bend'),flat=Math.abs(n[1])<.9,a=flat?[n[2],0,-n[0]]:[0,-n[2],n[1]],l=Math.hypot(...a),s=a.map(x=>x/l),t=[n[1]*s[2]-n[2]*s[1],n[2]*s[0]-n[0]*s[2],n[0]*s[1]-n[1]*s[0]]
      return s.map((x,k)=>x*v[0]+t[k]*v[1])
    })
    if(edges)take('layeredEdges',2,i=>word(i,'edges'))
    if(above)take('layeredAbove',4,i=>[word(i,'last')[1],...(told>1?word(i,'ground'):[0,0]),told>3?word(i,'ground2')[0]:0])
    g.setIndex(new BufferAttribute(index,1));g.computeBoundingSphere();g.computeBoundingBox()
    return g
  }
  return {add,bake,mesh,room,kernels,fields,member,
    // Where a place on one of the things that can move was in the last picture.
    was:went&&((thing,at)=>{
      const row=k=>went.load(ivec2(k,int(thing))),r=[0,1,2,3].map(k=>row(k).toVar()),from=at.sub(vec3(r[0].w,r[1].w,r[2].w)).toVar()
      return at.add(vec3(r[0].xyz.dot(from),r[1].xyz.dot(from),r[2].xyz.dot(from))).add(r[3].xyz)
    }),
    // For drawing it in another way: how much there is, and which number it goes
    // by there.
    get args(){return bufferOf(draw)},get busy(){return member.busy},get slot(){return DRAW[12]},set slot(n){DRAW[12]=n;version++},
    set:o=>{Object.assign(state,o);version++},lists:member.lists,dispose(){member.dispose();went?.value.dispose()},
    get stats(){return {...stats,patches:total.value,levels:shapes.map(s=>s.level),rows:ROWS,megabytes:+([...buffers].reduce((s,b)=>s+b.size,0)/2**20).toFixed(2)}}}
}
