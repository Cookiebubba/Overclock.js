import {turned,unit,turnVector,vector,whole} from '../physics/turns.js'
import {randomStream} from './materials.js'
import {createStructure} from './structure.js'
import {groups,launch,stationary,worldPoint} from './bodies.js'
import {destructionView} from './view.js'

export {createStructure} from './structure.js'
export {BREAKABLE} from './materials.js'

// Optional at load, before adding the level or event handlers. Exercise
// contacts, packs, fall and hulls in this worker so first use doesn't have
// to compile all the cold paths together. Restore even on a failed trial.
export async function warmDestruction(physics){
  if(physics.tick||physics.things.length||physics.pace!==1)
    throw RangeError('Warm destruction immediately after creating empty physics')
  const start=await physics.save()
  const system=createDestruction({physics,maxMoving:30})
  try{
    physics.still({at:[0,-.5,0],shape:{type:'box',size:[10,1,10]}})
    const trial=system.add({material:'brick',size:[2,1.6,.15],at:[0,.8,0]})
    trial.apply({type:'cut',side:'base'})
    const block=system.add({material:'concrete',size:[.55,.54,.16],at:[2,.27,0]})
    block.apply({at:[2,.27,.08],energy:375})
    await physics.advance(.36)
    system.update()
  }finally{
    system.dispose()
    await physics.load(start)
  }
}

// One shared body budget for the level. The game owns the physics clock.
// Only the authority should turn contacts into messages. It can forward
// the resulting world-space orders verbatim to replicas with contacts off.
export function createDestruction({physics,sim,visualOnly=false,maxMoving=sim||visualOnly?0:96,
  contacts=false,onHit,onPile,onBreak,scene,materials,effects,view}){
  whole(maxMoving,'maxMoving',0,4096)
  // The room's physics follower already owns the colliders. Use its
  // clock to draw the wall and play local effects without adding bodies.
  if(visualOnly&&(sim||contacts||maxMoving))throw TypeError('A visual-only panel cannot own physics bodies')
  // hostWorld owns a synchronous Box3D sim. Keep its numbered bodies in
  // that world so the existing physics share sees every add and removal.
  if(sim){
    if(physics||scene||view||contacts)throw TypeError('Use sim alone for server collision and explicit damage orders')
    const add=what=>{
      const ref=sim.add(what)
      return {get gone(){return !sim.has(ref)},remove(){sim.remove(ref)}}
    }
    physics={add,still:what=>add({...what,type:'still'}),get time(){return sim.time}}
  }
  if(scene&&!view)view=destructionView({scene,materials,effects})
  const panels=new Set(),active=new Set(),own=new WeakSet()
  function retire(piece){
    active.delete(piece)
    piece.off?.()
    piece.body.remove()
    piece.panel.drawing?.hide(piece.cells)
  }
  function update(){
    for(const piece of active){
      if(piece.body.gone||physics.time>=piece.until)retire(piece)
      else piece.panel.drawing?.move(piece)
    }
    view?.update(physics.time)
  }

  // A panel can pour into its own ground patch. The same callback may
  // instead be set once on the system for a single continuous terrain.
  function add({at=[0,0,0],turn,onPile:deposit=onPile,...options}={}){
    const structure=createStructure(options),{plan}=structure,{material:m,seed,size}=plan
    const q=unit(turned(turn)),inverse=[-q[0],-q[1],-q[2],q[3]]
    const panel={plan,at:vector(at,'at'),turn:q,get cells(){return structure.cells},
      apply,getState:structure.getState,setState,dispose}
    const local=p=>turnVector(inverse,vector(p,'at').map((v,i)=>v-panel.at[i]))
    function contact({at,normal,speed,push,other}){
      if(own.has(other)||!panels.has(panel)||!(push>0))return
      // Work estimated from normal impulse and approach speed.
      const order={at,energy:push*speed*.5,direction:normal}
      if(onHit)onHit(panel,order)
      else apply(order)
    }
    const bind=()=>visualOnly?null:stationary(physics,panel,contacts?contact:null)
    let fixture=bind()
    panel.drawing=view?.add(panel)
    panels.add(panel)
    if(!m.support.length)apply({type:'settle'})

    // Checkpoints replace the static wall. Only live orders launch bodies,
    // emit dust, or add to the authority's separate loose-ground history.
    function setState(buffer){
      if(!panels.has(panel))throw Error('Disposed breakable')
      const damaged=panel.cells.some(c=>c.free)
      const {recut}=structure.setState(buffer)
      if(!recut&&!damaged&&!panel.cells.some(c=>c.free))return
      for(const p of active)if(p.panel===panel)retire(p)
      fixture?.dispose()
      fixture=bind()
      panel.drawing?.restore(recut)
    }

    function apply(order){
      if(!panels.has(panel))throw Error('Disposed breakable')
      const dir=vector(order.direction??turnVector(q,[0,0,-1]),'direction')
      const len=Math.sqrt(dir[0]**2+dir[1]**2+dir[2]**2)||1
      const result=structure.apply({...order,at:order.at&&local(order.at)})
      const {broken,fall,recut,cracked}=result
      if(!broken.length&&!fall.length)return result
      fixture?.change()
      if(recut)panel.drawing?.recut()
      panel.drawing?.crack(cracked)
      const all=broken.concat(fall),moving=[],crumbs=[]
      // Smallest debris has a deterministic destination and mass, even
      // on a client that has no budget for moving pieces or dust.
      const threshold=m.crumb**3
      // A cut excavates the course. Leaving it as a rigid body here would
      // prop up the very section it is meant to drop.
      const crush=m.crush>0&&order.energy>=m.strength*m.crush
      for(const c of all){
        const excavated=order.type==='cut'&&c.sides.includes(order.side)
        if(c.volume<threshold||excavated||crush&&c===broken[0])crumbs.push(c)
        else moving.push(c)
      }
      let dustKg=0
      for(const c of crumbs){
        const [x,,z]=worldPoint(panel,c.at),mass=c.volume*m.solidDensity
        const dust=mass*Math.min(.25,.015*m.dust)
        dustKg+=dust
        const radius=Math.min(100,Math.max(.04,m.crumb,(c.hi[0]-c.lo[0])*.5,(c.hi[2]-c.lo[2])*.5))
        deposit?.({type:'pile',x,z,kg:mass-dust,radius},panel,order)
      }
      panel.drawing?.hide(crumbs)
      const rand=randomStream(seed^all[0].id),direction=dir.map(v=>v/len)
      if(m.life&&maxMoving){
        // Recycle the oldest debris. For an entire falling wall allow
        // roughly one body per two dozen cells even after earlier hits.
        const needed=Math.min(maxMoving,moving.length,Math.max(Math.ceil(maxMoving/4),Math.ceil(fall.length/24)))
        while(maxMoving-active.size<needed)retire(active.values().next().value)
        const packs=groups(moving.sort((a,b)=>a.id-b.id),maxMoving-active.size,size,fall.length?seed:undefined)
        const hit=new Set(broken)
        for(const pack of packs){
          let count=0
          for(const c of pack)if(hit.has(c))count++
          const energy=count*(order.energy??0)/Math.max(1,broken.length)
          const piece=launch(physics,panel,pack,rand,direction,energy,fall.length>0&&!count)
          active.add(piece);own.add(piece.body)
          if(view?.land&&(m.dust>=.2||m.splinters&&(m.pattern==='aggregate'||m.pattern==='courses')))piece.off=piece.body.on('hit',hit=>{
            if(hit.speed<1.45||hit.normal[1]<.35||own.has(hit.other))return
            piece.off();piece.off=null
            view.land(piece,hit,physics.time)
          })
        }
      }else panel.drawing?.hide(moving)
      const event={...result,order,panel,crumbs,dustKg,direction}
      view?.burst(event,physics.time)
      onBreak?.(event)
      return event
    }

    function dispose(){
      if(!panels.delete(panel))return
      fixture?.dispose()
      for(const p of active)if(p.panel===panel)retire(p)
      panel.drawing?.dispose()
    }
    return panel
  }

  return {add,update,get moving(){return active.size},
    dispose(){for(const p of panels)p.dispose();view?.dispose()}}
}
