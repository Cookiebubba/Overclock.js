// A stack of beds. The thickness is measured vertically in metres.
// Harder beds occupy less horizontal distance along the same ramp,
// leaving a scarp. Soft beds form the gentler shelves between them.
// Material names describe structure, not a particular texture library.
const defaults=[
  ['block',94,1.42,.94],['shale',31,.62,.83],['block',19,1.48,.87],
  ['slab',112,1.87,.91],['shale',87,.59,1.16],['slab',18,1.27,1.03],
  ['shale',13,.63,.66],['block',61,1.31,1.13],['slab',156,2.22,1.02],
  ['block',25,1.18,.84],['shale',9,.52,.51],['shale',90,.72,1.14],
  ['block',82,1.24,1],['shale',52,.78,.98],['slab',44,1.76,.73],
  ['block',24,1.4,1.04],['shale',108,.68,1.13],['slab',24,1.9,.81],
  ['shale',16,.58,.91],['block',147,1.71,.95],['shale',66,.67,.89]
].map(([rock,thickness,resistance,shade])=>({rock,thickness,resistance,shade}))

export function beds(input=defaults){
  if(!Array.isArray(input)||!input.length||input.length>256)throw RangeError('Invalid sedimentary sequence')
  const list=input.map(bed=>{
    const {rock,thickness,resistance=1,shade=1}=bed??{}
    if(!['slab','block','shale'].includes(rock)||![thickness,resistance,shade].every(Number.isFinite)||
      thickness<1||thickness>2000||resistance<.25||resistance>4||shade<.1||shade>1.95)
      throw RangeError('Invalid rock bed')
    return {rock,thickness,resistance,shade}
  })
  if(list.reduce((n,b)=>n+b.thickness,0)>8192)throw RangeError('Rock sequence exceeds eight kilometres')
  return list
}

const wrap=v=>v-Math.floor(v)
const pulse=x=>{
  const t=Math.abs(2*wrap(x)-1)
  return t*t*(3-2*t)-.5
}

// The geometric warp (raw to exposed height) and the final rock sample
// have different breakpoints. The latter must use the *exposed* height,
// including the displacement between two contacts in the former.
export function rockColumn({range,seed,datum}){
  const sequence=range.beds
  const entries=[]
  let span=0,run=0
  for(const b of sequence){
    entries.push({...b,base:span,start:run})
    span+=b.thickness
    run+=b.thickness/b.resistance
  }
  for(const b of entries){
    b.start*=span/run
    b.slope=b.resistance*run/span
  }
  const shifts=(Math.imul(seed,2654435761)>>>0)/4294967296
  const offset=span*shifts-datum
  const gradient=[range.dip,range.dip*.36]
  const folds=[
    {axis:[1/5701,.41/5701],phase:shifts,scale:134},
    {axis:[.36/1737,-1/1737],phase:shifts*3,scale:28}
  ]
  function plane(x,z){
    let p=offset+x*gradient[0]+z*gradient[1]
    for(const {axis,phase,scale} of folds)p+=pulse(x*axis[0]+z*axis[1]+phase)*scale
    return p
  }
  function find(key,h){
    let l=0,r=entries.length
    while(r>l+1){
      const i=(l+r)>>1
      if(entries[i][key]>h)r=i
      else l=i
    }
    return entries[l]
  }
  function erosion(height){
    const y=wrap(height/span)*span
    const b=find('start',y)
    return b.base+(y-b.start)*b.slope-y
  }
  function bedAt(height){
    return find('base',wrap(height/span)*span)
  }
  return {plane,erosion,bedAt,entries,span,gradient,offset,folds}
}

// One repeat of the column for a filtered material lookup. RGB are the
// structural weights and alpha is half the brightness. A mipmap across
// many beds therefore reflects the actual fraction of each stone.
export function bedStrip(column,count=4096){
  const pixels=new Uint8Array(count*4)
  for(let i=0;i<count;i++){
    const b=column.bedAt((i+.5)/count*column.span)
    pixels[4*i+(b.rock==='slab'?0:b.rock==='block'?1:2)]=255
    pixels[4*i+3]=Math.round(127.5*b.shade)
  }
  return pixels
}
