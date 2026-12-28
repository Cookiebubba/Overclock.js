// One field and gather runtime for meshes, analytic shapes and terrain.
import {positionWorld,normalWorld} from "../../node_modules/three/build/three.tsl.js"
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {cloudShadow} from '../lighting/cloud-shadow.js'
import {terrainShadow} from '../lighting/horizon.js'
import {leavesField} from './field-change.js'
import {fieldSky} from './field-sky.js'
import {gpuLight,lightLayout,updateMask,burstFrames} from './gpu-light.js'
import {gpuGather} from './gpu-gather.js'
import {volumeIrradiance,screenIrradiance,volumeLight,volumeCoordinates,openIrradiance} from './three-light.js'

class MirrorLight extends T.Light{
  constructor(screen,volume){super();this.screen=screen;this.volume=volume;this.isMirrorLight=true;this.type='MirrorLight'}
}
class MirrorLightNode extends T.AnalyticLightNode{
  setup(builder){
    const {screen,volume}=this.light,m=screen.mirror(positionWorld,normalWorld,volume.samplerOf(builder.material))
    builder.context.radiance?.addAssign(m.rgb.mul(m.a))
  }
}
// three 0.187 registers a light's node on the light; before it, with each
// renderer's library.
MirrorLight.registerNode?.(MirrorLightNode)
const registered=new WeakSet()

// Local transient sources have priority. Select the remaining lights in
// world space even when a scene has parented them to moving objects.
export function nearestLights(lights,eye,transients=[]){
  const local=[]
  for(const l of lights){
    if(!(l.intensity>0)||l.visible===false)continue
    const p=l.getWorldPosition?l.getWorldPosition(new T.Vector3()):l.position
    local.push({light:l,p,distance:p.distanceToSquared(eye)})
  }
  local.sort((a,b)=>a.distance-b.distance)
  return transients.concat(local.slice(0,16-transients.length).map(({light:l,p})=>({
    position:p.toArray(),reach:l.distance||12,colour:[l.color.r*l.intensity,l.color.g*l.intensity,l.color.b*l.intensity]
  })))
}

// How much to open the exposure where the light arriving at the eye is
// `share` of what the open sky gives: the square root of the shortfall,
// at most `most` times, never under one. A lane at a tenth of the open
// light is shown twice as bright (one stop), not ten times: the eye adapts in
// part, and the lane should still read as shade.
export const exposureGain=(share,{power=.5,most=2}={})=>!(share>0)?1:Math.min(most,Math.max(1,share**-power))

export function fieldLighting({renderer,scene,camera,tier,sun,fill,skyScale=2,follow=true,even=false,
  expose=false,gather=null,frame=null,screen:given=null,mirror=false,mirrorLight=false,matchSky=false,environment=false,probes='',rays='straight',taps='filtered'}){
  const device=renderer.backend.device
  const fallback=!gather?null:camera.isOrthographicCamera?'orthographic camera':!frame?'no depth source':
    device.limits.maxSampledTexturesPerShaderStage<=16?'texture limit':null
  const facing=probes.includes('facing'),probesSee=probes.includes('seen')
  const sky=fieldSky({scene,renderer,fill,matchSky,environment,skyScale})
  const towards=new T.Vector3(),last=new T.Vector3(),lit=new T.Color(),was=new T.Color(1e9,0,0),settle=60*tier.volumePhases
  const seen=new T.Matrix4()
  let gatherer=null,screen=fallback?null:given,shown=null,gathering=true
  let refreshInstances=null,replacements=0,relocations=0
  let newShot=false,shotResets=0
  let fields=null,light=null,volume=null,instances=[],busy=settle,close=0,quiet=0,steps=0,moves=0,slots=0,lamps=0,lastMask=0,lampKey='',paused=false
  let gain=1,wanted=1,share=null,metering=false,meter=null,reading=null,transients=[]
  // The caller provides a single, already remapped material table for
  // the mesh atlas, optional box rows and optional terrain.
  async function start({fields:provided,instances:placed=[],refresh=null,materials:all,usedSlots=all.length/8}){
    if(light)throw Error('Field lighting already started')
    if(!Number.isInteger(usedSlots)||usedSlots>254||usedSlots<0||usedSlots*8>all.length)
      throw RangeError('Invalid field material table')
    slots=usedSlots
    fields=provided
    instances=placed
    refreshInstances=refresh
    const encoder=device.createCommandEncoder()
    fields.build(encoder,instances,camera.position.toArray())
    device.queue.submit([encoder.finish()])
    const materials=device.createBuffer({size:all.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST})
    device.queue.writeBuffer(materials,0,all)
    const trace=gather&&!fallback
    if(trace)screen??=screenIrradiance(renderer,{filtered:taps!=='loads'})
    const worldLayout=lightLayout(device)
    const ready=gpuLight(device,{fields,materials,worldLayout,screen:false,phases:tier.volumePhases,reach:tier.reach,air:4,away:even?1:tier.volumeAway,airRays:even?64:tier.airRays,rays})
    // gather 'screen': probes on the frame's own depth, traced through the
    // frame and then the field; 'field': the same without the screen trace.
    // frame: the host's scene pass (its render target is what was drawn).
    // mirror: one reflection ray a pixel for surfaces that face up (wet
    // paving, water), read by src/render/reflection-field.js.
    const pending=trace?gpuGather(device,{light:ready,worldLayout,tile:tier.probeTile,reach:tier.reach,steps:gather==='field'?0:8,
      mirror:mirror?{steps:24,reach:80,up:.7,materialSky:mirrorLight}:null,allocate:screen.allocate,rays,text:fields.text}):null
    ;[light,gatherer]=await Promise.all([ready,pending])
    sky.update(light.light)
    light.light.facing=facing
    light.light.seen=probesSee
    volume=volumeIrradiance(renderer,light,fields,{screen})
    scene.add(volumeLight(renderer,volume))
    if(screen&&mirror&&mirrorLight){
      if(!MirrorLight.registerNode&&!registered.has(renderer.library)){renderer.library.addLight(MirrorLightNode,MirrorLight);registered.add(renderer.library)}
      scene.add(new MirrorLight(screen,volume))
    }
    return {light,volume,fields}
  }
  // Exposure adaptation: every few frames the constant term of the probe
  // nearest the eye is read back (three texels) and compared with the open
  // sky's; `gain` follows what exposureGain makes of it over about a second.
  const half=h=>{const e=h>>10&31,m=h&1023,s=h>>15?-1:1;return s*(e===0?m*2**-24:e===31?Infinity:(1+m/1024)*2**(e-15))}
  async function measure(){
    metering=true
    try{
      const site=relocations
      const {probes,levels}=light,p=camera.position.toArray()
      let level=-1,q=null
      for(let l=0;l<levels&&level<0;l++){
        const [ox,oy,oz,w]=fields.clip.origin[l],cell=w*4,at=p.map((v,a)=>(v-[ox,oy,oz][a])/cell)
        if(at.every(v=>v>=1.5&&v<=probes-1.5)){level=l;q=at.map(Math.floor)}
      }
      if(level<0)return
      meter??=device.createBuffer({size:256*3,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
      const encoder=device.createCommandEncoder()
      light.irradiance().forEach((texture,i)=>encoder.copyTextureToBuffer({texture,origin:[q[0],q[1],q[2]+level*probes]},{buffer:meter,offset:i*256,bytesPerRow:256},[1,1,1]))
      device.queue.submit([encoder.finish()])
      await meter.mapAsync(GPUMapMode.READ)
      const words=new Uint16Array(meter.getMappedRange().slice(0))
      meter.unmap()
      if(site!==relocations)return
      const held=[0,1,2].map(c=>half(words[c*128])*.886227),open=light.light.clear.a,lum=v=>v[0]*.2126+v[1]*.7152+v[2]*.0722
      // A probe that has not been traced yet says nothing.
      if(lum(held)>0&&lum(open)>0){share=lum(held)/lum(open);wanted=exposureGain(share)}
    }finally{metering=false}
  }
  // Pass up to eight transient lights as {position, range, radiance}.
  // They use the same format as worker probes. They
  // go ahead of the street lamps among the sixteen that bounce.
  // `from` names who sets them (particles, liquids): each keeps its own
  // list, and the brightest eight of them all are used.
  const sources=new Map()
  function setLights(inputs,from='spells'){
    if(!Array.isArray(inputs)||inputs.length>8)throw RangeError('Expected up to eight extra point lights')
    sources.set(from,inputs.map(({position,radiance,range})=>{
      if(![position,radiance].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||
         radiance.some(v=>v<0)||!(range>0&&Number.isFinite(range)))throw Error('Invalid light')
      return {position:position.slice(),reach:range,colour:radiance.slice()}
    }))
    const power=l=>l.colour[0]+l.colour[1]+l.colour[2]
    transients=[...sources.values()].flat().sort((a,b)=>power(b)-power(a)).slice(0,8)
  }
  // The gather of the frame drawn last, for the materials of the one about
  // to be drawn; then this frame's camera is kept for the next call.
  function look(pass){
    if(!gatherer)return
    const target=frame.renderTarget,backend=renderer.backend
    const depth=target?.depthTexture&&backend.get(target.depthTexture).texture,colour=target?.texture&&backend.get(target.texture).texture
    if(depth&&colour&&shown&&gathering){
      // The history follows a change of light within a few frames and
      // averages longer once nothing has changed for a while.
      gatherer.render(pass,{depth,colour,...shown,blend:busy>0||close>0?.25:quiet>settle?.04:.08})
      screen.sync(gatherer)
    }else screen.sync(null)
    camera.updateMatrixWorld()
    shown={view:camera.matrixWorldInverse.elements.slice(),projection:camera.projectionMatrix.elements.slice(),
      eye:camera.matrixWorld.elements.slice(12,15)}
  }
  // A new offline sequence may start inside the previous volume.
  // Give it the same rays and convergence time as a fresh capture.
  // Defer the rebuild until the latest instances and sun are known.
  function beginShot(){
    if(!light||!steps||paused)return
    newShot=true
    busy=settle
  }
  // Once a frame. lights: the scene's point lights; the nearest sixteen
  // that are lit bounce (unshadowed at the hit: a lamp behind a wall still
  // lights what a ray finds within its reach).
  function step(lights=[]){
    if(!light||paused)return
    camera.updateMatrixWorld()
    if(sun){
      towards.copy(sun.position).sub(sun.target.position).normalize()
      lit.copy(sun.color).multiplyScalar(sun.visible?sun.intensity:0)
    }else{towards.set(0,1,0);lit.setRGB(0,0,0)}
    // The sun volume is retraced only when the sun has really moved (half
    // a degree) or changed. A jump earns frames of full updates in
    // proportion to its size; the steps of a running clock earn none,
    // the rota below follows them.
    const angle=Math.acos(Math.min(1,towards.dot(last))),tint=(Math.abs(lit.r-was.r)+Math.abs(lit.g-was.g)+Math.abs(lit.b-was.b))/Math.max(1e-6,lit.r+lit.g+lit.b)
    if(angle>.009||tint>.02){
      last.copy(towards);was.copy(lit)
      light.setSun(towards.toArray(),lit.toArray())
      busy=even?settle:Math.max(busy,burstFrames(Math.max(angle,tint),settle));quiet=0
    }
    light.setClouds(cloudShadow(sun),terrainShadow(sun))
    const skyChange=sky.update(light.light)
    if(skyChange>.02){
      busy=even?settle:Math.max(busy,burstFrames(skyChange,settle))
      quiet=0
    }
    const eye=camera.position
    const near=nearestLights(lights,eye,transients)
    const key=near.map(l=>[...l.position,...l.colour,l.reach].map(v=>v.toFixed(1)).join()).join(';')
    if(key!==lampKey){
      lamps=near.length
      lampKey=key
      light.setLamps(near)
      quiet=0
      if(even)busy=Math.max(busy,settle>>2)
      else close=Math.max(close,settle>>2)
    }
    const pass=device.createCommandEncoder()
    const next=refreshInstances?.()
    const centre=follow?eye.toArray():null
    const relocate=follow&&leavesField(fields.clip,centre)
    let move=null
    if(next)instances=next
    if(relocate||newShot){
      // No level can carry any history. Build them together so the
      // first rays can already trace beyond the innermost cube.
      if(next)replacements++
      if(follow)fields.build(pass,instances,centre)
      else if(next||!fields.settled)fields.rebuild(pass,instances)
      light.reset()
      shown=null
      gatherer?.drop()
      if(relocate){moves+=light.levels;relocations++}
      if(newShot){newShot=false;shotResets++;close=0}
      steps=0
      gain=1;wanted=1;share=null
      busy=Math.max(busy,settle>>2)
      quiet=0
    }else{
      // One level a frame is brought up to date with the eye and with what
      // is placed. Its probes are carried by the exact change of origin.
      // Even a zero shift must retrace the sun and visibility bounds where
      // a tree appeared or disappeared.
      move=fields.follow(pass,instances,centre,{whole:follow==='whole',early:follow!=='whole'&&follow!=='once'})
      if(move){
        light.moved(move.level,move.shift)
        if(move.shift.some(Boolean))moves++
        if(move.changed){busy=Math.max(busy,settle>>2);quiet=0}
      }
    }
    // Every level every frame while the light settles after a jump (the
    // volume refreshes a share of its probes per update and feeds itself,
    // so it needs many updates); otherwise one level a frame in turn,
    // which also follows a running clock. Probes the eye cannot see wait
    // longer. Once nothing has changed for a while an update keeps more
    // of the old value, so that the noise of the rays averages out.
    // `even` is the schedule before gpu-14, for comparison: every probe
    // alike, all levels on every frame after any change and one frame in
    // four otherwise.
    const mask=even?(busy>0||steps%4===0?2**light.levels-1:0):updateMask(steps,light.levels,busy>0)|(close>0?3:0)
    steps++
    lastMask=mask
    busy--;close--;quiet++
    if(!mask&&!move){look(pass);device.queue.submit([pass.finish()]);return}
    seen.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    light.render(pass,{update:mask,viewProj:seen.elements,keep:quiet>settle&&!even?.9:.75})
    if(expose){
      if(steps%8===0&&!metering)reading=measure()
      gain+=(wanted-gain)*.03
    }
    volume.sync(pass,light.changed)
    look(pass)
    device.queue.submit([pass.finish()])
  }
  // The published field against the analytic twin at random voxels near
  // a surface: errors in voxels of the level.
  async function check(samples=1500){
    const {analyticDistance}=await import('./gpu-fields.js')
    const {size}=fields.clip,out=[]
    let seed=12345
    const rand=()=>(seed=(seed*1664525+1013904223)>>>0)/2**32
    for(let l=0;l<fields.clip.levels;l++){
      const bytes=await fields.readLevel(l),[ox,oy,oz,w]=fields.clip.origin[l],errors=[]
      let worst={error:0}
      for(let tries=0;errors.length<samples&&tries<samples*200;tries++){
        const x=Math.floor(rand()*size),y=Math.floor(rand()*size),z=Math.floor(rand()*size)
        const stored=bytes[((z*size+y)*size+x)*4]/255*16-2
        if(Math.abs(stored)>1.5)continue
        const want=analyticDistance([ox+(x+.5)*w,oy+(y+.5)*w,oz+(z+.5)*w],fields.boxes,fields.terrain,w)/w
        const e=Math.abs(stored-Math.max(-2,Math.min(14,want)))
        if(e>worst.error)worst={error:e,at:[ox+(x+.5)*w,oy+(y+.5)*w,oz+(z+.5)*w],stored,want}
        errors.push(e)
      }
      errors.sort((a,b)=>a-b)
      out.push({level:l,samples:errors.length,median:errors[errors.length>>1],p99:errors[Math.floor(errors.length*.99)],max:errors.at(-1),worst})
    }
    return out
  }
  // What scrolling has left in the field against a rebuild of every level
  // where it stands, in voxels: over = the most a scrolled voxel exceeds
  // the rebuilt one (the unsafe side: a ray would step too far), under =
  // the most it falls short.
  async function scrolled(){
    const before=[]
    for(let l=0;l<fields.clip.levels;l++)before.push(await fields.readLevel(l))
    const encoder=device.createCommandEncoder()
    fields.rebuild(encoder,instances)
    device.queue.submit([encoder.finish()])
    const out=[]
    for(let l=0;l<fields.clip.levels;l++){
      const after=await fields.readLevel(l),was=before[l]
      let over=0,under=0,differ=0,slots=0
      for(let i=0;i<after.length;i+=4){
        const d=was[i]-after[i]
        if(d>1||d<-1)differ++
        if(d>over)over=d
        if(-d>under)under=-d
        if(was[i+1]!==after[i+1]&&after[i]<32)slots++
      }
      out.push({level:l,over:+(over/255*16).toFixed(3),under:+(under/255*16).toFixed(3),differ,slots})
    }
    return out
  }
  // Irradiance the volume holds for a surface at p facing n, read back
  // from the GPU, beside what the same surface gets under the open sky.
  async function irradianceAt(p,n=[0,1,0]){
    const {probes,levels}=light,{size}=fields.clip
    let level=-1
    for(let l=levels-1;l>=0;l--)if(volumeCoordinates(p,n,fields.clip.origin[l],l,{size,probes,levels}).inside)level=l
    if(level<0)return null
    const [ox,oy,oz,w]=fields.clip.origin[level],cell=w*4
    const q=p.map((v,a)=>Math.floor(Math.min(probes-.5,Math.max(.5,(v+n[a]*cell*.5-[ox,oy,oz][a])/cell))))
    const buffer=device.createBuffer({size:256*3,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}),encoder=device.createCommandEncoder()
    light.irradiance().forEach((texture,i)=>encoder.copyTextureToBuffer({texture,origin:[q[0],q[1],q[2]+level*probes]},{buffer,offset:i*256,bytesPerRow:256},[1,1,1]))
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    const words=new Uint16Array(buffer.getMappedRange().slice(0))
    buffer.destroy()
    const half=h=>{const e=h>>10&31,m=h&1023,s=h>>15?-1:1;return s*(e===0?m*2**-24:e===31?Infinity:(1+m/1024)*2**(e-15))}
    const basis=[.886227,1.023327*n[1],1.023327*n[2],1.023327*n[0]],clear=light.light.clear
    return {level,probe:q,held:[0,1,2].map(c=>Math.max(0,basis.reduce((s,b,k)=>s+b*half(words[c*128+k]),0))),
      open:openIrradiance(clear,n),sun:light.light.sunColor,towards:light.light.sun}
  }
  // The resolved gather read back: per pixel of a layer the constant term
  // as irradiance (rgb), view depth, trust and samples; every `step`-th
  // pixel. For checks and pictures, not for a frame.
  async function gathered(step=4){
    const r=gatherer?.resolved
    if(!r)return null
    const [w,h]=r.half,row=Math.ceil(w*8/256)*256,buffer=device.createBuffer({size:row*h*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
    const encoder=device.createCommandEncoder()
    encoder.copyTextureToBuffer({texture:r.texture},{buffer,bytesPerRow:row},[w,h*4])
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    const words=new Uint16Array(buffer.getMappedRange()),nx=Math.floor(w/step),ny=Math.floor(h/step),out=new Float32Array(nx*ny*6)
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      const at=l=>((l*h+y*step)*row>>1)+x*step*4,o=(y*nx+x)*6
      for(let c=0;c<3;c++)out[o+c]=half(words[at(c)])*.886227
      for(let c=0;c<3;c++)out[o+3+c]=half(words[at(3)+c])
    }
    buffer.destroy()
    return {width:nx,height:ny,step,data:out,view:r.view,lens:r.lens}
  }
  // Drained time per gather in ms. Hold the frame loop first.
  async function gatherCost(rounds=20){
    const target=frame.renderTarget,backend=renderer.backend
    const depth=backend.get(target.depthTexture).texture,colour=backend.get(target.texture).texture
    const time=async encode=>{
      await device.queue.onSubmittedWorkDone()
      const start=performance.now()
      for(let i=0;i<rounds;i++){
        const encoder=device.createCommandEncoder()
        encode(encoder)
        device.queue.submit([encoder.finish()])
      }
      await device.queue.onSubmittedWorkDone()
      return +((performance.now()-start)/rounds).toFixed(3)
    }
    paused=true
    try{
      const idle=await time(()=>{})
      const traced=await time(encoder=>gatherer.render(encoder,{depth,colour,...shown}))
      screen.sync(gatherer)
      return {idle,gather:traced,...gatherer.stats}
    }finally{paused=false}
  }
  // GPU time of the pieces, in ms: a rebuild of every level where it
  // stands, and a lighting update with the sun volume retraced. Frames keep
  // rendering meanwhile, so these are upper bounds.
  async function cost(rounds=4){
    const centre=fields.clip.origin[0].slice(0,3).map(v=>v+fields.clip.size/2*fields.clip.origin[0][3])
    const time=async encode=>{
      await device.queue.onSubmittedWorkDone()
      const start=performance.now()
      for(let i=0;i<rounds;i++){
        const encoder=device.createCommandEncoder()
        encode(encoder)
        device.queue.submit([encoder.finish()])
      }
      await device.queue.onSubmittedWorkDone()
      return +((performance.now()-start)/rounds).toFixed(2)
    }
    paused=true
    const idle=await time(()=>{})
    const build=await time(encoder=>fields.build(encoder,instances,centre))
    const relit=await time(encoder=>{light.setSun(light.light.sun,light.light.sunColor);light.render(encoder)})
    const update=await time(encoder=>light.render(encoder))
    // The same with probes out of view waiting, and the steady rota (a level a frame).
    seen.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    const inView=await time(encoder=>light.render(encoder,{viewProj:seen.elements}))
    let turn=0
    const rota=await time(encoder=>light.render(encoder,{viewProj:seen.elements,update:updateMask(turn++,light.levels,false),keep:.9}))
    // The finest level moved two metres back and forth, with what the
    // lighting does for a move when no update is due.
    let flip=0
    let cpu=0
    const move=async(whole,lit=true)=>{
      cpu=0
      const gpu=await time(encoder=>{
        const start=performance.now()
        const m=fields.follow(encoder,instances,[centre[0]+(flip^=1)*2,centre[1],centre[2]],{whole})
        if(m&&lit){light.moved(m.level,m.shift);light.render(encoder,{update:false})}
        cpu+=performance.now()-start
      })
      return [gpu,+(cpu/rounds).toFixed(2)]
    }
    const scroll=await move(false,false),whole=await move(true,false),scrollLit=await move(false),wholeLit=await move(true)
    // Leave the level where the camera wants it and the probes started over.
    const encoder=device.createCommandEncoder()
    fields.build(encoder,instances,camera.position.toArray())
    device.queue.submit([encoder.finish()])
    light.reset()
    paused=false
    return {idle,build,levels:fields.clip.levels,relit,update,inView,rota,scroll,whole,scrollLit,wholeLit}
  }
  // Offline only. A queue fence alone can precede the JS callbacks
  // which publish a newly reduced sky or exposure measurement.
  const ready=()=>Promise.all([sky.ready(),reading])
  // The ground changed in play (gpu-fields.js, changeTerrain): seen from the
  // next steps on.
  const ground=(box,change)=>{fields?.changeTerrain(box,change)}
  return {start,step,setLights,ground,ready,beginShot,resetHistory(){shown=null;gatherer?.drop()},check,scrolled,cost,irradianceAt,gathered,gatherCost,
    // Offline captures ask before the first lighting step at a new eye.
    get relocating(){return !!(light&&follow&&!paused&&leavesField(fields.clip,camera.position.toArray()))},
    // What the host multiplies its exposure by (1 with &expose=off), and the light at the eye as a share of the open sky's.
    get skyWhite(){return sky.white},
    get gain(){return gain},get eyeShare(){return share},get started(){return !!light},get light(){return light},get volume(){return volume},get fields(){return fields},get gather(){return gatherer},
    // Materials read the volume alone while this is false.
    set gathering(v){gathering=!!v},get gathering(){return gathering},
    stats:()=>light&&{...sky.stats(),cloudShadow:light.stats.clouds,terrainShadow:light.stats.horizon,filters:{...volume.filters},facing,seen:probesSee,follow,even,expose,lamps,lastMask,
      fallback,traced:!!(gatherer&&gathering&&mirror),busy:Math.max(0,busy),close:Math.max(0,close),quiet,boxes:fields.stats.boxes,terrain:fields.stats.terrain,slots,moves,
      // Lists of placements that reached into the field, and those that did not.
      replacements:replacements+fields.stats.changes.reaching,retained:fields.stats.changes.lists-fields.stats.changes.reaching,relocations,shotResets,frame:light.stats.frame,origin:fields.clip.origin[0],
      fieldTiles:fields.stats.tiles,fieldForm:fields.stats.form,fieldMB:+(fields.stats.gpuBytes/2**20).toFixed(1),lightMB:+(light.stats.gpuBytes/2**20).toFixed(1),volumeMB:+(volume.bytes/2**20).toFixed(1),
      gather:gatherer&&{...gatherer.stats,MB:+(gatherer.stats.gpuBytes/2**20).toFixed(1)}}}
}
