// Read the existing WebGPU beginning/end timestamp pairs for a subset of
// Three passes. Resolve them before Three recycles the pool. The extra copy
// uses its own staging buffer and never changes the renderer's frame total.
export function sumPairs(times) {
  let ticks=0n
  for(let i=0;i<times.length;i+=2) {
    if(times[i+1]<times[i])return null
    ticks+=times[i+1]-times[i]
  }
  return Number(ticks)/1e6
}

// On tile GPUs pass execution can overlap. Report the union of valid
// intervals rather than charging their intersection once per pass.
export function intervalMs(times,include){
  const ranges=[]
  for(let i=0;i<times.length;i+=2){
    if(include&&!include[i/2])continue
    if(times[i+1]<times[i]||times[i+1]===undefined)return null
    ranges.push([times[i],times[i+1]])
  }
  ranges.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)
  let end=0n,total=0n
  for(const [lo,hi] of ranges)if(hi>end){
    total+=hi-(lo>end?lo:end)
    end=hi
  }
  return Number(total)/1e6
}

export function passTiming(){
  const events=[]
  let active=false,gpu,read,disposed=false
  const max=256
  function mark(begin){active=begin}
  function record(descriptor,whole=false){
    const pair=descriptor.timestampWrites
    if((active||whole)&&pair?.querySet)events.push([pair.querySet,pair.beginningOfPassWriteIndex,active])
  }
  async function sample(device,whole=false){
    if(disposed||!events.length)return 0
    const n=events.length
    const vfx=whole?events.map(row=>row[2]):null
    if(n>max){events.length=0;return null}
    gpu??=device.createBuffer({size:256*max,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})
    read??=device.createBuffer({size:16*max,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
    const encoder=device.createCommandEncoder({label:'Render pass timing'})
    // Pool offsets increase by two. One resolve and copy per contiguous
    // run, even for a frame with hundreds of time stamps.
    for(let i=0;i<n;){
      const [set,index]=events[i]
      let j=i+1
      while(j<n&&events[j][0]===set&&events[j][1]===index+2*(j-i))j++
      encoder.resolveQuerySet(set,index,2*(j-i),gpu,256*i)
      encoder.copyBufferToBuffer(gpu,256*i,read,16*i,16*(j-i))
      i=j
    }
    events.length=0
    device.queue.submit([encoder.finish()])
    try{
      await read.mapAsync(GPUMapMode.READ,0,n*16)
      if(!disposed){
        const times=new BigUint64Array(read.getMappedRange(0,n*16))
        if(!whole)return sumPairs(times)
        return {vfx:intervalMs(times,vfx),active:intervalMs(times),sum:sumPairs(times),pairs:n}
      }
    }catch(error){
      if(!disposed)throw error
    }finally{
      if(read.mapState==='mapped')read.unmap()
    }
    return null
  }
  function dispose(){
    disposed=true
    events.length=0
    gpu?.destroy()
    read?.destroy()
  }
  return {mark,record,sample,dispose}
}
