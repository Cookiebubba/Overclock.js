import {stoneStride} from './deposits.js'
import {nearby} from './nearby.js'
import {blockProfile,stoneJoints,jointSkin} from './stone-joints.js'

// Express the same tilted joint planes used for loose chips in metres.
// Sweep from ground level to the given stem height. Each plane takes
// the nearer end of that interval, conservative at a sharp overhang.
function footprint(shape,data,i,margin,stemHeight,height,edge){
  const x=data[i],y=data[i+1],z=data[i+2],r=data[i+3]+margin
  let planes
  function field(u,v){
    if(Math.abs(u)>edge||Math.abs(v)>edge)return Infinity
    // Only create planes for stones reached by a mask or a root.
    if(!planes){
      planes=blockProfile(shape,data,i)
      for(let k=0;k<planes.length;k+=4){
        const inv=1/planes[k+3]
        for(let j=k;j<k+3;j++)planes[j]*=inv
        planes[k+3]=jointSkin*inv+margin-Math.min(0,planes[k+1])*stemHeight
      }
    }
    const a=u-x,b=height(u,v)-y,c=v-z
    let d=Math.max(Math.abs(a),Math.abs(c))-r
    for(let k=0;k<planes.length;k+=4)
      d=Math.max(d,a*planes[k]+b*planes[k+1]+c*planes[k+2]-planes[k+3])
    return d
  }
  return {x,z,r,field}
}

// Rounded stones and old settings keep their long-axis capsule.
function project({margin=.04,edge=.15,minWidth=0,stemHeight,padLimit}={},source,smaller){
  if(padLimit!==undefined&&(!Number.isFinite(padLimit)||padLimit<0||padLimit>2))
    throw RangeError('Invalid planting clearance limit')
  if(![margin,edge,minWidth].every(v=>Number.isFinite(v)&&v>=0&&v<=2))
    throw RangeError('Invalid boulder clearance')
  // Smaller cobbles receive the same narrow clearance as pebbles.
  const fine=smaller&&minWidth?project(smaller,source):null
  const fit=stemHeight!==undefined,shapes=[]
  if(fit&&(!Number.isFinite(stemHeight)||stemHeight<0||stemHeight>2||
      !source?.recipe||typeof source.heightWindow!=='function'||!Number.isFinite(source.edge)))
    throw RangeError('Invalid fitted stone clearance')
  function rows(data,baked,readHeight){
    let stamp=0
    const list=[]
    let sample
    function height(x,z){
      if(!sample){
        const {size,pitch}=source,pad=2*pitch
        sample=source.heightWindow(Math.floor(data[0]/size)*size-pad,Math.floor(data[2]/size)*size-pad,size+2*pad)
      }
      return sample(x,z)
    }
    for(let i=0;i<data.length;i+=stoneStride){
      const width=data[i+3]
      const detail=width<minWidth
      if(detail&&(!fine||width<fine.minWidth))continue
      if(fit&&!detail){
        const index=data[i+13]-source.recipe.forms
        if(index>=0){
          if(baked){
            const field={...baked.stamps[stamp++],values:baked.values,scale:baked.scale}
            list.push({x:data[i],z:data[i+2],r:width+margin,field})
            continue
          }
          const shape=shapes[index]??=stoneJoints(source.recipe,index)
          list.push(footprint(shape,data,i,margin,stemHeight,readHeight??height,source.edge))
          continue
        }
      }
      const length=data[i+5],angle=data[i+6]*2*Math.PI
      const half=.47*Math.max(0,width-length)
      const dx=half*Math.cos(angle),dz=-half*Math.sin(angle)
      const x=data[i]-dx,z=data[i+2]-dz
      list.push({x,z,dx:dx*2,dz:dz*2,r:.47*length+(detail?fine.margin:margin),detail})
    }
    return list
  }
  return {margin,edge,minWidth,rows,fit,fine,padLimit:padLimit??Infinity}
}

// Rasterize only the fitted stones. One byte per mask sample, on
// the same world grid as coverMask. A page can stream before its
// first use or leave and return without changing its footprint.
export function prepareFootprints(settings,source,scale){
  const {rows,edge}=project(settings,source)
  if(!Number.isFinite(scale)||scale<=0)throw RangeError('Invalid stone mask scale')
  return stones=>{
    const stamps=[]
    let bytes=0
    for(const {x,z,r,field} of rows(stones)){
      if(!field)continue
      const extent=(r+edge)*scale
      const left=Math.ceil(x*scale-.5-extent),top=Math.ceil(z*scale-.5-extent)
      const width=Math.floor(x*scale-.5+extent)+1-left
      const height=Math.floor(z*scale-.5+extent)+1-top
      // Dense custom maps can be larger than a stone page. In
      // that case let the mask evaluate just its visible cells.
      if(bytes+width*height>262144)return null
      stamps.push({left,top,width,height,start:bytes,field})
      bytes+=width*height
    }
    if(!bytes)return null
    const values=new Uint8Array(bytes)
    for(const stamp of stamps){
      const {left,top,width,height,start,field}=stamp
      for(let j=0;j<height;j++)for(let i=0;i<width;i++){
        const d=field((left+i+.5)/scale,(top+j+.5)/scale)
        if(d>edge)continue
        const q=d<=0?1:1-d/edge
        values[start+j*width+i]=Math.round(255*q*q*(3-2*q))
      }
      delete stamp.field
    }
    return {stamps,values,scale}
  }
}

// A resident page may not be visible yet. Publish its strokes only
// when instancePages publishes the same set of transforms.
export function boulderBeds(settings,source,smaller){
  const {rows,edge,fine}=project(settings,source,smaller)
  const cache=new WeakMap()
  let active=[],revision=0,stamps=0,bytes=0
  function publish(resident){
    active=[]
    stamps=bytes=0
    for(const {data} of resident.values())if(data.length){
      if(data.baked){stamps+=data.baked.stamps.length;bytes+=data.baked.values.byteLength}
      if(!cache.has(data))cache.set(data,rows(data.stones??data,data.baked))
      active.push(cache.get(data))
    }
    revision++
  }
  function stamp(page,stroke){
    for(const {x,z,dx,dz,r,field,detail} of page){
      if(field)stroke.field(x,z,r,edge,field)
      else if(detail)stroke.detail(x,z,x+dx,z+dz,r,r,fine.edge)
      else stroke(x,z,x+dx,z+dz,r,r,edge)
    }
  }
  function paint(stroke){
    for(const page of active)if(stroke.page)stroke.page(page,stamp)
    else stamp(page,stroke)
  }
  return {publish,paint,stats:()=>({stamps,bytes}),get revision(){return revision}}
}

// Each grade has its own streaming radius and can publish or evict a
// page without replacing the other grade's footprints.
export function stoneBeds(settings,sources={}){
  const blocks=boulderBeds(settings,sources.boulders)
  const chips=settings.cobbles?boulderBeds(settings.cobbles,sources.cobbles,settings.pebbles):null
  const grit=settings.pebbles?boulderBeds(settings.pebbles,sources.pebbles):null
  return {
    boulders:blocks.publish,cobbles:chips?.publish,pebbles:grit?.publish,stats:blocks.stats,
    get revision(){return blocks.revision+(chips?.revision??0)+(grit?.revision??0)},
    paint(stroke){
      if(grit&&!stroke.detail)throw Error('Pebble clearance needs a detail cover mask')
      blocks.paint(stroke)
      chips?.paint(stroke)
      grit?.paint(stroke.detail)
    }
  }
}

export function underBoulders(source,settings,smaller){
  const {margin,rows,fit,fine,padLimit}=project(settings,source,smaller)
  const gravel=source.recipe?.kind==='pebbles'
  if(settings?.sparse!==undefined&&typeof settings.sparse!=='boolean')throw RangeError('Invalid sparse stone lookup')
  const single=!!source.candidate&&(gravel||source.recipe?.kind==='boulders'&&settings?.sparse)
  // A whole page can include 64 boulder sites and their smaller
  // neighbours. Scattered roots touch only part of it. Keep the same
  // area in the cache, but materialize only the cells they reach.
  // Share local height samples across all blocks near a root.
  let readHeight
  if(single&&fit){
    const w=source.size
    const beds=nearby(w,(i,j)=>source.heightWindow(i*w,j*w,w),24)
    readHeight=(x,z)=>beds.page(Math.floor(x/w),Math.floor(z/w))(x,z)
  }
  const blocks=single?nearby(source.pitch,(i,j)=>rows(source.candidate(i,j),null,readHeight),gravel?2048:4096):
    nearby(source.size,(i,j)=>rows(source.page(i,j)),64)
  // An angular block can occupy up to one width from its centre.
  // The largest ice deposit spans 1.48 times the candidate pitch.
  // A capsule reaches at most .47 * 1.01 widths. Include the
  // position rounding of deposits stored as single precision.
  const width=fit?1.48:(gravel&&single ? .71 : 1)
  const reach=source.pitch*width+Math.max(margin,fine?.margin??0)+
    (source.edge??0)*2**-24
  const limit=fine?Math.max(padLimit,fine.padLimit):padLimit
  return (x,z,pad=0)=>blocks.visit(x,z,reach+Math.min(pad,limit),page=>{
    for(const p of page){
      // A short pebble can sit below spreading leaves. Keep the
      // root clear without reserving the full foliage radius.
      const extra=Math.min(pad,p.detail?fine.padLimit:padLimit)
      const a=x-p.x,b=z-p.z,{dx,dz}=p
      if(p.field){
        if(Math.abs(a)<p.r+extra&&Math.abs(b)<p.r+extra&&p.field(x,z)<extra)return true
        continue
      }
      const d=dx*dx+dz*dz
      const t=d?Math.max(0,Math.min(1,(a*dx+b*dz)/d)):0
      if((a-dx*t)**2+(b-dz*t)**2<(p.r+extra)**2)return true
    }
    return false
  })
}
