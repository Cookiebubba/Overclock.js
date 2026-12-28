import {BufferAttribute} from "../../node_modules/three/build/three.webgpu.js"

// Room for many pages in one set of buffers.
//
// What streams in as pages of one kind, the patches of rock on a slope or the
// blocks of a forest, used to be a geometry a page, with buffers of its own.
// That is why each of them had to be an object of its own as well. Here they
// lie side by side in the same buffers, and draw-ranges.js draws those that a
// view sees as one object. The numbers go straight to the card, so nothing of
// them stays in the memory of the page.
//
// The buffers grow by half when nothing fits any more. What they held moves
// on the card, and so does every part's place stay what it was.

// Who has which rows of a line of them. The lowest place that fits is taken.
export function rowSpans(size=0){
  // [from, to) in order, never touching each other.
  const free=size?[[0,size]]:[]
  return {
    take(n){
      const i=free.findIndex(([a,b])=>b-a>=n)
      if(i<0)return -1
      const at=free[i][0]
      if(free[i][1]-at===n)free.splice(i,1)
      else free[i][0]=at+n
      return at
    },
    give(at,n){
      if(!n)return
      let i=free.findIndex(([a])=>a>at)
      if(i<0)i=free.length
      const before=free[i-1],after=free[i]
      if(before?.[1]>at||after&&after[0]<at+n)throw Error('These rows are free already')
      const joined=before?.[1]===at
      if(joined)before[1]=at+n
      if(after?.[0]===at+n){
        if(joined){before[1]=after[1];free.splice(i,1)}
        else after[0]=at
      }else if(!joined)free.splice(i,0,[at,at+n])
    },
    grow(to){
      const from=size
      size=to
      this.give(from,to-from)
    },
    get size(){return size},
    get free(){return free.reduce((n,[a,b])=>n+b-a,0)},
    // Behind the last row in use, and the gaps before it.
    get end(){const last=free.at(-1);return last?.[1]===size?last[0]:size},
    get gaps(){const end=this.end;return free.filter(([a])=>a<end).map(([a,b])=>[a,b-a])}
  }
}

// geometry: what Three draws, with one row in each attribute, to say what
// they are made of. Attributes named in `rows` get their numbers from here.
// indices: true if each page brings its own; they are counted from its own
// first row, as in a geometry of its own.
export function geometryPool(renderer,geometry,{rows,indices=false,name='Pages',start=4096}){
  const {backend}=renderer,{device}=backend
  if(!backend.isWebGPUBackend||!device)throw Error('A geometry pool needs a WebGPU device')
  function column(attribute,stride,usage,label){
    let buffer=null,size=0
    return {stride,type:attribute.array.constructor,
      get bytes(){return size*stride},
      grow(to){
        const next=device.createBuffer({label:name+' '+label,size:to*stride,
          usage:usage|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST})
        if(buffer){
          const encoder=device.createCommandEncoder({label:name+' '+label})
          encoder.copyBufferToBuffer(buffer,0,next,0,size*stride)
          device.queue.submit([encoder.finish()])
          buffer.destroy()
        }
        buffer=next;size=to
        // Three takes the buffer that is there instead of making one.
        backend.get(attribute).buffer=buffer
      },
      write(at,data){if(data.length)device.queue.writeBuffer(buffer,at*stride,data)},
      dispose(){
        // Three has destroyed it with the geometry if it has ever drawn it.
        if(backend.get(attribute).buffer===buffer)backend.delete(attribute)
        buffer?.destroy()
        buffer=null
      }}
  }
  const columns=new Map(),of=new Map()
  for(const k of rows){
    const a=geometry.attributes[k],data=a.isInterleavedBufferAttribute?a.data:a
    if(!columns.has(data)){
      const stride=(data.stride??data.itemSize)*data.array.BYTES_PER_ELEMENT
      if(stride%4)throw Error('A row of '+k+' has to be a multiple of four bytes')
      columns.set(data,column(data,stride,GPUBufferUsage.VERTEX,k))
    }
    of.set(k,columns.get(data))
  }
  const index=indices?column(geometry.index,4,GPUBufferUsage.INDEX,'index'):null
  if(index&&geometry.index.array.constructor!==Uint32Array)throw Error('The pages of a pool are counted in 32 bits')
  const line=rowSpans(),order=index?rowSpans():null
  let scratch=new Uint32Array(0),parts=0,dirty=false
  function take(spans,n,stores){
    if(!n)return 0
    let at=spans.take(n)
    if(at<0){
      const to=Math.max(start,Math.ceil(spans.size*1.5),spans.end+n)
      for(const s of stores)s.grow(to)
      spans.grow(to)
      at=spans.take(n)
    }
    return at
  }
  const pool={geometry,
    // room: rows kept for it, so that it can become longer where it is.
    take(rows,{room=rows,indices:count=0}={}){
      parts++
      return {row:take(line,room,columns.values()),rows,room,first:order?take(order,count,[index]):0,count}
    },
    give(part){
      parts--
      line.give(part.row,part.room)
      order?.give(part.first,part.count)
      dirty=true
    },
    // Rows from `at` on, counted from the part's own first.
    write(part,k,data,at=0){
      const c=of.get(k)
      if(data.constructor!==c.type)throw Error(name+' keeps '+k+' in a '+c.type.name)
      if(at*c.stride+data.byteLength>part.room*c.stride)throw Error('More than there is room for')
      c.write(part.row+at,data)
    },
    writeIndex(part,data){
      if(data.length!==part.count)throw Error('Another number of indices than there is room for')
      if(scratch.length<data.length)scratch=new Uint32Array(Math.ceil(data.length*1.5))
      for(let i=0;i<data.length;i++)scratch[i]=data[i]+part.row
      index.write(part.first,scratch.subarray(0,data.length))
    },
    // Fewer of its rows are in use from now on, or more. False if there is no
    // room for them.
    resize(part,rows){
      if(rows>part.room)return false
      if(rows<part.rows)for(const c of columns.values())c.write(part.row+rows,new Uint8Array((part.rows-rows)*c.stride))
      part.rows=rows
      return true
    },
    // A page as Three would have it.
    add(page){
      const n=page.attributes[rows[0]].count,part=pool.take(n,{indices:page.index?.count??0})
      for(const k of rows)pool.write(part,k,page.attributes[k].array)
      if(order)pool.writeIndex(part,page.index.array)
      return part
    },
    // All of it as a single range, for whoever cannot choose: rows and
    // indices up to the last in use. What is free in between draws nothing.
    whole(){
      if(dirty){
        dirty=false
        const clear=(spans,stores)=>{for(const [at,n] of spans.gaps)for(const s of stores)s.write(at,new Uint8Array(n*s.stride))}
        if(order)clear(order,[index])
        else clear(line,columns.values())
      }
      return {rows:line.end,indices:order?.end??0}
    },
    stats(){
      const all=[...columns.values(),...index?[index]:[]]
      return {parts,rows:line.size-line.free,room:line.size,indices:order?order.size-order.free:0,
        bytes:all.reduce((n,s)=>n+s.bytes,0)}
    },
    dispose(){
      geometry.dispose()
      for(const s of [...columns.values(),...index?[index]:[]])s.dispose()
    }}
  return pool
}

// An attribute of one row like `a`, for a pool of what `a` belongs to.
export const rowLike=a=>new BufferAttribute(new a.array.constructor(a.itemSize),a.itemSize,a.normalized)
