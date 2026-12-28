import {StorageBufferAttribute,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,float,uint,mix,smoothstep,storage,uniform} from "../../node_modules/three/build/three.tsl.js"
import {contactBorder} from './gravel-print.js'

const wrap=(x,n)=>x-n*Math.floor(x/n)

// The five pages across leave at least two full pages between the
// viewer and any wrapped copy. Slot indices never depend on arrival
// order. Combine adjoining borders by maximum so a grain can cross
// either edge or a corner without leaving a print after its page goes.
export function gravelContact(size,rule,near,far,backend){
  const {strength,samples,sediment=0}=rule,pad=contactBorder(rule)
  const tile=size*samples,stride=tile+2*pad,width=5*tile,span=5*size
  const data=new Uint8Array(width*width)
  const attribute=new StorageBufferAttribute(new Uint32Array(data.buffer),1)
  const words=storage(attribute,'uint',attribute.count).toReadOnly()
  const pages=new Map(),slots=new Array(25),eye=new Vector3()
  const end=Math.min(1.9*size,near+.64*(far-near))
  const start=Math.min(.87*near,.74*end)
  let changed=false,lastX,lastZ,updates=0,live=0
  function publish(key,patches){
    const print=patches?.find(p=>p.print)?.print
    if(print){
      if(print.length!==stride*stride)throw RangeError('Invalid contact tile')
      pages.set(key,print)
      changed=true
    }else if(pages.delete(key))changed=true
  }
  // The atlas is row-major, four marks to a word. Send a run of
  // complete rows rather than a separate write for each short line.
  // Several updates can arrive before a material uses this buffer.
  // Keep their union until Three consumes the ranges.
  function mark(first,last){
    let start=Math.floor(first*width/4),end=Math.ceil(last*width/4)
    const ranges=attribute.updateRanges
    for(let i=ranges.length-1;i>=0;i--){
      const r=ranges[i],limit=r.start+r.count
      if(start>limit||end<r.start)continue
      start=Math.min(start,r.start)
      end=Math.max(end,limit)
      ranges.splice(i,1)
    }
    attribute.addUpdateRange(start,end-start)
  }
  function paint(x,z,sources,first,last){
    const left=x*tile,top=z*tile,own=sources[4]
    for(let j=first;j<last;j++){
      const dst=(top+j)*width+left,src=(j+pad)*stride+pad
      if(own)data.set(own.subarray(src,src+tile),dst)
      else data.fill(0,dst,dst+tile)
    }
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const src=sources[dx+3*dz+4]
      if(!src||!dx&&!dz)continue
      const a=dx>0?tile-pad:0,b=dx<0?pad:tile
      const c=dz>0?Math.max(first,tile-pad):first,d=dz<0?Math.min(last,pad):last
      for(let j=c;j<d;j++){
        const offset=pad-dx*tile+(pad+j-dz*tile)*stride,target=left+(top+j)*width
        for(let i=a;i<b;i++)data[target+i]=Math.max(data[target+i],src[offset+i])
      }
    }
  }
  function update(position){
    eye.copy(position)
    const {x,z}=position
    const u=Math.floor(x/size),v=Math.floor(z/size)
    if(!changed&&u===lastX&&v===lastZ)return
    lastX=u;lastZ=v;changed=false
    let dirty=false
    live=0
    for(let j=v-2;j<=v+2;j++)for(let i=u-2;i<=u+2;i++){
      const a=wrap(i,5),b=wrap(j,5),k=a+b*5
      const prev=slots[k],sources=[]
      for(let t=-1;t<=1;t++)for(let s=-1;s<=1;s++)sources.push(pages.get((i+s)+','+(j+t)))
      if(sources[4])live++
      // A page in the row above or below can reach only the border.
      let first=tile,last=0
      for(let n=0;n<9;n++)if(sources[n]!==prev?.[n]){
        first=Math.min(first,n<6?0:tile-pad)
        last=Math.max(last,n<3?pad:tile)
      }
      if(first>=last)continue
      paint(a,b,sources,first,last)
      mark(b*tile+first,b*tile+last)
      slots[k]=sources
      dirty=true
    }
    if(dirty){attribute.needsUpdate=true;updates++}
  }
  // Four marks per word. Lighting and the other terrain layers can
  // occupy every sampler. Only read the near, exposed deposits.
  const sample=Fn(([p,weight])=>{
    const mark=float(0).toVar()
    const reach=p.distance(uniform(eye))
    If(weight.greaterThan(0).and(reach.lessThan(end)),()=>{
      // Reduce metre coordinates before moving to texels.
      const q=p.xz.sub(p.xz.div(span).floor().mul(span)).mul(samples).sub(.5)
      const f=q.fract(),a=q.floor().add(width).mod(width),b=a.add(1).mod(width)
      const tap=(x,y)=>{
        const i=y.mul(width).add(x).toUint()
        const word=words.element(i.shiftRight(uint(2)))
        const bits=word.shiftRight(i.bitAnd(uint(3)).mul(uint(8))).bitAnd(uint(255))
        return float(bits).div(255)
      }
      const amount=mix(mix(tap(a.x,a.y),tap(b.x,a.y),f.x),mix(tap(a.x,b.y),tap(b.x,b.y),f.x),f.y)
      mark.assign(amount.mul(smoothstep(start,end,reach).oneMinus()).mul(weight))
    })
    return mark
  })
  function read(p,gravel,till){
    const shore=gravel.mul(strength)
    return sample(p,till&&sediment?shore.max(till.mul(sediment)):shore)
  }
  return {read,data,width,start,end,publish,update,sediment,attribute,
    stats:()=>({samples,strength,sediment,live,updates,bytes:data.byteLength}),
    dispose(){
      pages.clear()
      slots.fill(null)
      if(backend?.has(attribute))backend.destroyAttribute(attribute)
    }}
}
