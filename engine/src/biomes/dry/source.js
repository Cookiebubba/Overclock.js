import {quantum} from '../../landscape/codec.js'
import {terrainStrip,joinTerrain} from '../../landscape/terrain-maps.js'

// Sizes stay on the same power-of-two grid with and without fine
// relief. Allow one 8 m base page even for tiny play areas.
export const terrainSpan=size=>2**Math.ceil(Math.log2(Math.max(8,size)))

export function dryManifest(world,detail=true){
  const {settings,blend}=world
  const span=terrainSpan(world.scenery)
  const dunes=detail&&(blend.from==='dunes'||blend.to==='dunes')
  const tile=64,cell=Math.min(span/tile,Math.max(dunes?1/32:.25,span/(tile*65536)))
  const rootLevel=Math.max(0,Math.log2(span/(tile*cell)))
  const levels={}
  // A 64-node page across a steep gorge can exceed 65535 quanta.
  // Reserve headroom on these levels, keeping one scale across joins.
  const steep=[blend.from,blend.to].includes('canyon')
  const {width=500,warp=.12*width,centre=[0,0]}=settings.biome
  // A narrow border can climb an entire range in one page. A foreign
  // country can also have a different sea level. Estimate that offset
  // at the centre of the transition, leaving room for either relief.
  const offset=world.external.size?2*Math.abs(world.height(...centre)-settings.datum)+512:0
  const rise=blend.from===blend.to?0:600*settings.relief+offset
  for(let i=0;i<=rootLevel;i++){
    const step=cell*2**i
    const across=Math.min(1,(tile+2)*step*(2.2+11*warp/width)/width)
    const q=Math.max(quantum(i,cell),Math.min(.06,step*(steep?.034:.012))*settings.relief,rise*across/65534)
    levels[i]={quantum:q,x0:0,z0:0,nx:0,nz:0,tiles:[]}
  }
  return {base:import.meta.url,cell,tile,rootLevel,levels,origin:[-span/2,-span/2],
    control:{format:'habitat',texels:tile,gutter:0},generate:{type:'dry',settings}}
}

// Feed the built-in landscape generator. Its codec, borders, span
// estimates, streaming, detail choice and texture uploads are shared.
export function drySource(world){
  const {settings,blend}=world
  const p={},sampled=new Float64Array(9)
  const steep=[blend.from,blend.to].includes('canyon')
  function sample(x,z,step=.25){
    world.sample(x,z,p)
    sampled[0]=p.height
    sampled[2]=p.wet
    sampled[3]=Math.min(440,step*(steep?3.6:.82))*settings.relief
    sampled[5]=p.bed
    sampled[6]=p.weight
    sampled[7]=p.rock
    sampled[8]=p.grass
    return sampled
  }
  function weights(s,page,at){
    // Filtered habitat holds wetness or biome weight, exposed stone,
    // dry grass and the dry bed. No second visit to the field.
    page[at]=Math.round(255*(blend.from===blend.to?s[2]:s[6]))
    page[at+1]=Math.round(255*s[7])
    page[at+2]=Math.round(255*s[8])
    page[at+3]=Math.round(255*s[5])
  }
  return {recipe:{...settings,climate:{},range:{}},sample,weights,height:world.height,
    range:world.external.size?[-1e6,1e6]:[settings.datum-2400,settings.datum+3000]}
}

// The same regional grid feeds long shadows, bounced light and lake
// reflections. Classify its samples in place to retain arbitrary
// neighbour reflectances in addition to the dry palette.
export function lightGrid(world,cells=512){
  const options={cells,edge:terrainSpan(world.scenery)/2}
  const colours=[[.29,.172,.094],[.47,.309,.163],[.265,.124,.068],
    [.27,.174,.056],[.245,.087,.04],[.32,.222,.135],[.028,.076,.067]]
  const extra=new Map()
  for(const [id,colour] of world.external)extra.set(id,colours.push(colour)-1)
  const slots=new Uint8Array((cells+1)**2),p={},row=[0]
  let k=0
  const {recipe}=drySource(world)
  const strip=terrainStrip({recipe,sample(x,z){
    world.sample(x,z,p)
    row[0]=p.height
    const other=extra.size?extra.get(p.weight<.5?world.blend.from:world.blend.to):undefined
    slots[k++]=p.depth>0?6:other??(p.rock>.49?2:p.sand>.5?1:
      p.grass>.54?3:p.grass>.02?4:p.bed>.47?5:0)
    return row
  }},options)
  return {...joinTerrain(options,[strip]).terrain,slots,colours,albedo:colours[0]}
}
