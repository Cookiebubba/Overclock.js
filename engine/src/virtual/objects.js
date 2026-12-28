// Virtual geometry in a Three scene: one draw a material for the eye and
// for every shadow map, whatever is placed and in whatever versions.
//
//   const world=await virtualObjects(renderer,{scene,camera})
//   const rock=await world.model([{geometry,material}])
//   const some=world.place(rock,{matrices})   // sixteen floats an object
//   world.remove(some)
//
// Nothing of it is in the scene. It takes part in every picture of it, that
// of a camera or a shadow map (takePart in three-adapter.js): the choice for
// that camera is made then, on the card. With that for the eye go those for
// the shadow maps the frame is going to draw, as far as they are known by
// then, for all of them together cost little more than one (shaders.js).
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {answerAs,answersOf,askedBy,compiling,compileFor,drawAnswers,drawnAs,drawnInto,drawRecords,drawsAgain,freeVertices,pausePass,placeInOrder,recordingPass,speakFor,takePart,thrownAway} from '../render/three-adapter.js'
import {visibilityProjection,lensShifted} from '../render/history.js'
import {perRender} from '../render/per-render.js'
import {motionOf} from '../render/placement-motion.js'
import {shadowReceivers,movingReceivers} from '../render/receiver-volume.js'
import {shadowPass,shadowRegion,shadowStays,shadowPieces,shadowTiles,shadowAhead,shadowResting,shownCoarser} from '../render/shadow-scroll.js'
import {movingObject} from '../scene/motion.js'
import {plantShadowCutout} from '../render/plant-cutout.js'
import {detailRadius} from '../render/detail.js'
import {BLOCKS,DRAW_EYE,DRAW_SUN,DRAW_FACES,DRAW_BESIDE,CASTERS,DEEP,LAMPS,MOVING,NO_SHADOW,ONLY_MOVING,ONLY_STILL,OWN_WORDS,PAIRED,PARTED,PLANES,POSED,SETS,STILL,FRONT,FRONT_CASTS,FACES_CAST,FRONT_RECORDED,FRONT_CASTS_RECORDED,FACES_CAST_RECORDED,BOTH_RECORDED,BOTH_CAST_RECORDED,BOTH_CAST,BOTH,OTHER,TOUCHES} from './shaders.js'
import {serveVirtual} from './hooks.js'
import {asksOf,askersOf,casts,ofEach,told,HOLES,ITSELF,LOCAL,MIRROR,SHUT,SO_FAR,WHERE} from './asks.js'
import {cutOf} from './changes.js'
import {adopt,follow,boundTo,stands,vertexNodes,depthFirst,depthOnly,afterDepth,shapeOnly,showsPicture,recordFallback,recordOnly} from './nodes.js'
import {canBeSieved,canPay,hiddenFallback,hiddenParts,hiddenPipelines,partBoxes,MOST_BINS,MOST_MOTIONS} from './hidden-parts.js'
import {surfaceLight} from '../render/surface-light.js'
import {plainPerspective} from '../render/depth-pyramid.js'
import {isLeaf} from '../render/leaf.js'
import {plainAttribute,MORPH} from './table.js'
import {stretchOf} from '../mesh-numbers.js'
import {virtualScene,firstIndirect} from './scene.js'
import {layersOf,WILD} from './layers.js'
import {cooking,cookVirtual,cooked,drawing as drawers,wake} from './cook.js'
import {inTurns} from './turns.js'
import {looksOf} from './looks.js'

// Those of a list that nobody uses besides. (A model can name one twice: two
// of its parts may be of one material.)
export const onlyHere=(list,users)=>[...new Set(list)].filter(i=>users(i)===list.filter(j=>j===i).length)
// What bends without saying how far it has come.
const UNTOLD={}

// scene: whose pictures it is in; world.drawIn(scene) says so later.
// camera: the observer, whose picture decides the detail; the last camera
// that is not a shadow's when none is given. tau: pixels of error allowed.
// pieces: how much a difference between loose pieces counts beside that in
// one of a crowd, as the plants of a meadow are. In a thing that may stand
// alone it counts twice as much, unless it is a crowd by itself, as a tree
// with its thousands of leaves. texels: the same as tau in a shadow map, which gives
// way to the load as well, up to twice as much. kept: the same for a map
// that is drawn once and then stays (half of it, unless given: it is paid
// for once). least: how many texels an object must cover there. budget: the
// most triangles a view of the eye may draw, nine million if nobody says, but
// no more than its pixels can tell apart. shadowBudget: the same for a shadow
// map. Beyond that the error allowed grows until the view fits.
// density: triangles a pixel that show all there is to see. Where a view of
// the eye has more, the error allowed may grow with them, and where it has
// fewer it shrinks, to half a pixel, unless tau says that the device is a
// slow one; 0 keeps it as it is. coarsest: how many times tau it may grow
// to. One keeps small solid things as they are, stones and bricks, whose
// outline shows; two is for a world full of leaves and needles, where nobody
// can tell, and what a slow device gets. finer: levels of
// its texture by which the edge of a leaf is read finer, where the camera
// shifts by parts of a pixel. layering: find out by itself what lies on
// something else, as a label on a bottle does, and keep it in front.
// prepass: draw the depth first (true, 'cutouts' for these alone, or
// false), so that only what is seen is shaded. light: once a pixel for all
// materials that can be written down (surface-light.js), drawn once ('pixels')
// or behind their depth ('pixels after depth'), or every triangle by itself
// ('triangles'). lightBlocks: light only the blocks of two by two pixels that hold
// some of them (lit-blocks.js). behind: what is known to hide some, the ground and
// its grass, is taken into account before any is drawn (depth-ahead.js). cardsLast:
// draw the cards of leaves and needles after all else (drawOrder). seenOnly: of what is
// lit once a pixel draw only the triangles that can be seen, where that pays or, for whoever
// compares, 'always' (hidden-parts.js). ordinary:
// whether what Three draws by itself in the same scene is lit once a pixel along
// with them. ease: the share of an object's reach at which it starts to shrink
// away. changed: told when another picture would show more than the last one, and
// when a shadow map drawn before is out of date: {camera, parts} where a kept map
// had no room for all of its casters, a part being 'whole', 'strip' (what
// came in when the map moved) or a tile of shadow-rolling.js. standins: how
// the ordinary draws come that show plants until their clusters are cooked
// (plants.js): with shaders made 'beside' the frames, or 'at once'.
export async function virtualObjects(renderer,{scene:where=null,camera=null,height=null,tau=1,pieces=.7,texels=.5,kept=texels/2,least=0,density=.5,coarsest=tau>1?2:1,finer=1,layering=true,budget=null,shadowBudget=6e6,prepass=true,light='pixels',lightBlocks=true,behind=true,cardsLast=true,seenOnly=true,ordinary=true,focus=null,ease=.82,system='virtual',name='Virtual geometry',cook=cookVirtual,keep=true,threads,changed=null,standins='beside'}={}){
  const backend=renderer.backend
  if(!backend?.isWebGPUBackend||!backend.device)throw Error('Virtual geometry needs WebGPU')
  serveVirtual()
  speakFor(renderer,o=>o.userData.virtual?.of)
  // How many triangles have been asked for so far, and how many of them are
  // here. The lists on the card grow as far as the rest will need.
  // awaited: how many objects have still to take their places.
  let wished=0,here=0,awaited=0
  const scene=await virtualScene(backend.device,{ahead:()=>wished/Math.max(here,1),awaited:()=>awaited})
  // The card makes ready what all of it needs while the game goes on loading.
  // What waits for its first picture waits for this too, but nothing before.
  const opened=Promise.all([scene.ready,firstIndirect(backend.device)]).catch(()=>{})
  // What leaves out the parts of clusters that nobody can see (sifts).
  const sieves=seenOnly&&light!=='triangles'&&!hiddenFallback(backend.device)?{begun:false,made:null,boxes:null}:null
  const size=new T.Vector2()
  const full=detailRadius(renderer,system)
  // The least error a view with room to spare asks for, as a part of tau.
  const finest=tau>1?1:Math.min(1,.5/tau)
  const plainDepth=[[T.FrontSide,null],[T.DoubleSide,null],[T.FrontSide,T.FrontSide]].map(([side,shadowSide])=>depthOnly(Object.assign(new T.MeshBasicMaterial({side,shadowSide}),{name:'solid'}))),shapeLayout={fields:{},stride:4,key:'shape'}
  const middle=new T.Vector3(),uFocus=perRender(middle),uEase=perRender(full?.9999:ease)
  // Where the pictures of several frames are averaged, each of which sees
  // another part of a pixel, the edge of a leaf is read from a finer level of
  // its texture. The average puts together what a coarse level has lost of
  // its shape, and a tree keeps its leaves for longer.
  const uFiner=finer>0?perRender(0).onRenderUpdate(({camera})=>lensShifted(camera)?finer:0):null
  // What lies on what, a hair apart (layers.js), and by how much a surface may
  // be off in the view that is being drawn: for each metre from the eye, and
  // everywhere. With all of it in full nothing is off.
  const layers=layering&&!full?layersOf(backend.device,scene):null,exact=new T.Vector2()
  const uHair=layers?perRender(exact).onRenderUpdate(({camera})=>shownTo.get(camera)?.hair??exact):null
  // The draws of all views, for whoever counts or times them. It stands nowhere.
  const root=new T.Group(),views=new Map(),shownTo=new WeakMap(),bins=[],known=new Map(),layouts=new Map()
  root.name=name
  if(!['triangles','pixels','pixels after depth'].includes(light))throw RangeError('Use light: triangles or pixels')
  if(!['beside','at once'].includes(standins))throw RangeError('Use standins: beside or at once')
  const lit=light==='triangles'?null:surfaceLight(renderer,{name:'plants',blocks:lightBlocks,behind,before(c){for(const s of states())if(s.record)s.record.visible=s.lit&&shownTo.get(c)===s}})
  if(lit)root.add(lit.object)
  let pools=null,poolsAt=-1,laidAt=-1
  // Sets of objects that only some views show: number -> seen by camera?
  const sets=[null]
  // Buffers that all views read, bound anew when one of them has grown.
  function shared(){
    if(poolsAt!==scene.generation||laidAt!==scene.laid){
      const p={...scene.pools,...scene.lists,draws:{buffer:scene.fixed.draws}},of=(name,size,Kind)=>{
        const {buffer}=p[name]
        return pools?.[name]?.buffer===buffer?pools[name]:{buffer,attribute:adopt(backend,buffer,size,Kind)}
      }
      pools={clusters:of('clusters',4),vertices:of('vertices',2),rows:of('rows',4),instances:of('instances',4),bones:of('bones',4),
        visible:of('visible',4),indices:of('indices',1),draws:of('draws',5,T.IndirectStorageBufferAttribute)}
      poolsAt=scene.generation;laidAt=scene.laid
    }
    return pools
  }
  const buffers={visible:boundTo('uvec4',4,()=>pools?.visible.attribute),clusters:boundTo('uvec4',4,()=>pools?.clusters.attribute),
    vertices:boundTo('uvec2',2,()=>pools?.vertices.attribute),rows:boundTo('uvec4',4,()=>pools?.rows.attribute),instances:boundTo('vec4',4,()=>pools?.instances.attribute),bones:boundTo('vec4',4,()=>pools?.bones.attribute)}
  // The depth of a material and the colour that goes with it: one pair for all
  // draws of it, for Three compiles each material anew.
  const pairs=new Map(),formOf=m=>[m.uuid,m.side,m.shadowSide,m.alphaTest>0,!!m.maskNode,!!m.positionNode].join()
  function pairOf(material){
    const key=formOf(material)
    let pair=pairs.get(key)
    if(!pair){
      const only=depthOnly(material,uFiner),colour=afterDepth(material),gone=()=>{only.dispose();colour.dispose()}
      material.addEventListener('dispose',gone)
      pairs.set(key,pair={only,colour,users:0,leave(){
        if(--pair.users)return
        pairs.delete(key);gone();material.removeEventListener('dispose',gone)
      }})
    }
    pair.users++
    return pair
  }
  // The same for what writes its surface down for a light that comes later.
  const surfaces=new Map()
  function recordOf(material,first){
    const key=formOf(material)+','+first
    let one=surfaces.get(key)
    if(!one){
      const record=recordOnly(material,lit,{finer:uFiner,first}),gone=()=>lit.forget(record)
      material.addEventListener('dispose',gone)
      surfaces.set(key,one={record,users:0,leave(){
        if(--one.users)return
        surfaces.delete(key);gone();material.removeEventListener('dispose',gone)
      }})
    }
    one.users++
    return one
  }
  function kindOf({plain,both,cast,faces,record}){
    if(!plain)return OTHER
    const [none,picked,seen,two,twoCast]=record?[FRONT_RECORDED,FRONT_CASTS_RECORDED,FACES_CAST_RECORDED,BOTH_RECORDED,BOTH_CAST_RECORDED]:[FRONT,FRONT_CASTS,FACES_CAST,BOTH,BOTH_CAST]
    return both?cast?twoCast:two:!cast?none:faces?seen:picked
  }
  // A bin is one material, one way of receiving light, one layout of
  // attributes: one draw in each view. It goes when no model uses it, and
  // its number is given out again. `edition` counts the changes.
  let edition=0,left=false
  const spare=[]
  // Instances with a draw of their own are placed like all others.
  const single=o=>!!o&&!o.isInstancedMesh
  // Does it matter what has been drawn before it?
  const ordered=o=>single(o)||!!o&&(o.renderOrder!==0||told(o))
  function binOf({material,cast,receive,wind,sways=null,moves,posed=false,alone=null,space=null,mirrored=false,asks,like},layout,tinted,own,rank){
    // Characters are few, and their vertices cost too much to place twice.
    const first=prepass&&!ordered(alone)&&!posed&&(prepass!=='cutouts'||material.alphaTest>0)&&!(asks&HOLES)&&depthFirst(material),both=material.side===T.DoubleSide
    // What its material asks about where things are has an answer for each of those
    // that share a draw (vertexNodes), or one for all: that they are the instances
    // of one mesh, or placed from the middle of the world (allocate).
    const where=asks&(space||alone?LOCAL|WHERE:LOCAL),body=!alone&&where&&space!=='world'?space:null
    const within=!!alone&&!single(alone)&&(mirrored||!!(where|asks&ITSELF)),far=!single(alone)&&!within&&!body&&!!where
    // What is there and what is not depends on its triangles alone.
    const plain=!alone&&!wind&&!moves&&!posed&&!far&&body!=='twin'&&!(asks&HOLES)&&shapeOnly(material)&&(first||!prepass)
    const key=[formOf(material),first,plain,far,within,body,cast,receive,layout.key,tinted,wind,moves,posed,namesOf(own),alone?.uuid,ordered(alone)].join('/')
    let i=known.get(key)
    if(i===undefined){
      known.set(key,i=spare.pop()??bins.length)
      const pair=first?pairOf(material):null,depth=pair&&{only:plain?null:pair.only,colour:pair.colour}
      const after=!!depth?.only&&light==='pixels after depth'
      // Why it goes on lighting itself, for whoever asks (stats).
      const why=!lit?null:!receive?'Takes no shadows':alone||posed?'Moves in a way of its own':asks&HOLES?'It may have holes that only its colour knows':recordFallback(material,lit)
      const written=lit&&!why?recordOf(material,after):null
      bins[i]={key,at:i,users:0,shown:0,material,cast,receive,layout,tinted,wind,moves,posed,own,alone,like,far,within,body,plain,both,cards:both&&(material.alphaTest>0||!!material.maskNode)&&(!!wind||isLeaf(material)),faces:!both&&material.shadowSide!==null,box:null,shadow:plantShadowCutout(material)??material,
        // (Not what takes a pose, nor what is placed by more than its record.)
        sieve:!!sieves&&!!written&&!after&&!posed&&!alone&&!body&&!far&&!within,sieved:false,
        depth,written,record:written?.record??null,why,after,dispose(){pair?.leave();this.written?.leave()}}
      scene.setBin(i,kindOf(bins[i]))
      bins[i].made=++edition
    }
    bins[i].users++
    bins[i].rank=Math.min(bins[i].rank??Infinity,rank)
    // (All that says nothing of how it bends counts as one that does not.)
    if(wind)(bins[i].sways??=new Set()).add(sways??UNTOLD)
    return i
  }
  // What moves of all that is drawn from here into shadow maps, for those that
  // are kept (render/shadow-rest.js).
  function movers(){
    const sways=new Set()
    let others=world.guests.some(o=>o.castShadow&&movingObject(o)),key=0
    for(const b of bins)if(b?.cast&&b.shown){
      if(b.moves||b.sways?.has(UNTOLD))others=true
      else if(b.sways){
        for(const s of b.sways)sways.add(s)
        key+=b.made
      }
    }
    return {sways,others,key}
  }
  function leave(i){
    const bin=bins[i]
    if(--bin.users)return
    known.delete(bin.key)
    bin.dispose()
    bins[i]=null
    spare.push(i)
    edition++;left=true
  }
  function nodesOf({layout,tinted,own,alone,within,body,posed,far},shadow){
    // What is seen by an eye is drawn from a place beside it.
    const from=single(alone)||within?null:shadow||far?'middle':'beside',stand=stands[from]??null
    const key=[layout.key,namesOf(own),single(alone),!!within,body,!!posed,from].join('/')
    if(!layouts.has(key))layouts.set(key,{...vertexNodes(buffers,layout,{focus:uFocus,ease:uEase,hair:uHair,stand,own,alone:single(alone),within,body,posed:!!posed}),stand,tag:'virtual'+tags++})
    const {tag,tint,nearer,...rest}=layouts.get(key)
    // A shadow falls from where a thing is.
    return {...rest,tint:tinted?tint:null,nearer:shadow||!layers?null:nearer,tag:tag+(tinted?'t':'')+(shadow?'s':'')}
  }
  // While frames are being drawn, each takes up only so much of what the
  // workers have finished, and of the objects that wait for their places.
  let drawn=-Infinity
  const busy=()=>performance.now()-drawn<300
  const uploads=inTurns(A_FRAME,()=>!busy()),places=inTurns(A_CROWD,()=>!busy())
  // A shape is cooked once, whatever it is made of and however often it is
  // used: two hundred walkers of six kinds are six shapes. If it has loose
  // pieces that show different places of a picture, what is there counts as
  // well, and the worker asks for it (make.js). `picky`: which parts of a
  // geometry it wanted that for.
  const shapes=new Map(),looks=looksOf(renderer),picky=new WeakMap()
  async function shapeOf(parts,sway,crowd,first,later){
    // What gives light of its own is seen from further away.
    const last=4*Math.max(1,...parts.map(({material:m})=>m.emissive?Math.sqrt(Math.max(m.emissive.r,m.emissive.g,m.emissive.b)*(m.emissiveIntensity??1)*4):1))
    // Of faces that are lit as they lie each has an outline that shows.
    const flat=parts.some(p=>p.material.flatShading)
    const key=[last,crowd,flat,!!parts[0].skin,!!parts[0].morph,...Object.values(sway??{}),...parts.map(({geometry:g,range,fill,material})=>[g.uuid,cutOf(g),range?.start,range?.count,fill,material.alphaTest>0].join())].join('/')
    // Whoever waits is told once that it was not there, whichever of two it was.
    const {geometry}=parts[0],about={last,single:crowd?0:2,flat,sway,first,later:typeof later==='function'?once(later):later}
    let loose=picky.get(geometry)?.get(key)
    if(!loose){
      const made=await shapeWith(key,parts.map(p=>({...p,picture:looks.goesBy(p.material)})),about)
      if(!made.loose)return made
      if(!picky.has(geometry))picky.set(geometry,new Map())
      picky.get(geometry).set(key,loose=made.loose)
    }
    const wants=k=>loose.includes(k),shown=await Promise.all(parts.map((p,k)=>wants(k)?looks.read(p.material):null))
    return shapeWith([key,...parts.map((p,k)=>shown[k]?looks.keyOf(p.material):wants(k)?'none':'')].join('/'),parts.map((p,k)=>({...p,look:shown[k]})),about)
  }
  // What still waits for a worker or for its turn when all of this is given back has
  // nowhere to go any more. Whoever asked for it is told so.
  let over=false
  const goOn=()=>{if(over)throw Object.assign(Error('This virtual geometry has been disposed of'),{over})}
  async function shapeWith(key,parts,{last,single,flat,sway,first,later}){
    let shape=shapes.get(key)
    if(!shape){
      const told=[],wish={wait:!!later&&loading,missed(){wish.tell=f=>f();for(const f of told.splice(0))f()},tell:f=>told.push(f)}
      const triangles=parts.reduce((n,{geometry,range})=>n+rangeOf(geometry,range).count/3,0)
      wished+=triangles
      shape={key,users:0,wish,triangles,made:(async()=>{
        const {words,table,layout,key:same}=await cook(()=>sourceOf(parts,{ease:pieces,last,single,flat,sway}),{triangles,keep,first,later:wish,threads,name:parts[0].geometry.name||parts[0].material.name})
        if(layout.loose){
          shapes.delete(key);wished-=triangles
          return {loose:layout.loose}
        }
        const held=scene.holds(same),coming=held?null:scene.expect(words,table)
        await uploads.turn(held?0:words.byteLength+table.byteLength)
        goOn()
        const mesh=scene.addMesh(words,table,layout.stride,layout.extra,same,coming)
        here+=triangles
        return {layout,mesh}
      })()}
      shapes.set(key,shape)
    }
    shape.users++
    if(!later&&shape.wish.wait){shape.wish.wait=false;wake()}
    if(typeof later==='function')shape.wish.tell(later)
    try{return {shape,...await shape.made}}catch(e){if(shapes.delete(key))wished-=shape.triangles;throw e}
  }
  // parts: [{geometry, material, cast, receive, fill, wind}], one object
  // of several materials in one space. tinted: its placements bring a
  // colour. moves: they can change place every frame. own: what each placement
  // brings, up to fifteen numbers: names of values that a material reads by
  // `referenceAttribute(name,'float')`, or {name, size, whole} for up to four
  // numbers under another name (hooks.js), `as` the attribute of the geometry
  // that they are, if so. posed: bones carry it, or its shape
  // changes by morph targets, whose numbers lie before the bones: a part then
  // has `morph:true`, and all parts are of one geometry. sway: how its
  // materials move its vertices (make.js), so that it keeps those it takes to
  // bend. sways: how far they have moved the quickest of them by now (render/
  // shadow-rest.js). crowd: one of very many that stand close together, where nobody can
  // tell what a single one of them has lost. space: what its placements say about
  // the object of the game, for a material that asks where things are: 'own' if
  // they are where it stands, 'twin' if that is a record whose number each brings
  // as '@' (addTwin), 'world' if it stands at the origin. alone: the one object that will
  // stand for this model, drawn by itself, for a pose or a material that
  // asks which object it is on. mirrored: it has many in it and a negative
  // scale, for which Three turns the faces of its draw. first: cooked before others that wait.
  // later: something else is drawn in its place until it is there. Then it
  // is not made before the page has its first picture, unless an earlier
  // visit has left it. A function is called when it has not.
  // like: an object of the game that is drawn so, for a game that sorts what is
  // drawn by a rule of its own. asks, of a part: what its material asks of the
  // object it is on (asks.js), if that is known.
  // rank: its place in the order in which things are drawn. Of two surfaces
  // that lie closer together than the depth buffer can tell, as a poster on
  // a wall far away, the later one is seen. Without it that would depend on
  // which of them a worker finishes first.
  async function model(parts,{tinted=false,moves=false,posed=false,sway=null,sways=null,own=[],crowd=false,alone=null,space=null,mirrored=false,first=false,later=false,rank=0,like=null}={}){
    own=own.map(o=>typeof o==='string'?{name:'of:'+o,size:1}:o)
    if(own.reduce((n,o)=>n+o.size,0)>OWN_WORDS.length)throw RangeError('An object can bring fifteen numbers of its own')
    for(const {geometry,material} of parts){
      if(!geometry?.attributes.position||!material?.isMaterial)throw TypeError('Expected geometry and a material')
      if(material.transparent)throw TypeError('Virtual geometry cannot sort see-through surfaces: '+material.name)
    }
    onTheWay++
    try{return await modelOf(parts,{tinted,moves,posed,sway,sways,own,crowd,alone,space,mirrored,first,later,rank,like})}finally{onTheWay--}
  }
  let onTheWay=0
  async function modelOf(parts,{tinted,moves,posed,sway,sways,own,crowd,alone,space,mirrored,first,later,rank,like}){
    const {shape,mesh,layout}=await shapeOf(parts,sway,crowd,first,later)
    goOn()
    const list=parts.map(({geometry,material,cast=true,receive=true,wind=false,asks},k)=>{
      const one=like??standIn(geometry,material)
      return binOf({material,cast,receive,wind:!!wind,sways,moves:!!moves,posed:!!posed&&!single(alone),alone,space,mirrored,asks:asks??asksOf(renderer,where??nowhere,material,one),like:new WeakRef(one)},layout,tinted,own,rank+k/1e3)
    })
    const flags=(parts.some(p=>p.cast!==false)?0:NO_SHADOW)|list.reduce((f,b)=>f|(bins[b].wind||bins[b].moves?MOVING:STILL),0)
      |(moves&&!single(alone)&&!posed?PAIRED:0)|(posed?POSED:0)
    await prepare(list)
    goOn()
    return {mesh,shape,at:scene.addModel(list),bins:list,flags,rank,morph:layout.morph??null}
  }
  // Around everything that has been placed with a material, so that a view
  // which cannot see any of it need not even ask the card.
  // (Written out, for there can be a hundred thousand of them in one frame.)
  const point=new T.Vector3(),everywhere=new T.Box3(new T.Vector3(),new T.Vector3())
  function reaches({bins:list,mesh:{sphere:[x,y,z,r]}},matrices,slack=0){
    let ax=Infinity,ay=Infinity,az=Infinity,bx=-Infinity,by=-Infinity,bz=-Infinity
    for(let o=0;o<matrices.length;o+=16){
      const a=matrices[o],b=matrices[o+1],c=matrices[o+2],d=matrices[o+4],e=matrices[o+5],f=matrices[o+6],g=matrices[o+8],h=matrices[o+9],i=matrices[o+10]
      const s=r*stretchOf(matrices,o)+slack
      const X=a*x+d*y+g*z+matrices[o+12],Y=b*x+e*y+h*z+matrices[o+13],Z=c*x+f*y+i*z+matrices[o+14],all=X+Y+Z+s
      // (One that is nowhere is not to be seen either, scene.js.)
      if(all-all!==0)continue
      ax=Math.min(ax,X-s);ay=Math.min(ay,Y-s);az=Math.min(az,Z-s)
      bx=Math.max(bx,X+s);by=Math.max(by,Y+s);bz=Math.max(bz,Z+s)
    }
    for(const i of list){
      const {min,max}=bins[i].box??=new T.Box3()
      min.min(point.set(ax,ay,az));max.max(point.set(bx,by,bz))
    }
  }
  function move(handle,i,matrix,before,sphere){
    if(!sphere)reaches(handle.model,matrix,handle.slack)
    scene.moveObject(handle,i,matrix,before,sphere)
  }
  // What is about to move. If it is in a model for what stands still, where it
  // was a frame ago is known from now on.
  function pair(handle){if(scene.pairObjects(handle))layers?.shifted(handle)}
  // The same things in another model of the same shape, as one that begins to move
  // gets. They stay where they are.
  function become(handle,model,roaming=false){
    const {shown}=handle
    count(handle,0)
    handle.model=model
    count(handle,shown)
    scene.intoModel(handle,model.at,model.flags)
    if(roaming)for(const i of model.bins)bins[i].box=everywhere
    else spread(handle)
  }
  // Around where all of them are by now, for those that were moved in one go.
  function spread(handle){
    const [x,y,z,r]=scene.ballOf(handle),far=r+handle.slack
    if(!(far<Infinity))return
    for(const i of handle.model.bins){
      const {min,max}=bins[i].box??=new T.Box3()
      min.min(point.set(x-far,y-far,z-far));max.max(point.set(x+far,y+far,z+far))
    }
  }
  // roaming: they may go anywhere, so their draws are always asked for.
  // layered: false for what nothing lies on and what lies on nothing, or so
  // many that nobody could tell. rank: its own place in the order of draws,
  // where that is not the one of its model. rig: what a pose hangs on together with
  // others, and `bind`, sixteen floats or what finds them, where it was hung
  // there. carried: it does not bend, but goes where one of its bones does.
  // counts: how many belong together, for what comes in one go but can leave in
  // parts. It has a handle for each part then. hidden: nobody sees them yet.
  // turned: they are mirror images (true) or not (false), whatever their matrices
  // say. Otherwise each is one if its own matrix makes it one.
  function place(model,options){
    const made=placed(model,options),slack=options.slack??0
    for(const handle of options.counts?made:[made]){
      if(!handle)continue
      handle.model=model;handle.slack=slack
      count(handle,handle.count/handle.step)
      if(layers&&options.layered!==false&&(options.rig||!(model.flags&POSED))){
        const list=model.bins.map(i=>bins[i]),sides=[...new Set(list.map(b=>SIDES[b.material.side]))],{offset,code}=list[0].layout.fields.normal??{}
        layers.add(handle,{rank:options.rank??model.rank,sides:sides.length>1?0:sides[0],normals:offset===2&&code==='direction'&&!list[0].alone?.isSkinnedMesh,rig:options.rig,bind:options.bind,carried:options.carried,posed:!!(model.flags&POSED)})
      }
    }
    // A pose goes where its bones do. Its one draw is always asked for.
    if(options.matrices.length){
      if(!(model.flags&POSED)&&!options.roaming)reaches(model,options.matrices,slack)
      else for(const i of model.bins)bins[i].box=everywhere
    }
    return made
  }
  const placed=({mesh,at,flags},{matrices,counts=null,tints=null,reach=0,reaches=null,shadow=true,full=0,slack=0,ease=true,own=null,turned=null,set=0,layered=true,hidden=false})=>
    scene.addObjects({mesh,model:at,count:matrices.length/16,counts,matrices,tints,reach,reaches,full,slack,ease,own,turned,hidden,flags:flags|(shadow?0:NO_SHADOW)|(layered?0:WILD)|set<<SETS})
  // One of many by itself, as it is at this moment. Nobody sees it before `show`.
  function oneOf(handle,i){
    const {model,slack}=handle
    return Object.assign(scene.copyObject(handle,i),{model,slack,shown:0})
  }
  function remove(handle){
    if(handle)count(handle,0)
    layers?.leave(handle)
    scene.removeObjects(handle)
  }
  // Are they there: all of them (true), none (false) or the first so many?
  function show(handle,n){
    if(!handle)return
    const all=handle.count/handle.step,many=n===true?all:Math.min(all,Number(n))
    if(many%all)scene.showFirst(handle,many)
    else scene.showObjects(handle,many>0)
    count(handle,many)
  }
  // All that was placed in one go and out of sight (hidden) is seen from now on.
  function unveil(made){
    const handles=[made].flat().filter(Boolean),[first]=handles
    if(first)scene.showObjects({...first,count:handles.reduce((n,h)=>n+h.count,0)},true)
  }
  // A material that nothing is there of is not drawn at all.
  function count(handle,many){
    for(const i of handle.model.bins)bins[i].shown+=many-(handle.shown??0)
    handle.shown=many
  }
  // A number for objects that `seen(camera)` may leave out of a view.
  // There are 31 at a time: whoever has one gives it back (noSet).
  function setOf(seen){
    if(!seen)return 0
    const free=sets.indexOf(null,1),i=free>0?free:sets.length
    if(i>31)throw RangeError('Too many sets of objects with views of their own')
    sets[i]=seen
    return i
  }
  function noSet(i){if(i)sets[i]=null}

  // A shadow map that is kept draws its still casters and what moves over
  // them one after the other, each from a list of its own.
  const only={static:ONLY_STILL,moving:ONLY_MOVING}
  // turn: a camera that draws several pictures in a frame, with something
  // hidden or changed in between, has a list for each of them.
  function stateOf(c,shadow,turn=0){
    const pass=shadow?shadowPass.get(c)??'all':'all',key=turn?pass+' '+turn:pass
    let of=views.get(c)
    if(!of)views.set(c,of=new Map())
    return of.get(key)??of.set(key,allocate(c,shadow,pass,turn)).get(key)
  }
  const states=()=>[...views.values()].flatMap(of=>[...of.values()])
  // A shadow map that is kept, by the engine or because the game says itself
  // when it is out of date, is drawn when something in it changes. That may be
  // minutes after it was last drawn, and until its light goes it can happen at
  // any time.
  const keeps=({pass,camera,light})=>pass!=='all'?shadowAhead.has(camera):!!light?.parent&&light.castShadow&&!light.shadow.autoUpdate
  function allocate(c,shadow,pass,turn){
    const group=new T.Group()
    // What a map keeps is drawn once, and then its lists are free again.
    const view=scene.createView({...(shadow?{visible:1<<16,items:1<<16,indices:pass==='all'?1<<19:1<<20}:{indices:1<<21}),once:pass==='static'&&!turn,regrown:parts=>changed?.(parts.length?{camera:c,parts}:undefined)})
    // What is seen by an eye is drawn from a place beside it (nodes.js), a
    // whole number of metres from the middle of the world, which takes
    // nothing from the precision of what is placed. A shadow needs none.
    const state={camera:c,shadow,pass,group,view,meshes:[],have:[],edition:-1,blocks:{},opening:null,made:-1,used:-1,meant:-1,index:null,draws:null,first:0,into:null,top:null,light:null,ready:-1,
      ...(shadow?{}:{origin:new T.Vector3(),home:new T.Matrix4(),hair:new T.Vector2()})}
    root.add(group)
    return state
  }
  // Its draws, pointed at where its part of the lists is now.
  function connect(state){
    const {view,parts}=state,{indices,draws}=shared(),args=parts?.args??null
    if(state.made===view.generation&&state.index===indices.attribute&&state.draws===draws.attribute&&state.args===args)return
    if(state.args!==args)Object.assign(state,{args,halves:args&&adopt(backend,args,5,T.IndirectStorageBufferAttribute)})
    Object.assign(state,{index:indices.attribute,draws:draws.attribute,first:view.places.draws,made:view.generation})
    for(const mesh of [...state.meshes,...Object.values(state.blocks)])aim(state,mesh)
  }
  // (What is sieved is drawn in two halves. This is the first, twiceOf.)
  function aim({index,draws,first,halves},{geometry,userData}){
    geometry.setIndex(index)
    if(userData.sieved)geometry.setIndirect(halves,userData.bin*20)
    else geometry.setIndirect(draws,(first+userData.draw)*20)
  }
  // What a view needs of a bin: the draws that light it themselves (1), or
  // the one that records it for a light to come (2). `have` says what there is.
  const wants=(state,bin)=>state.lit&&bin?.record?2:1
  const lacks=(state,i)=>state.have[i]?.bin!==bins[i]||!(state.have[i].made&wants(state,bins[i]))
  function join(state,meshes){
    for(const mesh of meshes){
      if(mesh.userData.recorded&&!state.record)lit.scene.add(state.record=new T.Group())
      ;(mesh.userData.recorded?state.record:state.group).add(mesh)
    }
  }
  // Can this view be lit once a pixel? Not where a game sorts the draws by a
  // rule of its own: it does not know what light comes over which. And not where
  // a pass has one material for all of them. Nor where rays do not meet in the eye, as
  // through a lens without perspective: it finds a surface by its distance.
  let oneForAll=false
  const meet=({elements:e})=>e[11]===-1&&!e[1]&&!e[3]&&!e[4]&&!e[7]&&!e[15]
  const litEye=({shadow,camera:c})=>lit.on&&!oneForAll&&!shadow&&!c.isArrayCamera&&meet(c.projectionMatrix)&&(camera?c===camera:true)&&!renderer._opaqueSort&&!lit.fallback()
  function enlight(state){
    if(!lit)return
    state.lit=litEye(state)
    if(state.shadow)return
    lit.object.visible=state.lit
    if(!state.lit)return
    state.recordInto=lit.into()
    for(const record of lit.refresh())relight(record)
  }
  // A material that has begun to glow, or got something else of which the light knows
  // nothing, lights itself again. What was drawn for it stays until the shaders for
  // that are there.
  function relight(record){
    bins.forEach((old,i)=>{
      if(old?.record!==record)return
      const before=states().map(state=>[state,state.meshes.filter(mesh=>mesh.userData.bin===i)])
      const bin=bins[i]={...old,written:null,record:null,after:false,sieve:false,sieved:false,why:recordFallback(old.material,lit)??'It glows',was:old}
      scene.setBin(i,kindOf(bin))
      edition++
      const gone=()=>{
        bin.was=null
        for(const [state,meshes] of before){
          state.meshes=state.meshes.filter(mesh=>!meshes.includes(mesh))
          for(const mesh of meshes)discard(mesh)
        }
        old.written.leave()
      }
      const ready=prepare(Array(old.users).fill(i))
      ready?ready.then(gone):gone()
    })
  }
  // What a picture is of: its own draws, and the light over what it recorded.
  const drawsOf=state=>state.lit?[state.group,lit.object]:[state.group]
  // Objects that Three draws by itself go into that record as well where it has
  // room for what they are. (A compile that only asks for shaders draws no record.)
  const plainly=lit&&ordinary?{copy:(m,own,fresh)=>follow(fresh(),m,own),beside:object=>compile(object),
    may:(m,object)=>asksOf(renderer,where??nowhere,m,object)&(SO_FAR|MIRROR|SHUT)?'It asks for more than the record can say':null}:null
  const overOf=(state,c)=>plainly&&state.lit&&(!compiling(renderer)||recordingPass(renderer))?list=>lit.take(list,c,plainly):null
  // The meshes of a view, made once for every bin.
  function sync(state){
    const {group,shadow}=state
    connect(state)
    if(state.edition===edition&&state.litAt===state.lit)return
    const {lit}=state
    state.edition=edition;state.litAt=lit
    for(const mesh of blocksOf(state,b=>b?.plain&&!preparing.has(b)))group.add(mesh)
    // (Of an eye that has a record now and then those of the other kind wait.)
    if(!shadow)for(const mesh of Object.values(state.blocks))mesh.visible=mesh.userData.draw>=DRAW_BESIDE===!!lit
    for(let i=0;i<bins.length;i++){
      if(!lacks(state,i)||preparing.has(bins[i]))continue
      if(state.have[i]&&state.have[i].bin!==bins[i])drop(state,i)
      join(state,meshesOf(state,i))
    }
  }
  function drop(state,i){
    if(state.have[i])state.meshes=state.meshes.filter(mesh=>{
      if(mesh.userData.bin!==i)return true
      discard(mesh)
    })
    state.have[i]=undefined
  }
  // The draws of bins that are no more go from every view at once, also from one
  // that is not drawn just now. (What lights itself from now on stays until that is
  // ready, relight.)
  function clear(state){
    const {have}=state,stays=i=>have[i]?.bin===bins[i]||!!have[i]&&have[i].bin===bins[i]?.was
    state.meshes=state.meshes.filter(mesh=>{
      if(stays(mesh.userData.bin))return true
      discard(mesh)
    })
    for(let i=0;i<have.length;i++)if(!stays(i))have[i]=undefined
  }
  // The depth of all plain bins together: one draw for each way in which some of
  // them show their faces, by the numbers with which `arrange` writes them. What is
  // recorded for the eye lays down its own, where it is recorded.
  function blocksOf(state,asked){
    const {shadow,pass,lit,blocks}=state,made=[]
    if(pass==='moving'||!shadow&&prepass!==true)return made
    for(const bin of bins){
      if(!asked(bin)||(shadow?!bin.cast:lit&&bin.record))continue
      const k=bin.both?1:shadow&&bin.faces?2:0,draw=k===2?DRAW_FACES:k+(shadow?DRAW_SUN:lit?DRAW_BESIDE:DRAW_EYE)
      if(blocks[draw])continue
      made.push(blocks[draw]=meshOf(state,{nodes:nodesOf({layout:shapeLayout,tinted:false,own:[],alone:null},shadow),fields:{},draw,
        material:plainDepth[k],name:'all solid '+['','two-sided ','front '][k]+(shadow?'shadow':'depth'),order:-1}))
    }
    return made
  }
  // The draws of one bin in one view, not in the scene yet. Those of another that
  // had its number go first: later nobody could tell that they are not its own.
  function meshesOf(state,i){
    const bin=bins[i],{shadow,pass}=state,kind=wants(state,bin),had=state.have[i]?.bin
    // (But for what stays until it can be drawn the other way, relight.)
    if(had!==bin&&had!==bin?.was)drop(state,i)
    if(state.have[i]?.bin===bin)state.have[i].made|=kind
    else state.have[i]={bin,made:kind}
    if(!bin||shadow&&(!bin.cast||bin.plain)||pass==='static'&&(bin.wind||bin.moves)||pass==='moving'&&!bin.wind&&!bin.moves)return []
    const make=(material,label,order=0)=>meshOf(state,{nodes:nodesOf(bin,shadow),fields:bin.layout.fields,draw:BLOCKS+i,material,name:(bin.material.name||i)+label,order,bin,index:i})
    const made=shadow?[make(bin.shadow,' shadow')]:kind===2?[...bin.after?[make(bin.depth.only,' depth',-1)]:[],make(bin.record,' record')]:bin.depth?[...bin.depth.only?[make(bin.depth.only,' depth',-1)]:[],make(bin.depth.colour,'')]:[make(bin.material,'')]
    if(bin.record&&!shadow)for(const mesh of made)mesh.userData.recorded=kind===2
    state.meshes.push(...made)
    return made
  }
  const partsOf=state=>state.parts??=hiddenParts(backend.device,sieves.made,scene,sieves.boxes??=partBoxes(backend.device,sieves.made.measure,scene))
  // Is this picture drawn only as far as it can be seen? Not if it is none for that, or
  // that does not pay. The shaders for it are made beside the frames, when there is
  // enough to draw for the first time.
  function sifts(state,c){
    const always=world.seenOnly==='always'
    if(!sieves||!world.seenOnly||!litEye(state)||scene.bins>MOST_BINS||!plainPerspective(c.projectionMatrix))return false
    if(!sieves.begun&&(always||canPay(state.view.counts?.triangles))){
      sieves.begun=true
      hiddenPipelines(backend.device).then(made=>{sieves.made=made}).catch(()=>{})
    }
    return !!sieves.made&&partsOf(state).turn(always)
  }
  // What of the clusters was hidden a picture ago is drawn when all else is there and
  // the card has found out whether it still is: by the same draws, with other numbers.
  function twiceOf(state){
    let again=null
    return [
      // (One is left from a picture that has not come to its end.)
      placeInOrder(-Infinity,r=>{again?.();again=compiling(r)?null:drawsAgain(r,o=>o.userData.sieved)}),
      placeInOrder(Infinity,r=>{
        const {parts}=state,late=again
        again=null
        if(!late)return
        if(parts.waits)pausePass(r,encoder=>parts.answer(encoder,backend.get(lit.target.depthTexture).texture))
        late(state.halves,o=>(o.userData.bin+parts.bins)*20)
      })]
  }
  // Are its draws made in halves? (Nothing may have been recorded for it yet.)
  function halve(state,on){
    if(on&&!state.twice&&state.record)state.record.add(...state.twice=twiceOf(state))
    if(!state.twice)return false
    for(const place of state.twice)place.visible=on
    return on
  }
  // Whose clusters are looked at part by part. A game may change its materials.
  function settleSieved(){
    const motions=new Set()
    for(const bin of bins)if(bin?.sieve){
      const motion=motionOf(bin.material.positionNode),can=canBeSieved(bin.material)&&(!motion||motions.has(motion)||motions.size<MOST_MOTIONS)
      if(can&&motion)motions.add(motion)
      if(bin.sieved===can)continue
      bin.sieved=can
      scene.setBin(bin.at,kindOf(bin),can)
    }
  }
  // Which half of them that is, of all that has two (hidden-parts.js).
  function sieve(state,c){
    const {parts,view,home}=state,{target}=lit,all=new Map()
    for(const {visible,parent,userData:{sieved,bin}} of state.meshes)if(sieved&&visible&&parent)all.set(bin,motionOf(bins[bin].material.positionNode))
    parts.see({view,camera:c,home,focus:middle,ease:full?.9999:ease,texture:backend.get(target.depthTexture).texture,width:target.width,height:target.height,sieved:all})
    const encoder=backend.device.createCommandEncoder({label:'virtual sieve'})
    parts.sieve(encoder)
    backend.device.queue.submit([encoder.finish()])
  }
  function meshOf(state,{nodes:{tag,...nodes},fields,draw,material,name:label,order,bin=null,index=null}){
    const {shadow}=state,alone=bin?.alone,where=single(alone)||bin?.within?alone:null,geometry=new T.BufferGeometry()
    // Named for the materials that ask whether they exist; none is bound.
    geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(9),3))
    for(const [name,{size}] of Object.entries(fields))if(name!==MORPH)geometry.setAttribute(name,new T.BufferAttribute(new Float32Array(size*3),size))
    for(const {name,size,as} of bin?.own??[])if(as)geometry.setAttribute(name,new T.BufferAttribute(new (as.isFloat16BufferAttribute?Float32Array:as.array.constructor)(size*3),size,as.normalized))
    // Part of the key under which Three keeps a compiled material.
    geometry.setAttribute(tag,new T.BufferAttribute(new Float32Array(3),1))
    geometry.boundingSphere=new T.Sphere(new T.Vector3(),Infinity)
    const mesh=alone?.isSkinnedMesh?new T.SkinnedMesh(geometry,material):new T.Mesh(geometry,material)
    mesh.name=name+'/'+label
    mesh.frustumCulled=false
    mesh.raycast=()=>{}
    mesh.renderOrder=order
    // (A shader that is written for the object finds what the game has put there.)
    mesh.userData=Object.assign(Object.create(alone?.userData??Object.prototype),{order,virtual:{...nodes,within:!!bin?.within,of:where},noDag:true,noField:true,noMerge:true,viewInstance:true,bin:index,draw})
    aim(state,mesh)
    if(bin?.wind||bin?.moves)mesh.userData.movingShadow=true
    if(state.pass==='moving')mesh.userData.touchedTiles=()=>state.view.marks
    // For whoever times the two apart.
    if(order<0&&!shadow)mesh.userData.depthOnly=true
    if(nodes.tint)mesh.instanceColor=noColour
    mesh.castShadow=shadow
    mesh.receiveShadow=!shadow&&!order&&!!bin?.receive
    // What the game is told is what it knows: its object, as it was made.
    mesh.onBeforeRender=(r,s,c,g,m,group)=>{lightsOf(state.top??s);alone?.onBeforeRender(r,s,c,alone.geometry,bin.material,group)}
    if(alone){
      mesh.onAfterRender=(r,s,c,g,m,group)=>alone.onAfterRender(r,s,c,alone.geometry,bin.material,group)
      mesh.onBeforeShadow=(r,o,c,light,g,m,group)=>alone.onBeforeShadow(r,alone,c,light,alone.geometry,m,group)
      mesh.onAfterShadow=(r,o,c,light,g,m,group)=>alone.onAfterShadow(r,alone,c,light,alone.geometry,m,group)
      mesh.layers=alone.layers
    }
    mesh.updateMatrixWorld(true)
    if(where){
      mesh.matrixAutoUpdate=mesh.matrixWorldAutoUpdate=false
      mesh.matrixWorld=where.matrixWorld
      if(alone.isSkinnedMesh)Object.assign(mesh,{skeleton:alone.skeleton,bindMode:alone.bindMode,bindMatrix:alone.bindMatrix,bindMatrixInverse:alone.bindMatrixInverse})
    }else if(state.home&&!bin?.far){
      mesh.matrixAutoUpdate=mesh.matrixWorldAutoUpdate=false
      mesh.matrixWorld=state.home
      mesh.plantOrigin=state.origin
    }
    return mesh
  }
  // Once it is known what is drawn into, from a picture or from a covered start
  // (render/prepare.js), what is new is compiled beside the frames and
  // joins when it is ready, for the eye and for every shadow map. All that
  // waits goes together: Three's part is a few milliseconds a draw and is
  // spread over the frames; the driver's is long, and none waits for that of
  // another.
  // prepared: draws, the pieces of work they took and their time, and the
  // time that went by until the last of them was ready.
  let asked=[],begun=null
  const preparing=new Set(),prepared={draws:0,pieces:0,ms:0,wall:0}
  // idle: those of them of which nothing is drawn yet.
  const viewed=()=>states().some(s=>s.into)
  function prepare(list,idle=onlyHere(list,i=>bins[i].users)){
    if(!viewed()){for(const i of list)unseen.add(bins[i]);return null}
    // A frame that comes before it is their turn leaves them alone. Those
    // that another model has brought may still be on their way as well.
    // (By themselves, for on its way one can go and another get its number.)
    const mine=idle.map(i=>bins[i]),all=list.map(i=>bins[i]),others=all.map(bin=>bin.ready).filter(Boolean)
    const own=new Promise(done=>{asked.push({list:all,mine,done,object:null})})
    for(const bin of mine){preparing.add(bin);bin.ready=own}
    work()
    return Promise.all([own,...others])
  }
  // What comes before there is a view is not made ready by that: for which
  // views is not known yet. The first picture takes care of what it shows. But
  // of models that change over together, as all trees of a wood do, some come
  // before it and some after it, and all shaders of the early ones were built
  // inside the one frame in which they changed over, for 2 to 8 s. So whoever
  // waits for several asks for them once more when all are there (scene
  // checker, G14). Nothing of them is seen yet.
  const unseen=new WeakSet()
  function compiled(models){
    if(!viewed())return null
    const list=[...new Set(models.flatMap(m=>m.bins))].filter(i=>unseen.delete(bins[i])&&!bins[i].shown)
    if(!list.length)return null
    for(const state of states())for(const i of list)drop(state,i)
    return prepare(list,list)
  }
  // The same for an object that Three is to draw itself. cast: whether it goes
  // into shadow maps, if that cannot be told from the object yet.
  const compile=(object,cast=null)=>new Promise(done=>{asked.push({object,cast,list:[],mine:[],done});work()})
  async function work(){
    if(begun)return
    begun=performance.now()
    // Those that were asked for in one go come in one go.
    await null
    while(asked.length){
      const batch=asked,ready=[opened],made=[],opening=[]
      asked=[]
      const list=new Set(batch.flatMap(a=>a.list)),own=batch.filter(a=>a.object)
      for(const state of states()){
        // (A map that is kept is not drawn in every frame.)
        if(!state.into||renderer.info.frame-Math.max(state.used,state.meant)>900&&!keeps(state))continue
        // Whatever goes wrong with one, the others must not wait for it for
        // ever: what is not prepared is compiled when it is first drawn.
        try{
          shared();connect(state)
          const fresh=new T.Group(),recorded=new T.Group(),blocks=blocksOf(state,b=>b?.plain)
          // A colour shows nothing before its depth is drawn, and that may still be
          // on its way for something else that is solid.
          if(state.opening)ready.push(state.opening)
          if(blocks.length){fresh.add(...blocks);opening.push(state)}
          for(const bin of list)if(bins[bin.at]===bin&&lacks(state,bin.at))for(const mesh of meshesOf(state,bin.at))(mesh.userData.recorded?recorded:fresh).add(mesh)
          for(const g of [fresh,recorded])g.traverse(o=>{o.visible=true})
          made.push([state,[...fresh.children,...recorded.children]])
          for(const {object,into=state.into,top=state.top,change=null} of [...fresh.children.length?[{object:fresh}]:[],
              ...recorded.children.length?[{object:recorded,into:state.recordInto,top:lit.scene}]:[],...own.filter(a=>!state.shadow||(a.cast??casts(renderer,a.object))).flatMap(({object})=>!plainly||!state.lit?[{object}]:
                [{object,change:list=>lit.sort(list,false,plainly)},{object,into:state.recordInto,top:lit.scene,change:list=>lit.sort(list,true,plainly)}])]){
            const r=await compileFor(renderer,into,object,state.camera,top,change).catch(()=>null)
            if(!r)continue
            ready.push(r.ready)
            for(const k of ['draws','pieces','ms'])prepared[k]+=r[k]
          }
        }catch(e){console.error('Virtual geometry could not prepare a draw.',e)}
      }
      const from=begun
      const over=Promise.all(ready).catch(()=>{}).then(()=>{
        for(const [state,meshes] of made)for(const mesh of meshes){
          if(state.meshes.includes(mesh)||Object.values(state.blocks).includes(mesh))join(state,[mesh])
          // It has left on the way.
          else discard(mesh)
        }
        for(const {mine,done} of batch){for(const bin of mine){preparing.delete(bin);bin.ready=null}done()}
        edition++
        prepared.wall=Math.max(prepared.wall,performance.now()-from)
        for(const state of opening)if(state.opening===over)state.opening=null
      })
      for(const state of opening)state.opening=over
    }
    begun=null
  }
  // Leave out what lies wholly outside the view. The others are drawn in the
  // order of the scene, after what Three draws by itself: all that is solid
  // here has laid down its depth before either. One that stands for a single
  // object is there when that is: a game may count on being told only then
  // (onBeforeRender). It comes last, for the first that is lit has the shadow
  // maps drawn, and in those it is told once more. What shows the very picture
  // that is being drawn is not in it: the card would refuse all of it.
  // coated: whether a pass puts another material in the place of its own, as a
  // function of the draw and that material. Then each thing is drawn once, as the
  // game has made it, for that other one may add up what lies one behind the
  // other, or show things from behind. No depth is laid down before.
  const corner=new T.Vector3()
  function sift(state,planes,seen,coated=null){
    const into=renderer.getRenderTarget(),coats=[]
    for(const mesh of state.meshes){
      const {box,rank,alone,shown,material,depth,cards,sieved}=bins[mesh.userData.bin],{recorded}=mesh.userData
      if(recorded&&!!mesh.userData.sieved!==(!!state.sieving&&sieved)){mesh.userData.sieved=!mesh.userData.sieved;aim(state,mesh)}
      // (A little after what is of the same order, and after all that has none.)
      mesh.renderOrder=ordered(alone)?alone.renderOrder+(!told(alone)?0:alone.renderOrder?1e-6:.6):drawOrder(rank,mesh.userData.order,cards&&world.cardsLast)
      mesh.visible=recorded!==undefined&&recorded!==!!state.lit?false:!planes?true:!shown||into&&!state.shadow&&showsPicture(material,into)||alone&&!inPicture(alone,seen)?false:single(alone)||!!box&&(box===everywhere||!box.isEmpty()&&planes.every(([x,y,z,w])=>corner.set(x>0?box.max.x:box.min.x,y>0?box.max.y:box.min.y,z>0?box.max.z:box.min.z).dot(point.set(x,y,z))+w>=0))
      // (What is recorded keeps what writes it down.)
      if(!depth||state.shadow||recorded)continue
      const coat=!!coated&&mesh.visible&&(coats[mesh.userData.bin]??=coated(mesh,material))
      if(!mesh.userData.depthOnly)mesh.material=coat?material:depth.colour
      else if(coat)mesh.visible=false
    }
    if(!state.shadow)for(const mesh of Object.values(state.blocks))mesh.visible=mesh.userData.draw>=DRAW_BESIDE===!!state.lit&&!coats.some((coat,i)=>coat&&bins[i].plain)
  }
  // A game can have things drawn in the order of its scene. Ours go by their own
  // then as well.
  const inOrder=group=>{if(!renderer.sortObjects)group.children.sort((a,b)=>a.renderOrder-b.renderOrder)}
  function likeOf(mesh){
    const i=mesh.userData.bin,bin=i===null?bins.find(b=>b?.plain):bins[i],object=bin?.like.deref()??mesh
    return {object,geometry:object.geometry,material:bin?.material??mesh.material}
  }
  // Of those that share a draw one speaks for all when a pass asks (pick).
  const speakerOf=draw=>bins[draw?.userData.virtual?draw.userData.bin:-1]?.speaker??null
  const someone=()=>{for(const b of bins){const o=b?.like.deref();if(o)return o}return nobody}
  const inPicture=(o,seen)=>{
    if(told(o)&&!seen(o))return false
    for(;o;o=o.parent)if(!o.visible)return false
    return true
  }
  const clip=new T.Matrix4(),frustum=new T.Frustum(),eye=new T.Vector3()
  const plane=p=>[p.normal.x,p.normal.y,p.normal.z,p.constant]
  // What each camera was last shown, for the shadow maps that are drawn for
  // it. `observer` is the one that this is about now.
  const NO_LAMPS=new Float32Array(0)
  let observer={eye:[0,0,0],scale:0,still:0,spread:0,lamps:NO_LAMPS,pixels:Infinity}
  const observers=new WeakMap()
  // The lights that were on in the last picture. Three has just found them
  // when it comes to the first draw. Before that its list is empty.
  let lights=[],lightsAt=-1
  function lightsOf(scene){
    if(lightsAt===renderer.info.frame)return
    lightsAt=renderer.info.frame
    lights=renderer.lighting?.getNode(scene).getLights().filter(l=>l.isPointLight||l.isSpotLight)??[]
  }
  // The lamps nearest to the eye. Of more than there is room for the last
  // count less and less, so that none comes or goes all at once. Four numbers
  // each: its place and how much it counts.
  let on=new Float32Array(LAMPS*4)
  function lampsAt(eye){
    let n=0
    for(const light of lights)for(const lamp of light.points??[light]){
      if(!(lamp.intensity>0))continue
      if(n===on.length){const all=on;on=new Float32Array(n*2);on.set(all)}
      const e=lamp.parent?lamp.matrixWorld.elements:null,p=lamp.position
      on[n++]=e?e[12]:p.x;on[n++]=e?e[13]:p.y;on[n++]=e?e[14]:p.z
      on[n++]=Math.hypot(on[n-4]-eye[0],on[n-3]-eye[1],on[n-2]-eye[2])
    }
    if(!n)return NO_LAMPS
    const list=on.slice(0,n)
    if(n<=LAMPS*4){for(let i=3;i<n;i+=4)list[i]=1;return list}
    // How far away the first is for which there is no room.
    const far=new Float32Array(n/4)
    for(let i=0;i<n;i+=4)far[i/4]=on[i+3]
    const end=far.sort()[LAMPS]
    let k=0
    for(let i=0;i<n;i+=4)if(on[i+3]<end){
      list[k++]=on[i];list[k++]=on[i+1];list[k++]=on[i+2]
      list[k++]=Math.min(1,(end-on[i+3])/Math.max(end*.2,1e-9))
    }
    return list.subarray(0,k)
  }
  // Geometry that is drawn as clusters now, and since which draw. Three gives
  // back its copy on the card if it has not needed it for a while, and once what it
  // remembers of the draws. Only once: a pass that Three draws now and then, such as
  // an outline after a click, would have its shaders made anew each time.
  const spent=new Map(),emptied=new WeakSet(),records=drawRecords(renderer)
  function spend(geometry){spent.delete(geometry);spent.set(geometry,renderer.info.render.calls)}
  function giveBack(){
    const now=renderer.info.render.calls
    let most=8
    for(const [geometry,since] of spent){
      if(now-since<1000||!most--)break
      spent.delete(geometry)
      if(!freeVertices(renderer,geometry,since))spent.set(geometry,now)
      else if(!emptied.has(geometry)){emptied.add(geometry);records.spent(geometry)}
    }
  }
  // The frame of this picture and of the last one before it. Three counts turns of
  // the screen, and a game need not draw in each of them.
  let tick=-1,past=-1,built=0,tidied=0
  // Turns of the screen that go by without a picture though the card is done with
  // the last one. A frame that takes long holds them up as well, so many of them
  // are a page that waits by choice, for it draws only when there is something new.
  let idle=0,counting=false,rested=-Infinity,done=-Infinity
  const pass=()=>{
    if(++idle===5){
      const last=drawn
      backend.device.queue.onSubmittedWorkDone().then(()=>{if(last===drawn)done=performance.now()})
    }
    if(idle<10||done<drawn||performance.now()-done<250)return void requestAnimationFrame(pass)
    counting=false;rested=performance.now()
  }
  // Shadow maps that stay are drawn again when something in them is another
  // one. alike: it only took over from what looks the same. Then they are
  // drawn once more in a while, and when all of it is there. news: what is
  // known of it (render/changes.js).
  let stale=null
  function changedNow(alike=false,news=true){
    if(alike)stale??=performance.now()
    else{
      if(news===true)stale=null
      changed?.(news)
    }
  }
  // beforeView(shadow, hides, camera, top): told before every picture of `top`, so that whoever
  // follows a scene can catch up with it. lacks(): is something not there, or not
  // as it is by now? hidden: what Three is to leave out, for it
  // is drawn from here. guests: what it draws although it stands nowhere.
  // pick(as, standIn, answers, speak): called before a pass that says itself how
  // each object is drawn, or that asks the game for a value with each. Returns
  // whether some are left to Three for this one, and puts them into the set
  // `picked`. askers: by name, what has made Three draw whole pictures, because
  // it asks for what only an object knows.
  const world={beforeView:null,pick:null,lacks:()=>false,hidden:new Set(),guests:[],askers:new Set()}
  let apart=false
  // The kept maps that a piece has been chosen for in this frame, which may
  // still be drawn right now.
  const underWay=new Set()
  // The lights whose maps a game keeps itself and had drawn while something was
  // not there yet, or not as it is by now (`lacks`, adopt.js). It has said once
  // that such a map is out of date, and does not know that something was missing
  // in it. So it is drawn once more when all is there. Until then as well, after
  // a quarter of a second, a half, one, two …, because Three stands in by then
  // for some of what is not ready. repaid: those that are drawn for that reason
  // in this frame, which is not a new order.
  const owed=new Set(),repaid=new Set()
  let owing=0,wait=250
  function repay(){
    repaid.clear()
    const lacking=world.lacks()
    if(!owed.size||lacking&&drawn-owing<wait)return
    for(const light of owed){light.shadow.needsUpdate=true;repaid.add(light)}
    if(lacking)wait*=2
    else owed.clear()
  }
  const picked=setOf(()=>!apart),leftOut={has:o=>world.hidden.has(o)&&!(apart&&world.isPicked?.(o)),get size(){return world.hidden.size}}
  function picture({camera:c,scene:top,seen,hides}){
    // Three draws a shadow by overriding every material of the scene.
    const shadow=!!top.overrideMaterial?.isShadowPassMaterial,own=!shadow&&renderer.getRenderObjectFunction()
    oneForAll=!shadow&&!!top.overrideMaterial
    world.beforeView?.(shadow,hides,c,top)
    apart=false
    if(compiling(renderer)){
      const state=stateOf(c,shadow)
      Object.assign(state,{meant:renderer.info.frame,into:drawnInto(renderer,top),top})
      enlight(state)
      shared();sync(state);sift(state,null);halve(state,false)
      // What is there by now is made with this, what casts once its shadow is.
      for(const b of bins)if(shadow||!b?.cast)unseen.delete(b)
      return {without:world.hidden,and:[...drawsOf(state),...world.guests],over:overOf(state,c)}
    }
    const now=renderer.info.frame
    if(now!==tick){
      if(drawn===-Infinity)setTimeout(()=>backend.device.queue.onSubmittedWorkDone().then(begin,begin))
      past=tick;tick=now;drawn=performance.now();idle=0
      scene.turn();underWay.clear()
      if(!counting&&globalThis.requestAnimationFrame){counting=true;requestAnimationFrame(pass)}
      uploads.next();places.next()
      layers?.step(drawn,observer.eye)
      if(spent.size)giveBack()
      records.step()
      if(left){left=false;for(const state of states())clear(state)}
      if(stale!==null&&(drawn-stale>2000||!world.making))changedNow()
      if(owed.size||repaid.size)repay()
      // (Not every turn of the clock has a picture.)
      if(now-tidied>=256){
        tidied=now
        // What nobody has drawn for long lets go of its lists: a camera, or a
        // pass of one, as that of a whole map that is drawn in two parts since.
        for(const [camera,of] of [...views]){
          const idle=[...of].filter(([,s])=>now-s.used>IDLE),gone=idle.filter(([,s])=>!keeps(s))
          // (A kept map has everything ready but its lists.)
          for(const [,s] of idle)if(keeps(s))s.view.rest()
          release(camera,gone.length<of.size?gone.filter(([,s])=>s.view.megabytes):gone)
        }
        if(world.making)built=now
        else if(now-built>500)scene.fit()
      }
    }
    if(shadow&&!shadowAhead.has(c)){
      const light=lightOf(c,top)
      if(light&&!light.shadow.autoUpdate&&!repaid.has(light)&&world.lacks()){
        if(!owed.size)owing=drawn,wait=250
        owed.add(light)
      }
    }
    // Nothing is there yet. But what is on its way has its shaders built beside
    // the frames for whoever draws now, or the first thing of all would have
    // them built inside the one in which it comes.
    // What Three draws has its light from the record already now: its shaders were
    // made for that before the first picture. Lighting itself for the moment it
    // would need others, and all of them at once.
    if(!bins.length){
      const state=onTheWay?Object.assign(stateOf(c,shadow),{used:now,into:drawnInto(renderer,top),top}):{camera:c,shadow}
      if(!plainly||shadow||askersOf(renderer,top,nobody).names.length)return {without:world.hidden,and:world.guests}
      enlight(state)
      return {without:world.hidden,and:state.lit?[lit.object,...world.guests]:world.guests,over:overOf(state,c)}
    }
    // A pass can ask by itself for what only the objects know, as one that finds
    // out what lies under a pointer. Three draws that.
    const asking=shadow?null:askersOf(renderer,top,someone())
    if(asking?.names.length){
      for(const name of asking.names)world.askers.add(name)
      return null
    }
    const into=renderer.getRenderTarget()?.viewport??renderer.getDrawingBufferSize(size)
    let state=stateOf(c,shadow)
    if(state.pass==='static'){
      // The kept maps that were drawn before this one in the frame are done,
      // unless it is from inside one that this is asked for.
      for(const s of underWay)if(shadowPass.get(s.camera)!=='static'){s.view.leave();underWay.delete(s)}
      if(underWay.size&&!underWay.has(state))state=stateOf(c,shadow,1)
      else underWay.add(state)
    }
    if(shadow){
      // A mirror may have been looked into since the eye was.
      const asks=askedBy(renderer)
      if(observers.has(asks)){state.asks=asks;observer=observers.get(asks)}
    }else if((own||asking.each.length)&&world.pick){
      enlight(state)
      shared();sync(state)
      for(const uniform of asking.each)answerAs(uniform,speakerOf)
      const as=own?(o,g,material,group)=>drawnAs(renderer,top,c,o,g,material,group):null
      apart=world.pick(as,i=>{const mesh=state.meshes.findLast(m=>m.userData.bin===i&&!m.userData.recorded);return mesh&&as(mesh,mesh.geometry,bins[i].material)},
        asking.each.length?(object,material)=>answersOf(renderer,{scene:top,camera:c,object,material},asking.each):null,(i,o)=>{bins[i].speaker=o})
    }
    // What has been drawn from in this frame may not have been sent yet: a
    // thing can draw a picture of its own while it is drawn itself.
    const sieving=state.sieving=sifts(state,c)
    if(sieving)settleSieved()
    let {planes,job}=look(state,c,into.z??into.x,into.w??into.y,!shadow&&state.used===now)
    for(let turn=1;job===false;turn++){
      state=stateOf(c,shadow,turn)
      state.sieving=sieving
      ;({planes,job}=look(state,c,into.z??into.x,into.w??into.y,turn<TURNS&&state.used===now))
    }
    Object.assign(state,{used:now,into:drawnInto(renderer,top),top})
    enlight(state)
    if(!shadow)shownTo.set(c,state)
    if(sieving)partsOf(state).fit(scene.bins)
    const jobs=job?[job]:[]
    if(shadow){if(!shadowAhead.has(c))state.light??=lightOf(c,top)}
    // What else this frame will draw, once the eye has said how fine.
    else if(observers.has(c))ahead(now,jobs,c)
    if(jobs.length)scene.choose(jobs)
    const coated=shadow||!top.overrideMaterial&&!own?null:(mesh,m)=>!!top.overrideMaterial&&m.allowOverride||!!own&&!drawnAs(renderer,top,c,mesh,mesh.geometry,m).includes('as it is')
    shared();sync(state);sift(state,planes,seen,coated);inOrder(state.group)
    if(halve(state,state.sieving))sieve(state,c)
    return {without:leftOut,and:[...drawsOf(state),...world.guests],like:likeOf,over:overOf(state,c)}
  }
  // The shadow maps of the last frame look at the world again in this one,
  // for the same eye. Where from is known before they are drawn: from where
  // their lights are now, or what a map that is kept says it is going to
  // draw. Whoever looks elsewhere after all chooses for itself.
  function ahead(now,jobs,asks){
    for(const [c,of] of views){
      // (A map that did as it was in the last frame was not drawn in it.)
      const passes=[...of.values()],rested=shadowResting.get(c)===past,one=passes.find(s=>s.shadow&&(rested||s.used===past))
      if(!one||one.asks&&one.asks!==asks)continue
      const visit=(wide,high)=>{
        const state=of.get(shadowPass.get(c)??'all')
        if(!state||state.ready===now)return
        state.ready=now
        const {job}=look(state,c,wide,high)
        if(job)jobs.push(job)
      }
      const kept=shadowAhead.get(c),{light}=one
      if(kept)kept(renderer,visit)
      // The six sides of a lamp's map share a camera.
      else if(light&&one.pass==='all'&&light.castShadow&&!light.isPointLight&&light.shadow.autoUpdate){
        light.shadow.updateMatrices(light)
        visit(light.shadow.mapSize.width,light.shadow.mapSize.height)
      }
    }
  }
  const ofCamera=new WeakMap()
  function lightOf(c,top){
    let light=ofCamera.get(c)
    if(light?.shadow.camera!==c&&(light=renderer.lighting?.getNode(top).getLights().find(l=>l.shadow?.camera===c)??null))ofCamera.set(c,light)
    return light
  }
  // What several cameras see that share each draw, two eyes or two players
  // side by side, as if one saw all of it: from their middle, within the
  // planes that have the views of all on one side, and as fine as the one
  // wants it that shows things largest.
  const EDGES=[-1,1].flatMap(x=>[-1,1].flatMap(y=>[0,1].map(z=>[x,y,z])))
  function together({cameras},high){
    const middle=new T.Vector3(),at=cameras.map(s=>new T.Vector3().setFromMatrixPosition(s.matrixWorld)),ratio=renderer.getPixelRatio()
    for(const p of at)middle.addScaledVector(p,1/at.length)
    const views=cameras.map(s=>{
      const clip=new T.Matrix4().multiplyMatrices(visibilityProjection(s),s.matrixWorldInverse),back=clip.clone().invert()
      // (A view without an end has corners in no place at all.)
      const corners=EDGES.map(([x,y,z])=>new T.Vector3(x,y,s.coordinateSystem===T.WebGPUCoordinateSystem?z:z*2-1).applyMatrix4(back)).filter(p=>Number.isFinite(p.x+p.y+p.z))
      return {planes:new T.Frustum().setFromProjectionMatrix(clip,s.coordinateSystem,s.reversedDepth).planes,corners}
    })
    return {middle,spread:Math.max(...at.map(p=>p.distanceTo(middle))),near:Math.min(...cameras.map(s=>s.near)),
      lens:Math.max(...cameras.map(s=>Math.abs(s.projectionMatrix.elements[5])*Math.max(1,s.viewport?s.viewport.w*ratio:high)*.5*(s.isOrthographicCamera?s.far:1))),
      planes:views.flatMap(v=>v.planes.filter(p=>views.every(o=>o===v||o.corners.length===8&&o.corners.every(q=>p.distanceToPoint(q)>-1e-3*(1+q.distanceTo(middle))))))}
  }
  // What a camera looks at and how fine, for its view to choose by, on a
  // picture so many pixels wide and high. Returns the planes around it, and
  // the choice there is to make, if any. held: its list has to stay as it is
  // for now; `job` is false if that is not what there is to see.
  function look(state,c,wide,high,held=false){
    const {shadow}=state,h=height?.(c)??high,pixels=h*wide,several=c.isArrayCamera&&c.cameras.length?together(c,h):null
    const at=(several?eye.copy(several.middle):eye.setFromMatrixPosition(c.matrixWorld)).toArray()
    if(state.home)state.home.setPosition(state.origin.copy(eye).round())
    const lens=Math.abs(c.projectionMatrix.elements[5])*Math.max(1,h)*.5
    const flat=c.isOrthographicCamera
    // What a pixel of this camera covers: the same everywhere, or more the
    // further away.
    // Leaves thinned out in a map that stays let too much sun through for
    // good, and finer ones cost nothing once it is drawn.
    const may=!shadow?tau:state.pass==='static'&&shadowStays.has(c)?kept:texels
    const own={eye:at,scale:flat?0:(several?.lens??lens)/may,still:flat?may/lens:0,spread:several?.spread??0}
    if(!shadow&&(camera?c===camera:true)){
      // What it was last shown, as far as that gave way to the load.
      const give=state.view.give*state.view.loosen
      observer={...own,scale:own.scale/give,still:own.still*give,lamps:full?NO_LAMPS:lampsAt(at),pixels}
      observers.set(c,observer)
      shownCoarser.set(c,give)
    }
    if(!focus)middle.fromArray(observer.scale||observer.still?observer.eye:at)
    else middle.copy(focus)
    clip.multiplyMatrices(visibilityProjection(c),c.matrixWorldInverse)
    frustum.setFromProjectionMatrix(clip,c.coordinateSystem,c.reversedDepth)
    const planes=(several?.planes.slice(0,PLANES)??frustum.planes).map(plane)
    // Casters whose shadow nobody in view could show. What moves is drawn
    // anew each frame and can leave out more: the columns of a wide map
    // that a nearer one covers.
    const receivers=!shadow?null:state.pass==='moving'?movingReceivers(c):shadowReceivers(c)
    if(receivers)for(const p of receivers.planes)if(planes.length<PLANES)planes.push(plane(p))
    // A map that only moved draws the strips that are new.
    const region=shadow&&flat?shadowRegion(c):null
    // A shadow is as coarse as its map, and no finer than what the
    // observer is shown.
    const seen=shadow&&(observer.scale||observer.still)?observer:own
    // Metres ahead of a camera, or the share of a flat one's depth.
    const e=(several?c.cameras[0]:c).matrixWorldInverse.elements,k=flat?1/(c.far-c.near):1
    const front=[-e[2]*k,-e[6]*k,-e[10]*k,-(e[14]+(flat?c.near:0))*k]
    let without=0
    for(let i=1;i<sets.length;i++)if(sets[i]&&!sets[i](c))without|=1<<i
    // More triangles than this for a pixel or a texel cannot be told apart.
    // A kept shadow map is drawn in pieces, which must not be coarser than
    // the whole for being small: trees stand in clumps. Of a map drawn anew
    // for every picture nobody sees more than fits into that picture.
    state.view.ample=full||shadow&&(region||state.pass==='static')?0:(shadow?Math.min(pixels,observer.pixels):pixels)*density
    // One that is brought up to date piece by piece asks at once, on the card,
    // for each piece: what it has too many of differs from one to the next.
    const piece=state.pass==='static'?shadowTiles.get(c):null
    const enough=!full&&shadow&&flat&&state.pass==='static'&&!shadowStays.has(c)&&!piece?.fine?pixels*(1-(region?(region.right-region.left)*(region.top-region.bottom)/4:0))*density:0
    state.view.finest=shadow?1:finest
    state.view.coarsest=shadow?2:Math.max(1,coarsest)
    state.view.budget=!shadow?budget??Math.min(9e6,pixels*4.5):state.pass==='all'?Math.min(shadowBudget,pixels):shadowBudget
    const job=state.view.prepare({held,planes,without:without>>>0,kept:region?keptPlanes(region,clip):receivers?.hole?.length===4?receivers.hole.map(plane):null,front,eye:seen.eye,scale:seen.scale,still:seen.still,spread:seen.spread,texel:shadow?own.still:0,lamps:observer.lamps,
      ...(shadow&&own.scale?{light:own.eye,lightScale:own.scale}:{}),
      ...(flat&&receivers?.sight?{sight:receivers.sight.map(plane),soft:SUN}:{}),
      near:several?.near||c.near||.05,focus:middle.toArray(),full,piece:state.pass==='static'&&shadowPieces.has(c),entire:!region&&!shadowTiles.has(c),mark:state.pass==='static'?piece??(region?'strip':'whole'):null,enough,least:shadow?least:0,flags:(shadow?CASTERS:0)|(flat?0:DEEP)|(only[state.pass]??0)|(state.pass==='moving'?TOUCHES:0)|(state.sieving?PARTED:0)})
    if(state.hair){const {give,loosen}=state.view;state.hair.set(own.scale?give*loosen/own.scale:0,own.still*give*loosen)}
    return {planes,job}
  }
  // The region is a rectangle of the map, in clip space.
  function keptPlanes({left,right,bottom,top},{elements:m}){
    const side=(row,sign,edge)=>{
      const x=m[row]*sign,y=m[row+4]*sign,z=m[row+8]*sign,k=1/Math.hypot(x,y,z)
      return [x*k,y*k,z*k,(m[row+12]*sign-edge)*k]
    }
    return [side(0,1,left),side(0,-1,-right),side(1,1,bottom),side(1,-1,-top)]
  }
  function release(c,passes=[...views.get(c)??[]]){
    const of=views.get(c)
    for(const [key,state] of passes){
      state.group.removeFromParent()
      state.record?.removeFromParent()
      state.view.dispose()
      state.parts?.dispose()
      for(const m of [...state.meshes,...Object.values(state.blocks)])discard(m)
      state.meshes=[];state.blocks={}
      of.delete(key)
    }
    if(!of?.size)views.delete(c)
  }
  const report=state=>({camera:state.camera.id,shadow:state.shadow,pass:state.pass,...state.view.counts,cuts:state.view.cuts,kept:state.view.kept,checked:state.view.checked,overflow:state.view.overflow,holes:state.view.holes,loosen:+(state.view.loosen*state.view.give).toFixed(2),draws:state.meshes.filter(m=>m.visible).length+Object.values(state.blocks).filter(m=>m.visible).length,
    megabytes:state.view.megabytes,...state.parts?{parts:{on:!!state.sieving,...state.parts.told,bins:undefined,megabytes:+(state.parts.bytes/2**20).toFixed(1)}}:{}})
  function removeModel({mesh,shape,at,bins:list}){
    if(!--shape.users){shapes.delete(shape.key);scene.removeMesh(mesh);wished-=shape.triangles;here-=shape.triangles}
    scene.removeModel(at,list.length)
    list.forEach(leave)
  }
  // Does one picture follow the other, as in a game that is being played?
  // played: also while one of them takes long.
  const running=()=>busy()&&performance.now()-rested>A_WHILE
  const played=()=>drawn!==-Infinity&&performance.now()-rested>A_WHILE
  // What the page is busy with (cook.js). Its first picture is there when
  // the card is done with it. A page that shows none for long may be
  // waiting for a player to press a key.
  let loading=true,hurried=false
  const pace=()=>loading?'loading':busy()||drawn===-Infinity&&!hurried?'drawing':null
  function begin(){
    if(!loading)return
    loading=false
    clearTimeout(patience)
    // (What is in this scene, whatever another one of the page is still waiting for.)
    for(const {wish} of shapes.values())wish.wait=false
    wake()
  }
  const patience=setTimeout(begin,LOADING)
  drawers.add(pace)
  // hurry: someone waits for all of it, so it does not wait for a picture.
  // making: some of it is still on its way: with a worker, handed over or
  // being compiled.
  Object.defineProperty(world,'making',{get(){const c=cooking();return !!(onTheWay||c.queued.length||c.working.length||uploads.waiting||places.waiting||preparing.size||begun)}})
  // Seen in the pictures of this scene from now on, and in no other.
  let away=null
  function drawIn(where){away?.();away=where?takePart(renderer,where,picture,opened,{movers,get takes(){return world.hidden}}):null}
  drawIn(where)
  return Object.assign(world,{ease,cardsLast,seenOnly:sieves?seenOnly:false,opened,draws:root,drawIn,picked,scene,lit,model,compiled,place,expect(n){awaited+=n},inTurn:n=>places.turn(Math.max(n,A_FEW)),spend,compile,standins,drawing:busy,running,played,hurry(){hurried=true;begin()},setOf,noSet,move,pair,become,spread,show,unveil,oneOf,thrown:thrownAway(renderer),remove,layers,removeModel,bins,release,full,changed:changedNow,
    view:(c,pass='all')=>views.get(c)?.get(pass)?.view??null,parts:(c,pass='all')=>views.get(c)?.get(pass)?.parts??null,viewOf:(id,pass='all')=>states().find(s=>s.camera.id===id&&s.pass===pass)?.view??null,
    async measure(){for(const s of states())await s.view.measure();return states().map(report)},
    stats:()=>({...scene.stats(),cook:{...cooked,...cooking()},waiting:uploads.waiting+places.waiting,...lit?{lit:{...lit.stats(),others:bins.reduce((n,b)=>(b?.why&&(n[b.why]=(n[b.why]??0)+1),n),{})}}:{},preparing:[...preparing].map(b=>b.material.name),prepared,asked:drawAnswers(renderer),bins:known.size,shapes:shapes.size,tau,texels,kept,views:states().map(report)}),
    dispose(){over=true;drawers.delete(pace);begin();for(const c of [...views.keys()])release(c);for(const b of bins)b?.dispose();for(const m of plainDepth)m.dispose();lit?.dispose();layers?.dispose();sieves?.boxes?.dispose();scene.dispose();drawIn(null)}})
}
let tags=0
// The sun is half a degree wide, so a shadow is blurred by 9 mm for every
// metre between it and what throws it. A caster may be off by a quarter of
// that.
const SUN=.0023
// From which side a surface is seen: where its triangles face, from behind,
// or from both.
const SIDES={[T.FrontSide]:1,[T.BackSide]:-1,[T.DoubleSide]:0}
// Where a draw stands among those of its view: in the order of the scene, for of
// two surfaces closer together than the depth can tell the later one is seen.
// A leaf lies on nothing. So the cards of leaves and needles come after
// everything else. They are mostly holes and hide little of what stands behind
// them, while a trunk before them hides them by the hundred. And the card has to
// ask for each of their pixels whether anything is there, mostly by reading a
// picture, unless something nearer is there already.
export const drawOrder=(rank,order=0,cards=false)=>order+Math.min(.5,rank*1e-9+(cards?.25:0))
// How many lists a camera has at most for the pictures it draws in a frame.
const TURNS=4
// And after how many pictures without it they go back.
const IDLE=1800
// Bytes of finished meshes a frame sends to the card.
const A_FRAME=6*2**20
// And how many objects take their places in it, some 6 ms of work. One that comes
// by itself costs as much as a few of those that come together.
const A_CROWD=6000,A_FEW=5
// For how long a page that has once waited is taken to do so again.
const A_WHILE=3e4
// How long a page is taken to be loading that has not drawn anything.
const LOADING=3e4
// Three multiplies a surface by `vInstanceColor` when its mesh has one.
const noColour=new T.InstancedBufferAttribute(new Float32Array(3),3)
const nowhere=new T.Scene()
// In place of an object, for what is placed without one. It has whatever a
// material may ask of the placements (hooks.js).
const ANY=new Proxy({},{get:()=>true}),standIn=(geometry,material)=>Object.assign(new T.Mesh(geometry,material),{userData:{virtual:{attributes:ANY}}}),nobody=standIn()

const namesOf=own=>own.map(({name,size,whole,as})=>[name,size,whole??'',as?as.array.constructor.name+!!as.normalized:''].join(':')).join()
const once=f=>()=>{f?.();f=null}
// Three keeps all that it has ever drawn, and with it whatever that stands for,
// until the mesh itself is disposed of. And it destroys the index of a geometry
// with it. This one is everyone's.
function discard(mesh){
  const {geometry}=mesh
  mesh.removeFromParent();mesh.dispose()
  geometry.index=geometry.indirect=null;geometry.dispose()
}

// What the cook needs of some parts, in arrays of its own. Parts of one
// geometry (its groups) keep sharing its vertices.
function sourceOf(parts,about){
  const geometries=[],numbers=new Map()
  const list=parts.map(({geometry:g,range,fill,material,picture=null,look=null})=>{
    const {position}=g.attributes
    if(!numbers.has(position)){
      numbers.set(position,geometries.length)
      geometries.push(Object.fromEntries(Object.entries(g.attributes).filter(([,a])=>!ofEach(a)).map(([name,a])=>[name,ownAttribute(a)])))
    }
    const {start,count}=rangeOf(g,range),i=g.index
    return {geometry:numbers.get(position),index:i?i.array.slice(start,start+count):null,start:i?0:start,count,fill:fill??(material.alphaTest>0?.35:1),...(look?{look:{...look,data:look.data.slice()}}:picture?{picture}:null)}
  })
  const {skin,morph,geometry:{morphAttributes:{position,normal},morphTargetsRelative}}=parts[0]
  return {geometries,parts:list,...about,morph:morph?{relative:!!morphTargetsRelative,positions:position?.map(ownAttribute)??null,normals:normal?.map(ownAttribute)??null}:null,
    skin:skin?{bind:Float32Array.from(skin.bindMatrix.elements),inverses:Float32Array.from(skin.skeleton.boneInverses.flatMap(m=>m.elements))}:null}
}
function ownAttribute(attribute){
  const a=plainAttribute(attribute),{array,size,step,offset,count}=a
  if(step===size)return {...a,array:array.slice(offset,offset+count*size),offset:0}
  const out=new array.constructor(count*size)
  for(let i=0;i<count;i++)for(let k=0;k<size;k++)out[i*size+k]=array[i*step+offset+k]
  return {...a,array:out,step:size,offset:0}
}
// The triangles a part draws: all, or those of its range.
export function rangeOf(g,only){
  const total=g.index?.count??g.attributes.position.count
  const a=Math.max(g.drawRange.start,only?.start??0),b=Math.min(total,g.drawRange.start+g.drawRange.count,only?only.start+only.count:Infinity)
  const count=Math.max(0,b-a)
  return {start:a,count:count-count%3}
}
