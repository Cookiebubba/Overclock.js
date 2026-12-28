import {SKY_BYTES,skyUpload} from './sky-uniform.js'
import {resolveShader} from './dag-wgsl.js'
import {sunShader,volumeShader,freeShader,probeShader,compositeShader,fogShader,fogSumShader,FOG_BYTES,PROBE_STEP,TILE} from './light-wgsl.js'
import {searchingRays,fieldText} from './field-wgsl.js'

// Which levels of the irradiance volume to update on a frame: all of them
// while the light is changing (`busy`), otherwise one a frame in turn, so
// that the cost is even and every level comes round each `levels` frames.
export const updateMask=(frame,levels,busy)=>busy?2**levels-1:1<<frame%levels
// Frames of full updates a jump of the light earns: none for a step the
// steady rota follows anyway (under `ignore`), all of `settle` for `whole`
// or more. Size is radians for the sun, a ratio for colours.
export const burstFrames=(size,settle,{ignore=0.02,whole=0.2}={})=>Math.round(settle*Math.min(1,Math.max(0,(size-ignore)/(whole-ignore))))
// The shader's test of whether the eye can see a probe (light-wgsl.js `seen`).
export function probeSeen(viewProj,p,margin){
  const c=[0,1,3].map(r=>viewProj[r]*p[0]+viewProj[r+4]*p[1]+viewProj[r+8]*p[2]+viewProj[r+12])
  return c[2]>-margin&&Math.abs(c[0])<c[2]+margin&&Math.abs(c[1])<c[2]+margin
}

// Fog slices are spaced by a constant ratio from `near` to `reach`
// (slice_distance and slice_index in light-wgsl.js).
export const sliceDistance=(z,{near,reach,slices})=>near*(reach/near)**(z/slices)
export const sliceIndex=(d,{near,reach,slices})=>Math.log(Math.max(d,near)/near)/Math.log(reach/near)*slices
// What a column of fog adds up to, front to back, from [r, g, b, extinction]
// per slice: the light scattered towards the eye and the share of the
// background that is left (fog_sum in light-wgsl.js).
export function fogSum(column,fog){
  const sum=[0,0,0]
  let through=1
  column.forEach((s,z)=>{
    const kept=Math.exp(-s[3]*(sliceDistance(z+1,fog)-sliceDistance(z,fog)))
    for(let c=0;c<3;c++)sum[c]+=through*s[c]*(1-kept)/Math.max(s[3],1e-6)
    through*=kept
  })
  return [...sum,through]
}

// The twins of pack_free and probe_open in light-wgsl.js.
// What a probe keeps for one of its eight sides: per axis, how far its ray
// along that axis went and how far along the axes the first thing on the
// diagonal with the next axis (x with y, y with z, z with x) lies, in
// cells; packed two to a half float.
export const packFree=(axis,pair)=>Math.floor(Math.min(63,Math.max(0,axis*32)))+64*Math.floor(Math.min(31,Math.max(0,pair*16)))
// The say a probe has at a point v cells from its place, on the side those
// numbers are for. texel: three packed values and the reach of the
// diagonal of all three axes.
export function probeOpen(texel,v){
  const a=v.map(Math.abs),axis=[0,1,2].map(i=>(texel[i]&63)/32),pair=[0,1,2].map(i=>(texel[i]>>6)/16)
  const unit=x=>Math.min(1,Math.max(0,x)),beyond=(d,c)=>unit((d-c)*4-.5)
  return a.reduce((w,x,i)=>w*unit((axis[i]-x)*4+.5)*(1-beyond(Math.min(x,a[(i+1)%3]),pair[i])),1)*(1-beyond(Math.min(...a),texel[3]))
}

const halton=(i,b)=>{let f=1,r=0;for(;i>0;i=Math.floor(i/b)){f/=b;r+=f*(i%b)}return r}

// Group zero has the same binding types for the field and the gather.
// The programs can compile together before any of the textures are ready.
export function lightLayout(device){
  const t3={viewDimension:'3d'},both=GPUShaderStage.COMPUTE|GPUShaderStage.FRAGMENT
  return device.createBindGroupLayout({entries:[
    {binding:0,visibility:both,buffer:{type:'uniform'}},{binding:1,visibility:both,texture:t3},{binding:2,visibility:both,sampler:{}},
    {binding:3,visibility:both,buffer:{type:'uniform'}},{binding:4,visibility:both,buffer:{type:'read-only-storage'}},
    {binding:5,visibility:both,texture:t3},{binding:6,visibility:both,texture:t3},{binding:7,visibility:both,texture:t3},{binding:8,visibility:both,texture:t3},
    {binding:9,visibility:both,buffer:{type:'read-only-storage'}},{binding:10,visibility:both,texture:t3},
    {binding:11,visibility:both,buffer:{type:'uniform'}},{binding:12,visibility:both,texture:{}},{binding:13,visibility:both,texture:{}},
    {binding:14,visibility:both,buffer:{type:'read-only-storage'}}]})
}

// scene: gpuScene, fields: gpuFields, materials: buffer of 8 floats per slot.
// screen false: only the sun visibility and irradiance volumes are kept
// and updated (no id buffer needed), for a caller that shades forward and
// samples the volume itself (src/scene/three-light.js).
// rays: 'plain' works each step of a ray out anew (gpu-gather.js).
export async function gpuLight(device,{scene,fields,materials,worldLayout=lightLayout(device),width=1,height=1,format='rgba8unorm',phases=4,tile=TILE,reach=200,mirror=true,screen=true,air=0,away=1,airRays=64,froxels=[128,72,48],rays='straight'}){
  const U=GPUBufferUsage,T=GPUTextureUsage,C=GPUShaderStage.COMPUTE,F=GPUShaderStage.FRAGMENT
  const {size,levels}=fields.clip,probes=size/PROBE_STEP
  const tiles=[Math.ceil(width/tile),Math.ceil(height/tile)]
  const text=code=>fieldText(code,fields.form),one=fields.form?.bytes===false?'rgba8unorm':'r8unorm'
  const fill=code=>text(rays==='plain'?searchingRays(code):code).replaceAll('@TILE@',String(Math.round(tile))).replaceAll('@REACH@',reach.toFixed(1))
  const tex=(size,format,usage,dimension='2d')=>device.createTexture({size,format,usage,dimension})
  const sunvis=tex([size,size,size*levels],one,T.TEXTURE_BINDING|T.STORAGE_BINDING,'3d')
  const blank=tex([1,1,1],'rgba8unorm',T.TEXTURE_BINDING,'3d')
  // The volume, and the scratch set an update writes before it is copied in.
  // What each probe sees on each of its eight sides (probe_free): four side by side, twice.
  const free=tex([probes*4,probes,probes*levels*2],'rgba16float',T.TEXTURE_BINDING|T.STORAGE_BINDING|T.COPY_SRC,'3d')
  const [irr,scratch]=[0,1].map(()=>[0,1,2].map(()=>tex([probes,probes,probes*levels],'rgba16float',T.TEXTURE_BINDING|T.STORAGE_BINDING|T.COPY_DST|T.COPY_SRC,'3d')))
  const sh=[0,1,2].map(()=>tex(tiles,'rgba16float',T.TEXTURE_BINDING|T.STORAGE_BINDING))
  const normals=tex([width,height],'rgba16float',T.TEXTURE_BINDING|T.RENDER_ATTACHMENT)
  const albedo=tex([width,height],'rgba8unorm',T.TEXTURE_BINDING|T.RENDER_ATTACHMENT)
  const history=[0,1].map(()=>tex([width,height],'rgba16float',T.TEXTURE_BINDING|T.RENDER_ATTACHMENT|T.COPY_SRC))
  // Fog: what each froxel scatters (two, for the history) and the sums along each column.
  const fogBuffer=device.createBuffer({size:FOG_BYTES,usage:U.UNIFORM|U.COPY_DST})
  const haze=screen?[0,1,2].map(()=>tex(froxels,'rgba16float',T.TEXTURE_BINDING|T.STORAGE_BINDING|T.COPY_SRC,'3d')):null
  const lightBuffer=device.createBuffer({size:240,usage:U.UNIFORM|U.COPY_DST})
  const skyBuffer=device.createBuffer({size:SKY_BYTES,usage:U.UNIFORM|U.COPY_DST})
  const updateSky=skyUpload(device.queue,skyBuffer)
  const lampBuffer=device.createBuffer({size:16*32,usage:U.STORAGE|U.COPY_DST})
  const viewBuffer=device.createBuffer({size:176,usage:U.UNIFORM|U.COPY_DST})
  const slab=(l,only)=>{const b=device.createBuffer({size:16,usage:U.UNIFORM|U.COPY_DST});device.queue.writeBuffer(b,0,new Uint32Array([l,only,0,0]));return b}
  const slabs=Array.from({length:levels},(_,l)=>slab(l,0)),carry=slabs.map((_,l)=>slab(l,1))
  const gpuBytes=SKY_BYTES+size**3*levels*(one==='r8unorm'?1:4)+probes**3*levels*8*14+(screen?width*height*(8+4+16)+tiles[0]*tiles[1]*24+froxels[0]*froxels[1]*froxels[2]*24:0)

  const t3={viewDimension:'3d'}
  const layout=entries=>device.createBindGroupLayout({entries:entries.map((e,binding)=>({binding,...e}))})
  const store=(format,viewDimension)=>({visibility:C,storageTexture:{format,access:'write-only',viewDimension}})
  const uniform=visibility=>({visibility,buffer:{type:'uniform'}})
  const sampled=(visibility,sampleType='float')=>({visibility,texture:{sampleType}})
  const sunLayout=layout([store(one,'3d'),uniform(C)])
  const freeLayout=layout([store('rgba16float','3d'),uniform(C)])
  const volumeLayout=layout([store('rgba16float','3d'),store('rgba16float','3d'),store('rgba16float','3d'),uniform(C)])
  const probeLayout=layout([uniform(C),sampled(C,'depth'),sampled(C),store('rgba16float','2d'),store('rgba16float','2d'),store('rgba16float','2d')])
  const compositeLayout=layout([uniform(F),sampled(F,'depth'),sampled(F),sampled(F),sampled(F),sampled(F),sampled(F),sampled(F),uniform(F),{visibility:F,texture:t3}])
  const fogLayout=layout([uniform(C),sampled(C,'depth'),sampled(C),uniform(C),{visibility:C,texture:t3},store('rgba16float','3d')])
  const fogSumLayout=layout([uniform(C),{visibility:C,texture:t3},store('rgba16float','3d')])
  // A failed module otherwise only says "invalid": report the first message.
  const compile=async(code,label)=>{
    code=fill(code)
    const module=device.createShaderModule({code,label})
    const error=(await module.getCompilationInfo()).messages.find(m=>m.type==='error')
    if(error)throw Error(`${label}:${error.lineNum}:${error.linePos} ${error.message} | ${code.split(String.fromCharCode(10))[error.lineNum-1]}`)
    return module
  }
  const pipe=async(second,code,entryPoint)=>device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[worldLayout,second]}),
    compute:{module:await compile(code,entryPoint),entryPoint}})
  const compositeModule=screen?await compile(compositeShader,'composite'):null,resolveModule=screen?await compile(resolveShader,'surface'):null
  const [sun,volume,box,probe,scatter,sum,composite,surface]=await Promise.all([pipe(sunLayout,sunShader,'sun_visibility'),pipe(volumeLayout,volumeShader,'update_probe'),pipe(freeLayout,freeShader,'probe_free'),
    ...(!screen?[]:[pipe(probeLayout,probeShader,'trace_probe'),pipe(fogLayout,fogShader,'fog_scatter'),
    device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[fogSumLayout]}),compute:{module:await compile(fogSumShader,'fog_sum'),entryPoint:'fog_sum'}}),
    device.createRenderPipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[worldLayout,compositeLayout]}),
      vertex:{module:compositeModule,entryPoint:'vertex'},fragment:{module:compositeModule,entryPoint:'fragment',targets:[{format},{format:'rgba16float'}]}}),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module:resolveModule,entryPoint:'vertex'},
      fragment:{module:resolveModule,entryPoint:'surface',targets:[{format:'rgba16float'},{format:'rgba8unorm'}]}})])])
  const group=(l,resources)=>device.createBindGroup({layout:l,entries:resources.map((r,binding)=>({binding,resource:r instanceof GPUBuffer?{buffer:r}:r}))})
  const view=t=>t.createView()
  const world=(vis,open=free,cover=albedo,region=albedo)=>group(worldLayout,[fields.clipBuffer,fields.fieldView,fields.bilinear,lightBuffer,materials,view(vis),...irr.map(view),lampBuffer,view(open),skyBuffer,view(cover),view(region),fields.openBuffer])
  // The pass that writes the free boxes cannot also have them bound to read.
  const sunWorld=world(blank),freeWorld=world(sunvis,blank)
  // The light can be prepared before the sky. Rebind only when the
  // actual texture changes. Passing a cloud writes new rows alone.
  let lit=world(sunvis),clouds,horizon
  function setClouds(next,region){
    if(next===clouds&&region===horizon)return
    if(next?.texture!==clouds?.texture||region?.texture!==horizon?.texture)
      lit=world(sunvis,free,next?.texture,region?.texture)
    clouds=next;horizon=region
    updateSky(light.environment,light.clear,clouds?.rows,horizon?.grid)
  }
  const freeGroups=slabs.map(slab=>group(freeLayout,[view(free),slab]))
  const sunGroups=slabs.map(slab=>group(sunLayout,[view(sunvis),slab]))
  // Per level, update normally or trace just the new probes on a move.
  const volumeGroups=slabs.map((s,l)=>[s,carry[l]].map(b=>group(volumeLayout,[...scratch.map(view),b])))
  const probeGroup=screen&&group(probeLayout,[viewBuffer,scene.views.depth,view(normals),...sh.map(view)])
  const compositeGroups=screen&&[0,1].map(old=>group(compositeLayout,[viewBuffer,scene.views.depth,view(normals),view(albedo),...sh.map(view),view(history[old]),fogBuffer,view(haze[2])]))
  // Froxels of frame f go to haze[f & 1], with the other as their history.
  const fogGroups=screen&&[0,1].map(now=>group(fogLayout,[viewBuffer,scene.views.depth,view(normals),fogBuffer,view(haze[now^1]),view(haze[now])]))
  const fogSumGroups=screen&&[0,1].map(now=>group(fogSumLayout,[fogBuffer,view(haze[now]),view(haze[2])]))
  const g=scene?.gpu
  const surfaceGroup=screen&&device.createBindGroup({layout:surface.getBindGroupLayout(0),entries:[g.frame,g.clusters,g.instances,g.visible,g.geometry]
    .map((buffer,binding)=>({binding,resource:{buffer}})).concat([{binding:5,resource:scene.views.ids},{binding:6,resource:{buffer:materials}}])})

  const light={sun:[0.45,0.75,0.35].map(v=>v/Math.hypot(0.45,0.75,0.35)),sunColor:[5,4.65,4.1],zenith:[0.35,0.5,0.8],horizon:[0.75,0.8,0.85],ground:[0.12,0.11,0.1],
    // facing: a surface takes its light only from the probes on its own side (irradiance_facing in light-wgsl.js).
    facing:false,
    // seen: a surface takes its light only from the probes that see it (probe_free, probe_open in light-wgsl.js).
    seen:false}
  // density: extinction per metre at and below `base` (0: no fog), thinning by `falloff` per metre above it; g: forward scattering.
  const fog={density:0,falloff:0.04,base:0,albedo:[1,1,1],g:0.6,near:0.5,reach:Math.min(reach,300),keep:0.9}
  const fogData=new Float32Array(FOG_BYTES/4),fogWords=new Uint32Array(fogData.buffer)
  let before=null,foggy=false
  const lightData=new Float32Array(60),lightWords=new Uint32Array(lightData.buffer),shifts=new Int32Array(lightData.buffer,112,16)
  let lampCount=0
  const viewData=new Float32Array(44),viewWords=new Uint32Array(viewData.buffer)
  const every=2**levels-1
  let frame=0,first=0,old=0,sunDirty=every,fresh=true,shifted=0,changed=0,boxed=0,stale=every
  const boxes=new Uint32Array(levels)   // how many times each level's probes have looked round them
  const turns=new Uint32Array(levels)
  const zero=new Uint16Array(probes*probes*probes*levels*4)
  // Call when the field was rebuilt (its origin may have moved) or to start over.
  function reset(){
    for(const texture of irr)
      device.queue.writeTexture({texture},zero,{bytesPerRow:probes*8,rowsPerImage:probes},[probes,probes,probes*levels])
    // Start the same sequence of rays and phases at a new site.
    // Keep the lifetime counter reported to the host.
    first=frame;turns.fill(0);shifts.fill(0);shifted=0
    sunDirty=every;fresh=true;boxed=0;stale=every
  }
  // The field's level l was rebuilt `shift` voxels from where it was
  // (gpuFields.follow): its probes keep their state and its sun
  // visibility is traced again.
  function moved(l,shift){
    for(let a=0;a<3;a++)shifts[l*4+a]+=Math.round(shift[a]/PROBE_STEP)
    sunDirty|=1<<l
    shifted|=1<<l
    stale|=1<<l
  }
  function setSun(direction,colour){
    const l=Math.hypot(...direction)
    light.sun=direction.map(v=>v/l)
    if(colour)light.sunColor=colour
    sunDirty=every
  }
  // Up to 16 point lights: {position, reach, colour}. They light pixels
  // (with a field shadow) and every traced hit, so they bounce.
  function setLamps(list){
    const data=new Float32Array(16*8)
    list.slice(0,16).forEach((l,i)=>data.set([...l.position,l.reach,...l.colour,0],i*8))
    device.queue.writeBuffer(lampBuffer,0,data)
    lampCount=Math.min(16,list.length)
  }
  reset()
  // After scene.render in the same encoder. `target` is the canvas view.
  // `still` false drops the gather's history (the camera moved).
  // update: true for every level of the volume, false for none, or a mask
  // of levels (updateMask). A level that moved and is not updated has its
  // overlapping probes carried over. New probes trace on entry.
  // keep: how much of its old value an updated probe
  // holds on to. With a viewProj, probes out of view wait `away` times longer.
  function render(encoder,{viewProj,invViewProj,eye,mode=20,target,still=true,update=true,keep=0.75}={}){
    const mask=update===true?every:update?update&every:0
    lightData.set([...light.sun,1,...light.sunColor,1,...light.zenith,1,...light.horizon,1,...light.ground,(light.facing?1:0)+(light.seen?2:0)])
    // Fog reads the volume in open air, so those probes must be kept up while there is any.
    lightWords.set([frame-first,probes,viewProj?away:1,phases,lampCount,screen&&fog.density>0?Math.max(air,4):air,airRays],20)
    lightData[27]=keep
    for(let l=0;l<levels;l++)shifts[l*4+3]=mask>>l&1?turns[l]++:0
    if(viewProj)lightData.set(viewProj,44)
    updateSky(light.environment,light.clear,clouds?.rows,horizon?.grid)
    device.queue.writeBuffer(lightBuffer,0,lightData)
    if(screen){
      viewData.set(viewProj,0);viewData.set(invViewProj,16);viewData.set(eye,32);viewWords[35]=mode
      viewData.set([width,height,Math.floor(halton(frame%64+1,2)*tile),Math.floor(halton(frame%64+1,3)*tile),still&&!fresh?0.1:1,mirror?1:0],36)
      device.queue.writeBuffer(viewBuffer,0,viewData)
    }
    const draw=(pipeline,groups,attachments)=>{
      const pass=encoder.beginRenderPass({colorAttachments:attachments.map(view=>({view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}))})
      pass.setPipeline(pipeline);groups.forEach((b,i)=>pass.setBindGroup(i,b));pass.draw(3);pass.end()
    }
    const run=(pipeline,groups,...count)=>{
      const pass=encoder.beginComputePass()
      pass.setPipeline(pipeline);groups.forEach((b,i)=>pass.setBindGroup(i,b));pass.dispatchWorkgroups(...count);pass.end()
    }
    if(screen){
      // The froxels keep their history only while there was fog last frame too.
      const on=fog.density>0
      fogData.set(before?.viewProj??viewProj,0);fogData.set(before?.eye??eye,16);fogData[19]=fog.near
      fogWords.set([...froxels,frame],20)
      fogData.set([on?fog.density:0,fog.falloff,fog.base,fog.reach,...fog.albedo,fog.g,foggy&&before?fog.keep:0],24)
      device.queue.writeBuffer(fogBuffer,0,fogData)
      before={viewProj:Float32Array.from(viewProj),eye:[...eye]}
      foggy=on
    }
    if(screen)draw(surface,[surfaceGroup],[view(normals),view(albedo)])
    if(sunDirty){
      const n=Math.ceil(size/4)
      for(let l=0;l<levels;l++)if(sunDirty>>l&1)run(sun,[sunWorld,sunGroups[l]],n,n,n)
      sunDirty=0
    }
    // A level's update reads the volume and writes the scratch set, which
    // is then copied in: the next level's rays already see it.
    changed=mask|shifted
    // What the probes of a level see follows its field: again only when
    // that was rebuilt or moved, and before any probe is read through it.
    if(!light.seen){boxed=0;stale=every}
    else for(let l=0;l<levels;l++)if(stale>>l&1){
      const n=Math.ceil(probes/4);run(box,[freeWorld,freeGroups[l]],n,n,n)
      boxed|=1<<l;stale&=~(1<<l);boxes[l]++
    }
    for(let l=0;l<levels;l++)if(changed>>l&1){
      run(volume,[lit,volumeGroups[l][mask>>l&1?0:1]],probes,probes,probes)
      const origin=[0,0,l*probes]
      scratch.forEach((texture,i)=>encoder.copyTextureToTexture({texture,origin},{texture:irr[i],origin},[probes,probes,probes]))
    }
    shifts.fill(0);shifted=0
    if(screen&&foggy){
      run(scatter,[lit,fogGroups[frame&1]],...froxels.map(n=>Math.ceil(n/4)))
      const pass=encoder.beginComputePass()
      pass.setPipeline(sum);pass.setBindGroup(0,fogSumGroups[frame&1]);pass.dispatchWorkgroups(Math.ceil(froxels[0]/8),Math.ceil(froxels[1]/8));pass.end()
    }
    if(screen){
      run(probe,[lit,probeGroup],tiles[0],tiles[1])
      draw(composite,[lit,compositeGroups[old]],[target,view(history[old^1])])
      old^=1
    }
    fresh=false
    frame++
  }
  // The gather of the last frame: irradiance per pixel, alpha 1 where there is a surface.
  // The fog a column of froxels adds up to at its far end: [r, g, b] scattered towards the eye and the share of the background left.
  async function fogColumn(x,y){
    const buffer=device.createBuffer({size:8,usage:U.COPY_DST|U.MAP_READ}),encoder=device.createCommandEncoder()
    encoder.copyTextureToBuffer({texture:haze[2],origin:[x,y,froxels[2]-1]},{buffer},[1,1,1])
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    const half=h=>{const e=h>>10&31,m=h&1023,s=h>>15?-1:1;return s*(e===0?m*2**-24:e===31?Infinity:(1+m/1024)*2**(e-15))}
    const out=[...new Uint16Array(buffer.getMappedRange())].map(half)
    buffer.destroy()
    return out
  }
  return {render,reset,moved,setSun,setClouds,setLamps,light,fog,
    // Group 0 of any pass that traces the lit field (light-wgsl.js `world`), and
    // that pass' shader written for the form of the field.
    bind:{layout:worldLayout,text,get group(){return lit}},fogColumn,froxels,gather:()=>history[old],irradiance:()=>irr,free:()=>free,probes,levels,
    // Levels of the volume the last render wrote.
    get changed(){return changed},
    // Levels whose free boxes are written (0 while light.seen is off).
    get boxed(){return boxed},boxes,get stats(){return {clouds:!!clouds,horizon:!!horizon,gpuBytes,probes,tiles,frame,tile,reach,mirror,phases,air,away,airRays}}}
}
