export const FULL=4096            // one cell's worth of medium; a cell holds up to 65535
const MAGIC=0x3144454d            // 'MED1'
const KINDS=['emit','impulse','cut','wind','clear']
const clampInt=(v,a,b)=>v<a?a:v>b?b:v
const triple=(v,name)=>{
  if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))throw TypeError(`media: ${name} must be three finite numbers`)
  return [v[0],v[1],v[2]]
}

// Runs of zeros then runs of values, over 16-bit words.
export function packWords(words){
  const out=[]
  let i=0
  while(i<words.length){
    let zeros=0
    while(i<words.length&&words[i]===0&&zeros<65535){i++;zeros++}
    const start=i
    while(i<words.length&&i-start<65535&&(words[i]!==0||(i+1<words.length&&words[i+1]!==0)))i++
    out.push(zeros,i-start)
    for(let k=start;k<i;k++)out.push(words[k])
  }
  return Uint16Array.from(out)
}
export function unpackWords(packed,into){
  let i=0,o=0
  while(i<packed.length){
    const zeros=packed[i++],count=packed[i++]
    into.fill(0,o,o+zeros);o+=zeros
    for(let k=0;k<count;k++)into[o++]=packed[i++]
  }
  if(o!==into.length)throw RangeError('media: state does not fit this grid')
  return into
}
function fnv(bytes,h=0x811c9dc5){
  for(let i=0;i<bytes.length;i++)h=Math.imul(h^bytes[i],0x01000193)
  return h>>>0
}

// origin: the grid's low corner in metres; cell: metres; size: cells [x, y, z].
// rate: steps a second. solid: (x, y, z) -> distance to the nearest surface
// in metres (negative inside), sampled once at the cell centres, or a
// Uint8Array of ones and zeros. spread: share (of 256) of a density
// difference that crosses a face each step; press: the same for what a cell
// holds above FULL (this is what floods a room). life: seconds for the
// density to fall to about a third (0: it stays). rise: metres a second
// upwards. damp: share (of 256) of the velocity lost each step.
// window: steps a late event may reach back.
export function mediaVolume({origin=[0,0,0],cell=.5,size=[48,24,48],rate=20,solid=null,spread=20,press=16,life=18,rise=0,damp=24,window=64,stride=8}={}){
  triple(origin,'origin');triple(size,'size')
  const [nx,ny,nz]=size,cells=nx*ny*nz
  if(!(cells>0&&cells<=1<<22)||!size.every(Number.isInteger))throw RangeError('media: size')
  if(!(rate>0)||!(cell>0))throw RangeError('media: rate and cell')
  if((spread+press)*6>250)throw RangeError('media: spread + press must stay under 42')
  const wall=new Uint8Array(cells)
  if(solid instanceof Uint8Array){if(solid.length!==cells)throw RangeError('media: mask size');wall.set(solid)}
  else if(solid)for(let z=0,i=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++,i++)
    wall[i]=solid(origin[0]+(x+.5)*cell,origin[1]+(y+.5)*cell,origin[2]+(z+.5)*cell)<0?1:0
  const maskHash=fnv(wall)
  // Velocities are in 1/256 of a cell a step.
  const perStep=metresPerSecond=>Math.round(metresPerSecond/cell/rate*256)
  const fade=life>0?Math.max(1,Math.round(65536/(life*rate))):0
  let density=new Uint16Array(cells),next=new Uint16Array(cells)
  const speed=new Int16Array(cells*3),hole=new Uint8Array(cells)
  let tick=0,wind=[0,0,0],emitters=[],version=0,moving=false,holes=false,order=0
  let log=[],snaps=[]
  // The box of cells that can hold anything, grown by one cell a step.
  let lo=[nx,ny,nz],hi=[-1,-1,-1]
  const grow=(x0,y0,z0,x1,y1,z1)=>{
    lo=[Math.max(0,Math.min(lo[0],x0)),Math.max(0,Math.min(lo[1],y0)),Math.max(0,Math.min(lo[2],z0))]
    hi=[Math.min(nx-1,Math.max(hi[0],x1)),Math.min(ny-1,Math.max(hi[1],y1)),Math.min(nz-1,Math.max(hi[2],z1))]
  }
  const toCell=p=>[(p[0]-origin[0])/cell,(p[1]-origin[1])/cell,(p[2]-origin[2])/cell]
  // Cells whose centre is within `radius` cells of the segment a-b (cell units).
  function capsule(a,b,radius,visit){
    const x0=Math.max(0,Math.floor(Math.min(a[0],b[0])-radius)),x1=Math.min(nx-1,Math.ceil(Math.max(a[0],b[0])+radius))
    const y0=Math.max(0,Math.floor(Math.min(a[1],b[1])-radius)),y1=Math.min(ny-1,Math.ceil(Math.max(a[1],b[1])+radius))
    const z0=Math.max(0,Math.floor(Math.min(a[2],b[2])-radius)),z1=Math.min(nz-1,Math.ceil(Math.max(a[2],b[2])+radius))
    const d=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],dd=d[0]*d[0]+d[1]*d[1]+d[2]*d[2],r2=radius*radius
    for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const px=x+.5-a[0],py=y+.5-a[1],pz=z+.5-a[2]
      let t=dd>0?(px*d[0]+py*d[1]+pz*d[2])/dd:0
      t=t<0?0:t>1?1:t
      const ex=px-d[0]*t,ey=py-d[1]*t,ez=pz-d[2]*t,e2=ex*ex+ey*ey+ez*ez
      if(e2<=r2)visit(x+nx*(y+ny*z),e2/r2,ex,ey,ez)
    }
    if(x1>=x0&&y1>=y0&&z1>=z0)grow(x0,y0,z0,x1,y1,z1)
  }

  function start(e){
    if(e.type==='emit'){
      // amount: cells' worth of medium a second, shared by the cells of the source.
      const c=toCell(e.position),radius=Math.max(.75,(e.radius??cell)/cell)
      let count=0
      capsule(c,c,radius,i=>{if(!wall[i])count++})
      if(count)emitters.push({c,radius,each:Math.max(1,Math.round((e.amount??8)*FULL/rate/count)),until:e.tick+Math.max(1,Math.round((e.duration??1)*rate))})
    }else if(e.type==='impulse'){
      // velocity: metres a second added at the centre, falling to nothing at
      // the radius; radial: metres a second away from the centre instead.
      const c=toCell(e.position),radius=Math.max(1,(e.radius??2)/cell),v=(e.velocity??[0,0,0]).map(perStep),out=perStep(e.radial??0)
      capsule(c,c,radius,(i,share,ex,ey,ez)=>{
        if(wall[i])return
        const w=Math.round((1-share)*256),far=Math.sqrt(ex*ex+ey*ey+ez*ez),push=far>0?out/far:0
        const add=[v[0]+ex*push,v[1]+ey*push,v[2]+ez*push]
        for(let a=0;a<3;a++)speed[i*3+a]=clampInt(speed[i*3+a]+Math.trunc(add[a]*w/256),-2048,2048)
      })
      moving=true
    }else if(e.type==='cut'){
      // A hole along from-to (or a ball at position) that stays open for
      // `hold` seconds and then fills from its sides.
      const a=toCell(e.from??e.position),b=toCell(e.to??e.from??e.position),radius=Math.max(.75,(e.radius??.3)/cell)
      const ticks=clampInt(Math.round((e.hold??.6)*rate),1,255)
      capsule(a,b,radius,i=>{density[i]=0;if(hole[i]<ticks)hole[i]=ticks})
      holes=true
    }else if(e.type==='wind')wind=(e.velocity??[0,0,0]).map(perStep).map(v=>clampInt(v,-84,84))
    else if(e.type==='clear'){next.fill(0);density.fill(0);speed.fill(0);hole.fill(0);emitters=[];moving=holes=false}
  }

  // One fixed step: sources, flow between neighbours, drift, ageing.
  function advance(){
    for(const e of log)if(e.tick===tick)start(e)
    emitters=emitters.filter(s=>s.until>tick)
    for(const s of emitters)capsule(s.c,s.c,s.radius,i=>{if(!wall[i]&&!hole[i])density[i]=Math.min(65535,density[i]+s.each)})
    if(hi[0]>=lo[0]){
      grow(lo[0]-1,lo[1]-1,lo[2]-1,hi[0]+1,hi[1]+1,hi[2]+1)
      const [x0,y0,z0]=lo,[x1,y1,z1]=hi,strides=[1,nx,nx*ny],limit=[nx,ny,nz],lift=perStep(rise)
      let any=0,busy=0,open=0,ax0=nx,ay0=ny,az0=nz,ax1=-1,ay1=-1,az1=-1
      // Flow: each pair of neighbours once, so nothing is made or lost.
      for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++){
        let i=x0+nx*(y+ny*z)
        for(let x=x0;x<=x1;x++,i++)next[i]=density[i]
      }
      for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++){
        let i=x0+nx*(y+ny*z)
        for(let x=x0;x<=x1;x++,i++){
          if(wall[i])continue
          const d=density[i],at=[x,y,z],over=d>FULL?d-FULL:0
          for(let a=0;a<3;a++){
            // Towards +a: diffusion and pressure, then drift either way.
            let f=0,j=i+strides[a]
            const inside=at[a]+1<limit[a]
            if(inside&&wall[j])continue
            const e=inside?density[j]:0,overE=e>FULL?e-FULL:0
            const blocked=hole[i]||(inside&&hole[j])
            if(!blocked)f=Math.trunc(((d-e)*spread+(over-overE)*press)/256)
            let v=wind[a]+(a===1?lift:0)
            if(moving)v+=speed[i*3+a]
            v=clampInt(v,-84,84)
            if(v<0&&at[a]===0)next[i]=Math.max(0,next[i]-((d*-v)>>8))
            if(v>0&&!(inside&&hole[j]))f+=(d*v)>>8
            else if(v<0&&inside&&!hole[i])f-=(e*-v)>>8
            // The grid's sides are open: what leaves is gone.
            if(!inside){next[i]=Math.max(0,next[i]-Math.max(0,f));continue}
            if(f>0){const t=Math.min(f,next[i]);next[i]-=t;next[j]=Math.min(65535,next[j]+t)}
            else if(f<0){const t=Math.min(-f,next[j]);next[j]-=t;next[i]=Math.min(65535,next[i]+t)}
          }
        }
      }
      for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++){
        let i=x0+nx*(y+ny*z)
        for(let x=x0;x<=x1;x++,i++){
          let d=next[i]
          if(d&&fade)d-=Math.min(d,Math.max(1,(d*fade)>>16))
          next[i]=d
          if(!d)density[i]=0
          let live=d>0
          if(holes&&hole[i]){hole[i]--;open++;live=true}
          if(moving)for(let a=0;a<3;a++){
            const v=speed[i*3+a]
            if(v){const w=v-Math.trunc(v*damp/256)-(v>0?1:-1);speed[i*3+a]=w;if(w){busy++;live=true}}
          }
          if(live){any++;if(x<ax0)ax0=x;if(x>ax1)ax1=x;if(y<ay0)ay0=y;if(y>ay1)ay1=y;if(z<az0)az0=z;if(z>az1)az1=z}
        }
      }
      const t=density;density=next;next=t
      moving=busy>0;holes=open>0
      lo=[ax0,ay0,az0];hi=[ax1,ay1,az1]
      if(!any){lo=[nx,ny,nz];hi=[-1,-1,-1]}
    }
    tick++;version++
  }

  const copy=()=>({tick,wind:[...wind],emitters:emitters.map(s=>({...s,c:[...s.c]})),density:density.slice(),speed:speed.slice(),hole:hole.slice(),moving,holes,lo:[...lo],hi:[...hi]})
  function restore(s){
    tick=s.tick;wind=[...s.wind];emitters=s.emitters.map(e=>({...e,c:[...e.c]}))
    density.set(s.density);speed.set(s.speed);hole.set(s.hole);moving=s.moving;holes=s.holes;lo=[...s.lo];hi=[...s.hi]
    next.fill(0)
    version++
  }
  function run(to){
    let steps=0
    while(tick<to){
      if(tick%stride===0&&snaps.at(-1)?.tick!==tick){
        snaps.push(copy())
        while(snaps.length>Math.ceil(window/stride)+1)snaps.shift()
      }
      advance();steps++
    }
    const oldest=snaps[0]?.tick??tick
    log=log.filter(e=>e.tick>=oldest)
    return steps
  }

  const api={
    origin:[...origin],cell,size:[nx,ny,nz],rate,full:FULL,
    get tick(){return tick},
    get time(){return tick/rate},
    // Counts up whenever the density may have changed: when to upload it.
    get version(){return version},
    get density(){return density},
    get mask(){return wall},
    get bounds(){return hi[0]<lo[0]?null:{min:[...lo],max:[...hi]}},
    // Advance to a time in seconds (or to a tick): returns the steps taken.
    step(time){return run(Math.floor(time*rate+1e-9))},
    stepTo(target){return run(target)},
    // An event from the game: {type: 'emit' | 'impulse' | 'cut' | 'wind' |
    // 'clear', time or tick, id, ...}. Events of one tick apply in order of
    // id, so give ids that are the same on every machine. One whose tick has
    // passed rewinds to the snapshot before it and runs forward again;
    // returns false when it is older than the window (it is then applied at
    // the oldest step still held).
    apply(event){
      if(!KINDS.includes(event?.type))throw TypeError('media: unknown event')
      for(const k of ['position','from','to','velocity'])if(event[k]!==undefined)triple(event[k],k)
      const e={...event,tick:Number.isInteger(event.tick)?event.tick:Math.floor((event.time??tick/rate)*rate+1e-9),id:event.id??order,order:order++}
      delete e.time
      let inTime=true
      const now=tick
      if(e.tick<now){
        let s=null
        for(const snap of snaps)if(snap.tick<=e.tick)s=snap
        if(!s){s=snaps[0];inTime=false;if(s)e.tick=s.tick;else e.tick=now}
        if(s){restore(s);snaps=snaps.filter(q=>q.tick<s.tick)}
      }
      log.push(e)
      log.sort((a,b)=>a.tick-b.tick||a.id-b.id||a.order-b.order)
      run(now)
      return inTime
    },
    emit(e){return api.apply({...e,type:'emit'})},
    impulse(e){return api.apply({...e,type:'impulse'})},
    cut(e){return api.apply({...e,type:'cut'})},
    wind(velocity,e={}){return api.apply({...e,velocity,type:'wind'})},
    // What the grid holds in total, in cells' worth.
    total(){let s=0;for(let i=0;i<cells;i++)s+=density[i];return s/FULL},
    // A number that differs when two machines' grids differ.
    hash(){return fnv(new Uint8Array(speed.buffer),fnv(hole,fnv(new Uint8Array(density.buffer),tick)))},
    // Everything needed to carry on from here on another machine.
    getState(){
      const head=new TextEncoder().encode(JSON.stringify({tick,wind,emitters,moving,holes,lo,hi,size:[nx,ny,nz],maskHash,
        events:log.filter(e=>e.tick>=tick)}))
      const holes16=new Uint16Array(Math.ceil(cells/2));new Uint8Array(holes16.buffer).set(hole)
      const parts=[packWords(density),packWords(new Uint16Array(speed.buffer)),packWords(holes16)]
      const pad=(4-head.length%4)%4,bytes=new Uint8Array(20+head.length+pad+parts.reduce((s,p)=>s+p.byteLength,0))
      new Uint32Array(bytes.buffer,0,5).set([MAGIC,head.length,...parts.map(p=>p.length)])
      bytes.set(head,20)
      let o=20+head.length+pad
      for(const p of parts){bytes.set(new Uint8Array(p.buffer),o);o+=p.byteLength}
      return bytes.buffer
    },
    setState(buffer){
      const words=new Uint32Array(buffer,0,5)
      if(words[0]!==MAGIC)throw TypeError('media: not a media state')
      const head=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,words[1])))
      if(head.size.join()!==[nx,ny,nz].join()||head.maskHash!==maskHash)throw RangeError('media: state is for another grid or other walls')
      let o=20+words[1]+(4-words[1]%4)%4
      const part=n=>{const p=new Uint16Array(buffer.slice(o,o+n*2));o+=n*2;return p}
      unpackWords(part(words[2]),density)
      unpackWords(part(words[3]),new Uint16Array(speed.buffer))
      const holes16=new Uint16Array(Math.ceil(cells/2));unpackWords(part(words[4]),holes16);hole.set(new Uint8Array(holes16.buffer,0,cells))
      ;({tick,wind,emitters,moving,holes,lo,hi}=head)
      log=head.events;snaps=[];order=log.length;next.fill(0);version++
      return api
    },
  }
  return api
}

// A wall mask from any distance function, for grids that share walls.
export function mediaMask({origin,cell,size},distance){
  const [nx,ny,nz]=size,mask=new Uint8Array(nx*ny*nz)
  for(let z=0,i=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++,i++)
    mask[i]=distance(origin[0]+(x+.5)*cell,origin[1]+(y+.5)*cell,origin[2]+(z+.5)*cell)<0?1:0
  return mask
}

// The density as bytes for a texture: 255 is `top` cells' worth.
export function mediaBytes(volume,into=new Uint8Array(volume.density.length),top=2){
  const d=volume.density,scale=255/(FULL*top)
  for(let i=0;i<d.length;i++){const v=d[i]*scale;into[i]=v>255?255:v+.5|0}
  return into
}
