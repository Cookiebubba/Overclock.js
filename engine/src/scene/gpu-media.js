import {cloudTile} from '../cloud-field.js'
import {mediaBytes} from '../media.js'
import {mediaShadowShader,mediaScatterShader,mediaSumShader,mediaExtent,MEDIA_BYTES,MEDIA_SLOTS,MEDIA_UPDATES} from './media-wgsl.js'

// The slices in plain numbers (slice_distance, slice_index in media-wgsl.js).
export const mediaSliceDistance=(z,{near,reach,slices})=>near*(reach/near)**(z/slices)
export const mediaSliceIndex=(d,{near,reach,slices})=>Math.log(Math.max(d,near)/near)/Math.log(reach/near)*slices
// What a column adds up to (media_sum): [r, g, b] towards the eye and the share of the background left.
export function mediaSum(column,plan){
  const total=[0,0,0]
  let left=1
  column.forEach((s,z)=>{
    const kept=Math.exp(-s[3]*(mediaSliceDistance(z+1,plan)-mediaSliceDistance(z,plan)))
    if(s[3]>1e-6)for(let c=0;c<3;c++)total[c]+=left*s[c]/s[3]*(1-kept)
    left*=kept
  })
  return [...total,left]
}
// The uniform's words for one volume: where it is and how it looks.
// Where the ray from q (cell units of a grid of `dims` cells) towards d first
// is inside the grid, clamped to the cell centres: where three-media.js reads
// the sun's trace for the shadow a volume casts on a surface. null: it misses.
export function mediaCastEntry(q,d,dims){
  let enter=0,leave=Infinity
  for(let a=0;a<3;a++){
    const t0=-q[a]/d[a],t1=(dims[a]-q[a])/d[a]
    enter=Math.max(enter,Math.min(t0,t1));leave=Math.min(leave,Math.max(t0,t1))
  }
  if(leave<=enter)return null
  return q.map((v,a)=>Math.min(Math.max(v+d[a]*enter,.5),dims[a]-.5))
}

export function mediaRecord(volume,{sigma=1.2,albedo=[.8,.8,.8],g=.3,emission=[0,0,0],noise=.5}={}){
  return [...volume.origin,volume.cell,...volume.size,sigma,...albedo,g,...emission,noise]
}

// light: a gpuLight (gpu-light.js) for shadows from the distance field, the
// irradiance volumes and the lamps; without one the media take the sun and
// `ambient` alone. froxels: [x, y, slices]. slot: the largest grid, in cells.
export async function gpuMedia(device,{light=null,moments=false,detail=false,froxels=[160,90,64],near=.5,reach=96,slot=[64,32,64],keep=.9}={}){
  const U=GPUBufferUsage,X=GPUTextureUsage,C=GPUShaderStage.COMPUTE
  const buffer=device.createBuffer({size:MEDIA_BYTES,usage:U.UNIFORM|U.COPY_DST})
  const atlas=[slot[0]*MEDIA_SLOTS,slot[1],slot[2]]
  const grid={size:atlas,dimension:'3d',format:'r8unorm',usage:X.TEXTURE_BINDING|X.COPY_DST}
  const prior=device.createTexture(grid)
  const density=device.createTexture({...grid,usage:grid.usage|X.COPY_SRC})
  const through=device.createTexture({size:atlas,dimension:'3d',format:'rgba8unorm',usage:X.TEXTURE_BINDING|X.STORAGE_BINDING|X.COPY_SRC})
  const extent=mediaExtent(froxels,moments)
  const haze=[0,1,2].map(i=>device.createTexture({size:i===2?extent:froxels,dimension:'3d',format:'rgba16float',usage:X.TEXTURE_BINDING|X.STORAGE_BINDING|X.COPY_SRC}))
  const bilinear=device.createSampler({magFilter:'linear',minFilter:'linear'})
  const plume=[]
  let noise
  if(detail){
    const size=[64,64,64]
    noise=device.createTexture({size,dimension:'3d',format:'rgba8unorm',usage:X.TEXTURE_BINDING|X.COPY_DST})
    device.queue.writeTexture({texture:noise},cloudTile(),{bytesPerRow:256,rowsPerImage:64},size)
    plume.push(noise.createView(),device.createSampler({addressModeU:'repeat',addressModeV:'repeat',addressModeW:'repeat',
      magFilter:'linear',minFilter:'linear'}))
  }
  const t3={viewDimension:'3d'}
  const layout=entries=>device.createBindGroupLayout({entries:entries.map((e,binding)=>({binding,visibility:C,...e}))})
  const store=format=>({storageTexture:{format,access:'write-only',viewDimension:'3d'}})
  const uniform={buffer:{type:'uniform'}}
  const shadowLayout=layout([uniform,{texture:t3},{sampler:{}},store('rgba8unorm')])
  const scatterLayout=layout([uniform,{texture:t3},{texture:t3},{texture:t3},store('rgba16float'),{texture:t3},...(detail?[{texture:t3},{sampler:{}}]:[])])
  const sumLayout=layout([uniform,{texture:t3},store('rgba16float')])
  const bareLayout=layout([{sampler:{}}])
  const compile=async(code,label)=>{
    const module=device.createShaderModule({code,label})
    const info=await module.getCompilationInfo()
    const errors=info.messages.filter(m=>m.type==='error')
    if(errors.length)throw Error(`${label}: ${errors.slice(0,3).map(m=>`${m.message} at "${code.split('\n')[m.lineNum-1]?.trim()}"`).join('; ')}`)
    return module
  }
  const pipe=async(layouts,code,entryPoint)=>device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module:await compile(code,entryPoint),entryPoint}})
  const [shadowPipe,scatterPipe,sumPipe]=await Promise.all([
    pipe([shadowLayout],mediaShadowShader,'media_shadow'),
    pipe([light?light.bind.layout:bareLayout,scatterLayout],light?light.bind.text(mediaScatterShader(true,detail)):mediaScatterShader(false,detail),'media_scatter'),
    pipe([sumLayout],mediaSumShader,'media_sum')])
  const group=(l,resources)=>device.createBindGroup({layout:l,entries:resources.map((r,binding)=>({binding,resource:r instanceof GPUBuffer?{buffer:r}:r}))})
  const view=t=>t.createView()
  const shadowGroup=group(shadowLayout,[buffer,view(density),bilinear,view(through)])
  const scatterGroups=[0,1].map(now=>group(scatterLayout,[buffer,view(density),view(through),view(haze[now^1]),view(haze[now]),view(prior),...plume]))
  const sumGroups=[0,1].map(now=>group(sumLayout,[buffer,view(haze[now]),view(haze[2])]))
  const bareGroup=light?null:group(bareLayout,[bilinear])

  const data=new Float32Array(MEDIA_BYTES/4),words=new Uint32Array(data.buffer)
  const slots=Array.from({length:MEDIA_SLOTS},()=>null)
  const bytes=new Uint8Array(slot[0]*slot[1]*slot[2])
  // The air everywhere (density 0: none), as the fog of gpu-light.js.
  const fog={density:0,falloff:.04,base:0,g:.6,albedo:[1,1,1]}
  let frame=0,before=null,drawn=false,sunWas=null,stale=true,uploads=0,traces=0
  const api={
    summed:haze[2],through,density,froxels,extent,near,reach,slot,fog,keep,
    plan:{near,reach,slices:froxels[2]},
    get uploads(){return uploads},
    // How often the sun has been traced through the volumes: `through` is new when it changes.
    get traces(){return traces},
    // Per slot the 16 floats of mediaRecord, or null.
    records:()=>slots.map(s=>s&&mediaRecord(s.volume,s.look)),
    // volume: a mediaVolume (or anything with origin, cell, size, density,
    // version); look: {sigma, albedo, g, emission, noise}. Returns the slot.
    add(volume,look={}){
      if(volume.size.some((n,a)=>n>slot[a]))throw RangeError('gpuMedia: the grid is larger than a slot')
      const i=slots.indexOf(null)
      if(i<0)throw RangeError(`gpuMedia: ${MEDIA_SLOTS} volumes at most`)
      slots[i]={volume,look:{...look},version:-1}
      return i
    },
    look(i,look){
      if(look.sigma!=null&&look.sigma!==slots[i].look.sigma)stale=true
      Object.assign(slots[i].look,look)
      before=null
    },
    resetHistory(){before=null},
    remove(i){slots[i]=null;stale=true;traces++;before=null},
    get count(){return slots.filter(Boolean).length},
    // viewProj, invViewProj: column-major 16 floats; eye, sun.direction (to
    // the sun), sun.colour, ambient: 3 floats; time: seconds for the drawn
    // noise. Returns false when there is nothing to draw.
    render(encoder,{viewProj,invViewProj,eye,sun={direction:[0,1,0],colour:[1,1,1]},ambient=[.1,.1,.1],time=0}){
      const live=slots.some(Boolean)
      if(!live&&!(fog.density>0)){drawn=false;before=null;return false}
      // Empty slots keep their place, so the atlas need not be repacked.
      let last=0,changed=0
      slots.forEach((s,i)=>{
        const o=64+i*16
        if(!s){data.fill(0,o,o+16);return}
        last=i+1
        data.set(mediaRecord(s.volume,s.look),o)
        if(s.version!==s.volume.version){
          const [nx,ny,nz]=s.volume.size,n=nx*ny*nz
          changed|=1<<i
          mediaBytes(s.volume,bytes)
          device.queue.writeTexture({texture:density,origin:[i*slot[0],0,0]},bytes,{bytesPerRow:nx,rowsPerImage:ny},[nx,ny,nz])
          s.version=s.volume.version;stale=true;uploads+=n
        }
      })
      data.set(invViewProj,0);data.set(before?.viewProj??viewProj,16)
      data.set(eye,32);data[35]=near
      data.set(before?.eye??eye,36);data[39]=reach
      words.set([...froxels,frame],40)
      data.set(sun.direction,44);data[47]=drawn&&before?api.keep:0
      data.set(sun.colour,48);data[51]=time
      data.set(ambient,52);words[55]=last
      data.set([fog.density,fog.falloff,fog.base,fog.g,...fog.albedo,slot[0]],56)
      words[MEDIA_UPDATES/4]=changed
      device.queue.writeBuffer(buffer,0,data)
      if(sunWas?.some((v,a)=>Math.abs(v-sun.direction[a])>1e-4)??true){stale=true;sunWas=[...sun.direction]}
      const pass=encoder.beginComputePass()
      if(stale&&last){
        pass.setPipeline(shadowPipe);pass.setBindGroup(0,shadowGroup)
        pass.dispatchWorkgroups(Math.ceil(last*slot[0]/4),Math.ceil(slot[1]/4),Math.ceil(slot[2]/4))
        stale=false;traces++
      }
      pass.setPipeline(scatterPipe);pass.setBindGroup(0,light?light.bind.group:bareGroup);pass.setBindGroup(1,scatterGroups[frame&1])
      pass.dispatchWorkgroups(...froxels.map(n=>Math.ceil(n/4)))
      pass.setPipeline(sumPipe);pass.setBindGroup(0,sumGroups[frame&1])
      pass.dispatchWorkgroups(Math.ceil(froxels[0]/8),Math.ceil(froxels[1]/8))
      pass.end()
      // Save only changed slots after the scatter pass has read both
      // densities. One extra byte per cell and no additional CPU upload.
      for(let i=0;i<last;i++)if(changed&(1<<i)){
        const origin=[i*slot[0],0,0]
        encoder.copyTextureToTexture({texture:density,origin},{texture:prior,origin},slots[i].volume.size)
      }
      before={viewProj:[...viewProj],eye:[...eye]}
      frame++;drawn=true
      return true
    },
    // What a column of froxels adds up to at its far end, for checks.
    async column(x,y){
      const read=device.createBuffer({size:256*froxels[2],usage:U.MAP_READ|U.COPY_DST}),encoder=device.createCommandEncoder()
      encoder.copyTextureToBuffer({texture:haze[2],origin:[x,y,0]},{buffer:read,bytesPerRow:256,rowsPerImage:1},[1,1,froxels[2]])
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const half=new Uint16Array(read.getMappedRange().slice(0)),o=(froxels[2]-1)*128
      read.destroy()
      const f=h=>{const e=h>>10&31,m=h&1023,s=h>>15?-1:1;return s*(e?e===31?Infinity:2**(e-15)*(1+m/1024):2**-14*m/1024)}
      return [0,1,2,3].map(c=>f(half[o+c]))
    },
    destroy(){noise?.destroy();for(const t of [prior,density,through,...haze])t.destroy();buffer.destroy()},
  }
  return api
}
