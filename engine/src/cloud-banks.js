import {vec3,mix,texture3D,smoothstep} from "../node_modules/three/build/three.tsl.js"

// Each additional collision broadens the forward lobe. Approximate the
// neighbouring shorter paths by reducing extinction on the higher orders.
export const cloudOrders=[
  {scale:1,energy:1,forward:.69,back:-.24},
  {scale:.39,energy:.48,forward:.42,back:-.18},
  {scale:.14,energy:.155,forward:.19,back:-.08}
]
export function cloudLighting(phase){
  const lobes=cloudOrders.map(({energy,forward,back})=>
    phase(forward).mul(.73).add(phase(back).mul(.27)).mul(energy).toVar())
  return (depth,amount,altitude,sunTint,night,sun)=>{
    const direct=vec3(0).toVar()
    // Approximate spectral reddening on the long paths through the bank.
    const extinction=mix(vec3(1),vec3(.8,1,1.31),night)
    const tau=depth.mul(-6.3).toVar()
    for(const [i,{scale}] of cloudOrders.entries()){
      direct.addAssign(extinction.mul(tau).mul(scale).exp().mul(lobes[i]))
    }
    const forward=direct.mul(sunTint).mul(mix(.61,.356,night))
    const powder=amount.mul(-4.86).exp().oneMinus().mul(.71).add(.29)
    const sky=mix(vec3(.27,.38,.57),vec3(.016,.044,.108),night)
    const top=altitude.mul(.89).add(.245)
    const diffuse=sky.mul(top).mul(mix(.27,1,sun))
    return forward.mul(powder).add(diffuse)
  }
}

// A second, higher ice layer. Looking up, the streaks are widely spaced.
// Foreshortening packs them at the horizon. Its motion is independent of
// the lower deck. Only visible through holes in the integrated density.
export function iceVeil(field,dir,mu,night,sun,wind,sky){
  const edge=smoothstep(.07,.235,dir.y)
  const uv=dir.xz.div(dir.y.max(.096)).add(wind.zx.mul(1.54))
  const p=vec3(uv.x.mul(.159).add(uv.y.mul(.068)),.137,uv.y.mul(.079)).toVar()
  const sample=q=>texture3D(field,q).level(0)
  const reach=sample(p).rg.toVar()
  const skid=vec3(reach.x.mul(.11),.05,reach.y.mul(.035))
  const pull=sample(p.mul(vec3(3.7,1,1.59)).add(skid)).rg.toVar()
  const fibres=sample(p.mul(vec3(11.2,1,2.1)).add(skid.mul(4)).add(pull.x.mul(.064))).rg.toVar()
  const thread=reach.x.mul(.57).add(pull.x.mul(.26)).add(fibres.x.mul(.14)).add(fibres.y.mul(.12))
  const extinction=smoothstep(.46,.81,thread).mul(.62).mul(edge)
  const light=mix(vec3(.42,.53,.69),vec3(.084,.127,.245),night)
    .add(mix(vec3(.68,.63,.51),vec3(1.52,.63,.35),night).mul(mu.max(0).pow(7)))
  return mix(sky,light.mul(mix(.066,1,sun)),extinction)
}
