import {shadowLayer} from './shadow-layer.js'
import {movingObject} from '../scene/motion.js'
import {shadowRegions,checkShadowColour,checkShadowDepth,shadowWindow,readShadowWindow} from './shadow-regions.js'
import {movingReceivers,shadowReceivers} from './receiver-volume.js'
import {shadowShift,shadowScroller,scrollerAhead,refillShadow,shadowPass,shadowStays,shadowAhead} from './shadow-scroll.js'
import {shadowCasters} from './shadow-casters.js'
import {ShadowRest} from './shadow-rest.js'
import {matricesAt} from './sun-grid.js'
import {visitOnly} from './three-adapter.js'
import {ShadowNode,Matrix4,PCFShadowMap,PCFSoftShadowMap} from "../../node_modules/three/build/three.webgpu.js"

// Unknown adapters stay on the stock node. The optional comparison
// bypasses the stability delay but still checks attachment compatibility.
export function shadowAdmission(profile,mode){
  if(mode==='off')return null
  if(mode==='regions')return {settle:3}
  if(mode==='cache')return {settle:0}
  return profile?.tier==='dedicated'&&!profile.isFallbackAdapter&&
    profile.vendor==='nvidia'&&profile.architecture==='turing'?{settle:3}:null
}

// Cache only stationary casters. The renderer still owns, samples and
// resizes its usual shadow map. No renderer method is patched permanently.
export class StaticShadowPage extends ShadowNode {
  constructor(light,moving=movingObject,{settle=0,envelopes,scroll=false,root=null}={}){
    super(light)
    this.moving=moving
    // The map that the others of the same sun lie around or within.
    this.root=root??this
    // Whether what moves over it need not be drawn in this frame.
    this.rest=new ShadowRest(this)
    this.envelopes=envelopes
    if(!Number.isInteger(settle)||settle<0)throw RangeError('Invalid shadow delay')
    this.settle=settle
    this.waited=0
    this.observed=new Matrix4()
    this.enabled=false
    this.valid=false
    this.page=null
    // The parts of the map, as [x, y, w, h], whose copy has been drawn anew
    // since it was put back.
    this.behind=[]
    this.transform=new Matrix4()
    this.hits=0
    this.misses=0
    this.scroll=scroll
    if(scroll)this.shifts={count:0,pixels:0,skipped:0}
    this.retain=true
    this.retained=0
    this.liveDraws=0
    this.disabled=false
    // Walk the scene once for all pieces of all maps (shadow-casters.js).
    this.listed=true
    // What the render in progress draws into the map: 'static' (the
    // stationary casters, for the page), 'moving' (only movers, over a
    // restored page) or null (everything, uncached). A caster that is
    // costly to prepare reads it in onBeforeRender and prepares only for
    // 'static' and null.
    this.pass=null
    shadowAhead.set(this.shadow.camera,(renderer,visit)=>this.ahead(renderer,visit))
  }
  // What somebody has to say who changes the world (changes.js), and besides
  // that 'whole': the view is another one, and the old map must not be seen
  // with it, also where maps are kept up to date a tile at a time; or
  // {camera, parts}: only that map, or these parts of it, were drawn with too
  // little.
  hear(news=true){
    if(!news)return
    if(news==='whole')this.invalidate(true)
    else if(news.camera)this.redraw(news.camera,news.parts)
    else if(news==='walked')this.walked()
    else if(!Array.isArray(news))this.invalidate()
    else{
      this.walked()
      if(news.length)this.invalidate(false,news)
    }
  }
  // An edit to the scene affects all projections. A moved projection
  // or a resized attachment only affects the page being rendered.
  invalidate(){this.resetPage();this.farPage?.invalidate();this.detailPage?.invalidate()}
  // The eye has gone on, and what stands still may look a little different
  // from there.
  walked(){this.invalidate()}
  resetPage(){this.valid=false;this.waited=0;this.pending=null;this.rest.end('map')}
  // The map of this camera was drawn with less than it needed, because the
  // list of its casters had no room yet (src/virtual). It alone is drawn
  // again, at once.
  redraw(camera){this.forCamera(camera).resetPage()}
  forCamera(camera){
    if(this.detailPage?.shadow.camera===camera)return this.detailPage
    return this.farPage?.shadow.camera===camera?this.farPage:this
  }
  stats(){
    const {hits,misses,liveDraws,retained}=this
    const stats={hits,misses,retained,bytes:this.page?.bytes??0,liveDraws,rest:this.rest.stats()}
    if(this.page)stats.storage=this.page.depthOnly?'depth':'both'
    if(this.layers)stats.layer={...this.layers,partial:!!this.page?.layer}
    if(this.shifts)stats.scroll={...this.shifts}
    if(this.scratch)stats.pendingBytes=stats.bytes
    if(this.envelopes){
      const spans=this.dirty?.regions()
      stats.restoreBytes=stats.bytes/2+(spans?spans.reduce((n,{size})=>n+size[0]*size[1]*4,0):stats.bytes/2)
      stats.colourCopies=spans?.length??1
    }
    return stats
  }
  async audit(device){
    if(!this.valid||!this.page)throw Error('Shadow page not ready')
    if(this.page.depthOnly)return {...await this.depthAudit(device),storage:'depth'}
    return checkShadowColour(device,this.page,()=>this.transfer(device,false))
  }
  async depthAudit(device){
    if(!this.valid||!this.page)throw Error('Shadow page not ready')
    const partial=!!this.page.layer
    const result=await checkShadowDepth(device,this.page)
    if(partial)result.partial=true
    return result
  }
  async depthWindow(device,options){
    if(!this.valid||!this.page)throw Error('Shadow page not ready')
    const region=shadowWindow(this.transform,this.page.size,options,this.shadow.camera.reversedDepth)
    return readShadowWindow(device,this.page.live[1],region)
  }
  discard(){
    this.resetPage()
    this.page?.scroller?.dispose()
    for(const t of this.page?.saved??[])t?.destroy()
    for(const t of this.scratch??[])t?.destroy()
    this.scratch=null
    this.page=null
    this.dirty=null
  }
  get savedUsage(){return this.scroll?GPUTextureUsage.TEXTURE_BINDING:0}
  // Of the same kind, for the wider and the finer map of the same sun.
  sibling(light){return new StaticShadowPage(light,this.moving,{root:this})}
  compatible(renderer){
    return this.enabled&&!this.disabled&&renderer.backend.isWebGPUBackend&&
      [PCFShadowMap,PCFSoftShadowMap].includes(renderer.shadowMap.type)&&
      this.light.isDirectionalLight&&this.shadow.camera.isOrthographicCamera&&
      !this.shadowMap.samples&&this.shadowMap.depth===1
  }
  // Its own small pipelines, asked for before it is drawn the first time.
  // Those of the wider and the finer map of the same sun are the same.
  // depth: the format of the map, as Three makes it.
  askPipelines(device,depth='depth24plus'){if(this.scroll)scrollerAhead(device,depth)}
  // What the map is drawn into: [colours, depth]. It may do without the first
  // (bare-shadows.js).
  attachments(backend){return [this.shadowMap.texture,this.shadowMap.depthTexture].map(t=>t?backend.get(t).texture:null)}
  allocate(backend,depthOnly){
    const live=this.attachments(backend)
    const usage=GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST
    if(this.shadowMap.texture&&!['rgba8unorm','bgra8unorm'].includes(live[0]?.format)||
       !['depth24plus','depth32float'].includes(live[1]?.format)||
       !live.every(t=>!t||t.width===this.shadowMap.width&&t.height===this.shadowMap.height&&
         t.depthOrArrayLayers===1&&t.sampleCount===1&&(t.usage&usage)===usage))return false
    const size=[live[1].width,live[1].height,1]
    const saved=live.map((t,i)=>depthOnly&&i===0?null:backend.device.createTexture({
      label:'Static directional '+t.format,size,format:t.format,usage:usage|this.savedUsage
    }))
    this.page={live,saved,size,depthOnly,bytes:size[0]*size[1]*(depthOnly?4:8)}
    if(this.scroll&&depthOnly)this.page.scroller=shadowScroller(backend.device,this.page)
    return true
  }
  transfer(device,save,saved=this.page.saved){
    const {size,live}=this.page
    const encoder=device.createCommandEncoder()
    for(let i=this.page.depthOnly?1:0;i<2;i++){
      const [source,target]=save?[live[i],saved[i]]:[saved[i],live[i]]
      const spans=i===0&&!save&&saved===this.page.saved?this.dirty?.regions():null
      if(spans){
        for(const {origin,size:extent} of spans)
          encoder.copyTextureToTexture({texture:source,origin},{texture:target,origin},extent)
      }else encoder.copyTextureToTexture({texture:source},{texture:target},size)
    }
    device.queue.submit([encoder.finish()])
  }
  drawPass(renderer,scene,pass){this.during(pass,()=>this.draw(renderer,scene,pass==='moving'?'moving':'still'))}
  draw(renderer,scene,half){
    const end=this.listed?visitOnly(renderer,scene,taken=>shadowCasters(scene,this.moving,this.render,taken)[half]):null
    try{renderer.render(scene,this.shadow.camera)}finally{end?.()}
  }
  during(pass,run){
    this.pass=pass
    if(!this.scroll)shadowStays.add(this.shadow.camera)
    shadowPass.set(this.shadow.camera,pass)
    try{run()}finally{this.pass=null;shadowPass.delete(this.shadow.camera)}
  }
  // The strip that is new where the map has only moved over what it shows.
  shift(renderer){
    const {shadow,shadowMap}=this
    return this.valid&&this.page?.scroller&&!this.threshold&&!shadow.camera.reversedDepth&&!renderer.shadowMap.transmitted&&
      shadowShift(this.transform,shadow.matrix,shadowMap.width,shadowMap.height)
  }
  // See shadowAhead. Not for a map that waits for the sun to come to rest,
  // or is drawn for it in stages.
  ahead(renderer,visit){
    if(!this.shadowMap||!this.compatible(renderer)||this.settle||this.threshold)return
    const {shadow}=this,{width,height}=shadow.mapSize,look=()=>visit(width,height)
    shadow.updateMatrices(this.light)
    const fresh=!this.valid||shadowReceivers(shadow.camera)!==this.receivers
    if(!fresh&&this.transform.equals(shadow.matrix)&&this.rest.holds(renderer))return
    this.rest.plan(renderer)
    if(fresh||!this.transform.equals(shadow.matrix)){
      const part=!fresh&&this.shift(renderer),still=()=>this.during('static',look)
      if(part)refillShadow(shadow.camera,part,still)
      else still()
    }
    this.during('moving',look)
  }
  // A partial save still leaves a complete map in the live target.
  // Reuse it across edits to the other casters. On the first unchanged
  // frame, finish and save the whole static page for ordinary hits.
  drawLayer(frame,draw,layer,reuse,promote){
    const {renderer,scene}=frame,{device}=renderer.backend
    const stats=this.layers??={fills:0,productive:0,reuses:0,promotions:0,skipped:0}
    if(reuse){
      this.transfer(device,false)
      if(!promote&&!layer.reused){
        stats.productive++
        layer.reused=true
      }
      stats.reuses++
      stats.skipped+=layer.meshes.size
    }else{
      renderer.setRenderObjectFunction((object,...args)=>{
        if(layer.meshes.has(object))draw(object,...args)
      })
      this.drawPass(renderer,scene,'static')
      this.transfer(device,true)
      stats.fills++
    }
    renderer.autoClear=false
    renderer.setRenderObjectFunction((object,...args)=>{
      if(!layer.meshes.has(object)&&!this.moving(object))draw(object,...args)
    })
    this.drawPass(renderer,scene,'static')
    if(promote)stats.promotions++
    else this.page.layer=layer
  }
  renderShadow(frame){
    const start=performance.now()
    this.render=frame.renderId
    try{return this.drawPage(frame)}finally{this.cpuMs=performance.now()-start}
  }
  // Takes what moved over the still casters away again. A page that knows
  // where that was can do so in parts.
  restore(device){this.transfer(device,false)}
  // A moving caster is about to be drawn over the page.
  mark(object){this.dirty?.mark(this.envelopes(object))}
  // Stage disjoint static caster lists against a single frozen projection.
  // Never expose partial depth or project a new matrix onto the old depth.
  advance(frame,draw){
    const {renderer,scene,frameId}=frame,{device}=renderer.backend
    const {shadow,light,page,active}=this
    if(!this.pending){
      const a=active.matrixWorld.elements,b=light.matrixWorld.elements
      if(!this.refresh||Math.hypot(a[12]-b[12],a[13]-b[13],a[14]-b[14])<this.threshold)return
      this.pending={matrixWorld:light.matrixWorld.clone(),target:light.target,turned:shadow.camera.up.clone(),targetMatrix:light.target.matrixWorld.clone()}
    }
    if(this.sliceFrame===frameId)return
    this.sliceFrame=frameId
    const second=this.pending.started
    this.scratch??=page.saved.map(t=>t&&device.createTexture({
      label:'Pending sun '+t.format,size:page.size,format:t.format,usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST
    }))
    // A partial list overwrites the live textures, even if the last
    // frame had no moving casters. Restore the old page before presenting.
    page.clean=false
    matricesAt(shadow,this.pending)
    if(second)this.transfer(device,false,this.scratch)
    renderer.autoClear=!second
    renderer.setRenderObjectFunction((o,...args)=>{
      if(!this.moving(o)&&(o.id&1)===Number(!!second))draw(o,...args)
    })
    this.drawPass(renderer,scene,'static')
    if(second){
      this.transfer(device,true)
      page.clean=true
      this.active=this.pending
      this.pending=null
      this.dirty=this.envelopes?shadowRegions(shadow.camera,...page.size):null
      this.misses++
    }else{
      this.pending.started=true
      this.transfer(device,true,this.scratch)
      this.dirty=null
    }
  }
  drawPage(frame){
    const {renderer,scene}=frame
    const {backend}=renderer
    if(!this.compatible(renderer)){
      this.discard()
      return super.renderShadow(frame)
    }
    const {shadow,shadowMap}=this
    shadow.updateMatrices(this.light)
    const receivers=shadowReceivers(shadow.camera)
    if(receivers!==this.receivers){
      this.receivers=receivers
      this.resetPage()
    }
    shadowMap.setSize(shadow.mapSize.width,shadow.mapSize.height,shadowMap.depth)
    // Ordinary PCF reads only depth. A transmitted shadow or a caller
    // requesting colour region checks still needs the colour attachment.
    const depthOnly=!shadowMap.texture||renderer.shadowMap.transmitted===false&&!this.envelopes&&!shadow.filterNode
    if(this.page&&(this.page.depthOnly!==depthOnly||this.page.size[0]!==shadowMap.width||this.page.size[1]!==shadowMap.height||
      this.attachments(backend).some((t,i)=>t!==this.page.live[i])))this.discard()
    const draw=renderer.getRenderObjectFunction(),clear=renderer.autoClear
    if(this.threshold&&this.valid&&this.active.targetMatrix.equals(this.light.target.matrixWorld)){
      try{
        this.advance(frame,draw)
      }finally{
        renderer.autoClear=clear
        renderer.setRenderObjectFunction(draw)
      }
      matricesAt(shadow,this.active)
      this.transform.copy(shadow.matrix)
    }
    const same=this.transform.equals(shadow.matrix)
    const changed=!this.valid||!same
    if(changed&&this.settle){
      // A staged sun can change direction during admission. Only focus
      // motion restarts its delay, or a running clock could never settle.
      this.valid=false
      const anchor=this.threshold?this.light.target.matrixWorld:shadow.matrix
      if(!this.observed.equals(anchor)){
        this.observed.copy(anchor)
        this.waited=0
      }
      if(this.waited<this.settle||this.observedFrame===frame.frameId){
        if(frame.frameId!==this.observedFrame){
          this.observedFrame=frame.frameId
          this.waited++
        }
        return super.renderShadow(frame)
      }
    }
    try{
      const previous=this.page?.layer
      // One or two edits followed by a hold barely reuse the split
      // and cost an extra static draw at rest. Count distinct refresh
      // frames, retaining the streak across a step of the light grid.
      if(this.page){
        if(!changed)this.page.refreshes=0
        else if(this.page.refreshFrame!==frame.frameId){
          this.page.refreshes=(this.page.refreshes??0)+1
          this.page.refreshFrame=frame.frameId
        }
      }
      if(changed||previous){
        const shift=!previous&&this.shift(renderer)
        this.resetPage()
        // Wait for a repeated projection. A continuously turning sun
        // would pay for a split every frame and never reuse the depth.
        const layer=this.page&&same&&(previous||this.page.refreshes>=3)&&
          depthOnly&&!this.scroll&&!this.threshold&&!this.settle&&!receivers&&
          !shadow.camera.reversedDepth&&this.retain&&shadowLayer(shadow.camera,scene,this.moving,previous)
        if(this.page){
          this.page.clean=false
          this.page.layer=null
        }
        renderer.setRenderObjectFunction((object,...args)=>{
          if(!this.moving(object))draw(object,...args)
        })
        if(shift){
          this.page.scroller.translate(shift)
          renderer.autoClear=false
          shift.skipped=0
          refillShadow(shadow.camera,shift,()=>this.drawPass(renderer,scene,'static'))
          this.shifts.count++
          this.shifts.pixels+=shift.pixels
          this.shifts.skipped+=shift.skipped
        }else if(layer&&(changed||layer===previous)){
          this.drawLayer(frame,draw,layer,layer===previous,!changed)
        }else this.drawPass(renderer,scene,'static')
        if(!this.page&&!this.allocate(backend,depthOnly)){
          this.disabled=true
          renderer.setRenderObjectFunction(draw)
          return super.renderShadow(frame)
        }
        if(!this.page.layer)this.transfer(backend.device,true)
        this.page.clean=!this.page.layer
        this.behind.length=0
        this.dirty=this.envelopes?shadowRegions(shadow.camera,shadowMap.width,shadowMap.height):null
        this.transform.copy(shadow.matrix)
        if(this.threshold)this.active={matrixWorld:this.light.matrixWorld.clone(),target:this.light.target,turned:shadow.camera.up.clone(),
          targetMatrix:this.light.target.matrixWorld.clone()}
        this.misses++
        this.valid=true
      }else{
        // With autoClear off, an empty moving pass leaves the static
        // attachments intact. Still look for movers each frame, so one can
        // appear, draw and disappear without leaving its old shadow.
        this.hits++
        const rests=this.rest.holds(renderer,this.render),kept=this.retain&&this.page.clean&&!this.behind.length
        if(kept)this.retained++
        if(rests){
          this.rest.rested++
          return
        }
        if(!kept){
          this.restore(backend.device)
          this.page.clean=true
        }
      }
      this.liveDraws=0
      renderer.autoClear=false
      renderer.setRenderObjectFunction((object,...args)=>{
        if(object.castShadow&&this.moving(object)){
          this.mark(object)
          this.page.clean=false
          this.liveDraws++
          draw(object,...args)
        }
      })
      this.rest.draw(renderer,scene,this.render,()=>this.drawPass(renderer,scene,'moving'),()=>this.chosenFor())
    }finally{
      renderer.autoClear=clear
      renderer.setRenderObjectFunction(draw)
    }
  }
  // What the eye sees, as whoever chooses moving casters for this map finds it.
  chosenFor(){
    let volume=null
    this.during('moving',()=>{volume=movingReceivers(this.shadow.camera)})
    return volume
  }
  dispose(){
    shadowAhead.delete(this.shadow.camera)
    this.discard()
    super.dispose()
  }
}
