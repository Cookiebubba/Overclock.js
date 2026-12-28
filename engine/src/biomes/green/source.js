import {greenSource,greenBiomes} from './country.js'
import {surfaceAt} from '../../terrain/collision.js'
import {terrainStrip,joinTerrain} from '../../landscape/terrain-maps.js'
import {generator} from '../../landscape/generate.js'
import {tileRequest} from '../../landscape/tile-worker.js'

export {greenSource}

const tile=64
const reflectance={wetland:[.056,.087,.022],jungle:[.079,.099,.023],
  autumn:[.18,.072,.019],tundra:[.149,.114,.051]}

export function greenGround(country){
  const {size,relief}=country.settings
  // The shared pyramid uses 16 bits per axis. Widen the grid instead
  // of aliasing keys for play areas larger than half a million metres.
  const span=2**Math.ceil(Math.log2(size)+1)
  const cell=Math.max(.25,span/(tile*65536))
  const rootLevel=Math.max(1,Math.log2(span/(tile*cell)))
  const edge=tile*cell*2**(rootLevel-1)
  const recipe={...country.settings,type:'green',range:{},climate:{}}
  const source=greenSource(recipe,country)
  const levels={}
  const local=[country.from,country.to].every(id=>greenBiomes.includes(id))
  // Contact and all levels must share one quantum. A neighbouring field
  // can sit far above or below this country's datum even with zero relief.
  let spanY=0
  if(!local){
    const {centre:[x,z]=[0,0],direction:[a,b]=[1,0],width=500,warp=width*.12}=country.settings.biome
    const d=(width+2*warp)/Math.hypot(a,b)
    const left=country.height(x-a*d,z-b*d),right=country.height(x+a*d,z+b*d)
    spanY=Math.abs(left-right)+512+256*relief
    if(!Number.isFinite(spanY))throw RangeError('Invalid neighbouring biome heights')
  }
  const q=2**Math.ceil(Math.log2(Math.max(local?1:8,relief,spanY*256/65534)))/256
  for(let i=0;i<=rootLevel;i++)levels[i]={quantum:q,nx:0,nz:0,x0:0,z0:0,tiles:[]}
  const manifest={tile,cell,rootLevel,finest:cell,origin:[-edge,-edge],generate:recipe,levels,
    control:{format:'habitat',texels:tile,gutter:0}}

  if(local){
    source.hire=()=>new Worker(new URL('./tile-worker.js',import.meta.url),{type:'module'})
  }else{
    // A neighbouring game's height callback cannot cross a worker boundary.
    // Use the same landscape requests locally, without cached worker replies.
    const field=generator(recipe,source)
    source.cache=false
    source.hire=()=>({
      postMessage(data){tileRequest(data,value=>this.onmessage?.({data:value}),()=>field)},
      terminate(){this.onmessage=null}
    })
  }

  // Quantize just as generate.js does. Litter needs the plane and both
  // slopes of the finest triangle even before its GPU page arrives.
  const node=(x,z)=>Math.round(Math.fround(country.height(x,z))/q)*q
  function contact(x,z){
    const i=Math.floor(x/cell)*cell,j=Math.floor(z/cell)*cell
    const u=(x-i)/cell,v=(z-j)/cell
    const b=node(i+cell,j),c=node(i,j+cell)
    const a=u+v<=1?node(i,j):0,d=u+v>1?node(i+cell,j+cell):0
    return {y:surfaceAt(a,b,c,d,u,v),dx:(u+v<=1?b-a:d-c)/cell,dz:(u+v<=1?c-a:d-b)/cell}
  }
  function lighting(x,z,radius){
    const options={cells:256,edge:Math.max(128,radius)}
    // Give indirect light the colour of the ground at this node. Snow
    // in the lee of a ridge must bounce more light than an open pool.
    const slots=new Uint8Array((options.cells+1)**2)
    let k=0
    const local={recipe,sample(u,v,h){
      const s=source.sample(x+u,z+v,h)
      slots[k++]=s[0]<country.waterline?2:s[6]>.5?3:s[5]>.5?4:s[7]<.5?0:1
      return s
    }}
    const {terrain}=joinTerrain(options,[terrainStrip(local,options)])
    terrain.origin[0]+=x
    terrain.origin[1]+=z
    const colour=id=>Object.hasOwn(reflectance,id)?[...reflectance[id]]:[.21,.16,.084]
    terrain.slots=slots
    terrain.colours=[colour(country.from),colour(country.to),[.009,.008,.006],[.74,.795,.84],[.145,.189,.208]]
    return terrain
  }
  return {source,manifest,contact,lighting}
}
