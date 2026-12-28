import {gridSamples} from './bed-profile.js'
import {hash,noise} from './noise.js'
import {nearby} from './nearby.js'

// Follow the neighbouring slopes back to steep exposed rock. The
// regular supply grid is shared across a fall. Jitter the choice of
// its four corners so a change of source does not make a square seam.
export function cliffSources(ground){
  const {column,recipe:{range}}=ground
  const {spacing,rest}=range.talus
  const edge=-ground.manifest.origin[0]
  const high=gridSamples((i,j)=>{
    const x=i*spacing,z=j*spacing
    return Math.max(Math.abs(x),Math.abs(z))<=edge?ground.sample(x,z,.5)[0]:-Infinity
  })
  const source=nearby(spacing,(i,j)=>{
    const base=high(i,j)
    if(!Number.isFinite(base))return null
    let best=0,from=null
    for(let b=-1;b<=1;b++)for(let a=-1;a<=1;a++){
      if(!a&&!b)continue
      const length=Math.hypot(a,b),step=spacing*length
      let previous=base
      for(let r=1;r*length<=6;r++){
        const u=i+r*a,v=j+r*b,y=high(u,v)
        if(y<previous-.18*step)break
        if(y-previous>1.35*rest*step){
          const surplus=(y-base-r*step*rest)*(1-.09*r*length)
          if(surplus>best){
            const bed=column.bedAt(y+column.plane(u*spacing,v*spacing))
            from={bed,turn:Math.atan2(a,b)/(2*Math.PI)}
            best=surplus
          }
        }
        previous=y
      }
    }
    return from
  },512).page
  return (x,z,du,dv)=>source(Math.floor(x/spacing+du),Math.floor(z/spacing+dv))
}

// In a fresh pile the original bedding can still be visible. Some
// plates keep their long axis across the chute. Smaller pieces fitted
// to the remaining gaps must retain the heading used to find room.
export function talusPlates(ground,recipe,first,count){
  const {seed}=ground.recipe
  const {plates,tint,burial}=recipe
  const source=cliffSources(ground)
  return (data,k,site,fitted)=>{
    if(!site.talus||site.till||site.iceDepth||site.depth)return
    const x=data[k],z=data[k+2],width=data[k+3]
    const i=Math.floor(8*x),j=Math.floor(8*z)
    const draw=n=>hash(i,j,seed+2736+n)/4294967296
    const chance=draw(0)
    if(chance>=plates*site.talus)return
    const origin=source(x,z,draw(1),draw(2))
    if(!origin)return
    const {bed:{rock,shade},turn}=origin
    const seam=noise((x-.29*z)/4.19,(z+.29*x)/7.84,seed+531)
    const split=rock==='shale'?1:rock==='slab'?.86:.62
    if(chance>=plates*site.talus*(split+.74*seam))return
    const face=rock==='shale'?.197:rock==='slab'?.297:.382
    const depth=width*face*(.63+.85*draw(3))
    const tilt=draw(4)**4,turnover=draw(5)-.5
    const normal=site.normal
    const bright=(.89+.49*draw(6)+.48*seam)*(.43+.57*shade)
    const warm=.38*(draw(7)-.5)+.55*seam
    const colour=tint[rock]
    data[k+1]=site.height+depth*Math.min(.274,.68-burial+.26*(draw(8)-.5))
    data[k+4]=depth
    if(!fitted&&draw(9)>.24){
      const angle=turn+(draw(10)-.5)*.221+.5*Math.floor(2*draw(11))
      data[k+6]=angle-Math.floor(angle)
    }
    data[k+7]=normal[0]*.78+(.42+tilt)*(draw(12)-.5)
    data[k+9]=normal[2]*.78+(.42+tilt)*turnover
    data[k+10]=colour[0]*bright*(1+.49*warm)
    data[k+11]=colour[1]*bright*(1+.13*warm)
    data[k+12]=colour[2]*bright*(1-.48*warm)
    data[k+13]=first+Math.floor(count*draw(13))
  }
}
