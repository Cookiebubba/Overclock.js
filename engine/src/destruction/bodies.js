// The original box is cheap while a level sleeps. After the first hole,
// only affected packs of hulls need replacing. No static scene is rebaked.
import {turnVector} from '../physics/turns.js'
import {randomStream} from '../procedural.js'

export const worldPoint=({at,turn},point)=>turnVector(turn,point).map((v,i)=>v+at[i])
const offset=(p,q)=>[p[0]-q[0],p[1]-q[1],p[2]-q[2]]
const mid=(lo,hi)=>lo.map((v,i)=>(v+hi[i])*.5)
const box=(lo,hi,centre)=>({type:'box',size:offset(hi,lo),at:offset(mid(lo,hi),centre)})

// Faces share corners by identity. Send each once to the worker and
// reuse the point buffer when the next hit leaves a smaller fixed pack.
const vertices=new WeakMap()
function corners(c){
  let points=vertices.get(c)
  if(!points){
    const unique=new Set()
    for(const f of c.faces)for(const p of f.points)unique.add(p)
    points=new Float32Array(unique.size*3)
    let j=0
    for(const p of unique){
      points[j++]=p[0]-c.at[0];points[j++]=p[1]-c.at[1];points[j++]=p[2]-c.at[2]
    }
    vertices.set(c,points)
  }
  return points
}
function hull(c,centre,scale=1){
  return {type:'hull',points:corners(c),at:offset(c.at,centre),most:64,stretch:scale}
}

// Bricks in the same run give one box. Keep the stepped edges of a
// falling section and the exact opening of a hole a player can walk into.
function runs(cells,centre){
  const shapes=[]
  let last,start
  for(const c of cells){
    if(last&&(last.lo[1]!==c.lo[1]||last.hi[0]!==c.lo[0])){
      shapes.push(box(start.lo,last.hi,centre));start=null
    }
    start??=c;last=c
  }
  if(start)shapes.push(box(start.lo,last.hi,centre))
  return shapes
}

function shape(cells,centre,brick,scale=1){
  const pieces=brick?runs(cells,centre):cells.map(c=>hull(c,centre,scale))
  if(brick&&scale<1)for(const p of pieces)p.size=p.size.map(s=>s-Math.min(.012,s*(1-scale)))
  if(pieces.length===1)return pieces[0]
  return {type:'pieces',pieces}
}

export function stationary(physics,panel,hit){
  const {size,material:m}=panel.plan,brick=m.pattern==='courses',fixed=new Set()
  if(!brick&&m.pattern!=='radial')for(const c of panel.cells)corners(c)
  function add(shape,cells){
    const thing=physics.still({shape,at:panel.at,turn:panel.turn,matter:m.kind,friction:m.friction,bounce:m.bounce})
    const off=hit&&thing.on('hit',hit)
    const pack={cells,remove(){off?.();thing.remove();fixed.delete(pack)}}
    fixed.add(pack)
  }
  if(panel.cells.some(c=>c.free)||m.preload&&!brick&&m.pattern!=='radial')make(panel.cells)
  else add({type:'box',size},null)
  function make(cells){
    for(let i=0;i<cells.length;i+=64){
      const pack=cells.slice(i,i+64).filter(c=>!c.free)
      if(pack.length)add(shape(pack,[0,0,0],brick),pack)
    }
  }
  return {
    change(){
      for(const p of [...fixed])if(!p.cells||p.cells.some(c=>c.free)){
        p.remove();make(p.cells??panel.cells)
      }
    },
    dispose(){for(const p of fixed)p.remove()}
  }
}

// Group spatially when more pieces fall than there are body slots. Each
// group moves rigidly. No list of contacts between thousands of bricks.
export function groups(cells,slots,[w,h],collapseSeed){
  if(!slots||!cells.length)return []
  if(cells.length<=slots)return cells.map(c=>[c])
  const falling=collapseSeed!==undefined&&cells.length>slots*3
  const brick=falling&&cells[0].faces.some(f=>f.side==='joint')
  const sections=brick?slots-Math.floor(slots*.22):slots
  const nx=Math.min(sections,Math.max(1,Math.round(Math.sqrt(sections*w/h)))),ny=Math.floor(sections/nx)
  // A large fall tears irregularly through the staggered courses. Visit
  // only nearby seeds and keep the work linear in the number of bricks.
  const sites=[]
  if(falling){
    const rand=randomStream(collapseSeed)
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++)sites.push([x+.08+.84*rand(),y+.08+.84*rand()])
  }
  const bins=new Map()
  for(const c of cells){
    const u=(c.at[0]/w+.5)*nx,v=(c.at[1]/h+.5)*ny,x=Math.floor(u),y=Math.floor(v)
    let key=x+nx*y
    if(sites.length){
      let best=Infinity
      for(let j=Math.max(0,y-1);j<=Math.min(ny-1,y+1);j++)for(let i=Math.max(0,x-1);i<=Math.min(nx-1,x+1);i++){
        const k=i+j*nx,a=sites[k],d=(a[0]-u)**2+(a[1]-v)**2
        if(d<best){best=d;key=k}
      }
    }
    if(!bins.has(key))bins.set(key,[])
    bins.get(key).push(c)
  }
  const packs=[...bins.values()]
  if(brick){
    // Let exposed bricks at the fringes tumble independently. Transfer
    // each whole brick and its mass from its parent to a spare body.
    const n=packs.length,loose=Math.min(slots-n,n)
    for(let i=0;i<loose;i++){
      const pack=packs[Math.floor(i*n/loose)]
      if(pack.length<4)continue
      let x=0,y=0
      for(const c of pack){x+=c.at[0];y+=c.at[1]}
      x/=pack.length;y/=pack.length
      let far=-1,edge=0
      for(let j=0;j<pack.length;j++){
        const p=pack[j].at,r=(x-p[0])**2+(y-p[1])**2
        if(r>far){far=r;edge=j}
      }
      packs.push(pack.splice(edge,1))
    }
  }
  return packs
}

export function launch(physics,panel,cells,rand,direction,energy,collapse){
  const {material:m}=panel.plan,lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  let volume=0
  for(const c of cells){
    volume+=c.volume
    for(let j=0;j<3;j++){lo[j]=Math.min(lo[j],c.lo[j]);hi[j]=Math.max(hi[j],c.hi[j])}
  }
  const centre=mid(lo,hi),at=worldPoint(panel,centre),mass=volume*m.solidDensity
  // A big section has exposed half bricks in alternating courses. Collide
  // the core, leaving the teeth to crumble instead of jamming together.
  const brick=m.pattern==='courses'
  let form
  if(brick&&cells.length>4&&collapse){
    form=box(lo,hi,centre)
    const fill=volume/(form.size[0]*form.size[1]*form.size[2])
    const core=Math.max(.5,Math.sqrt(fill))
    form.size[0]*=core*.86
    form.size[1]*=core*.93
  }else if(cells.length>256)form=box(lo,hi,centre)
  else if(!brick&&cells.length>1&&(!energy||m.pattern!=='aggregate'||cells.length>8)){
    const points=[]
    for(const c of cells){
      const from=offset(c.at,centre),v=corners(c)
      for(let i=0;i<v.length;i+=3)points.push(v[i]+from[0],v[i+1]+from[1],v[i+2]+from[2])
    }
    form={type:'hull',points,most:24,stretch:.94}
  // Keep the concavities of small groups. A convex wrapper over a
  // jagged edge can trap them against their intact neighbours. Leave
  // clearance for the skin that spalled off as grit in the blow.
  }else form=shape(cells,centre,brick,energy&&m.pattern==='aggregate'?.77:.91)
  const kick=Math.min(16,Math.sqrt(2*energy/mass)),scatter=energy?kick*.22:.28
  const speed=direction.map(v=>v*kick*.9+(rand()-.5)*scatter)
  const spin=direction.map(()=>(rand()-.5)*(energy?Math.min(24,kick*.74):1.1))
  if(collapse){
    // Unsupported masonry starts to tip out of plane. Top courses have
    // the longer lever. A small imperfection picks a side for each pack.
    const lever=centre[1]/panel.plan.size[1]+.5
    const lean=(rand()<.5?-1:1)*(.33+.54*rand())*(brick&&cells.length===1?1.7:1)
    const push=turnVector(panel.turn,[0,0,lean*(.62+lever)])
    const tip=turnVector(panel.turn,[lean*1.9,0,0])
    for(let j=0;j<3;j++){speed[j]+=push[j];spin[j]+=tip[j]}
  }
  const body=physics.add({shape:form,at,turn:panel.turn,mass,matter:m.kind,friction:m.friction,
    bounce:m.bounce,speed,spin,slowingSpin:.22})
  const radius=.5*Math.sqrt((hi[0]-lo[0])**2+(hi[1]-lo[1])**2+(hi[2]-lo[2])**2)
  return {body,cells,centre,radius,panel,until:physics.time+m.life}
}
