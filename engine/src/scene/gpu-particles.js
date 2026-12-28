import {particleShader,FLYING_FLOATS,SHOWN_FLOATS,LOOK_FLOATS,MAX_LOOKS,MAX_RECORDS,RECORD_BYTES,SIM_BYTES,ONCE} from './particle-wgsl.js'

// An effect in the shader's words (Look in particle-wgsl.js). Every part has
// a default, so a look names only what it changes.
//   speed: [slowest, fastest] m/s; spread: 0 along the emitter's direction
//   to 1 every way; inherit: share of the emitter's velocity;
//   radius: metres they start within; life: [shortest, longest] seconds;
//   drag: 1/s towards the wind; gravity: m/s2 down (negative rises);
//   force: m/s2 besides; turbulence: m/s2, of `swirl` whorls a metre;
//   size: [at birth, at death] metres; stretch: seconds of flight a streak spans;
//   colour, alpha: [at birth, at death]; glow: light given at birth, cooling
//   by the power `cool` of the life left; fade: [in, out] shares of the life;
//   collide: 'die', a bounce of 0..1, or none; lit: 0 shows its colour, 1 takes the light.
// A look already in the shader's words is copied as it is (so gpuParticles
// takes either; before gpu-75 it read a packed look as one with no parts
// named, and every part fell back to its default).
export function particleLook(look={},into=new Float32Array(LOOK_FLOATS)){
  if(look instanceof Float32Array){
    if(look.length!==LOOK_FLOATS)throw RangeError(`particleLook: a packed look has ${LOOK_FLOATS} numbers`)
    into.set(look)
    return into
  }
  const {speed=[1,2],spread=.2,inherit=0,radius=.05,life=[1,2],drag=0,gravity=0,force=[0,0,0],turbulence=0,swirl=1,
    size=[.1,.1],stretch=0,colour=[[1,1,1],[1,1,1]],alpha=[1,0],glow=[0,0,0],cool=1,fade=[.05,.3],collide=0,lit=1}=look
  const pair=v=>Array.isArray(v)?v:[v,v]
  const colours=Array.isArray(colour[0])?colour:[colour,colour]
  into.set([...pair(speed),spread,inherit,
    radius,...pair(life),drag,
    force[0],force[1]-gravity,force[2],turbulence,
    ...pair(size),stretch,swirl,
    ...colours[0],pair(alpha)[0],
    ...colours[1],pair(alpha)[1],
    ...glow,cool,
    ...pair(fade),collide==='die'?-1:Number(collide)||0,lit])
  return into
}

// The records of one frame in the shader's words. time: the frame's, in
// seconds; dt: seconds since the frame before; tick: seconds a step of the
// emitters lasts; cursor: the slot the next particle takes. Returns the
// particles they make and the cursor after them; at most `capacity` a frame.
export function packRecords(records,{time,dt,tick,cursor,capacity},into=new ArrayBuffer(MAX_RECORDS*RECORD_BYTES)){
  const f=new Float32Array(into),u=new Uint32Array(into)
  let total=0,taken=0
  for(const r of records){
    const count=Math.min(r.count,capacity)
    if(taken===MAX_RECORDS||total+count>capacity)break
    const o=taken*16
    f.set(r.position,o);f[o+3]=time-dt-(r.tick+1)*tick
    f.set(r.direction,o+4);f[o+7]=r.scale
    f.set(r.velocity,o+8);u[o+11]=count
    u[o+12]=r.seed;u[o+13]=(r.effect|(r.once?ONCE:0))>>>0;u[o+14]=(cursor+total)%capacity;u[o+15]=total
    total+=count;taken++
  }
  return {total,taken,cursor:(cursor+total)%capacity}
}

// light: a gpuLight (gpu-light.js) for shadows from the distance field, the
// irradiance volumes, the lamps and walls to hit; without one the particles
// take the sun and `ambient` alone. capacity: particles alive at once (the
// oldest make way). looks: what each effect of the system looks like, in
// the system's order. rate: the system's steps a second. relight: frames
// between a particle's looks at the light.
export async function gpuParticles(device,{light=null,capacity=65536,looks=[],rate=20,relight=8}={}){
  const U=GPUBufferUsage,C=GPUShaderStage.COMPUTE
  capacity=Math.ceil(capacity/64)*64
  if(looks.length>MAX_LOOKS)throw RangeError(`gpuParticles: ${MAX_LOOKS} effects at most`)
  const buffer=device.createBuffer({size:SIM_BYTES,usage:U.UNIFORM|U.COPY_DST})
  const lookBuffer=device.createBuffer({size:MAX_LOOKS*LOOK_FLOATS*4,usage:U.STORAGE|U.COPY_DST})
  const flying=device.createBuffer({size:capacity*FLYING_FLOATS*4,usage:U.STORAGE|U.COPY_SRC})
  const shown=device.createBuffer({size:capacity*SHOWN_FLOATS*4,usage:U.STORAGE|U.COPY_SRC})
  // The draw's arguments: six corners, and as many instances as are alive.
  const args=device.createBuffer({size:16,usage:U.STORAGE|U.INDIRECT|U.COPY_DST|U.COPY_SRC})
  const none=device.createBuffer({size:16,usage:U.COPY_SRC|U.COPY_DST})
  device.queue.writeBuffer(none,0,new Uint32Array([6,0,0,0]))
  device.queue.writeBuffer(args,0,new Uint32Array([6,0,0,0]))
  const spawnBuffer=device.createBuffer({size:MAX_RECORDS*RECORD_BYTES,usage:U.STORAGE|U.COPY_DST})
  const layout=entries=>device.createBindGroupLayout({entries:entries.map((e,binding)=>({binding,visibility:C,...e}))})
  const ro={buffer:{type:'read-only-storage'}},rw={buffer:{type:'storage'}}
  const simLayout=layout([{buffer:{type:'uniform'}},ro,rw,rw,rw,ro])
  const bareLayout=layout([{sampler:{}}])
  const code=light?light.bind.text(particleShader(true)):particleShader(false)
  const module=device.createShaderModule({code,label:'particles'})
  const info=await module.getCompilationInfo()
  const errors=info.messages.filter(m=>m.type==='error')
  if(errors.length)throw Error(`particles: ${errors.slice(0,3).map(m=>`${m.message} at "${code.split('\n')[m.lineNum-1]?.trim()}"`).join('; ')}`)
  const pipeLayout=device.createPipelineLayout({bindGroupLayouts:[light?light.bind.layout:bareLayout,simLayout]})
  const [spawnPipe,flyPipe]=await Promise.all(['particle_spawn','particle_fly'].map(entryPoint=>device.createComputePipelineAsync({layout:pipeLayout,compute:{module,entryPoint}})))
  const simGroup=device.createBindGroup({layout:simLayout,entries:[buffer,lookBuffer,flying,shown,args,spawnBuffer].map((b,binding)=>({binding,resource:{buffer:b}}))})
  const bareGroup=light?null:device.createBindGroup({layout:bareLayout,entries:[{binding:0,resource:device.createSampler()}]})

  const lookData=new Float32Array(MAX_LOOKS*LOOK_FLOATS)
  looks.forEach((l,i)=>particleLook(l,lookData.subarray(i*LOOK_FLOATS,(i+1)*LOOK_FLOATS)))
  device.queue.writeBuffer(lookBuffer,0,lookData)
  const data=new Float32Array(SIM_BYTES/4),words=new Uint32Array(data.buffer)
  const packed=new ArrayBuffer(MAX_RECORDS*RECORD_BYTES)
  let waiting=[],cursor=0,frame=0,made=0
  const api={
    shown,args,capacity,flying,
    // Particles made so far, and records that wait for a frame with room.
    get made(){return made},
    get waiting(){return waiting.length},
    look(i,look){
      if(!(i>=0&&i<MAX_LOOKS))throw RangeError('gpuParticles: effect')
      const part=particleLook(look,lookData.subarray(i*LOOK_FLOATS,(i+1)*LOOK_FLOATS))
      device.queue.writeBuffer(lookBuffer,i*LOOK_FLOATS*4,part)
    },
    // records: what the system's take() gave since the last frame. time, dt:
    // seconds; eye, wind (m/s), sun.direction (to the sun), sun.colour,
    // ambient: 3 floats; floor: a height nothing falls below. Call once a
    // frame, before the frame that draws `shown` is encoded.
    render(encoder,{records=[],time=0,dt=1/60,eye=[0,0,0],wind=[0,0,0],sun={direction:[0,1,0],colour:[1,1,1]},ambient=[.1,.1,.1],floor=-1e9}){
      if(records.length)waiting.push(...records)
      const {total,taken,cursor:after}=packRecords(waiting,{time,dt,tick:1/rate,cursor,capacity},packed)
      if(taken){
        device.queue.writeBuffer(spawnBuffer,0,packed,0,taken*RECORD_BYTES)
        waiting=waiting.slice(taken)
      }
      cursor=after;made+=total
      data.set(eye,0);data[3]=dt
      data.set(wind,4);data[7]=time
      data.set(sun.direction,8);data[11]=floor
      data.set(sun.colour,12);data[15]=relight
      data.set(ambient,16);data[19]=1/rate
      words.set([capacity,taken,total,frame],20)
      device.queue.writeBuffer(buffer,0,data)
      encoder.copyBufferToBuffer(none,0,args,0,16)
      const pass=encoder.beginComputePass()
      pass.setBindGroup(0,light?light.bind.group:bareGroup);pass.setBindGroup(1,simGroup)
      if(total){pass.setPipeline(spawnPipe);pass.dispatchWorkgroups(Math.ceil(total/64))}
      pass.setPipeline(flyPipe);pass.dispatchWorkgroups(capacity/64)
      pass.end()
      frame++
      return total
    },
    // How many are alive in the list drawn last, for checks.
    async live(){
      const read=device.createBuffer({size:16,usage:U.MAP_READ|U.COPY_DST}),encoder=device.createCommandEncoder()
      encoder.copyBufferToBuffer(args,0,read,0,16)
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const n=new Uint32Array(read.getMappedRange().slice(0))[1]
      read.destroy()
      return n
    },
    // The first `count` of the list drawn last: [x, y, z, radius, r, g, b, alpha, streak x, y, z, life spent] each.
    async list(count=16){
      const n=Math.min(count,capacity),read=device.createBuffer({size:n*SHOWN_FLOATS*4,usage:U.MAP_READ|U.COPY_DST}),encoder=device.createCommandEncoder()
      encoder.copyBufferToBuffer(shown,0,read,0,n*SHOWN_FLOATS*4)
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const all=new Float32Array(read.getMappedRange().slice(0))
      read.destroy()
      return Array.from({length:n},(_,i)=>[...all.subarray(i*SHOWN_FLOATS,(i+1)*SHOWN_FLOATS)])
    },
    bytes:capacity*(FLYING_FLOATS+SHOWN_FLOATS)*4,
    destroy(){for(const b of [buffer,lookBuffer,flying,shown,args,none,spawnBuffer])b.destroy()},
  }
  return api
}
