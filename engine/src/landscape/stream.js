// Which height tiles are resident. The renderer asks for tiles while it
// selects patches; this loads the wanted ones, coarsest first and
// nearest first, into a fixed number of atlas slots, and reuses the
// slot of the tile that has gone unused longest. load(L, x, z) resolves
// to the tile's texels; write(slot, texels, L, x, z, distance) puts them in
// the atlas. Tiles of the top `pin` levels are never dropped. When every
// slot holds a tile in use nothing more is loaded (`starved` counts the
// tiles left wanting; the patches draw from coarser tiles).
export function tileStream(pyramid,{slots,load,write,concurrent=6,pin=1,tileRefill=false,tileLead=0,tileOrder='coarse',tilePrefetch=0,loadAhead=1}){
  if(typeof tileRefill!=='boolean'&&tileRefill!=='queued')throw TypeError('Expected tileRefill to be a boolean or queued')
  if(!Number.isInteger(tileLead)||tileLead<0||tileLead>8)throw RangeError('Invalid tile lead')
  if(tileOrder!=='coarse'&&tileOrder!=='angular')throw RangeError('Invalid tile order')
  if(!Number.isSafeInteger(tilePrefetch)||tilePrefetch<0||tilePrefetch>slots)throw RangeError('Invalid tile prefetch')
  if(!Number.isInteger(loadAhead)||loadAhead<1||loadAhead>4096)throw RangeError('Invalid load ahead')
  const cap=tileRefill==='queued'?2*concurrent:concurrent
  const resident=new Map(),loading=new Set(),wants=new Map(),free=Array.from({length:slots},(_,i)=>slots-1-i)
  // By slot: the key of the tile that lies there (-1: none) and the frame it was last chosen in. The choice of the
  // patches (patch-choice.js) looks here for a tile it has drawn from before.
  const held={keys:new Float64Array(slots??0).fill(-1),last:new Int32Array(slots??0),frame:0},{keys,last}=held
  let refill=null,refilled=0,waiting=0
  let frame=0,arrival=-2,loaded=0,evicted=0,failed=0,changed=0,starved=0
  // Change only the order of jobs already requested. Reserve the
  // coarsest pinned pages first. Give at most half a worker batch to
  // ground along the last movement, keeping the rest for the horizon.
  // A teleport has no useful direction but still needs its landing.
  let px,pz,promoted=0
  function lead(list,[x,,z],level){
    const {origin}=pyramid,size=pyramid.size(level)
    const dx=x-(px??x),dz=z-(pz??z)
    const steps=dx*dx+dz*dz<=size*size?tileLead:0
    let next=0
    while(next<list.length&&list[next].L>pyramid.rootLevel-pin)next++
    const end=Math.min(list.length,next+Math.ceil(concurrent/2))
    for(let i=0;i<=steps&&next<end;i++){
      const tx=Math.floor((x+i*dx-origin[0])/size),tz=Math.floor((z+i*dz-origin[1])/size)
      const job=wants.get(pyramid.key(level,tx,tz))
      if(!job||job.L!==level||job.x!==tx||job.z!==tz)continue
      const index=list.indexOf(job)
      if(index<next)continue
      if(index>next){
        list.splice(index,1)
        list.splice(next,0,job)
        job.promoted=true
      }
      next++
    }
  }
  // A source step doubles at each level. For a perspective view
  // distance divided by step orders the requests by decreasing angular
  // spacing. A shared tile takes the distance of its closest patch.
  // At a tie (including zero distance) bring in the parent first.
  const coarse=(a,b)=>b.L-a.L||a.dist-b.dist
  const angular=(a,b)=>a.priority-b.priority||coarse(a,b)
  // As a downward view tilts towards the horizon, prepare a few of
  // the tiles just outside it. Rank the horizontal bearing while the
  // camera is still looking down. Ignore tiny changes at rest.
  const prepared=tilePrefetch?new Set():null
  const candidates=[]
  let prefetched=0,prefetchHits=0,previousTilt=0,lowTilt=0
  function look([x,,z],fx,fy,fz){
    const tilt=Math.atan2(fy,Math.sqrt(fx*fx+fz*fz))
    if(tilt<=previousTilt||tilt>=0)lowTilt=tilt
    previousTilt=tilt
    // Require half a degree of uninterrupted upward travel.
    if(tilt-lowTilt<Math.PI/360||!prepared||prepared.size>=tilePrefetch||loading.size||!free.length)return null
    return (L,tx,tz,cx,cz)=>{
      if(L>pyramid.rootLevel-pin)return
      const key=pyramid.key(L,tx,tz)
      if(resident.has(key))return
      const dx=cx-x,dz=cz-z
      const dist=Math.sqrt(dx*dx+dz*dz),facing=(dx*fx+dz*fz)/dist
      if(facing>0)candidates.push({L,x:tx,z:tz,key,facing,dist})
    }
  }
  const place=key=>{
    if(free.length)return free.pop()
    let old=null,oldKey=0
    for(const [k,r] of resident)if(!r.pinned&&last[r.slot]<frame-1&&(!old||last[r.slot]<last[old.slot])){old=r;oldKey=k}
    if(!old)return -1
    prepared?.delete(oldKey)
    resident.delete(oldKey);evicted++
    keys[old.slot]=-1
    return old.slot
  }
  const start=({L,x,z,key,dist})=>{
    loading.add(key)
    load(L,x,z).then(texels=>{
      loading.delete(key)
      const early=prepared?.has(key)
      // A new view may have consumed the remaining free slots.
      if(early&&!free.length){prepared.delete(key);refill?.();return}
      const slot=place(key)
      if(slot<0){refill=null;return}
      write(slot,texels,L,x,z,dist)
      // An unused prediction is the first choice for eviction. Once
      // selected, it has the same lifetime as any other tile.
      if(early)prefetched++
      resident.set(key,{slot,pinned:L>pyramid.rootLevel-pin,L,x,z})
      keys[slot]=key;last[slot]=early?-1:frame
      arrival=frame
      loaded++;changed++
      refill?.()
    },e=>{loading.delete(key);prepared?.delete(key);failed++;refill=null;console.warn('landscape tile',L,x,z,e?.message??e)})
  }
  return {
    held,
    look,
    slot(L,x,z){
      const key=pyramid.key(L,x,z),r=resident.get(key)
      if(!r)return -1
      if(last[r.slot]===-1){prepared.delete(key);prefetchHits++}
      last[r.slot]=frame
      return r.slot
    },
    // Read the current selection without extending the eviction lifetime.
    frameSlot(L,x,z){const r=resident.get(pyramid.key(L,x,z));return r&&last[r.slot]===frame?r.slot:-1},
    tile(L,x,z){return resident.get(pyramid.key(L,x,z))??null},
    want(L,x,z,dist){
      const key=pyramid.key(L,x,z)
      if(resident.has(key)||loading.has(key))return
      const w=wants.get(key)
      if(!w)wants.set(key,{L,x,z,dist,key});else if(dist<w.dist)w.dist=dist
    },
    // During startup, send the next wanted tile as soon as a worker
    // finishes. A fresh selection always replaces the remaining queue.
    // A selection gets up to one extra batch in play. Either start
    // those jobs as workers finish, or send them early so workers
    // can pick them up while the browser is busy drawing the frame.
    // While the first view loads, a page that builds other things for
    // seconds hears nothing of finished tiles. With loadAhead each
    // worker has so many of them waiting and carries on by itself.
    // unsure: the choice was made before it was known how high the
    // ground lies (patch-choice.js, ask). Its coarse tiles are the
    // right ones, half of its finest are not: only the first few go out.
    pump(loadingView=false,eye,level=0,unsure=false){
      if(tileLead&&(!Number.isFinite(eye?.[0])||!Number.isFinite(eye?.[2])))throw TypeError('Tile lead needs an eye position')
      held.frame=++frame
      refill=null
      starved=0
      waiting=wants.size
      if(waiting){
        // Room: free slots and tiles nothing drew last frame, less what is on its way.
        let room=free.length-loading.size
        for(const r of resident.values())if(!r.pinned&&last[r.slot]<frame-1)room++
        const list=[...wants.values()]
        if(tileOrder==='angular'&&!loadingView){
          for(const w of list)w.priority=w.L>pyramid.rootLevel-pin?-1:w.dist/2**w.L
          list.sort(angular)
        }else list.sort(coarse)
        if(tileLead&&!loadingView)lead(list,eye,level)
        const immediate=concurrent-loading.size
        const limit=loadingView?Infinity:immediate+(tileRefill?concurrent:0)
        const most=loadingView?Math.max(cap,(unsure?Math.min(loadAhead,8):loadAhead)*concurrent):cap
        let next=0
        function fill(){
          while(next<list.length){
            if(room<=0){starved=list.length-next;refill=null;return}
            if(next>=limit)break
            if(loading.size>=most)return
            const w=list[next++]
            if(!loadingView&&next>immediate)refilled++
            waiting--
            if(w.promoted)promoted++
            start(w);room--
          }
          refill=null
        }
        if(loadingView||tileRefill===true)refill=fill
        fill()
      }
      if(candidates.length){
        if(!loadingView&&!wants.size&&!loading.size){
          let spare=Math.min(Math.floor(concurrent/3),free.length,tilePrefetch-prepared.size)
          candidates.sort((a,b)=>b.facing-a.facing)
          for(const w of candidates){
            if(!spare)break
            if(prepared.has(w.key)||!pyramid.entry(w.L,w.x,w.z))continue
            prepared.add(w.key)
            start(w)
            spare--
          }
        }
        candidates.length=0
      }
      if(tileLead){px=eye[0];pz=eye[2]}
      const pending=wants.size
      wants.clear()
      return pending
    },
    get failed(){return failed},
    get idle(){return !loading.size},
    // Select again after the last upload. A freshly filled slot
    // stays protected until the selection *after* that one, even
    // when its coarse page now lies behind a ridge. Only then is
    // a lack of room final for a held view.
    get settled(){return !loading.size&&frame>arrival&&(!waiting||starved>0&&frame>arrival+1)},
    // Tiles wanted this frame that no slot can take: every slot holds a tile in use.
    get starved(){return starved},
    get changes(){return changed},
    stats:()=>({resident:resident.size,loading:loading.size,loaded,evicted,failed,starved,slots,tileRefill,tileOrder,refilled,waiting,...(tileLead?{tileLead,promoted}:{}),
      ...prepared&&{tilePrefetch,prefetched,prefetchHits}})
  }
}
