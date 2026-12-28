import {DepthTexture,RenderTarget,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {StaticShadowPage} from './shadow-cache.js'
import {depthTarget} from './bare-shadows.js'
import {pipelineAhead,pipelineNow} from './pipeline-ahead.js'
import {shadowPieces,shadowTiles,shownCoarser} from './shadow-scroll.js'
import {keptMaps,matricesAt} from './sun-grid.js'
import {marksAhead,shadowMarks} from './shadow-marks.js'
import {ShadowLedger} from './shadow-ledger.js'
import {REST} from './shadow-rest.js'
import {readersAhead,shadowReaders} from './shadow-readers.js'

// Plants, stones and ground patches show other versions as the eye walks,
// so while it moves some still caster has always changed a little. Drawing
// the whole map again for that costs more than anything else in a forest.
// This page brings it up to date a piece at a time instead, and only where
// that shows: shadow-ledger.js keeps the books of what each part of it owes.
// The light itself never waits: when the map moves, what is newly exposed is
// drawn at once.
//
// The tiles of a map, the ones around the eye twice as often. In this order
// all of it is drawn in turn, whatever it owes, with `turns`.
export function tileOrder(n){
  const inner=[],outer=[]
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)(Math.min(x,y,n-1-x,n-1-y)>0?inner:outer).push([x,y])
  // Neighbours in the map are not neighbours in time.
  const step=[7,5,3].find(k=>outer.length%k)??1
  const order=[],every=outer.length/(2*inner.length)
  let k=0
  outer.forEach((_,i)=>{
    order.push(outer[i*step%outer.length])
    while(k<Math.floor((i+1)/every))order.push(inner[k++%inner.length])
  })
  return order
}

// A sun that moves on a little every frame leaves no map standing: each
// direction needs one of its own, and all three were drawn whole every time
//. So the map in use keeps the direction it was drawn for
// while the next one is made beside it, a tile at a time, and they change over
// when that is complete.
//
// How far the sun may go for one map: `step` takes the shadow of something
// twenty metres high four millimetres on, a sixth of a texel of the near map.
// (The real sun takes under three seconds for it.) The next map has as many
// tiles as the sun has come of its step. If that were more than one a frame
// for all maps together, the step is longer, up to `wide`, and only then there
// are more. The map in use is up to two steps behind. A light that gets
// further ahead of it than `most` has its maps drawn whole. `rest`: how long
// the lists of the last tiles may take to say that they had no room. late: a
// map that is so many tiles behind does not wait for the others.
const TURN={least:2e-5,step:2e-4,wide:5e-4,most:.002,rest:4,late:3},wanted=new Vector3()

// What a tile has to owe before it is drawn while the eye walks: square
// metres of its way times the share of the picture that reads the tile. calm:
// how many frames after the last step all that is still owed is drawn. lost:
// a picture that has become finer by this much may owe something again.
const OWED={enough:.5,calm:8,lost:1.05}
// How wide the near map is for which the lengths of the ledger are meant.
const USUAL=96

// Depth copies between textures are whole ones. A tile goes through a draw. In
// what it is read from it may lie by (x, y) texels further up and to the left,
// which is what the number of the instance says.
const keeping=format=>['Keep a sun map tile, '+format,device=>{
  const module=device.createShaderModule({label:'Sun map tile',code:`
    struct Corner{@builtin(position) at:vec4f,@location(0) @interpolate(flat) by:vec2u}
    @group(0) @binding(0) var depth:texture_depth_2d;
    @vertex fn corner(@builtin(vertex_index) i:u32,@builtin(instance_index) by:u32)->Corner{
      return Corner(vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,1.,1.),vec2u(by&0xffffu,by>>16u));
    }
    @fragment fn keep(c:Corner)->@builtin(frag_depth) f32{
      return textureLoad(depth,vec2u(c.at.xy)-c.by,0);
    }`})
  return {layout:'auto',vertex:{module,entryPoint:'corner'},fragment:{module,entryPoint:'keep',targets:[]},
    depthStencil:{format,depthWriteEnabled:true,depthCompare:'always'}}
},'Render']
function tileDepth(device,{live,saved,size}){
  const format=live[1].format,pipeline=pipelineNow(device,...keeping(format)),groups=new WeakMap()
  let next=null
  const read=texture=>{
    if(!groups.has(texture))groups.set(texture,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:texture.createView()}]}))
    return groups.get(texture)
  }
  // beside: in what is read each of them lies in the corner.
  function draw(target,source,rects,beside=false){
    const encoder=device.createCommandEncoder(),pass=encoder.beginRenderPass({label:'Sun map tile',colorAttachments:[],
      depthStencilAttachment:{view:target.createView(),depthLoadOp:'load',depthStoreOp:'store'}})
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,read(source))
    for(const [x,y,w,h] of rects){
      pass.setScissorRect(x,y,w,h)
      pass.draw(3,1,0,beside?x|y<<16:0)
    }
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  return {
    // A tile that was drawn beside the map goes into its copy, or into that of
    // the next one. The map itself gets it when it is put back.
    keep:(work,rect)=>draw(saved[1],work,[rect],true),
    aside(work,rect){draw(this.next,work,[rect],true)},
    back:rects=>draw(live[1],saved[1],rects),
    get next(){return next??=device.createTexture({label:'Next sun map',size,format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC})},
    adopt(){
      const encoder=device.createCommandEncoder()
      encoder.copyTextureToTexture({texture:next},{texture:saved[1]},size)
      device.queue.submit([encoder.finish()])
    },
    dispose(){next?.destroy();next=null}}
}

export class RollingShadowPage extends StaticShadowPage{
  // eye: the camera whose picture the maps are for. depth(): the depth of the
  // last one, on the card.
  constructor(light,moving,{grid=4,eye=null,depth=null,root=null,...options}={}){
    super(light,moving,{...options,settle:0,scroll:true})
    if(!Number.isSafeInteger(grid)||grid<1||grid>16)throw RangeError('Invalid number of sun map tiles')
    this.grid=grid
    // The map that speaks for all maps of the sun.
    this.root=root??this
    this.eye=eye
    this.depth=depth
    this.ledger=new ShadowLedger(grid)
    this.owed={...OWED}
    // Whether somebody owes something, and whether that depends on the eye.
    this.asks=this.walks=false
    this.resting=0
    // How coarse the picture was when nobody owed anything.
    this.settled=1
    this.chosen=null
    // Everything in turn, a tile of each map in every frame, as before.
    this.turns=false
    this.order=tileOrder(grid)
    this.at=0
    this.stale=0
    this.urgent=new Set()
    this.rolled=0
    this.next=null
    this.turned=0
    this.work=null
    // Where the sun was asked for last and for how many frames, and how far it
    // goes in one. What a map of it is good for: {step, wide}.
    this.sun=new Vector3()
    this.stood=this.pace=0
    this.good={step:TURN.step,wide:TURN.wide}
    this.making=null
    // Take away what moved only where it was (shadow-marks.js), and how
    // often that was enough.
    this.partly=true
    this.parted=0
    keptMaps.set(light,this)
  }
  get lag(){return TURN.most}
  // Called once a frame before the light is placed (sun-grid.js).
  turn(towards,place){
    wanted.copy(towards).normalize()
    const {used,next,page}=this,off=used?used.distanceTo(wanted):Infinity
    const way=this.sun.distanceTo(wanted)
    this.stood=way?0:this.stood+1
    this.pace+=.05*(Math.min(way,this.good.wide)-this.pace)
    this.sun.copy(wanted)
    if(next)next.frames++
    if(!this.valid||!page?.depthOnly||!this.enabled||this.disabled||off>TURN.most){
      this.used=(used??new Vector3()).copy(wanted)
      this.next=null
    }else if(next&&!next.todo.length&&next.rested>=TURN.rest){
      this.tools.adopt()
      this.transform.copy(next.matrix)
      // (Who reads it is about the same: the two lie nearly on each other.)
      next.ledger.read=this.ledger.read
      this.ledger=next.ledger
      this.root.asks=true
      page.clean=page.marked=false
      this.rest.end('sun')
      used.copy(next.towards)
      this.next=null
      this.turned++
    }else if(!next&&off>TURN.least){
      const towards=wanted.clone(),{light}=this
      place(towards)
      this.next={towards,matrixWorld:light.matrixWorld.clone(),target:{matrixWorld:light.target.matrixWorld.clone()},turned:light.shadow.camera.up.clone(),matrix:null,
        // (Few as they are, none has to give way to how much there is in it.)
        todo:[...new Set(this.order)].map(tile=>Object.assign([...tile],{fine:!this.root.turns})),frames:0,rested:0,ledger:null}
      this.next.tiles=new Set(this.next.todo)
    }
    place(this.used)
  }
  // All maps of the sun, the finest first.
  get maps(){return [this.detailPage,this,this.farPage].filter(p=>p?.ledger)}
  get step(){
    const {step,wide}=this.good
    return Math.min(wide,Math.max(step,this.pace*this.grid**2*this.maps.length))
  }
  // By how many tiles the next map is behind the sun. The others go where the
  // root's has gone, all at once, and are there before it goes on. A sun that
  // has stopped gets the maps for where it stands without haste.
  get late(){
    const {next,root}=this
    if(!next?.todo.length)return -1
    const {todo,tiles,towards,frames}=next,{step}=root,calm=1/root.maps.length
    const time=this===root?calm*Math.max(0,this.stood-root.owed.calm):frames*Math.max(calm,root.pace/step*tiles.size)
    return towards.distanceTo(this.sun)/step*tiles.size+time-(tiles.size-todo.length)
  }
  // The maps that draw a tile of their next one in this frame: the one that is
  // the furthest behind, and all that are far behind.
  turning(renderer){
    const {frame}=renderer.info
    if(this.making?.frame===frame)return this.making.maps
    const maps=new Set()
    this.making={frame,maps}
    let most=0,one=null
    for(const p of this.maps){
      const {late}=p
      if(late<0||!p.ready(renderer))continue
      if(late>=TURN.late)maps.add(p)
      if(late>=most){most=late;one=p}
    }
    if(one)maps.add(one)
    return maps
  }
  get savedUsage(){return GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT}
  askPipelines(device,depth='depth24plus'){
    super.askPipelines(device,depth)
    if(this.partly)marksAhead(device,depth)
    pipelineAhead(device,...keeping(depth))
    if(this.eye&&!this.turns)readersAhead(device,this.ledger.n)
  }
  // Of the same kind, for the wider and the finer map of the same sun.
  sibling(light){
    const page=new RollingShadowPage(light,this.moving,{grid:this.grid,root:this})
    page.ledger.rates=this.ledger.rates
    return page
  }
  // Where the eye is, and how many times coarser than asked for its picture.
  place(point){return point.setFromMatrixPosition((this.root.eye??this.light.target).matrixWorld)}
  get coarser(){return shownCoarser.get(this.eye)??1}
  // Something may look different, in these boxes if they are given. `whole`:
  // the view is another one, and nothing of the old map should be seen in it.
  invalidate(whole=false,boxes=null){
    const {ledger}=this,areas=boxes?.map(box=>ledger.area(this.shadow.camera,box))
    // Where a piece at a time still held the coarser ground, that lay over the
    // new one as large black patches.
    const leaps=boxes?.some((box,i)=>box.leap&&(this.root.turns||ledger.holds(areas[i])))
    if(whole||leaps||!this.valid||!this.page?.depthOnly){this.resetPage();this.next=null}
    else{
      this.stale=this.order.length
      if(ledger.change(areas)){
        this.root.asks=true
        // (It may be something that moves. Without boxes, it may also be that
        // the map was drawn with less than it needed.)
        if(boxes)this.rest.soon()
        else this.rest.end('news')
      }
      const next=this.next?.ledger
      next?.change(boxes?.map(box=>next.area(this.next.camera,box)))
    }
    this.farPage?.invalidate(whole,boxes);this.detailPage?.invalidate(whole,boxes)
  }
  // Nothing has changed but where the eye is. What stands still may look a
  // little different from there.
  walked(){
    if(this.turns)this.invalidate()
    else{this.walks=this.asks=true;this.resting=0}
  }
  // Tiles that were drawn with less than they needed go before all others.
  // Nobody should see them longer than it takes to hear of it.
  redraw(camera,parts=['whole']){
    const page=this.forCamera(camera)
    if(!page.valid||parts.includes('whole'))page.resetPage()
    else for(const part of parts){
      if(part==='strip'){page.stale=page.order.length;page.ledger.change();this.root.asks=true}
      else if(page.next?.tiles.has(part)){page.next.todo.push(part);page.next.rested=0}
      else page.urgent.add(part)
    }
  }
  discard(){
    super.discard()
    this.tools?.dispose();this.marks?.dispose();this.readers?.dispose()
    this.work?.dispose()
    this.tools=this.next=this.marks=this.readers=this.work=null
  }
  dispose(){
    if(keptMaps.get(this.light)===this)keptMaps.delete(this.light)
    super.dispose()
  }
  // page.marked: the marks tell where the map differs from its copy.
  restore(device){
    const {page,behind}=this
    if(!page.marked&&!(page.clean&&behind.length))super.restore(device)
    else{
      if(!page.clean){this.marks.putBack();this.parted++}
      if(behind.length)this.tools.back(behind)
    }
    behind.length=0
  }
  mark(object){
    super.mark(object)
    const tiles=object.userData.touchedTiles?.()
    if(tiles)this.touched?.add(tiles);else this.touched=null
  }
  drawPass(renderer,scene,pass){
    if(pass!=='moving')return super.drawPass(renderer,scene,pass)
    this.touched=new Set()
    this.page.marked=false
    super.drawPass(renderer,scene,pass)
    const {page,touched}=this
    if(!page.clean&&touched&&this.partly&&page.depthOnly)
      page.marked=(this.marks??=shadowMarks(renderer.backend.device,page)).take(touched)
  }
  during(pass,run){
    shadowPieces.add(this.shadow.camera)
    return super.during(pass,run)
  }
  // Can a tile of it be drawn? When the map itself has moved the usual way
  // deals with it.
  ready(renderer){
    const {shadow}=this
    if(!this.valid||!this.page?.depthOnly||!this.compatible(renderer)||renderer.reversedDepthBuffer||
      this.page.live[1]!==renderer.backend.get(this.shadowMap.depthTexture).texture)return false
    shadow.updateMatrices(this.light)
    return true
  }
  get still(){return this.transform.equals(this.shadow.matrix)}
  // Does any map of the sun owe something?
  owing(){
    if(this.coarser*this.owed.lost<this.settled){this.settled=this.coarser;this.asks=true}
    return this.asks
  }
  // The tile whose turn it is: {tile, next, urgent}, or null.
  due(renderer){
    const {next,root}=this,owes=root.turns?this.stale:root.owing()
    if(!(owes||this.urgent.size||next)||!this.ready(renderer))return null
    const {still}=this
    if(still)for(const tile of this.urgent){
      if(this.rect(tile))return {tile,next:null,urgent:tile}
      this.urgent.delete(tile)
    }
    if(next?.todo.length&&(root.turns||root.turning(renderer).has(this)))return {tile:next.todo[0],next}
    if(!owes||!still||next&&root.turns)return null
    const tile=root.turns?this.order[(this.at+1)%this.order.length]:root.choose(renderer).get(this)
    return tile?{tile,next:null}:null
  }
  // What each map of the sun draws again in this frame. While the eye walks
  // that is one tile of one of them, the one whose drawing mends the most, if
  // it mends enough. Once the eye has come to rest there is one in each frame
  // until nothing is owed. A map in which enough of the picture sees something
  // that has changed draws a tile of its own. A frame that draws one for the
  // sun has another one only if that mends twice as much.
  choose(renderer){
    const {frame}=renderer.info
    if(this.chosen?.frame===frame)return this.chosen.tiles
    const tiles=new Map(),{maps,owed}=this,turning=this.turning(renderer),calm=++this.resting>owed.calm,eye=this.place(new Vector3())
    this.chosen={frame,tiles}
    let most=turning.size?calm?Infinity:2*owed.enough:calm?0:owed.enough,one=null,left=false
    for(const p of maps){
      if(!p.ready(renderer)||!p.still||turning.has(p)){left=true;continue}
      p.attend(eye)
      const {score,news,x,y}=p.ledger.best(this.walks)
      if(!score)continue
      left=true
      // These need not give way to how much there is in them: they are few.
      if(news>=owed.enough)tiles.set(p,{x,y,fine:true,news:true})
      else if(score>=most){most=score;one=[p,{x,y,fine:true,news:false}]}
    }
    if(one)tiles.set(...one)
    if(calm&&!left){this.asks=false;this.settled=this.coarser}
    else this.count(renderer,maps)
    return tiles
  }
  // The ledger with the map where it is now.
  attend(eye){
    const {ledger,root}=this,{left,right,zoom}=root.shadow.camera
    ledger.unit=(right-left)/zoom/USUAL
    ledger.follow(this.shadow.camera,eye,root.coarser)
  }
  // The next map has books of its own, for its tiles are drawn at different
  // times.
  begin(next){
    const {left,right,top,bottom,zoom,matrixWorld}=this.shadow.camera,ledger=next.ledger=new ShadowLedger(this.grid)
    next.camera={left,right,top,bottom,zoom,matrixWorld:matrixWorld.clone()}
    ledger.rates=this.ledger.rates
    ledger.follow(next.camera,this.place(new Vector3()),this.root.coarser)
    ledger.open()
  }
  count(renderer,maps){
    const {eye}=this,depth=eye?.isPerspectiveCamera&&!eye.isArrayCamera&&renderer.backend.get(this.depth?.()??{}).texture
    if(!depth||depth.sampleCount>1||!maps.every(p=>p.ledger.known))return
    this.readers??=shadowReaders(renderer.backend.device,this.ledger.n)
    this.readers.look(depth,eye,maps.map(p=>({ledger:p.ledger,camera:p.shadow.camera,full:p.full??0})))
  }
  // Where a tile lies in the map: one of the grid, or one of the ledger's.
  rect(tile){
    const [w,h]=this.page.size,{grid}=this
    if(!Array.isArray(tile))return this.ledger.rect(tile,w,h)
    const [i,j]=tile,edge=(k,n)=>Math.round(k*n/grid),x=edge(i,w),y=edge(j,h)
    return [x,y,edge(i+1,w)-x,edge(j+1,h)-y]
  }
  // Runs with the camera on one tile, as large as that is.
  onTile({tile,next},run){
    const {shadow}=this,{camera}=shadow,[w,h]=this.page.size,rect=this.rect(tile)
    if(next)matricesAt(shadow,next)
    const {left,right,top,bottom}=camera,{x:mw,y:mh}=shadow.mapSize
    if(next&&!next.ledger)this.begin(next)
    Object.assign(camera,{left:left+(right-left)*rect[0]/w,right:left+(right-left)*(rect[0]+rect[2])/w,
      top:top-(top-bottom)*rect[1]/h,bottom:top-(top-bottom)*(rect[1]+rect[3])/h})
    camera.updateProjectionMatrix()
    // For whoever works out how large a caster is on the map.
    shadow.mapSize.set(rect[2],rect[3])
    shadowTiles.set(camera,tile)
    try{run(rect)}finally{
      shadowTiles.delete(camera)
      Object.assign(camera,{left,right,top,bottom})
      camera.updateProjectionMatrix()
      shadow.mapSize.set(mw,mh)
      if(next)shadow.updateMatrices(this.light)
    }
  }
  ahead(renderer,visit){
    const due=this.due(renderer)
    if(due){
      this.tell(due)
      this.onTile(due,([,,w,h])=>this.during('static',()=>visit(w,h)))
    }
    super.ahead(renderer,visit)
  }
  // A tile is drawn beside the map, so what moves over that can stay, but not
  // for as long as it might. One that was drawn with too little is seen at once.
  tell({tile,next,urgent}){
    if(next)return
    if(urgent)this.rest.end('tile')
    else this.rest.soon(tile.news===false?REST.tile:REST.news,'tile')
  }
  // Where it is drawn, for all maps of the sun.
  beside(w,h){
    const {work,shadowMap:{texture,depthTexture:{type,format}}}=this
    if(work?.width>=w&&work.height>=h)return work
    const size=[Math.max(w,work?.width??0),Math.max(h,work?.height??0)],depthTexture=new DepthTexture(...size,type)
    depthTexture.format=format
    depthTexture.name='Sun map tile'
    work?.dispose()
    // (Of the same kind as the map, or everything would be made ready for it anew.)
    return this.work=texture?new RenderTarget(...size,{depthTexture}):depthTarget(...size,depthTexture)
  }
  drawPage(frame){
    const {renderer}=frame,due=this.due(renderer)
    if(due)this.roll(frame,due)
    if(this.next&&!this.next.todo.length)this.next.rested++
    const {misses}=this,{count}=this.shifts
    super.drawPage(frame)
    if(this.misses>misses&&this.valid&&this.page.depthOnly){
      const {ledger}=this
      this.attend(this.place(new Vector3()))
      if(this.shifts.count===count){ledger.whole();ledger.change();this.root.asks=true}
    }
    // A map drawn all at once is gone over again in pieces (scene checker,
    // G6). There may have been no room for all of it in one draw, and what
    // the eye is shown after a cut settles in the next few frames, so the
    // first pieces have another turn. In a map that moved, what was out of
    // date now lies elsewhere.
    if(this.misses>misses){
      if(this.shifts.count===count)this.stale=this.order.length+4
      else if(this.stale||this.urgent.size)this.stale=this.order.length
      this.urgent.clear()
    }
  }
  roll({renderer,scene},due){
    const {backend}=renderer,{next,urgent}=due
    if(!next&&!urgent&&this.root.turns)this.at=(this.at+1)%this.order.length
    this.tools??=tileDepth(backend.device,this.page)
    this.tell(due)
    const draw=renderer.getRenderObjectFunction(),clear=renderer.autoClear,map=renderer.getRenderTarget()
    this.onTile(due,rect=>{
      const [,,w,h]=rect,work=this.root.beside(w,h)
      if(next)next.matrix??=this.shadow.matrix.clone()
      work.viewport.set(0,0,w,h);work.scissor.set(0,0,w,h);work.scissorTest=true
      renderer.autoClear=true
      renderer.setRenderObjectFunction((object,...args)=>{if(!this.moving(object))draw(object,...args)})
      renderer.setRenderTarget(work)
      try{
        this.drawPass(renderer,scene,'static')
        const {texture}=backend.get(work.depthTexture)
        if(next){
          this.tools.aside(texture,rect)
          next.todo.shift()
          next.ledger.follow(next.camera,this.place(new Vector3()),this.root.coarser)
          next.ledger.begun(due.tile)
        }else{
          this.tools.keep(texture,rect)
          this.behind.push(rect)
          if(urgent)this.urgent.delete(urgent)
          else if(this.stale)this.stale--
          if(!Array.isArray(due.tile))this.ledger.drew(due.tile)
        }
        this.rolled++
      }finally{
        renderer.setRenderTarget(map)
        renderer.autoClear=clear
        renderer.setRenderObjectFunction(draw)
      }
    })
  }
  stats(){return {...super.stats(),parted:this.parted,rolled:this.rolled,stale:this.root.turns?this.stale:this.ledger.waiting,urgent:this.urgent.size,tiles:this.order.length,turned:this.turned}}
}
