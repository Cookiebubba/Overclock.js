import {float,smoothstep} from "../node_modules/three/build/three.tsl.js"
import {scalar} from './surface-types.js'

// Inputs shared by the yard and future material inspector. Water and moss
// heights are fractions of the scan's useful relief. Slope is in degrees.
export const coatControls=[
  ['wet','Wetness',.25],['pool','Water level',.13],
  ['slope','Slope limit °',36,6,58,1],['soft','Edge softness',.074,.012,.2,.002],
  ['moss','Moss',.37],['cut','Moss cutoff',.46,.1,.66],
  ['dirt','Base dirt',.57],['mud','Mud',0],['wear','Edge wear',.65]
]
export const coatDefaults=Object.fromEntries(coatControls.map(([k,,value])=>[k,value]))

export function textureRelief(texture){
  const cooked=texture.userData?.cooked?.relief
  if(cooked){
    const {middle,width}=cooked
    if(!(middle>=0&&middle<=1&&width>=.09&&width<=1&&Number.isFinite(middle)&&Number.isFinite(width)))
      throw Error('Invalid cooked relief calibration')
    return cooked
  }
  if(texture.isCompressedTexture)throw Error('Missing cooked relief calibration for '+texture.name)
  return reliefWindow(texture.mipmaps[3].data)
}

export function reliefWindow(data){
  const samples=data.filter((_,i)=>i%4===3).sort()
  const low=samples[Math.floor(samples.length*.05)]/255,high=samples[Math.floor(samples.length*.95)]/255
  const width=Math.max(.09,high-low)
  return {middle:(low+high)*.5,width}
}

export function coats(p,{height,mean,normal,geometric,position,variation,grain,edge,curvature,carved,stage,amount,structural=false}){
  const h=scalar(height.sub(p.middle).div(p.width).add(.5).clamp())
  const up=scalar(normal.y.clamp())
  const limit=scalar(p.slope.mul(Math.PI/180).cos())
  const slope=scalar(smoothstep(limit,limit.add(.095).min(1),up))
  // A crown on a tilted or vertical surface cannot support a standing pool.
  const support=scalar(slope.mul(smoothstep(.92,.992,geometric.y)).mul(amount))
  const head=scalar(p.pool.sub(h))
  const enabled=scalar(p.pool.div(.049).clamp().mul(support))
  const water=scalar(smoothstep(0,p.soft,head).mul(enabled))
  const fringe=scalar(smoothstep(p.soft.mul(-1.8),0,head).mul(enabled))
  const damp=scalar(p.wet.mul(amount).max(fringe.mul(.87)))
  const recess=scalar(mean.sub(height).div(p.width))
  const cavity=scalar(recess.mul(2.4).add(.12).clamp())
  const belowCrown=scalar(smoothstep(-.05,.045,recess))
  const low=scalar(smoothstep(p.cut.sub(p.soft.mul(1.7)),p.cut,h).oneMinus())
  const shelter=scalar(normal.dot(p.sunDir).clamp().oneMinus().pow(2).max(up))
  const base=scalar(smoothstep(.035,.92,position.y.sub(variation.g.mul(.29))).oneMinus())
  const age=scalar(stage.greaterThan(2.5).and(stage.lessThan(3.5)).select(.15,0))
  const growth=scalar(variation.r.mul(.44).add(grain.b.mul(.18)).add(cavity.mul(.24))
    .add(p.moss.mul(.66)).add(base.mul(.16)).add(age).sub(carved.mul(.25)))
  const moss=scalar(smoothstep(.61,.9,growth).mul(low).mul(belowCrown).mul(shelter).mul(p.moss.mul(3).clamp()).mul(amount))
  const hollow=scalar(h.oneMinus().mul(.72).add(cavity.mul(.38)).clamp())
  const dirt=scalar(base.add(.12).mul(hollow).mul(up.mul(.38).add(.62)).mul(p.dirt).mul(amount).clamp())
  const mud=scalar(smoothstep(.14,.63,p.mud.add(variation.r.sub(.5)).sub(h.mul(.49)))
    .mul(up.mul(.82).add(.18)).mul(hollow).mul(p.mud.mul(3).clamp()).mul(base).mul(amount))
  const chipped=scalar(edge.add(grain.g.sub(.5).mul(.058)).add(h.sub(.63).mul(.032)))
  const exposed=scalar(smoothstep(.004,.084,chipped).oneMinus().max(curvature.mul(grain.r.add(.2))))
  const wear=scalar(exposed.add(up.mul(.17)).mul(smoothstep(.3,.78,h)).mul(cavity.mul(.8).oneMinus()).mul(p.wear).mul(amount).clamp())
  // On structural meshes the surface has real edges but no floor film.
  // Reuse the relief, exposure and base masks of the common layer stack.
  if(structural)return {
    wear:scalar(wear.mul(curvature.clamp())),
    moss:scalar(moss.mul(base.max(smoothstep(.24,.83,geometric.y)))),
    dirt:scalar(dirt.mul(base)),water:float(0),damp:float(0),mud:float(0),h,cavity
  }
  return {water,damp,moss,dirt,mud,wear,h,cavity}
}
