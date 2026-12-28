import {hash,noise} from './noise.js'
import {gravelSettings,riverGravel} from './river-gravel.js'
import {contactSettings,gravelPrint} from './gravel-print.js'
import {depositFootprints} from './deposits.js'
import {fragments} from './stone-fragments.js'

export const soilSize=2
const unit=x=>Math.min(1,Math.max(0,x))
const valid=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
const grid=64,step=1/grid,count=grid*soilSize,stride=count+3
const cells=soilSize*2

export function soilSettings({reach=3,rate=580,depth=.012,diameter=[.004,.026],gravel,sedimentContact=0}={}){
  if(!valid(sedimentContact,0,1)||!valid(reach,.5,9)||!valid(rate,0,1400)||!valid(depth,0,.035)||
     !Array.isArray(diameter)||diameter.length!==2||!valid(diameter[0],.003,.025)||
     !valid(diameter[1],diameter[0],.047))
    throw RangeError('Invalid loose soil settings')
  return {reach,rate,depth,diameter:[...diameter],sedimentContact,
    ...gravel!==undefined&&{gravel:gravelSettings(gravel)}}
}

// Share one layout between independent surfaces. A dry landscape can
// use the default spacing without requesting any river gravel.
export function soilShading({rate,depth,gravel,sedimentContact}){
  const strength=gravel?.density&&gravel.contact?.strength||0
  const sediment=rate||depth?sedimentContact:0
  if(!strength&&!sediment)return null
  return {...(gravel?.contact??contactSettings({strength:0})),strength,sediment}
}

// Sample the parent ground once per half metre. Keep the same diagonal
// for the fine grid, the climate weights and the chips resting on it.
function surface(values,w,x,z){
  const i=Math.floor(x),j=Math.floor(z),k=i+j*w
  const a=x-i,b=z-j,l=values[k+1],r=values[k+w]
  const h=a+b<=1?values[k]:values[k+w+1]
  return a+b<=1?h+(l-h)*a+(r-h)*b:h+(r-h)*(1-a)+(l-h)*(1-b)
}

export function looseSoil(ground,settings){
  let larger
  const options=soilSettings(settings.fines),contact=soilShading(options)
  const {rate,depth,diameter:[lo,hi],gravel}=options
  const beach=gravel?.density?riverGravel(ground,settings,gravel,soilSize):null
  const {seed,insets}=ground.recipe,edge=-ground.manifest.origin[0]
  const keep=x=>Math.min(edge,Math.max(-edge,x))

  function page(i,j){
    if(!Number.isSafeInteger(i)||!Number.isSafeInteger(j))throw RangeError('Invalid soil page')
    if(!rate&&!depth&&!beach)return []
    const x0=i*soilSize,z0=j*soilSize
    if(x0< -edge||x0+soilSize>edge||z0< -edge||z0+soilSize>edge)return []
    const sites=[],width=cells+3,cover=new Float64Array(width*width)
    const turf=new Float64Array(cover.length),elevation=new Float64Array(cover.length)
    const shore=beach&&new Float64Array(cover.length),bank=beach&&new Float64Array(cover.length)
    let live=false,soil=false,river=false,sediment=false
    for(let z=-1;z<=cells+1;z++)for(let x=-1;x<=cells+1;x++){
      const g=ground.groundAt(keep(x0+x*.5),keep(z0+z*.5)),k=sites.length
      sites.push(g)
      elevation[k]=g.height
      const land=unit((g.bank-6)*.13)*unit((1.07-g.slope)*2.43)
      const clear=unit(1-20*((g.snowDepth??0)+(g.iceDepth??0)))
      const amount=land*clear*unit(g.biome.high+.87*g.biome.rock)
      if(beach){
        bank[k]=g.bank
        shore[k]=clear*unit((1.04-g.slope)*2.45)*unit((.52-(g.depth??0))/.38)*(g.biome.shore??0)
        if(shore[k]>0)river=true
      }
      if(contact?.sediment&&amount>0&&(g.till>0||g.talus>0))sediment=true
      cover[k]=amount
      turf[k]=amount*g.biome.high*(1-(g.till??0))
      if(amount>0)live=true
      if(turf[k]>0&&depth>0)soil=true
    }
    const land=live&&(soil||rate)
    if(!land&&!river)return []
    const exclusions=insets.filter(({centre:[x,z],radius})=>
      x>=x0-radius-.1&&x<=x0+soilSize+radius+.1&&z>=z0-radius-.1&&z<=z0+soilSize+radius+.1)
    const free=(x,z,r)=>!exclusions.some(({centre,radius})=>(x-centre[0])**2+(z-centre[1])**2<(radius+r)**2)
    // Reuse the quantized heights already fetched with each habitat.
    // No further terrain queries, even for the skirts of the plates.
    const height=(x,z)=>surface(elevation,width,1+2*(x-x0),1+2*(z-z0))
    const print=land&&sediment?gravelPrint(x0,z0,soilSize,contact):null
    const sand=river?beach(x0,z0,edge,height,free,(x,z)=>{
      const u=1+2*(x-x0),v=1+2*(z-z0)
      return {cover:surface(shore,width,u,v),bank:surface(bank,width,u,v),
        rock:sites[Math.round(u)+Math.round(v)*width].rock}
    },print):[]
    if(!land)return sand
    const output=fragments(height,{fine:true,print})
    const levels=soil?new Float64Array(stride*stride):null
    const buried=-.0025
    const gx=x0*grid,gz=z0*grid
    function drift(x,z){
      return noise(2.73*x-1.61*z,1.94*z+.86*x,seed+570)+.81*noise(8.12*x,8.12*z,seed+571)
    }
    function build({position,normal,color,uv,index,burial}){
      // The one-post halo gives both owners of a shared edge the
      // same normal. Only emit cells with a corner above ground.
      for(let v=-1;v<=count+1;v++)for(let u=-1;u<=count+1;u++){
        const x=x0+u*step,z=z0+v*step,k=u+1+(v+1)*stride
        const amount=surface(turf,width,1+u*step*2,1+v*step*2)
        const broad=drift(x,z)
        const crest=-.27+1.19*broad+1.12*noise(18.5*x,18.5*z,seed+572)
        const rough=.41+.7*hash(gx+u,gz+v,seed+573)/4294967296
        const h=depth*amount*rough*unit(crest)
        levels[k]=h>=.0012&&free(x,z,.023)?h:buried
      }
      const mapped=new Uint32Array(levels.length)
      function vertex(k,u,v){
        if(mapped[k])return mapped[k]-1
        const n=burial.length
        mapped[k]=n+1
        const x=x0+u*step,z=z0+v*step,h=levels[k]
        const nx=height(x-step,z)-height(x+step,z)+levels[k-1]-levels[k+1]
        const nz=height(x,z-step)-height(x,z+step)+levels[k-stride]-levels[k+stride]
        const inv=1/Math.hypot(nx,2*step,nz)
        const value=(.51+.7*hash(gx+u,gz+v,seed+574)/4294967296)*(.87+.22*unit(h/depth))
        const green=unit(.52+1.78*noise(x*5.79,z*5.79,seed+575))
        position.push(x,height(x,z)+h,z)
        normal.push(nx*inv,2*step*inv,nz*inv)
        color.push(value*(.92-.33*green),value*.85,value*.79)
        uv.push(1,h>0 ? .31+.65*green : 1)
        burial.push(depth*1.15+.003)
        return n
      }
      const start=burial.length
      for(let v=0;v<count;v++)for(let u=0;u<count;u++){
        const k=u+1+(v+1)*stride
        if(Math.max(levels[k],levels[k+1],levels[k+stride],levels[k+stride+1])<=0)continue
        const a=vertex(k,u,v),b=vertex(k+1,u+1,v),c=vertex(k+stride,u,v+1),d=vertex(k+stride+1,u+1,v+1)
        index.push(a,c,b,b,c,d)
      }
      return burial.length-start
    }
    function lift(x,z){
      return Math.max(0,surface(levels,stride,1+(x-x0)*grid,1+(z-z0)*grid))
    }
    const bed=soil?{build,lift}:null
    if(bed)output.soil(bed,edge)
    // Broken rock survives in little runs between the raised clods.
    // Give one page ownership by centre even when a plate overhangs it.
    const trials=Math.ceil(rate*soilSize*soilSize),salt=hash(i,j,seed+576)
    for(let q=0;q<trials;q++){
      const draw=k=>hash(q,k,salt)/4294967296
      const a=draw(1)*soilSize,b=draw(2)*soilSize
      const x=x0+a,z=z0+b
      const site=sites[Math.round(a*2)+1+(Math.round(b*2)+1)*width]
      const coverAt=surface(cover,width,1+2*a,1+2*b)
      const pool=unit(.48+.34*site.biome.rock-1.32*drift(x,z)+.94*noise(x*12,z*12,seed+577))
      if(draw(0)>=coverAt*pool*Math.min(1,rate*soilSize*soilSize-q))continue
      const r=.5*(lo+(hi-lo)*draw(3)**1.47)
      if(Math.abs(x)+r>edge||Math.abs(z)+r>edge||!free(x,z,r))continue
      const stone=unit(.55+.67*site.biome.rock+.48*pool+.79*noise(x*5,z*5,seed+578))
      output.add(x,z,r,pool,settings.tint[site.rock],draw,bed,stone)
    }
    const patches=output.finish().concat(sand)
    if(print&&patches.length){
      larger??=depositFootprints(ground,settings)
      for(const row of larger(x0,z0,soilSize,print.margin))print.block(row,height)
      // A patch containing both river and dry stone already carries
      // this array. Transfer it once, together with the visible mesh.
      if(!sand[0]?.print)patches[0].print=print.data
    }
    return patches
  }
  return {page,size:soilSize}
}
