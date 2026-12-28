import {vec2,float,cos,sin,smoothstep,texture} from "../node_modules/three/build/three.tsl.js"

// Tileable air pockets. F2-F1 is small along the membranes shared by
// adjacent bubbles. Store it in the spare alpha channel of weather noise.
export function cells(bytes,n){
  const count=14
  let seed=2957
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  const points=Array.from({length:count*count},()=>[.09+.82*random(),.09+.82*random()])
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=(i+.5)*count/n,z=(j+.5)*count/n
    const u=Math.floor(x),v=Math.floor(z)
    let d1=8,d2=8
    for(let b=v-1;b<=v+1;b++)for(let a=u-1;a<=u+1;a++){
      const [cx,cz]=points[(a+count)%count+count*((b+count)%count)]
      const dx=x-a-cx,dz=z-b-cz
      const d=dx*dx+dz*dz
      if(d<d1){d2=d1;d1=d}
      else if(d<d2)d2=d
    }
    const width=Math.sqrt(d2)-Math.sqrt(d1)
    bytes[4*(i+n*j)+3]=Math.round(255*Math.exp(-width*9.6))
  }
}

// Amplitudes in metres, wavelengths in metres and directions relative
// to the channel. Long waves move and tilt the actual surface. Short
// ripples affect the specular lobe but do not displace the water grid.
export const bands=[
  [.022,2.43,.18,.43],[.014,1.68,-.38,4.37],[.008,1.12,.6,2.11],
  [.005,.74,-.62,5.48],[.003,.46,.43,1.51],[.0019,.27,-.25,3.09],
  [.0011,.17,1.15,.77],[.00068,.097,-.93,4.61]
]

export function waves(xz,clock,channel,detail=false){
  let h=float(0),slope=vec2(0),crest=float(0)
  const footprint=detail?xz.fwidth().length():null
  const moved=xz.add(vec2(.032,.67).mul(clock))
  for(const [a,length,angle,offset] of bands){
    if(!detail && length<.9)continue
    const k=2*Math.PI/length
    const axis=vec2(Math.sin(angle),-Math.cos(angle))
    const phase=moved.dot(axis).mul(k).sub(clock.mul(Math.sqrt(9.81*k))).add(offset)
    const elevation=sin(phase)
    const sharp=elevation.mul(.24).add(1)
    const rise=elevation.mul(sharp).sub(.12)
    h=h.add(rise.mul(a))
    const weight=detail?smoothstep(length*.19,length*.57,footprint).oneMinus():float(1)
    slope=slope.add(axis.mul(cos(phase)).mul(elevation.mul(.48).add(1)).mul(a*k).mul(weight))
  }
  for(const w of channel.wheels){
    const centre=Math.sqrt(Math.max(0,w.radius*w.radius-(w.y-channel.level)**2))
    const exit=vec2(Math.sin(w.angle),Math.cos(w.angle))
    const delta=xz.sub(vec2(w.x,w.z)).add(exit.mul(centre))
    const shift=delta.dot(exit)
    const across=delta.dot(vec2(Math.cos(w.angle),-Math.sin(w.angle)))
    const side=across.abs().sub(w.width*.38).max(0)
    const r=vec2(side,shift).length()
    const packet=smoothstep(.08,3.4,r).oneMinus().pow(2)
    const phase=r.mul(8.6).sub(clock.mul(9.2)).add(sin(across.mul(4.9)).mul(.45))
    const impact=sin(phase)
    h=h.add(packet.mul(impact).mul(.042))
    const radial=delta.div(delta.length().max(.12))
    slope=slope.add(radial.mul(packet.mul(cos(phase)).mul(.21)))
    crest=crest.max(impact.mul(.32).add(.68).mul(packet))
  }
  return {height:h,slope,crest}
}

// Pull foam into filaments, then open small holes in the thicker patches.
// Turbulence follows the actual paddle exit, shoals and the channel edge.
export function whitewater({noise,p,clock,edge,depth,froth,wave,fast,curl}){
  const drift=p.xz.add(vec2(.043,.73).mul(clock))
  const streaks=texture(noise,drift.mul(vec2(.34,.116)).add(curl.rg.mul(.09)))
  const sweep=drift.add(streaks.rg.mul(.31)).add(fast.rg.mul(.17))
  const ribbon=texture(noise,sweep.mul(vec2(.76,.284)))
  const suds=texture(noise,drift.mul(vec2(2.54,1.93)).add(fast.gb.mul(.147)).add(ribbon.gb.mul(.062)))
  const bead=texture(noise,drift.mul(5.21).add(ribbon.br.mul(.19)))
  const air=suds.a.mul(.66).add(bead.a.mul(.71)).add(.17).min(1)
  const wash=smoothstep(.05,.76,edge).oneMinus().max(smoothstep(.1,.43,depth).oneMinus())
  const white=wave.crest.mul(.62).add(froth.mul(.53)).add(wash.mul(.31))
  const stress=wave.slope.length()
  const line=ribbon.r.mul(.31).add(streaks.g.mul(.33)).add(suds.b.mul(.22)).add(fast.g.mul(.14))
  const fold=smoothstep(.12,.36,stress).mul(.135)
  const gaps=smoothstep(.29,.62,ribbon.g.mul(.58).add(fast.b.mul(.42)))
  const lather=white.mul(.59).add(line).add(fold).add(gaps.sub(.54).mul(.23))
  const interrupted=smoothstep(.654,.929,lather)
  const liquid=air.mul(.62).add(.32).mul(interrupted)
  const dust=white.mul(.4).mul(smoothstep(.42,.69,line)).mul(air)
  const thick=smoothstep(.96,1.34,lather)
  return liquid.add(dust).add(thick.mul(.13)).clamp()
}
