// A person who no longer holds himself up: every limb falls by itself, held
// by joints that go as far as those of people. Parts for sim.put() or
// physics.put(), standing with the feet at 0,0,0 and looking along z:
//
//   const doll=physics.put(puppet({height:1.75,mass:70}),{at:feet,turn:[0,90,0]})
//   for(const name in doll.named)doll.named[name].show(limbs[name])
//
//   height, mass  the size of the whole person
//   stiff     how much his joints resist: 1 as somebody who has fainted
//   pose      {elbowLeft:[-30,0,0],..}: joints turned from how they are when he
//             stands, in degrees around x (his left), y (up) and z (ahead).
//             Not said: his knees give way
//   speed, spin   of all of him
//   holds     {stiff, damping, force}: each joint pulls itself back to its
//             pose with all that hangs beyond it, so many swings a second fast
//             (4) and damped so that it does not swing past it (1), with at
//             most so many times the strength he resists with when he faints
//   and what any thing can have: kind, tells, matter, ..
//
// PEOPLE is where the numbers are: another body, an animal or a robot is
// another list like it, given as `body`.
//
// Lengths and masses of the parts of a body as shares of the whole: P. de
// Leva, Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters,
// 1996, and D. Winter, Biomechanics and Motor Control of Human Movement.
import {turnFrom} from './chain.js'
import {degreesOf,turnTurn,turnVector,turned,vector} from './turns.js'

// Places for somebody 1 m high, for the left side; the right is its mirror.
// part: from the joint that holds it. rounds: [from, to, radius] of capsules.
// weight: share of the whole. joint: how it hangs on the part before it:
//   ball   middle: the direction in which the bone points in the middle of its
//          range, cone: degrees from there to its edge, twist: around itself
//   hinge  axis, limits: degrees, 0 is standing
// resists: N m of somebody of 1.8 m and 80 kg.
export const PEOPLE={
  hips:{at:[0,.535,0],weight:.12,rounds:[[[-.04,.54,0],[.04,.54,0],.064]]},
  belly:{on:'hips',at:[0,.585,-.004],weight:.14,rounds:[[[-.026,.628,0],[.026,.628,0],.062]],
    joint:{type:'ball',to:[0,.665,-.004],middle:[0,1,.2],cone:26,twist:[-15,15]},resists:14},
  chest:{on:'belly',at:[0,.665,-.004],weight:.175,rounds:[[[-.036,.71,0],[.036,.71,0],.069],[[-.05,.768,-.002],[.05,.768,-.002],.06]],
    joint:{type:'ball',to:[0,.81,-.006],middle:[0,1,.2],cone:26,twist:[-20,20]},resists:14},
  head:{on:'chest',at:[0,.832,-.008],weight:.069,rounds:[[[0,.83,-.006],[0,.87,.002],.031],[[0,.912,.012],[0,.94,.008],.057]],
    joint:{type:'ball',to:[0,.93,.006],middle:[0,1,.05],cone:48,twist:[-70,70]},resists:2.5},
  arm:{side:true,on:'chest',at:[.102,.808,-.004],weight:.0271,rounds:[[[.106,.796,-.004],[.126,.64,-.004],.026]],
    joint:{type:'ball',to:[.126,.64,-.004],middle:[.72,-.55,.42],cone:88,twist:[-70,70]},resists:3},
  elbow:{side:true,on:'arm',at:[.126,.64,-.004],weight:.0162,rounds:[[[.126,.636,-.004],[.14,.5,.012],.0205]],
    joint:{type:'hinge',axis:[-1,0,0],limits:[0,145]},resists:1.6},
  hand:{side:true,on:'elbow',at:[.14,.494,.013],weight:.0061,rounds:[[[.14,.482,.014],[.142,.42,.02],.018]],
    joint:{type:'ball',to:[.142,.41,.021],middle:[.02,-1,.05],cone:60,twist:[-75,75]},resists:.5},
  leg:{side:true,on:'hips',at:[.05,.525,0],weight:.1416,rounds:[[[.053,.5,0],[.053,.3,0],.0405]],
    joint:{type:'ball',to:[.053,.285,0],middle:[.2,-.8,.6],cone:58,twist:[-35,35]},resists:9},
  knee:{side:true,on:'leg',at:[.053,.285,0],weight:.0433,rounds:[[[.053,.275,-.001],[.053,.07,-.008],.029]],
    joint:{type:'hinge',axis:[1,0,0],limits:[0,140]},resists:5},
  foot:{side:true,on:'knee',at:[.053,.04,-.008],weight:.0137,rounds:[[[.053,.021,-.03],[.06,.0175,.098],.0175]],
    joint:{type:'hinge',axis:[1,0,0],limits:[-20,45]},resists:2.5}
}

// Whoever stands quite straight falls like a plank.
const FAINT={hips:[4,0,0],belly:[5,0,0],head:[14,0,6],legLeft:[-16,0,2],kneeLeft:[27,0,0],footLeft:[-13,0,0],legRight:[-11,0,-3],kneeRight:[20,0,0],footRight:[-10,0,0],elbowLeft:[-12,0,0],elbowRight:[-16,0,0]}

const Z=[0,0,1],unit=v=>{const l=Math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]);return v.map(c=>c/l)},less=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]]
// One word for both sides: arm becomes armLeft and armRight.
const flip=([x,y,z])=>[-x,y,z]

// All parts by name, both sides, at their size.
function whole(body,height){
  const parts=new Map(),scaled=v=>v.map(c=>c*height)
  for(const [key,p] of Object.entries(body))for(const side of p.side?['Left','Right']:['']){
    const m=side==='Right'?flip:v=>v,on=p.on&&(parts.has(p.on)?p.on:p.on+side),{joint}=p
    if(p.on&&!parts.has(on))throw RangeError(`${key} hangs on ${p.on}, which has to come before it`)
    parts.set(key+side,{...p,on,at:scaled(m(p.at)),rounds:p.rounds.map(([a,b,r])=>[scaled(m(a)),scaled(m(b)),r*height]),
      // Mirrored, what turned one way around x still does, around itself not.
      joint:joint&&{...joint,...joint.to&&{to:scaled(m(joint.to))},...joint.middle&&{middle:unit(m(joint.middle))},...joint.twist&&side==='Right'&&{twist:[-joint.twist[1],-joint.twist[0]]}}})
  }
  return parts
}

export function puppet({height=1.8,mass=80,stiff=1,pose=FAINT,speed=null,spin=null,holds=null,body=PEOPLE,matter='flesh',...rest}={}){
  if(!(height>0&&mass>0))throw RangeError(`A puppet of ${height} m and ${mass} kg cannot be`)
  const parts=whole(body,height),things=[],joints=[],strong=mass/80*height/1.8*stiff,placed=new Map()
  let all=0
  for(const p of parts.values())all+=p.weight
  for(const name in pose)if(!parts.has(name))throw RangeError(`A puppet has no "${name}". It has ${[...parts.keys()].join(', ')}`)
  for(const [name,p] of parts){
    // Where it is in this pose: turned with all before it, and by itself.
    const before=p.on&&placed.get(p.on),own=turned(pose[name]),turn=before?turnTurn(before.turn,own):own,at=before?plus(before.at,turnVector(before.turn,less(p.at,parts.get(p.on).at))):p.at
    placed.set(name,{at,turn})
    things.push({name,shape:{type:'pieces',pieces:p.rounds.map(([a,b,radius])=>{const way=less(b,a),long=Math.sqrt(way[0]*way[0]+way[1]*way[1]+way[2]*way[2]);return {type:'capsule',radius,height:long+2*radius,at:less([(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2],p.at),turn:turnFrom([0,1,0],unit(way))}})},
      at,turn,mass:mass*p.weight/all,matter,...speed&&{speed:vector(speed,'speed')},...spin&&{spin:vector(spin,'spin')},...rest})
    const j=p.joint
    if(!j)continue
    // Standing, every part lies along the axes of the world: so a direction
    // of the world is one of its own.
    const bone=turnFrom(Z,unit(j.type==='hinge'?j.axis:less(j.to,p.at))),middle=j.type==='hinge'?bone:turnTurn(turnFrom(unit(less(j.to,p.at)),j.middle),bone)
    const made={thing:name,to:p.on,type:j.type,frames:[{at:[0,0,0],turn:bone},{at:less(p.at,parts.get(p.on).at),turn:middle}],friction:p.resists*strong}
    if(j.type==='hinge')made.limits=j.limits
    else{made.cone=j.cone;made.limits=j.twist}
    if(holds)made.spring={...holds.force!=null&&{force:holds.force*p.resists*strong},to:j.type==='hinge'?angle(own,j.axis):turnTurn(own,turnTurn(bone,back(middle)))}
    joints.push(made)
  }
  if(holds)brace(parts,things,joints,holds)
  return {things,joints}
}

// The world counts how stiff a spring is by the two things it joins. What a
// joint has to hold is all that comes after it: a light belly holds up chest,
// head and arms.
function brace(parts,things,joints,{stiff=4,damping=1}){
  const names=[...parts.keys()],heavy=things.map(t=>inertia(t)),about=(i,at)=>{const {centre,own}=heavy[i],d=less(centre,at);return own+things[i].mass*(d[0]*d[0]+d[1]*d[1]+d[2]*d[2])}
  const beyond=(i,at)=>names.reduce((sum,n,k)=>parts.get(n).on===names[i]?sum+beyond(k,at):sum,about(i,at))
  for(const j of joints){
    const i=names.indexOf(j.thing),felt=1/(1/heavy[i].own+1/heavy[names.indexOf(j.to)].own),more=Math.sqrt(beyond(i,things[i].at)/felt)
    j.spring.stiff=Math.min(120,stiff*more);j.spring.damping=damping*more
  }
}

// Its middle, and how hard it is to turn around it, in the mean of all axes.
function inertia({shape:{pieces},at,turn,mass}){
  const size=pieces.map(p=>p.radius*p.radius*(p.height-p.radius*2/3)),all=size.reduce((a,b)=>a+b,0),centre=[0,0,0]
  for(const [i,p] of pieces.entries())p.at.forEach((v,k)=>centre[k]+=v*size[i]/all)
  let own=0
  for(const [i,p] of pieces.entries()){const d=less(p.at,centre),long=p.height-p.radius;own+=mass*size[i]/all*(d[0]*d[0]+d[1]*d[1]+d[2]*d[2]+long*long/18+p.radius*p.radius/3)}
  return {centre:plus(at,turnVector(turn,centre)),own}
}

const back=([x,y,z,w])=>[-x,-y,-z,w]
// How far a turn around this axis goes, in degrees.
function angle(q,axis){
  const [x,y,z]=unit(axis),s=q[0]*x+q[1]*y+q[2]*z
  return 2*degreesOf(s,q[3])
}
