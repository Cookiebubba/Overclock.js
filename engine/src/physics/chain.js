// A chain or a rope as so many links, each joined to the one before it: parts
// for sim.put() or physics.put().
//
//   const {things}=physics.put(chain({at:hook,end:lampTop,to:lamp,radius:.01}))
//   things.forEach((link,i)=>link.show(mesh,i))          // instances of one link
//
//   at, end   where it begins and where it ends. Without `end` it hangs down
//             from `at`, `length` long
//   length    longer than from `at` to `end`: it sags
//   from, to  what it is tied to at both ends: a thing, null for the world, or
//             false for nothing. Not said, it hangs from the world and its
//             other end is free
//   radius    how thick, links: how many (as long as six times their radius
//             or a little more, if not said)
//   breaks    so many newtons, and it snaps at its weakest link
//   friction  N m between two links, or as it comes from its weight
//   mass      of all of it, kg. And whatever else a thing can have: matter,
//             density, kind, slowing, ..
//
// Joints pull on each other one after the other, so a heavy thing on many
// light links would stretch them like rubber. A rope joint from end to end
// bears the weight instead, and is let go when a link breaks or is taken out.
import {MATTER} from './matter.js'
import {cos,sin,vector} from './turns.js'

const LINKS=80,DOWN=[0,-1,0]
const add=(a,b,k=1)=>[a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const length=v=>Math.sqrt(dot(v,v)),unit=v=>{const l=length(v);return [v[0]/l,v[1]/l,v[2]/l]}

// The shortest turn that brings `from` to `to`, both of length 1.
export function turnFrom(from,to){
  const [a,b,c]=from,[x,y,z]=to,w=1+dot(from,to)
  if(w<1e-6){
    // Straight back: around anything that lies across.
    const q=Math.abs(a)<.6?[0,-c,b]:[c,0,-a],l=length(q)
    return [q[0]/l,q[1]/l,q[2]/l,0]
  }
  const q=[b*z-c*y,c*x-a*z,a*y-b*x,w],l=Math.sqrt(q[0]*q[0]+q[1]*q[1]+q[2]*q[2]+w*w)
  return q.map(v=>v/l)
}

// Points of an even curve from a to b that is `long`, bent down: `count`
// straight pieces, all as long as each other.
export function sag(a,b,long,count,down=DOWN){
  const way=add(b,a,-1),far=length(way),step=long/count
  if(far>long*(1+1e-6))throw RangeError(`A chain of ${long} m does not reach from one end to the other: ${far} m`)
  const along=far>1e-9?unit(way):[1,0,0]
  // Down as far as that is across the way. Straight up or down it bends to a side.
  let across=add(down,along,-dot(down,along))
  across=length(across)>1e-4?unit(across):unit(Math.abs(along[0])<.6?[0,-along[2],along[1]]:[along[2],0,-along[0]])
  // The pieces lean evenly from +lean to -lean: how much so that they end at b?
  const reach=lean=>{let sum=0;for(let i=0;i<count;i++)sum+=cos(lean*(1-2*(i+.5)/count));return sum*step}
  let low=0,high=Math.PI*count/Math.max(1,count-1)*.999
  for(let i=0;i<40;i++){const middle=(low+high)/2;if(reach(middle)>far)low=middle;else high=middle}
  const points=[a]
  for(let i=0;i<count;i++){const t=low*(1-2*(i+.5)/count);points.push(add(add(points[i],along,step*cos(t)),across,step*sin(t)))}
  points[count]=b
  return points
}

export function chain({at,end=null,length:long=null,links=null,radius=.015,from=null,to,breaks=null,friction=null,mass=null,name='link',matter='metal',...rest}){
  at=vector(at,'at')
  if(!end&&!(long>0))throw RangeError('A chain needs an "end", or a "length"')
  end=end?vector(end,'end'):add(at,DOWN,long)
  long??=length(add(end,at,-1))
  const count=links??Math.min(LINKS,Math.max(2,Math.round(long/(radius*7)))),each=long/count
  if(!(Number.isInteger(count)&&count>0))throw RangeError(`links must be a whole number above 0, not ${count}`)
  const points=sag(at,end,long,count),things=[],joints=[],tied=to!==undefined&&to!==false,kept=tied&&from!==false&&count>1
  for(let i=0;i<count;i++){
    const a=points[i],b=points[i+1]
    things.push({name:name+i,shape:{type:'capsule',radius,height:each+2*radius},at:[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2],turn:turnFrom([0,1,0],unit(add(b,a,-1))),matter,...mass&&{mass:mass/count},...rest})
  }
  // What it takes to bend it, if nothing is said: its own weight on a pin
  // as thick as itself.
  const heavy=mass??count*Math.PI*radius*radius*(each+radius*4/3)*(rest.density??MATTER[matter]?.density??1000)
  friction??=.15*heavy*9.81*radius
  // The weakest link breaks first, a third of the way along.
  const weak=Math.floor(count/3),bears=i=>breaks&&{breaks:{force:breaks*(i===weak?1:1.25)}}
  if(kept)joints.push({name:name+' keeper',thing:name+(count-1),to:from,type:'rope',at:end,end:at,length:long,...breaks&&{breaks:{force:breaks*1.1}}})
  const releases=kept?{releases:name+' keeper'}:null
  for(let i=from===false?1:0;i<count;i++)joints.push({thing:name+i,to:i?name+(i-1):from,type:'ball',at:points[i],friction,...bears(i),...releases})
  if(tied)joints.push({thing:name+(count-1),to,type:'ball',at:end,friction,...bears(count),...releases})
  // What it bears is borne by what hangs on it, not by its last link.
  if(kept&&to!==null)joints[0].thing=to
  return {things,joints}
}
