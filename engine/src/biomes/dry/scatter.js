import {hash,noise} from '../../landscape/noise.js'
import {surfaceAt} from '../../terrain/collision.js'
import {ramp} from './forms.js'
import {dryManifest} from './source.js'

// Each class has its own world lattice and view distance. The address
// of a candidate is independent of how a client streams its pages.
export const populations={
  acacia:{size:96,count:6,reach:680,forms:5,salt:1101},
  shrub:{size:24,count:10,reach:196,forms:4,salt:1102},
  bunch:{size:8,count:18,reach:42,forms:5,salt:1103},
  block:{size:32,count:9,reach:236,forms:6,salt:1104},
  scree:{size:8,count:17,reach:40,forms:6,salt:1105}
}
export const stride=9

export function dryScatter(world,kind,detail=true){
  const {size,count,forms,salt}=populations[kind],spacing=size/count
  const {seed}=world.settings,{from,to}=world.blend
  const {origin,cell,levels}=dryManifest(world,detail),edge=-origin[0]
  // A centimetre-sized chip can hover above a convex surface even if
  // its centre is buried in the analytic field. Use the triangle that
  // patchIndices emits, after the renderer's Float32 and 16-bit steps.
  const q=levels[0].quantum
  const node=(x,z)=>Math.round(Math.fround(world.height(x,z))/q)*q
  function contact(x,z){
    const i=Math.floor(x/cell)*cell,j=Math.floor(z/cell)*cell
    const u=(x-i)/cell,v=(z-j)/cell,low=u+v<=1
    return surfaceAt(low?node(i,j):0,node(i+cell,j),node(i,j+cell),low?0:node(i+cell,j+cell),u,v)
  }
  const share=(id,t)=>(from===id?1-t:0)+(to===id?t:0)
  const p={}
  function page(a,b){
    if(a*size>=edge||(a+1)*size<=-edge||b*size>=edge||(b+1)*size<=-edge)return new Float32Array()
    const rows=[]
    for(let j=0;j<count;j++)for(let i=0;i<count;i++){
      const u=a*count+i,v=b*count+j,s=hash(u,v,seed+salt)
      const random=k=>hash(s,k,salt)/4294967296
      const x=(u+.035+.93*random(1))*spacing,z=(v+.035+.93*random(2))*spacing
      if(Math.abs(x)>=edge||Math.abs(z)>=edge)continue
      world.sample(x,z,p)
      const {weight:t,rock,bed,grass,wet}=p
      const desert=share('desert',t),canyon=share('canyon',t),savanna=share('savanna',t)
      const dry=desert+canyon+savanna
      if(!dry&&!wet&&(kind!=='shrub'||!bed))continue
      const lake=world.lake
      if(wet&&lake&&p.height<lake.level+.025)continue
      const grove=noise(x/54,z/52,seed+470)+.38*noise(x/13,z/12,seed+471)
      const patch=ramp(-.33,.28,grove)
      const r=random(4)
      let chance,scale,girth,depth,bury,maxSlope
      if(kind==='acacia'){
        chance=savanna*(.027+.33*patch*patch)*(.46+.54*grass+.52*bed)
        scale=4.4+5.7*r
        girth=.78+.49*random(5)
        depth=.75+.52*random(6)
        bury=.065
        maxSlope=.36
      }else if(kind==='bunch'){
        const tuft=ramp(-.26,.24,noise(x/2.6,z/2.6,seed+82)+.4*noise(x/.81,z/.83,seed+83))
        chance=grass*(.36+.58*tuft)+wet*.31+desert*.064*patch+canyon*.028*bed
        scale=(.37+.48*r+.24*tuft)*(.49+.51*savanna)
        girth=.75+.51*random(5)
        depth=girth
        bury=.065
        maxSlope=.53
      }else if(kind==='shrub'){
        chance=(desert*.42+canyon*.089+savanna*.087)*(.13+patch*1.34)*(1-.57*rock)
          +share('dunes',t)*bed*.12*patch+wet*.52
        scale=.34+1.29*r*r+.28*wet
        girth=.72+.83*random(5)
        depth=.76+.65*random(6)
        bury=.11
        maxSlope=.67
      }else{
        const broken=ramp(-.28,.36,noise(x/12,z/11,seed+80)+.31*noise(x/3,z/3,seed+81))
        const talus=rock*(.22+.78*broken)
        if(kind==='block'){
          chance=(desert+canyon)*(.022+.46*talus+.068*bed)+savanna*.012*broken
          scale=(.68+(3.7+2.31*desert)*r*r)*(.65+.77*rock)*(.91+.34*broken)
          bury=.18
        }else{
          chance=(desert+canyon)*(.061+broken*.21+bed*.35+talus*.44)+savanna*.026+wet*.26
          scale=.032+.345*r*r*r
          bury=.11
        }
        girth=.92+.93*random(5)
        depth=.87+.63*random(6)
        maxSlope=1.35
      }
      if(random(3)>=chance)continue
      const slope=world.slope(x,z,Math.min(.5,scale*.4))
      if(slope>maxSlope)continue
      const y=contact(x,z)-scale*bury
      const tint=kind==='block'||kind==='scree'?.39+.86*random(7):.69+.55*random(7)
      rows.push(x,y,z,scale,girth,depth,random(8),tint,s%forms)
      // The same event that releases a large boulder drops fragments
      // beside it. Keep the whole group owned by its source page.
      if(kind==='block'&&scale>1.7){
        for(let k=10;k<=31+14*desert;k+=7){
          const width=scale*(2.35-.54*desert)
          const u=x+(random(k)-.5)*width,v=z+(random(k+1)-.5)*width
          if(Math.floor(u/size)!==a||Math.floor(v/size)!==b||Math.abs(u)>=edge||Math.abs(v)>=edge)continue
          const fragment=scale*(.14+.45*random(k+2)),h=world.height(u,v)
          if(Math.abs(h-p.height)>scale*.48||world.slope(u,v,.36)>.92||world.sample(u,v).wet>.4)continue
          rows.push(u,contact(u,v)-.17*fragment,v,fragment,1+random(k+3),.87+.57*random(k+4),random(k+5),
            tint*(.82+.28*random(k+6)),(s+k)%forms)
        }
      }
    }
    return Float32Array.from(rows)
  }
  return {page}
}

export function scatterRows({data,key},reach){
  const rows=[]
  for(let i=0;i<data.length;i+=stride){
    const t=data[i+7]
    rows.push({id:key+'/'+i/stride,position:[data[i],data[i+1],data[i+2]],
      scale:data[i+3],girth:data[i+4],depth:data[i+5],yaw:data[i+6]*2*Math.PI,
      tint:[t,.93*t+.07,.82*t+.18],model:data[i+8],reach})
  }
  return rows
}
