import {inside,bootPressure,tyrePressure} from '../layered/tread.js'
import {sinCosDegrees} from '../physics/turns.js'
import {range} from './materials.js'
import {units,clamp,depth,change,remove} from './bed.js'

export function contact(input){
  const {type,x,z,radius=.16,kg=type==='wheel'?300:80,heading=0,side=1,
    width=type==='wheel'?.19:.106,length=type==='wheel'?.22:.29,phase=0,overlap=0,depth=.08}=input
  if(!['foot','wheel','object','dig','pile'].includes(type))throw RangeError('Unknown ground contact')
  for(const v of [x,z,phase,heading])range(v,'coordinate',-1e8,1e8)
  for(const v of [width,length,radius])range(v,'size',.001,100)
  range(kg,'load',0,1e6)
  range(depth,'cut',0,100)
  range(overlap,'tread overlap',0,length*.5)
  return {type,x,z,radius,kg,heading,side:side<0?-1:1,width,length,phase,overlap,depth}
}

function scatter(i,j,seed){
  let k=Math.imul(i,6791)^Math.imul(j,47911)^seed
  k=Math.imul(k^(k>>>16),0x7feb352d)
  k=Math.imul(k^(k>>>15),0x846ca68b)
  return ((k^(k>>>16))>>>0)/4294967296-.5
}

function press(l,k,pressure,weight){
  const {m,amount,packed,wet,ice}=l,a=amount[k]
  if(!a)return 0
  const load=pressure/((m.hardness+m.density*.00095)*(1+3*ice+1.6*m.crust+1.2*wet)+pressure)
  const compact=packed[k]/a
  const drive=weight*load*(1-.78*compact)
  // Stress dies out with depth. A second pass over an already dense
  // track mostly loads the grains which have not settled yet.
  const reach=Math.min(a,190000)
  packed[k]+=Math.min(a-packed[k],Math.round(reach*drive*(1-compact)))
  const shear=drive*(1-.78*m.stickiness)*(1-.75*ice)*(.57-.51*m.packing)
  return remove(l,k,Math.round(Math.min(reach,105000)*shear))
}

// The rim gets exactly the displaced amount. Carry rounding error to the
// next cell, including where the tool reaches across the edge of a patch.
function* pour(b,l,cells,weight,total){
  if(!total||!weight)return
  let given=0,sum=0
  for(let i=0;i<cells.length;i+=2){
    const k=cells[i]
    sum+=cells[i+1]
    const target=i+2===cells.length?total:Math.round(total*(sum/weight))
    l.amount[k]+=target-given
    given=target
    change(b,k)
    if(i%512===510)yield
  }
}

export function contactExtent(primary,cell,p){
  const rim=Math.max(cell*2.3,primary.m.grain*3,p.width*(p.type==='wheel'?.58:.45))
  const reach=p.type==='dig'||p.type==='pile'?Math.max(p.radius,cell):
    rim+(p.type==='object'?Math.max(p.radius,cell):Math.sqrt(p.width*p.width+p.length*p.length)*.5)
  return {rim,reach}
}

export function* touch(b,p){
  const {type,radius,kg,width:w,length:h}=p
  const wheel=type==='wheel',object=type==='object',pile=type==='pile',dig=type==='dig',round=dig||pile
  const [s,c]=sinCosDegrees(p.heading),{nx,nz,cell,base,snow,primary}=b
  const {rim,reach}=contactExtent(primary,cell,p)
  const u=(p.x-b.x0)/cell,v=(p.z-b.z0)/cell
  const left=Math.max(0,Math.ceil(u-reach/cell)),right=Math.min(nx-1,Math.floor(u+reach/cell))
  const top=Math.max(0,Math.ceil(v-reach/cell)),bottom=Math.min(nz-1,Math.floor(v+reach/cell))
  const pressure=kg*.00981/(object?Math.PI*radius*radius:w*(wheel?Math.min(h,.17):h*.68))
  const cells=[],donors=[]
  let soil=0,ice=0,total=0
  for(let j=top;j<=bottom;j++){
    for(let i=left;i<=right;i++){
      const dx=(i-u)*cell,dz=(j-v)*cell,k=i+j*nx
      const x=dx*c-dz*s,z=dx*s+dz*c
      if(round){
        const weight=1-(x*x+z*z)/(reach*reach)
        if(weight<=0)continue
        if(pile){cells.push(k,weight);total+=weight}
        else{
          const cut=Math.round(units*p.depth*weight)
          const d=depth(snow,k),e=depth(base,k)
          if(d)ice+=remove(snow,k,Math.round(snow.amount[k]*Math.min(1,cut/d)))
          if(e&&cut>d)soil+=remove(base,k,Math.round(base.amount[k]*Math.min(1,(cut-d)/e)))
          change(b,k)
        }
        continue
      }
      const across=w*.5-Math.abs(x),end=h*.5-Math.abs(z)
      if(wheel&&end<0)continue
      // A strip already under the leading edge will also be pressed by
      // the trailing edge of the next sample. Split that load linearly.
      const share=wheel&&p.overlap?clamp(end/p.overlap):1
      if(!share)continue
      const m=snow.amount[k]?snow.m:primary.m
      const gx=i+(b.ix??0),gz=j+(b.iz??0)
      const rough=scatter(gx,gz,b.seed)
      const tx=x*(wheel?.21:.094)/w,tz=wheel?z+p.phase:z*.29/h
      const footprint=object?Math.max(cell,radius)-Math.sqrt(x*x+z*z):
        wheel?across:inside(tx*p.side,tz)*Math.min(w/.094,h/.29)
      const dist=footprint+rough*(m.snow?.018:.008)*(1-.65*m.stickiness)
      if(dist<=0){
        if(dist<=-rim)continue
        const t=-dist/rim
        const breakup=1+rough*.54+scatter(gx>>1,gz>>1,b.seed+1)*.71
        const weight=t*(1-t)*(1-t)*breakup*(wheel||object?share:1+.62*z/h)
        cells.push(k,weight);total+=weight
      }else if(pressure){
        // The layered marks supply the same pressure contours for a
        // cheap decal or a simulated shoe. A yielding bed records lugs
        // more deeply than a shallow cosmetic press.
        const tread=object?1:wheel?tyrePressure(tx,tz):clamp(1-3*(1-bootPressure(tx,tz,dist)))
        const edge=clamp(dist/Math.max(m.snow?.023:.012,cell))
        // Packed wet sand records individual lugs. Loose heaps collapse
        // between them. In powder the entire sole punches through.
        const sharp=m.snow?.2:clamp(.42+.74*m.stickiness)
        const weight=share*edge*(1-sharp*(1-tread))*(1+rough*.12)
        const cover=clamp(depth(snow,k)/55000)
        const frost=press(snow,k,pressure,weight)
        const dirt=press(base,k,pressure,weight*(1-cover))
        ice+=frost
        soil+=dirt
        if(!total&&(frost||dirt))donors.push(k,frost,dirt)
        change(b,k)
      }
    }
    yield
  }
  const kilograms=(l,n)=>n*cell*cell*l.m.density/units
  if(dig)return {kg:kilograms(base,soil)+kilograms(snow,ice),snowKg:kilograms(snow,ice)}
  if(pile){
    const n=Math.round(kg/primary.m.density*units/(cell*cell))
    yield* pour(b,primary,cells,total,n)
    return {kg:total?kilograms(primary,n):0}
  }
  // A broad tool can cover an entire patch. Without any room for a rim,
  // let each column pack in place. Never dump the whole load in a corner.
  if(!total){
    for(let i=0;i<donors.length;i+=3){
      const k=donors[i]
      snow.amount[k]+=donors[i+1]
      base.amount[k]+=donors[i+2]
      change(b,k)
      if(i%768===765)yield
    }
    return {kg:0}
  }
  yield* pour(b,base,cells,total,soil)
  yield* pour(b,snow,cells,total,ice)
  return {kg:kilograms(base,soil)+kilograms(snow,ice)}
}
