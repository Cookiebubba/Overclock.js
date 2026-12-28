// Several things and what holds them together as one piece of plain data: a
// car, a puppet, a level, what an editor saved.
//
//   {things:[{name:'post',type:'still',shape:..,at:..},{name:'door',shape:..,at:..}],
//    joints:[{thing:'door',to:'post',type:'hinge',at:..,axis:[0,1,0]}]}
//
// A joint names its things by their `name` or by their place in the list, and
// `to` may be missing: then it is the world. Of joints that name another one
// (`releases`) the same is true. In place of a name there may be a thing that
// is in the world already. sim.put() and physics.put() make them,
// sim.describe() gives them back.
import {turnTurn,turnVector,turned,vector} from './turns.js'

// The same things and joints, moved and turned as a whole.
export function placed({things=[],joints=[]},{at=null,turn=null}={}){
  if(!at&&!turn)return {things,joints}
  const p=at?vector(at,'at'):[0,0,0],q=turned(turn)
  const moved=v=>{const r=turnVector(q,v);return [r[0]+p[0],r[1]+p[1],r[2]+p[2]]},way=(v,name)=>turnVector(q,vector(v,name))
  return {
    things:things.map(t=>({...t,at:moved(vector(t.at??[0,0,0],'at')),...t.type!=='walker'&&{turn:turnTurn(q,turned(t.turn))},...t.speed&&{speed:way(t.speed,'speed')},...t.spin&&{spin:way(t.spin,'spin')},
      ...t.path&&{path:{...t.path,...t.path.through&&{through:t.path.through.map(v=>moved(vector(v,'path.through')))}}}})),
    joints:joints.map(j=>({...j,...j.at&&{at:moved(vector(j.at,'at'))},...j.end&&{end:moved(vector(j.end,'end'))},...j.axis&&{axis:way(j.axis,'axis')},...j.turn!=null&&{turn:turnTurn(q,turned(j.turn))},
      // Only an end that lies in the world, not in a thing.
      ...j.frames&&j.to==null&&{frames:[j.frames[0],{at:moved(vector(j.frames[1].at,'frames')),turn:turnTurn(q,turned(j.frames[1].turn))}]}}))
  }
}

// Makes them with add(thing) and join(thing, to, made), and gives what those
// gave, in the order of the lists.
export function assemble(parts,where,{add,join}){
  const {things:list,joints:held}=placed(parts,where),things=list.map(t=>add(t)),joints=[],making=new Set()
  const finder=(what,all)=>{
    const named=new Map(all.map((e,i)=>[e.name,i]))
    return n=>{
      const i=typeof n==='string'?named.get(n):n
      if(!all[i])throw RangeError(`A joint names the ${what} ${JSON.stringify(n)}, which is not there. There are ${all.map((e,i)=>e.name??i).join(', ')||'none'}`)
      return i
    }
  }
  const thing=finder('thing',list),joint=finder('joint',held),there=n=>typeof n==='object'?n:things[thing(n)]
  // Whoever is named by another is made before it.
  function tie(i){
    if(joints[i]!==undefined)return joints[i]
    if(making.has(i))throw RangeError('Joints that release each other in a ring')
    making.add(i)
    const {thing:a,to,releases,...made}=held[i]
    if(releases!=null)made.releases=typeof releases==='object'?releases:tie(joint(releases))
    return joints[i]=join(there(a),to==null?null:there(to),made)
  }
  held.forEach((_,i)=>tie(i))
  return {things,joints}
}
