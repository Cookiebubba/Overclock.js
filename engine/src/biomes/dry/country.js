import {noise} from '../../landscape/noise.js'
import {beds,rockColumn} from '../../landscape/strata.js'
import {ramp,mix} from './forms.js'

// The same contacts shape the shelves and colour their outcrops.
export function sandstone({seed,datum}){
  const stack=[
    ['block',13,1.9,.93],['shale',3,.48,.72],['slab',6,1.25,1.17],
    ['block',19,2.1,.91],['shale',5,.56,.85],['slab',4,1.54,1.23],
    ['shale',2,.8,.92],['block',9,1.85,.8],['slab',12,1.08,1.03],
    ['shale',3,.52,.65],['slab',7,1.72,1.14],['shale',6,.67,1]
  ].map(([rock,thickness,resistance,shade])=>({rock,thickness,resistance,shade}))
  return rockColumn({seed,datum,range:{dip:.027,beds:beds(stack)}})
}

// A wash meanders independently in each drainage basin. It crosses the
// centre of the basin from north to south, narrowing where hard sandstone
// is close to the channel. Away from the gorge, both sides reach the
// regional plateau before the choice of drainage changes.
export function washAxis(seed,z,basin=0){
  const s=seed+basin*179
  return basin*1200+164*noise(z/387,3.2,s+1)+45*noise(z/103,1.4,s+2)
    +10*noise(z/31,2.5,s+3)+1.2*noise(z/7,.8,s+4)
}

export function canyonField(settings){
  const {seed,relief,datum}=settings,column=sandstone(settings)
  return (x,z,out)=>{
    const basin=Math.floor(x/1200+.5),side=x-washAxis(seed,z,basin)
    const d=Math.abs(side),s=seed+basin*179
    const open=ramp(-.27,.37,noise(z/185,8.21,s+8))
    const floor=2.2+open*open*23+1.6*noise(z/22,2.4,s+9)
    const bed=1-ramp(floor-.5,floor+1.8,d)
    const flank=ramp(floor,floor+10,d)
    const ledge=1.9*noise(x/8,z/10,seed+17)+.45*noise(x/2,z/2.7,seed+18)
    const walls=27*noise(x/82,z/81,seed+19)+7*noise(x/26,z/24,seed+20)
    // Water turns along the wall at the outside of each bend. Cut
    // smaller scallops into the lower courses without closing the bed.
    const toe=d-floor
    const scallop=toe>-.5&&toe<31?
      (2.26*noise(z/5.9,x/8.2,s+24)+.88*noise(z/1.93,x/2.9,s+25)
        +.29*noise(z/.78,x/1.22,s+26))*ramp(-.5,1.7,toe)*(1-ramp(9,31,toe)):0
    const cut=toe+scallop+flank*(ledge+walls*ramp(8,70,toe))
    const broad=noise(x/437,z/430,seed+11)
    const plateau=145+67*broad+24*noise(x/120,z/115,seed+12)
    const wall=9*ramp(-.65,2.7+open*6,cut)+27*ramp(2.1,7+open*18,cut)+18*ramp(5,55,cut)+
      40*ramp(42,72,cut)+17*ramp(70,134,cut)
    const rise=mix(wall,plateau,ramp(107,240,cut))
    const shelf=ramp(1,15,rise)
    const y=(rise+7*noise(z/630,6.2,seed+13))*relief
    const plane=column.plane(x,z)
    const rock=y+.93*shelf*column.erosion(y+datum+plane)
    // Flutes follow the bend down the wall. They open out through
    // softer beds and pinch together at a resistant ledge.
    const flute=toe>0&&toe<42?
      noise(z/3.1+rock*.037,rock/6.9+side*.07,s+28)*ramp(0,2,toe)*(1-ramp(12,42,toe)):0
    const bar=.32*noise(x/4,z/10,s+5)+.08*noise(x/.7,z/1.6,s+6)
    out.height=rock+bed*(bar+.033*d)+shelf*(1.34*flute+.31*ledge+.11*noise(x/.9,z/.94,seed+14))
    out.rock=ramp(.4,4,rise)*(.87+.16*noise(x/22,z/17,seed+15))
    out.sand=0
    out.bed=bed
    out.grass=0
  }
}

// Rocky ranges rise out of a pediment. The finer channels only cut
// across the apron below the outcrops, leaving gravel in their beds.
export function desertField({seed,relief}){
  return (x,z,out)=>{
    const ridge=noise(x/680+1.27,z/720+.34,seed+3)
    const fan=noise(x/182,z/164,seed+4)+.36*noise(x/52,z/47,seed+5)
    const reliefMask=ramp(-.04,.58,ridge+.21*fan)
    const cut=Math.abs(noise((x+12*fan)/47,z/101,seed+6))
    const wash=(1-ramp(.013,.12,cut))*(1-reliefMask)
    const crags=1-Math.abs(noise(x/35,z/34,seed+8))*1.6
    const scree=ramp(-.24,.46,noise(x/23,z/20,seed+9)+.56*fan+.6*reliefMask)
    const rock=ramp(.16,.7,reliefMask+.39*fan+.28*scree)
    const grit=noise(x/3.6,z/3.7,seed+10)+.36*noise(x/.91,z/.84,seed+11)
    out.height=relief*(26*ridge+8*fan+reliefMask*(144+25*fan+22*crags)
      +rock*(3*crags+1.2*grit)+(.17+.48*scree)*grit-1.35*wash)
    out.rock=rock
    out.sand=.22*(1-rock)*(1-wash)
    out.bed=wash
    out.grass=0
  }
}

export function savannaField({seed,relief}){
  return (x,z,out)=>{
    const plain=noise(x/664+1.4,z/630,seed+1)
    const hill=ramp(.1,.58,plain+.22*noise(x/206,z/245,seed+2))
    const grove=noise(x/63,z/65,seed+3)
    const channel=Math.abs(noise(x/134+.12*grove,z/260,seed+4))
    const bank=1-ramp(.005,.074,channel)
    const tuft=noise(x/7,z/6.3,seed+5)+noise(x/2.1,z/2.6,seed+6)*.43
    out.height=relief*(plain*43+hill*72+grove*3.8-2.2*bank+.29*tuft+.036*noise(x/.6,z/.48,seed+7))
    out.rock=.45*hill
    out.sand=0
    out.bed=bank
    out.grass=(.17+.83*ramp(-.41,.13,tuft+.28*grove))*(1-.83*bank)*(1-.53*hill)
  }
}
