import {heldRequests} from './stream.js'
import {stretchOf} from '../mesh-numbers.js'
import {readDag,residentErrors,pageLayout,pageNeeds,CLUSTER_WORDS,PAGE_WORDS,BLOCK_WORDS} from './dag.js'
import {FRAME_WORDS,instanceShader,cullShader,binShader,drawShader,pyramidShader,mipShader,softShader,mergeShader,CLUSTER_VERTICES,SMALL_VERTICES,CHUNK_CLUSTERS,CLASSES,CLASS_MAP} from './dag-wgsl.js'

const NO_DETAIL=[0,0,0,0]
const NONE=0xffffffff

// An instance's sixteenth word: four bits of flags, the bin's high four
// bits, sixteen of mesh, the bin's low eight. The bin was eight bits once
// and a scene with more materials than 256 had to leave meshes
// out; the mesh and the flags are read where they always were.
export const MAX_BINS=4096,MAX_MESHES=65536
export function instanceWord(flags,mesh,bin){
  if(!(mesh>=0&&mesh<MAX_MESHES)||!(bin>=0&&bin<MAX_BINS))throw RangeError('An instance names one of 65,536 meshes and one of 4,096 bins')
  if(flags&~15)throw RangeError('An instance has four bits of flags')
  return (flags|(bin>>8)<<4|mesh<<8|(bin&255)<<24)>>>0
}
export const instanceBin=word=>word>>>24|(word>>>4&15)<<8

export async function gpuScene(device,{width,height,clusters,groups,pages,meshes=256,instances,blocks,visible,chunks,raster=true,bins=0}){
  const U=GPUBufferUsage,T=GPUTextureUsage
  let gpuBytes=0
  const buffer=(words,usage,label)=>{
    const size=Math.max(16,words*4)
    gpuBytes+=size
    return device.createBuffer({label,size,usage:usage|U.COPY_DST})
  }
  const chunkCapacity=chunks??Math.ceil(visible/CHUNK_CLUSTERS)+instances
  // Shared by every view: the scene itself.
  const shared={
    clusters:buffer(clusters*CLUSTER_WORDS,U.STORAGE,'Cluster records'),
    groupErr:buffer(groups*2,U.STORAGE,'Group errors'),
    meshes:buffer(meshes*12,U.STORAGE,'Mesh bounds'),
    instances:buffer(instances*16,U.STORAGE,'Instances'),
    geometry:buffer(blocks*BLOCK_WORDS,U.STORAGE,'Page pool'),
    want:buffer(pages,U.STORAGE|U.COPY_SRC,'Page requests'),
    // A word a bin: the class each size class is drawn as (CLASS_MAP: itself).
    classMap:buffer(MAX_BINS,U.STORAGE,'Bin class maps'),
    pass:[0,1,2].map(i=>{const b=buffer(4,U.UNIFORM);device.queue.writeBuffer(b,0,new Uint32Array([i,0,0,0]));return b})}
  device.queue.writeBuffer(shared.classMap,0,new Uint32Array(MAX_BINS).fill(CLASS_MAP))
  let readWant=device.createBuffer({size:Math.max(16,pages*4),usage:U.MAP_READ|U.COPY_DST})
  // Views that keep their own requests (createView `hold`), and for each page of the scene every page it needs.
  const holds=[],pageDeps=[]

  const compute=(code,entryPoint)=>device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code}),entryPoint}})
  const drawModule=device.createShaderModule({code:drawShader})
  const [spread,shape,early,settle,late,reduce,shrink,draw]=await Promise.all([compute(instanceShader,'spread'),compute(instanceShader,'shape'),compute(cullShader,'early'),
    compute(cullShader,'settle'),compute(cullShader,'late'),compute(pyramidShader,'reduce'),compute(mipShader,'reduce'),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module:drawModule,entryPoint:'vertex'},
      fragment:{module:drawModule,entryPoint:'fragment',targets:[{format:'r32uint'}]},primitive:{cullMode:'back'},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}})])
  // The compute rasterizer (view.soft): one pipeline for both of its
  // passes, so that both compute the same depth to the last bit.
  const mergeModule=device.createShaderModule({code:mergeShader})
  const [cover,merge]=raster?await Promise.all([compute(softShader,'cover'),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module:mergeModule,entryPoint:'vertex'},
      fragment:{module:mergeModule,entryPoint:'fragment',targets:[{format:'r32uint'}]},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}})]):[]
  const bind=(pipeline,group,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(group),
    entries:Object.entries(entries).map(([binding,r])=>({binding:+binding,resource:r instanceof GPUBuffer?{buffer:r}:r}))})
  const passGroups=shared.pass.map(b=>bind(draw,1,{0:b}))
  let instanceCount=0
  // Draw counts, 24 words: [0..3] and [4..7] the draw arguments of the two
  // passes, 8 deferred, 9 triangles, 10 cut, 11 in the frustum, 12 late
  // triangles, 13 chunks, 14 and 15 the compute rasterizer's clusters and
  // triangles, [16..19] the small clusters' draw arguments, 20 their triangles.
  const reset=new Uint32Array(24),one=new Uint32Array([0,1,1,0,0,0,0,0])
  reset[0]=reset[4]=CLUSTER_VERTICES
  reset[16]=SMALL_VERTICES

  // One cut of the scene: its own frame constants, chunk list, visible
  // list and draw counts. A view with `raster` also owns the id and depth
  // targets and the depth pyramid; one without only selects clusters, for
  // a caller that draws them itself (src/scene/three-dag.js) and for the
  // sun's view. Occlusion needs the pyramid, so it needs `raster`.
  // bins: how many bins the view sorts its first pass's clusters into
  // (binShader; an instance names its bin). 0: none.
  // hold: the view's page requests go to a buffer of its own that each of
  // its cuts replaces, and `feedback` reports them until the next cut. For
  // a view that is cut once and whose picture is then kept (a cached
  // shadow page): what it asked for stays wanted while the picture is
  // kept, and `view.revision` counts only the changes that can alter what
  // that cut draws (heldRequests in stream.js). A cut with `loose` in its
  // view record is not one of those: it draws from what is loaded and its
  // requests are heard by no one.
  function createView({width,height,visible:capacity=visible,raster=true,bins=0,hold=false}){
    const held=hold?{want:buffer(pages,U.STORAGE|U.COPY_SRC,'Held page requests'),set:heldRequests(id=>pageDeps[id]),revision:0,serial:0,
      unheard:buffer(pages,U.STORAGE,'Unheard page requests')}:null
    if(held){holds.push(held);readWant=device.createBuffer({size:Math.max(16,pages*4*(1+holds.length)),usage:U.MAP_READ|U.COPY_DST})}
    const own={
      frame:buffer(FRAME_WORDS,U.UNIFORM,'Scene frame'),
      chunks:buffer(chunkCapacity*2,U.STORAGE,'Cluster chunks'),
      // Entries [0, capacity) are the hardware's, filled from both ends by the two passes; [capacity, 2 capacity) the compute
      // rasterizer's from the near end and the small clusters' (flag 16) from the far end.
      visible:buffer(capacity*4,U.STORAGE|U.COPY_SRC,'Visible clusters'),
      later:buffer(raster?capacity*2:4,U.STORAGE,'Deferred clusters'),
      counts:buffer(24,U.STORAGE|U.INDIRECT|U.COPY_SRC,'Draw counts'),
      // The small clusters' draw arguments again, for a caller whose indirect draw takes no offset (Three's).
      small:buffer(4,U.STORAGE|U.INDIRECT,'Small draw'),
      spread:buffer(8,U.STORAGE|U.INDIRECT|U.COPY_SRC,'Chunk dispatch'),
      settle:buffer(12,U.STORAGE|U.INDIRECT,'Late dispatch')}
    if(bins){
      binPasses??=Promise.all(['tally','starts','scatter'].map(entry=>compute(binShader,entry)))
      // binDraw(bin*CLASSES+class): four draw arguments, for a caller whose indirect draw takes no offset.
      // Only the slots asked for are copied out each cut (binDraws is sparse). A caller that can
      // draw at an offset reads `draws` itself, sixteen bytes a slot, and nothing is copied.
      Object.assign(own,{bins:buffer(bins*CLASSES*4,U.STORAGE|U.COPY_SRC,'Bins'),binned:buffer(capacity*4,U.STORAGE|U.COPY_SRC,'Binned clusters'),
        draws:buffer(bins*CLASSES*4,U.STORAGE|U.COPY_SRC|U.INDIRECT,'Bin draws'),binDraws:[],
        binDraw:k=>own.binDraws[k]??=buffer(4,U.STORAGE|U.INDIRECT,'Bin draw '+k)})
      binPasses.then(passes=>{
        own.binGroups=passes.map((p,i)=>bind(p,0,i===1?{5:own.bins,7:own.draws}:
          {0:own.frame,1:shared.clusters,2:shared.instances,3:own.visible,4:own.counts,5:own.bins,8:shared.classMap,...(i===2?{6:own.binned}:{})}))
        own.binPasses=passes
      })
    }
    const size=raster?[width,height]:[2,2]
    // Per pixel: the nearest depth the compute rasterizer saw, and whose.
    const soft=raster?{depths:buffer(width*height,U.STORAGE,'Compute raster depth'),owners:buffer(width*height,U.STORAGE,'Compute raster ids')}:null
    const depth=device.createTexture({size,format:'depth32float',usage:T.RENDER_ATTACHMENT|T.TEXTURE_BINDING|T.COPY_SRC})
    const ids=device.createTexture({size,format:'r32uint',usage:T.RENDER_ATTACHMENT|T.TEXTURE_BINDING})
    const hiz=[1<<Math.floor(Math.log2(size[0]/2)),1<<Math.floor(Math.log2(size[1]/2))],levels=Math.floor(Math.log2(Math.max(...hiz)))+1
    const pyramid=device.createTexture({size:hiz,format:'r32float',mipLevelCount:levels,usage:T.STORAGE_BINDING|T.TEXTURE_BINDING})
    gpuBytes+=size[0]*size[1]*8+hiz[0]*hiz[1]*4*4/3
    const mips=Array.from({length:levels},(_,i)=>pyramid.createView({baseMipLevel:i,mipLevelCount:1}))
    const views={ids:ids.createView(),depth:depth.createView(),pyramid:pyramid.createView()}
    const base={0:own.frame,1:shared.clusters,2:shared.instances}
    const group={
      spread:bind(spread,0,{0:own.frame,2:shared.instances,3:shared.meshes,4:own.chunks,5:own.spread}),
      shape:bind(shape,0,{0:own.frame,5:own.spread,6:own.counts}),
      early:bind(early,0,{...base,3:own.chunks,4:shared.groupErr,5:own.visible,6:own.later,7:own.counts,8:views.pyramid,9:held?held.want:shared.want}),
      loose:held?bind(early,0,{...base,3:own.chunks,4:shared.groupErr,5:own.visible,6:own.later,7:own.counts,8:views.pyramid,9:held.unheard}):null,
      settle:bind(settle,0,{0:own.frame,7:own.counts,10:own.settle}),
      late:raster?bind(late,0,{...base,5:own.visible,6:own.later,7:own.counts,8:views.pyramid}):null,
      draw:raster?bind(draw,0,{...base,3:own.visible,4:shared.geometry}):null,
      cover:raster?bind(cover,0,{...base,3:own.visible,4:shared.geometry}):null,
      coverPass:raster?shared.pass.map(b=>bind(cover,1,{0:soft.depths,1:soft.owners,2:own.counts,3:b})):null,
      merge:raster?bind(merge,0,{0:own.frame,1:soft.depths,2:soft.owners}):null,
      reduce:raster?bind(reduce,0,{0:views.depth,1:mips[0]}):null,
      shrink:raster?mips.slice(1).map((to,i)=>bind(shrink,0,{0:mips[i],1:to})):[]}
    const uniform=new Float32Array(FRAME_WORDS),uniformWords=new Uint32Array(uniform.buffer)
    // view: viewProj, prevViewProj, invViewProj (column-major arrays), eye,
    // scale (pixels per unit at distance one), tau, near, flags, mode,
    // soft (clusters under this many pixels of radius go through the
    // compute rasterizer; 0 or absent: all through the hardware's).
    // The planes come from viewProj; eye, scale and tau choose the level
    // of detail, so a sun view can cull to its own box and still take the
    // detail the main camera sees.
    function render(encoder,view){
      const vp=view.viewProj,flags=raster?view.flags:view.flags&~2
      uniform.set(vp,0);uniform.set(view.prevViewProj??vp,16);uniform.set(view.invViewProj??vp,32)
      const row=i=>[vp[i],vp[4+i],vp[8+i],vp[12+i]],w=row(3)
      const planes=[row(0).map((a,i)=>w[i]+a),row(0).map((a,i)=>w[i]-a),row(1).map((a,i)=>w[i]+a),row(1).map((a,i)=>w[i]-a),row(2)]
      planes.forEach((q,i)=>{const l=Math.hypot(q[0],q[1],q[2]);uniform.set(q.map(a=>a/l),48+i*4)})
      uniform.set([...view.eye,view.scale,width,height,...hiz,view.tau,view.near],68)
      const softRadius=raster?Math.min(30,Math.max(0,Math.floor(view.soft??0))):0
      uniformWords.set([capacity,flags,view.mode??0,instanceCount,chunkCapacity,softRadius],78)
      uniform.set(view.detail??NO_DETAIL,84)
      device.queue.writeBuffer(own.frame,0,uniform)
      device.queue.writeBuffer(own.counts,0,reset)
      device.queue.writeBuffer(own.spread,0,one)
      // `view.loose`: a cut whose picture is not kept leaves the held requests alone and asks for nothing.
      const kept=held&&!view.loose
      if(kept){encoder.clearBuffer(held.want);held.set.cut();held.serial++}
      const run=(pipeline,bindGroup,x,y=1,offset=0)=>{
        const pass=encoder.beginComputePass()
        pass.setPipeline(pipeline);pass.setBindGroup(0,bindGroup)
        if(x instanceof GPUBuffer)pass.dispatchWorkgroupsIndirect(x,offset)
        else pass.dispatchWorkgroups(x,y)
        pass.end()
      }
      const paint=(index,first)=>{
        const pass=encoder.beginRenderPass({colorAttachments:[{view:views.ids,clearValue:[0,0,0,0],loadOp:first?'clear':'load',storeOp:'store'}],
          depthStencilAttachment:{view:views.depth,depthClearValue:1,depthLoadOp:first?'clear':'load',depthStoreOp:'store'}})
        pass.setPipeline(draw);pass.setBindGroup(0,group.draw);pass.setBindGroup(1,passGroups[index]);pass.drawIndirect(own.counts,index*16)
        // The small clusters ride with the first pass.
        if(first&&flags&16){pass.setBindGroup(1,passGroups[2]);pass.drawIndirect(own.counts,64)}
        pass.end()
      }
      if(instanceCount)run(spread,group.spread,Math.ceil(instanceCount/64))
      run(shape,group.shape,1)
      run(early,held&&view.loose?group.loose:group.early,own.spread)
      run(settle,group.settle,1)
      if(flags&16)encoder.copyBufferToBuffer(own.counts,64,own.small,0,16)
      if(own.binGroups){
        encoder.clearBuffer(own.bins)
        run(own.binPasses[0],own.binGroups[0],own.settle,1,32)
        run(own.binPasses[1],own.binGroups[1],1)
        run(own.binPasses[2],own.binGroups[2],own.settle,1,32)
        own.binDraws.forEach((to,k)=>encoder.copyBufferToBuffer(own.draws,k*16,to,0,16))
      }
      if(!raster)return
      paint(0,true)
      // view.softHide leaves the compute rasterizer's clusters undrawn, to see its share.
      if(softRadius&&!view.softHide){
        encoder.clearBuffer(soft.depths)
        for(const coverPass of group.coverPass){
          const pass=encoder.beginComputePass()
          pass.setPipeline(cover);pass.setBindGroup(0,group.cover);pass.setBindGroup(1,coverPass);pass.dispatchWorkgroupsIndirect(own.settle,16);pass.end()
        }
        const pass=encoder.beginRenderPass({colorAttachments:[{view:views.ids,loadOp:'load',storeOp:'store'}],
          depthStencilAttachment:{view:views.depth,depthLoadOp:'load',depthStoreOp:'store'}})
        pass.setPipeline(merge);pass.setBindGroup(0,group.merge);pass.draw(3);pass.end()
      }
      if(flags&2){
        run(reduce,group.reduce,Math.ceil(hiz[0]/8),Math.ceil(hiz[1]/8))
        group.shrink.forEach((g,i)=>run(shrink,g,Math.ceil((hiz[0]>>i+1||1)/8),Math.ceil((hiz[1]>>i+1||1)/8)))
        run(late,group.late,own.settle)
        paint(1,false)
      }
    }
    // What the last submitted cut drew: clusters and triangles.
    let reader=null,busy=false
    async function drawn(){
      if(busy)return null
      busy=true
      reader??=device.createBuffer({size:96,usage:U.MAP_READ|U.COPY_DST})
      let w
      try{
        const encoder=device.createCommandEncoder()
        encoder.copyBufferToBuffer(own.counts,0,reader,0,96)
        device.queue.submit([encoder.finish()])
        await reader.mapAsync(GPUMapMode.READ)
        w=new Uint32Array(reader.getMappedRange().slice(0))
        reader.unmap()
      }finally{busy=false}
      // vertices: what the hardware's draws run the vertex stage for.
      return {clusters:w[1]+w[5]+w[14]+w[17],triangles:w[9]+w[12]+w[15]+w[20],cut:w[10],soft:{clusters:w[14],triangles:w[15]},
        small:{clusters:w[17],triangles:w[20]},vertices:(w[1]+w[5])*CLUSTER_VERTICES+w[17]*SMALL_VERTICES}
    }
    return {gpu:own,views,textures:{ids,depth,pyramid},hiz,capacity,raster,bins,render,drawn,get revision(){return held?held.revision:revision}}
  }
  let binPasses=null
  const main=createView({width,height,visible,raster,bins})
  await binPasses
  const gpu={...shared,...main.gpu},{views,hiz}=main

  const free=Array.from({length:blocks},(_,i)=>blocks-1-i),list=[],pageOwner=[]
  const stage=new Uint32Array(BLOCK_WORDS)
  let clusterCount=0,groupCount=0,pageCount=0,placed=0,uploaded=0
  const write=(target,word,data)=>{device.queue.writeBuffer(target,word*4,data.buffer,data.byteOffset,data.byteLength);uploaded+=data.byteLength}

  function refresh(mesh,page=-1){
    revision++
    for(const h of holds)if(page<0||h.set.matters(page))h.revision++
    const errors=residentErrors(mesh.dag,mesh.resident),pair=new Float32Array(errors.length*2)
    for(let i=0;i<errors.length;i++){pair[i*2]=mesh.dag.groupErr[i];pair[i*2+1]=errors[i]}
    if(pair.length)write(gpu.groupErr,mesh.group*2,pair)
  }
  // The hierarchy of one mesh: every cluster record, nothing drawable yet.
  // Counts every change to what a cut can draw (meshes, pages, instances):
  // a host that caches something drawn from a cut compares it.
  let revision=0
  function addMesh(hierarchy,{reach=0}={}){
    revision++
    const dag=readDag(hierarchy),n=dag.count,np=dag.pages.length/PAGE_WORDS
    if(clusterCount+n>clusters||groupCount+dag.groupErr.length>groups||pageCount+np>pages||list.length>=meshes)throw RangeError('Scene capacity exceeded')
    const records=dag.clusters.slice(),f=new Float32Array(records.buffer)
    const filled=new Uint8Array(dag.groupErr.length)
    for(let i=0;i<n;i++)if(records[i*CLUSTER_WORDS+19]!==NONE)filled[records[i*CLUSTER_WORDS+19]]=1
    const lo=[1e30,1e30,1e30],hi=[-1e30,-1e30,-1e30]
    let top=0
    for(let i=0;i<n;i++){
      const b=i*CLUSTER_WORDS,up=records[b+27]
      for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],f[b+a]-f[b+3]);hi[a]=Math.max(hi[a],f[b+a]+f[b+3])}
      // Children of a group that simplified to nothing are the last level.
      // The mesh sphere holds their parent spheres, so dropping the whole
      // instance never disagrees with the per-cluster test.
      records[b+30]=up!==NONE&&!filled[up]?1:0
      if(records[b+30]){
        top=Math.max(top,dag.groupErr[up])
        for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],f[b+8+a]-f[b+11]);hi[a]=Math.max(hi[a],f[b+8+a]+f[b+11])}
      }
      if(records[b+19]!==NONE)records[b+19]+=groupCount
      if(up!==NONE)records[b+27]+=groupCount
      records[b+28]+=pageCount
      f[b+29]=dag.step
    }
    const {layout,blocks:pageBlocks}=pageLayout(dag)
    const mesh={id:list.length,dag,records,layout,pageBlocks,cluster:clusterCount,group:groupCount,page:pageCount,resident:new Uint8Array(np),slots:new Array(np).fill(null)}
    const centre=lo.map((a,i)=>(a+hi[i])/2)
    mesh.sphere=[...centre,Math.hypot(...hi.map((a,i)=>a-centre[i]))*1.001]
    write(gpu.meshes,mesh.id*12,new Float32Array([...mesh.sphere,top||Infinity,reach,0,0,...dag.uv]))
    write(gpu.clusters,clusterCount*CLUSTER_WORDS,records)
    list.push(mesh)
    for(let p=0;p<np;p++)pageOwner.push(mesh)
    const needs=pageNeeds(dag)
    for(let p=0;p<np;p++)pageDeps.push(needs[p].map(d=>mesh.page+d))
    clusterCount+=n;groupCount+=dag.groupErr.length;pageCount+=np
    refresh(mesh)
    return {id:mesh.id,clusters:n,pages:Array.from({length:np},(_,p)=>{
      const [,count,,nv,,nt]=dag.pages.subarray(p*PAGE_WORDS,p*PAGE_WORDS+6)
      return {id:mesh.page+p,words:pageBlocks[p]*BLOCK_WORDS,plain:1+count+nv*3+nt,deps:needs[p].map(d=>mesh.page+d)}
    })}
  }
  // Decoded words of one page (see page.rs). False when the pool has
  // too few free blocks: evict and call again. `settle: false` leaves the
  // mesh's group errors as they were (a pass over every cluster of the
  // mesh): for installing many pages of one mesh in a row, with
  // settlePages(any of the ids) after the last. Until then the pages are
  // in memory but the cut does not know it.
  function installPage(id,plain,{settle=true}={}){
    const mesh=pageOwner[id],p=id-mesh.page,c=mesh.dag.clusters
    if(mesh.resident[p])return true
    const [c0,count,,nv,,nt]=mesh.dag.pages.subarray(p*PAGE_WORDS,p*PAGE_WORDS+6)
    if(plain[0]!==count||plain.length!==1+count+nv*3+nt)throw Error('Page does not match its hierarchy')
    if(free.length<mesh.pageBlocks[p])return false
    const mine=Array.from({length:mesh.pageBlocks[p]},()=>free.pop())
    try{
      const verts=1+count,tris=verts+nv*3
      mine.forEach((slot,block)=>{
        let end=0
        for(let i=c0;i<c0+count;i++){
          if(mesh.layout[i*2]!==block)continue
          const b=i*CLUSTER_WORDS,at=mesh.layout[i*2+1],cv=c[b+23]*3,ct=c[b+21]
          stage.set(plain.subarray(verts+c[b+22]*3,verts+c[b+22]*3+cv),at)
          stage.set(plain.subarray(tris+c[b+20],tris+c[b+20]+ct),at+cv)
          end=Math.max(end,at+cv+ct)
          mesh.records[b+22]=slot*BLOCK_WORDS+at
          mesh.records[b+20]=slot*BLOCK_WORDS+at+cv
        }
        write(gpu.geometry,slot*BLOCK_WORDS,stage.subarray(0,end))
      })
      write(gpu.clusters,(mesh.cluster+c0)*CLUSTER_WORDS,mesh.records.subarray(c0*CLUSTER_WORDS,(c0+count)*CLUSTER_WORDS))
      mesh.resident[p]=1
      mesh.slots[p]=mine
      if(settle)refresh(mesh,id)
    }catch(error){
      // Writes to an uninstalled page cannot be selected. Return every
      // reservation so a retry can overwrite the partial data.
      mesh.resident[p]=0
      mesh.slots[p]=null
      for(const slot of mine)free.push(slot)
      throw error
    }
    return true
  }
  function settlePages(id){refresh(pageOwner[id])}
  function evictPage(id){
    const mesh=pageOwner[id],p=id-mesh.page
    if(!mesh.resident[p])return
    mesh.resident[p]=0
    try{refresh(mesh,id)}
    catch(error){mesh.resident[p]=1;throw error}
    free.push(...mesh.slots[p])
    mesh.slots[p]=null
  }
  // The class each size class of a bin is drawn as: a word a bin, four
  // bits a class (classMapWord). A bin not named draws every class as itself.
  function setClassMaps(words){
    device.queue.writeBuffer(shared.classMap,0,Uint32Array.from(words).subarray(0,MAX_BINS))
  }
  function setInstances(items){
    revision++
    for(const h of holds)h.revision++
    if(items.length>instances)throw RangeError('Too many instances')
    const data=new Float32Array(items.length*16),words=new Uint32Array(data.buffer)
    placed=0
    let chunks=0
    items.forEach(({mesh,matrix:m,flags=0,bin=0},i)=>{
      const b=i*16,n=list[mesh]
      for(let r=0;r<3;r++)data.set([m[r],m[4+r],m[8+r],m[12+r]],b+r*4)
      words[b+12]=n.dag.count;words[b+13]=n.cluster;words[b+14]=instanceWord(flags,mesh,bin)
      data[b+15]=stretchOf(m)
      placed+=n.dag.count;chunks+=Math.ceil(n.dag.count/CHUNK_CLUSTERS)
    })
    if(chunks>chunkCapacity)throw RangeError('Too many cluster chunks: '+chunks)
    instanceCount=items.length
    if(data.length)write(gpu.instances,0,data)
    return {placed,chunks}
  }

  // Largest request per page since the last call, then cleared. One
  // readback at a time; a call during one returns null. One that fails has
  // lost what was asked for until then: views ask again with every picture.
  let reading=false
  async function feedback(){
    if(reading||!pageCount)return null
    reading=true
    try{return await requests()}finally{reading=false}
  }
  async function requests(){
    const encoder=device.createCommandEncoder()
    encoder.copyBufferToBuffer(gpu.want,0,readWant,0,pageCount*4)
    encoder.clearBuffer(gpu.want,0,pageCount*4)
    const n=pageCount,target=readWant,kept=holds.map(h=>({h,serial:h.serial}))
    kept.forEach(({h},i)=>encoder.copyBufferToBuffer(h.want,0,target,(i+1)*n*4,n*4))
    device.queue.submit([encoder.finish()])
    const bytes=(1+kept.length)*n*4
    await target.mapAsync(GPUMapMode.READ,0,bytes)
    const all=new Uint32Array(target.getMappedRange(0,bytes).slice(0)),out=all.subarray(0,n)
    target.unmap()
    // A view cut again since the copy holds other requests by now: the next call reads those.
    kept.forEach(({h,serial},i)=>{
      const own=all.subarray((i+1)*n,(i+2)*n)
      if(h.serial===serial&&!h.set.known)h.set.take(own)
      for(let p=0;p<n;p++)if(own[p]>out[p])out[p]=own[p]
    })
    return out
  }
  return {gpu,main,views,textures:main.textures,hiz,render:main.render,drawn:main.drawn,addView:createView,chunkCapacity,blocks:{get free(){return free.length},total:blocks},addMesh,installPage,settlePages,evictPage,setInstances,setClassMaps,get revision(){return revision},feedback,
    mesh:i=>list[i],isResident:id=>!!pageOwner[id].resident[id-pageOwner[id].page],
    get stats(){return {gpuBytes,clusters:clusterCount,groups:groupCount,pages:pageCount,instances:instanceCount,placed,poolBytes:(blocks-free.length)*BLOCK_WORDS*4,uploaded}}}
}
