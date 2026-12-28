import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,float,mix,nodeObject,passTexture,positionWorld,sampler,screenUV,smoothstep,texture,uniform,uniformArray,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {cloudSystem} from './system.js'
import {relight} from './light.js'
import {weatherDesk} from './answers.js'
import {swayOf} from './wind.js'
export {cloudRequest} from './weather-state.js'
export {landLevel} from './bolt.js'
import {viewWgsl,WHOLE} from './air.js'
import {sparkWgsl} from './view.js'
import {shadeCells,shadeRead} from './shade-read.js'
import {domeRead} from './dome.js'
import {gazeOf} from './schedule.js'
import {flashView} from './flash-view.js'
import {rainView} from './rain-view.js'
import {STILL,stillSky} from './still.js'
import {stillMeter} from './still-meter.js'
import {lookWgsl,stillShown as shownWgsl} from './still-look.js'
import {gainOf,skyPainter} from './paint.js'
import {RegionLight} from './region-light.js'
import {earth} from '../lighting/scattering.js'
import {moonWeight,skyKey} from '../lighting/moon.js'
import {nightWeight} from '../lighting/night.js'
import {projectClouds} from '../lighting/cloud-shadow.js'
import {sunLight} from '../lighting/sun-light.js'
import {perRender} from '../render/per-render.js'
import {setVeil} from '../render/veil.js'

// Clouds of a Three world. "cloudPicture" is made with the finish and
// lays the clouds over the scene by its depth. "skyClouds" owns the
// weather and joins the physical daylight. Either works without the
// other: with no picture the clouds stand in the sky behind everything.

export const raw=(gpu,type=T.HalfFloatType,format=T.RGBAFormat)=>{
  const t=new T.ExternalTexture(gpu)
  t.type=type;t.format=format
  t.image={width:gpu.width,height:gpu.height}
  t.generateMipmaps=false
  t.minFilter=t.magFilter=T.LinearFilter
  return t
}

const lay=wgslFn(`
fn cloudsOver(colour: texture_2d<f32>, limits: texture_2d<f32>, uv: vec2f, z: f32, clear: f32, lens: mat4x4f, glow: f32, sheet: f32) -> vec4f {
  let v = lens*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,z,1.0);
  let limit = select(select(length(v.xyz/v.w),1e9,z==clear),sheet*length(v.xyz)/abs(v.z),sheet>0.0);
  let n = vec2i(textureDimensions(colour));
  let at = uv*vec2f(n)-0.5;
  let f = at-floor(at);
  // Take the clouds from picture cells that look at the same surface, so
  // a ridge keeps its edge against a bright bank.
  let i = clamp(vec4i(vec2i(floor(at)),vec2i(floor(at))+1),vec4i(0),n.xyxy-1);
  let there = vec4f(textureLoad(limits,i.xy,0).r,textureLoad(limits,i.zy,0).r,textureLoad(limits,i.xw,0).r,textureLoad(limits,i.zw,0).r);
  let w = vec4f(1.0-f.x,f.x,1.0-f.x,f.x)*vec4f(1.0-f.yy,f.yy)*(alike(limit,there)+0.0002);
  var total = w.x+w.y+w.z+w.w;
  var sum = textureLoad(colour,i.xy,0)*w.x+textureLoad(colour,i.zy,0)*w.y+textureLoad(colour,i.xw,0)*w.z+textureLoad(colour,i.zw,0)*w.w;
  if (glow>0.0) { sum += vec4f(vec3f(0.72,0.81,1.0)*(dot(vec4f(spark_of(there.x),spark_of(there.y),spark_of(there.z),spark_of(there.w)),w)*glow),0.0); }
  // Through a small gap in a tree none of them may look. Then the nearest
  // that do see past the tree tell what hangs behind it, or a clear sky would
  // sparkle in every wood under a dark one.
  if (total<0.01) {
    var far = 1.5;
    for (var ring = 0; ring < 6; ring++) {
      for (var k = 0; k < 8; k++) {
        let a = (f32(k)+0.37*f32(ring))*0.7853982;
        let q = clamp(vec2i(round(at+vec2f(cos(a),sin(a))*far)),vec2i(0),n-1);
        let end = textureLoad(limits,q,0).r;
        let same = alike(limit,vec4f(end)).x;
        if (same>0.1) { sum += (textureLoad(colour,q,0)+vec4f(vec3f(0.72,0.81,1.0)*(spark_of(end)*glow),0.0))*same; total += same; }
      }
      if (total>0.5) { break; }
      far *= 1.9;
    }
  }
  return sum/max(total,1e-9);
}
// The ninth power of the smaller distance over the larger. All sky is alike.
fn alike(limit: f32, there: vec4f) -> vec4f {
  let r = max(min(vec4f(limit),there),vec4f(1.0))/max(max(vec4f(limit),there),vec4f(1.0));
  let r4 = r*r*r*r;
  return select(r4*r4*r,vec4f(1.0),(there>vec4f(1e8))&vec4<bool>(limit>1e8));
}
${sparkWgsl.slice(sparkWgsl.indexOf('fn spark_of'))}`)

class PictureNode extends T.Node{
  static get type(){return 'CloudPicture'}
  constructor(depthNode,draw,colour){
    super('vec4')
    this.depthNode=depthNode
    this.draw=draw
    this.picture=passTexture(this,colour)
    this.updateBeforeType=T.NodeUpdateType.RENDER
  }
  updateBefore(frame){this.draw(frame)}
  setup(){return this.picture}
}

// "still" leaves the clouds to the sky behind everything. Where land stands
// behind some of them they are laid over it from the same picture, see
// still.js, and then only drops are drawn. Of a "picture" from a file nobody
// knows how far away its clouds are.
export function cloudPicture(renderer,camera,{still=false,picture:file=null}={}){
  const device=renderer.backend.device
  // One pixel of nothing until the clouds are connected.
  const blank=device.createTexture({size:[1,1],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
  device.queue.writeTexture({texture:blank},Uint16Array.of(0,0,0,0x3c00),{bytesPerRow:8},[1,1])
  const none=device.createTexture({size:[1,1],format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
  const empty=[raw(blank),raw(none,T.FloatType,T.RedFormat)]
  let system=null,wrapped=[],sizes=[0,0],drawn=0
  const rays=new T.Matrix4(),world=new T.Matrix4(),prior=new T.Matrix4(),lens=new T.Matrix4(),inverse=uniform(lens)
  // What white paper in the sun shows.
  const paper=uniform(1.6)
  const clear=uniform(renderer.reversedDepthBuffer?0:1),flash=flashView(device,{lens:inverse,clear,wrap:gpu=>raw(gpu,T.FloatType)})
  const rain=rainView(device),drops=texture(empty[1]),raining=uniform(0),wet=uniform(new T.Vector3()),forward=new T.Vector3(),whole=new T.Vector2()
  let eye=null,lit=null,fresh=true,calm=Infinity,due=true,node,limits,behind=null,wetter=null,coarse=null,wrap=null
  const place=new T.Vector3(),seat=new T.Vector3(),pose=new T.Quaternion(),turned=new T.Quaternion()
  const stands=!!(still||file),stood=stands?stillView(device):null,outward=uniform(rays),meter=still&&!file?stillMeter(device):null
  // Remember the camera before a finish shifts its lens inside a pixel.
  function prepare(cut=false){
    prior.copy(world)
    world.copy(camera.matrixWorldInverse).setPosition(0,0,0).premultiply(camera.projectionMatrix)
    rays.copy(world).invert()
    lens.copy(camera.projectionMatrix).invert()
    // The last picture is moved to where each cloud is seen now, so even a
    // fast flight can use it. Only a leap or a snap turn starts anew.
    camera.getWorldPosition(place);camera.getWorldQuaternion(pose)
    if(cut||place.distanceTo(seat)>150||pose.angleTo(turned)>.5)fresh=true
    seat.copy(place);turned.copy(pose)
    due=true
  }
  function draw(depthTexture){
    if(!system)return
    const depth=renderer.backend.get(depthTexture).texture
    if(!depth)return
    if(stands){
      if(due){
        shower(depth)
        coarse=meter?.look({rays:rays.elements,clear:clear.value,depth,...stood.state})??null
        if(coarse)setVeil(wrap??=raw(coarse))
      }
      due=false
      return
    }
    flash.resize(depth.width,depth.height)
    const {view,tune}=system,w=Math.max(8,Math.ceil(depth.width*tune.scale)),h=Math.max(8,Math.ceil(depth.height*tune.scale))
    if(view.resize(w,h,tune.every)){
      wrapped=[0,1].map(i=>({picture:raw(view.pictures[i]),limit:raw(view.limits[i],T.FloatType,T.RedFormat)}))
      sizes=[w,h];fresh=due=true
    }
    // The bloom and the final picture each ask for the clouds before they
    // are drawn. The first of them gets a new picture, the rest share it.
    if(!due)return
    due=false
    if(fresh){view.reset();prior.copy(world)}
    // After a cut there is no last picture to take the other three of four
    // pixels from, so look at them all at once. Not again and again while
    // a view keeps leaping about.
    const moved=eye&&!fresh?system.from(eye):[0,0,0],rounds=fresh&&calm>12?4:1
    const now=system.lamp,lamp=relight(now,fresh?null:lit)
    let turn
    calm=fresh?0:calm+1
    eye=[...system.eye];lit=now;fresh=false
    for(let i=0;i<rounds;i++){
      const encoder=device.createCommandEncoder({label:'Cloud picture'}),pass=encoder.beginComputePass({label:'Cloud picture'})
      turn=view.draw(pass,{rays:rays.elements,lens:lens.elements,prior:prior.elements,moved,screen:[depth.width,depth.height],depth,
        clear:clear.value,footprint:2/(camera.projectionMatrix.elements[5]*depth.height),air:tune.air,flash:system.strike?.h??null,haste:system.haste,lamp,level:system.level})
      pass.end()
      device.queue.submit([encoder.finish()])
    }
    node.picture.value=wrapped[turn].picture
    limits.value=wrapped[turn].limit
    setVeil(wrapped[turn].picture)
    prior.copy(world)
    drawn++
    shower(depth)
  }
  // Drops near the eye go over the finished picture, see "front".
  function shower(depth){
    renderer.getDrawingBufferSize(whole)
    rain.draw({world:world.elements,rays:rays.elements,forward:forward.set(0,0,-1).applyQuaternion(turned).toArray(),lens:camera.projectionMatrix.elements[5],
      near:camera.near,depth,clear:clear.value,size:[Math.max(1,whole.x),Math.max(1,whole.y)],most:system.tune.drops})
    raining.value=rain.picture?1:0
    const seen=wetter?.picture??drops
    if(rain.picture&&seen.value.sourceTexture!==rain.picture)seen.value=raw(rain.picture,T.UnsignedByteType,T.RedFormat)
  }
  // rgb to add and the share of the backdrop that stays, for one pixel. sheet:
  // how far off something is that left no depth, 0 for nothing.
  function sample(depthNode,uv=screenUV,sheet=float(0)){
    node??=new PictureNode(depthNode,()=>draw(depthNode.value),empty[0])
    limits??=texture(empty[1])
    const at=nodeObject(node)
    return Fn(()=>lay(at,limits,uv,depthNode.sample(uv).level(0).r,clear,inverse,flash.glow,sheet))()
  }
  // Sheets and spray of water leave no depth. Before the open sky a dark cloud
  // would hide them, and before a mountain in the clouds they would be as pale
  // as the mountain. "loose" helps there: {motion} is the motion target of the
  // frame (render/history.js). It has how far off a sheet is, and for spray a
  // negative share, .75 for each time that drops cover the pixel. {drawn} is
  // the frame, {behind, depth} what was there before the water
  // (water/scene-copy.js). So of the light between the drops only that of the
  // sky or the land gives way to the clouds.
  function over(surface,depthNode,uv=screenUV,loose=null){
    behind=depthNode
    if(stands)return Fn(()=>{
      const seen=vec3(surface).toVar(),z=depthNode.sample(uv??screenUV).level(0).r.toVar()
      If(z.notEqual(clear),()=>{seen.assign(before(seen,z,uv))})
      return seen
    })()
    if(!loose)return flash.over(surface,sample(depthNode,uv).toVar(),depthNode,uv)
    return Fn(()=>{
      const seen=vec3(surface).toVar(),there=loose.motion.sample(uv).level(0).toVar(),z=depthNode.sample(uv).level(0).r.toVar()
      const at=inverse.mul(vec4(uv.x.mul(2).sub(1),uv.y.mul(-2).add(1),z,1)),nearer=there.z.mul(1.05).lessThan(at.z.div(at.w).abs()).or(z.equal(clear))
      const sheet=nearer.select(there.z,0).toVar(),cloud=sample(depthNode,uv,sheet).toVar()
      // (The surface of water itself has a share too. It is in the depth.)
      If(there.w.lessThan(0).and(sheet.equal(0)).and(z.equal(loose.depth.sample(uv).level(0).r)),()=>{
        // What the drops leave open, if they lie about two deep.
        const left=there.w.div(1.5).add(1).max(0).pow2().toVar()
        const far=loose.behind.sample(uv).level(0).rgb.mul(left).div(loose.drawn.sample(uv).level(0).rgb.max(1e-6)).clamp()
        seen.mulAssign(far.mul(cloud.a.oneMinus()).oneMinus())
        cloud.assign(vec4(cloud.rgb.mul(left),1))
      })
      return flash.over(seen,cloud,depthNode,uv)
    })()
  }
  // A surface behind what stands before it in the picture of a still sky.
  function before(seen,z,uv=screenUV,light){
    const at=outward.mul(vec4(uv.x.mul(2).sub(1),uv.y.mul(-2).add(1),z,1)).toVar(),way=at.xyz.div(at.w).toVar(),away=way.length().toVar()
    return stood.before(seen,way.div(away),away,light)
  }
  // The same as the glow of the lens sees it. Sunlit cloud is as bright as
  // white paper. Only its rims before the sun and lightning shine out.
  function glow(surface,depthNode,uv){
    if(stands)return Fn(()=>{
      const seen=vec3(surface).toVar(),z=depthNode.sample(uv??screenUV).level(0).r.toVar()
      const shine=v=>v.mul(smoothstep(1,2.5,v.dot(vec3(.2126,.7152,.0722)).div(paper)))
      If(z.equal(clear),()=>{seen.assign(shine(seen))}).Else(()=>{seen.assign(before(seen,z,uv,shine))})
      return seen
    })()
    const cloud=sample(depthNode,uv).toVar(),light=cloud.rgb.dot(vec3(.2126,.7152,.0722)).div(paper)
    return flash.over(surface,vec4(cloud.rgb.mul(smoothstep(1,2.5,light)),cloud.a),depthNode,uv)
  }
  // The finished picture, before its light is turned into colours for the
  // screen. Anti-aliasing would wipe the drops away.
  const front=colour=>Fn(()=>{
    const seen=vec4(colour).toVar()
    // With no clouds to draw nobody else asks for the drops.
    if(stands)wetter??=new PictureNode(behind,()=>draw(behind.value),empty[1])
    const at=wetter?.picture??drops
    If(raining.greaterThan(0),()=>{seen.rgb.assign(mix(seen.rgb,wet,at.sample(screenUV).level(0).r))})
    return seen
  })()
  // What falls around the eye. A flash lights it up too.
  function falls(v,shine){
    const {strike}=system,at=strike?.at,far=at?Math.hypot(at[0]-v.eye[0],at[2]-v.eye[2])/3000:0
    const more=flash.glow.value/(1+far*far)
    rain.update({...v,shine:shine.map((x,i)=>x+more*[.3,.34,.42][i])})
    wet.value.fromArray(rain.light)
  }
  return {still:stands,stood,over,glow,front,falls,sample,prepare,connect(v,sunlight=5){system=v;paper.value=sunlight/Math.PI;fresh=true},reset(){fresh=true;calm=Infinity},
    // The flash of this frame over the picture.
    strike:(v,light)=>flash.update(v,{...light,world,camera}),
    set air(before){flash.air=before},
    // The current picture for a light meter, if there is one.
    meters:!stands||!!meter,
    get source(){return stands?coarse??blank:system?.view.picture??blank},
    // The same for a mirror of the scene, null while no cloud is to be laid over
    // it (water/mirror-memory.js). With how far off everything stood that the
    // clouds end at, and what makes such distances of a depth.
    get cover(){
      if(stands)return coarse&&{picture:coarse}
      const {picture,limit}=system?.view??{}
      return picture?{picture,limit,lens:lens.elements,clear:clear.value}:null
    },
    stats:()=>({drawn,size:sizes,rain:rain.stats()}),
    dispose(){system=null;setVeil();rain.dispose();stood?.dispose();meter?.dispose();blank.destroy();none.destroy();flash.dispose()}}
}

const skyUv=wgslFn(`
fn clearSkyUv(dir: vec3f, light: vec3f, h: f32) -> vec2f {
  return cloud_view_uv(dir,light,h,vec2f(${WHOLE.across}.0,${WHOLE.rows}.0));
}
${viewWgsl.slice(viewWgsl.indexOf('fn view_uv'),viewWgsl.indexOf('const VEIL_SIZE')).replace('fn view_uv','fn cloud_view_uv')}`)
const domeUv=wgslFn(domeRead)
const shadeAt=wgslFn(shadeRead)
const stillLook=wgslFn(lookWgsl),stillShown=wgslFn(shownWgsl)
// The pictures of a still sky for the shaders of the scene.
function stillView(device){
  // Shaders are built for the format that they see first, so an empty place
  // needs pictures of the right kinds too.
  const none=['rgb9e5ufloat','r8unorm','rgb10a2unorm','rgba16float'].map(format=>device.createTexture({size:[1,1],format,usage:GPUTextureUsage.TEXTURE_BINDING}))
  const round=(gpu,type,format)=>{const t=raw(gpu,type,format);t.wrapS=T.RepeatWrapping;return t}
  // All of them are read with the sampler of the first one. Three would claim one
  // for each that could be filtered, eleven for two skies, and the end of a frame
  // that has water in it too would need more than the sixteen there are.
  const lent=t=>{t.minFilter=t.magFilter=T.NearestFilter;return t}
  const kinds={
    sky:v=>round(v?.picture??none[0],T.UnsignedInt5999Type,T.RGBFormat),
    gaps:v=>lent(round(v?.gaps??none[1],T.UnsignedByteType,T.RedFormat)),
    ways:v=>lent(round(v?.ways??none[2],T.UnsignedByteType,T.RGBAFormat)),
    smooth:v=>lent(round(v?.smooth??none[3])),
    behind:v=>lent(round(v?.behind??none[3]))
  }
  const slots=[0,1].map(()=>({held:null,...Object.fromEntries(Object.entries(kinds).map(([k,make])=>[k,texture(make())])),low:uniform(0),floor:uniform(0),gain:uniform(1),there:uniform(0),gone:uniform(new T.Vector3())})),come=uniform(0)
  // How near clouds are in bands of elevation, four of them in each vector.
  const bands=uniformArray(Array.from({length:6},()=>new T.Vector4()))
  // The sky without clouds.
  const clear=texture(lent(raw(none[3]))),light=uniform(new T.Vector3(0,1,0)),height=uniform(.001)
  function hold(slot,v){
    if(slot.held===v)return
    slot.held=v
    slot.there.value=v?1:0
    for(const [k,make] of Object.entries(kinds))slot[k].value=make(v)
    if(v){slot.low.value=v.low;slot.floor.value=v.floor;slot.gain.value=1/v.gain}
  }
  // The clouds in a direction, or those before land that is "away" metres off,
  // see still-look.js.
  const look=(slot,dir,away)=>{
    const {sky,gaps,ways,smooth,behind,low,floor,gain,gone}=slot,band=dir.y.clamp(-1,1).asin().div(Math.PI).add(.5).mul(24).clamp(0,23.99).toInt()
    const near=bands.element(band.div(4)).element(band.mod(4)).max(.4)
    return stillLook(sky,gaps,ways,smooth,behind,clear,sampler(sky),dir,away,gone,vec4(low,floor,gain,near),vec4(light,height))
  }
  const one=(slot,dir,under)=>mix(under,look(slot,dir,1e9),stillShown(dir,slot.low).mul(slot.there))
  const lay=(slot,land,dir,away,lit)=>Fn(()=>{
    const over=look(slot,dir,away).toVar(),seen=vec3(land).toVar(),share=over.a.oneMinus().toVar()
    If(share.greaterThan(.002),()=>{
      const cloud=over.rgb.div(share).mul(strength).toVar()
      seen.assign(mix(seen,lit?lit(cloud):cloud,share))
    })
    return seen
  })()
  const strength=uniform(5)
  return {
    show(front,back,share,{eye,near,inside}){
      hold(slots[0],front);hold(slots[1],back);come.value=back?share:0
      // How far the eye has gone since each of them was drawn.
      for(const {held,gone} of slots)if(held)gone.value.set(...eye.map((x,i)=>inside||held.inside?0:x-held.eye[i]))
      for(const [i,v] of bands.array.entries())v.fromArray(near,i*4)
    },
    get state(){return {front:slots[0].held,back:slots[1].held,come:come.value,whole:clear.value.sourceTexture,sunlight:strength.value,solar:light.value.toArray(),km:height.value,
      gone:slots.map(s=>s.gone.value.toArray()),near:Math.max(.4,...bands.array.flatMap(v=>v.toArray()))}},
    // What the air is like in which the pictures hang.
    air(whole,sunlight){clear.value=lent(raw(whole.sourceTexture));strength.value=sunlight},
    follow(solar,km){light.value.copy(solar);height.value=km},
    // "rest" is the sky under the lowest row.
    sample:(dir,rest)=>Fn(()=>{
      const under=rest.toVar(),seen=one(slots[0],dir,under).toVar()
      If(come.greaterThan(0),()=>{seen.assign(mix(seen,one(slots[1],dir,under),come))})
      return seen
    })(),
    // Something "away" metres off and the clouds before it. "lit" may
    // change their light.
    before:(land,dir,away,lit)=>Fn(()=>{
      const seen=vec3(land).toVar()
      If(slots[0].there.greaterThan(0),()=>{
        const under=seen.toVar()
        seen.assign(lay(slots[0],under,dir,away,lit))
        If(come.greaterThan(0),()=>{seen.assign(mix(seen,lay(slots[1],under,dir,away,lit),come))})
      })
      return seen
    })(),
    dispose(){for(const t of none)t.destroy()}
  }
}

// Materials and the sky can be connected at once. The clouds appear in the
// first update after "ready", when their shaders are built.
export function skyClouds({renderer,camera,sun,air,sunlight,night,datum=0,request,picture=null,clock=null,tier=null,terrain=request.terrain}){
  // Small and shared graphics processors get a coarser picture unless the
  // game asks for one by name.
  const {device}=renderer.backend,{weather,pace=1,start=0}=request
  let {quality=({compact:'low',unified:'medium'})[tier]??'high'}=request
  const system=cloudSystem(device,{tables:air,sunlight,weather,quality,datum,land:terrain??null,lightning:request.still?'off':request.lightning})
  const moon=night?.settings.moon
  const whole=texture(raw(system.air.whole)),dome=texture(raw(system.dome.texture)),shade=texture(raw(system.shade.texture))
  // Even a plain load claims a sampler in r187 while the texture could be
  // filtered, and a full material has none left.
  shade.value.minFilter=shade.value.magFilter=T.NearestFilter
  // One value for all things in a render. Three would tell one that never
  // moves nothing new, and shadows would stand still on it.
  const light=perRender(new T.Vector3()),height=perRender(0)
  const cells=[0,1,2,3,4].map(()=>perRender(new T.Vector4())),lowest=perRender(0),laid=new Float32Array(21)
  const at=p=>shadeAt(shade,p,...cells,lowest)
  // Every material lit by this light sees the shadow of the clouds.
  const original=sun.colorNode
  const shaded=(original??sunLight(sun)).mul(at(positionWorld))
  sun.colorNode=shaded
  // Everything far away takes the mean light of the country there.
  const region=new RegionLight()
  const eye=new T.Vector3(),toward=new T.Vector3(),published=new T.Vector3(),rows=new Float32Array(16),last=new Float32Array(16)
  let revision=0,time=0,hour=null,laps=0,rising=false,height0=NaN,blank=true,connected=false,clocked=0
  // A sky that is drawn once, as sharp as the screen shows clouds.
  const screen=new T.Vector2(),still=request.still?stillSky(device,{system,rays:quality==='low'?4:6,
    sharp:()=>renderer.getDrawingBufferSize(screen).y*.5*camera.projectionMatrix.elements[5]*system.tune.scale}):null
  const stood=still&&(picture?.stood??stillView(device))
  stood?.air(whole.value,sunlight)
  const ready=still?Promise.all([system.ready,still.ready]):system.ready
  let stands='',known=-1,moment=null,heard=0,held=false,brush=null
  // The readers of the shadow are built with it from the start.
  projectClouds(sun,{texture:system.shade.texture,rows:last,revision:0,at})
  // now in milliseconds of the world's clock, solar towards the sun.
  function update(now,solar,cut=false){
    if(!system.built||still&&!still.built){
      // An empty dome, so that materials are made for the light it gives.
      published.copy(solar)
      return blank&&!(blank=false)
    }
    if(!connected){connected=true;picture?.connect(system,sunlight)}
    if(held){picture?.prepare(cut);return false}
    camera.getWorldPosition(eye)
    skyKey(solar,moon,toward)
    const lunar=moon?moon.irradiance.map(x=>x*moonWeight(solar.y)):null
    const dark=night?night.source.map(x=>x*nightWeight(solar.y)):null
    // Without a shared clock the weather runs on this page's own time and
    // guesses the hour from the sun, a falling sun meaning afternoon.
    const shared=clock?.()
    time=clocked=shared?.time??start+now*.001*pace
    if(shared?.hour!=null)hour=shared.hour
    else{
      if(Math.abs(solar.y-height0)>1e-6){rising=solar.y>height0;height0=solar.y}
      const high=Math.asin(Math.max(-1,Math.min(1,solar.y)))/(Math.PI/3)
      hour=rising?6+Math.max(-.9,Math.min(1,high))*6:19-Math.max(-.9,Math.min(1,high))*6
    }
    picture?.prepare(cut)
    const input={eye:[eye.x,eye.y-datum,eye.z],solar:solar.toArray(),key:toward.toArray(),lunar,dark,time,hour,cut,gaze:gazeOf(camera.matrixWorld.elements,camera.projectionMatrix.elements)}
    const done=still?standing(input,now*.001):system.frame(input)
    if(done.jump)picture?.reset()
    // What a white wall shows under this sky says how much a flash adds.
    const {around,answers}=system
    picture?.strike(system.strike,{eye:{x:eye.x,y:eye.y-datum,z:eye.z},sunlight,exposure:renderer.toneMappingExposure,
      ambient:system.overhead.glow.map(v=>v*sunlight/.8),land:around&&region})
    if(picture&&answers&&request.raindrops!==false){
      const {x,y,z}=eye,share=around?Math.max(0,Math.min(1,(y-datum-around.from)/(around.to-around.from))):0
      const shine=[0,1,2].map(c=>around?around.low.reduce((s,low,i)=>s+low[c]+(around.high[i][c]-low[c])*share,0)/(6*Math.PI)*sunlight:system.overhead.glow[c]*sunlight)
      picture.falls({eye:[x,y,z],time:now*.001,cut,...answers.falls(x,z,y-datum),wind:answers.wind(x,z,y-datum),roofs:request.roofs},shine)
    }
    if(around)region.set({...around,from:around.from+datum,to:around.to+datum},{eye,scale:sunlight})
    light.value.copy(solar)
    height.value=Math.min(12,Math.max(.0005,(eye.y-datum)*.001))
    stood?.follow(solar,height.value)
    system.rows(rows)
    shadeCells(rows,system.clear(),laid)
    for(const [i,row] of cells.entries())row.value.fromArray(laid,i*4)
    lowest.value=laid[20]
    // The bounced light and the haze only need to hear of a real change.
    const slid=Math.abs(rows[3]-last[3])+Math.abs(rows[7]-last[7])
    if(done.shadow||slid*16384>3){
      last.set(rows);revision++
      projectClouds(sun,{texture:system.shade.texture,rows:last.slice(),at,get revision(){return revision}})
    }
    if(done.lapped||done.jump){published.copy(solar);laps++;return true}
    return false
  }
  // The weather of a still sky keeps to the moment of its picture. Only the
  // gusts go on. Every machine finds the same moment.
  function standing(input,now){
    const sudden=weather.sudden(heard,clocked,known!==weather.changes)
    heard=clocked
    const {time:when,over}=weather.settled(clocked,Math.max(start,request.still<Infinity?Math.floor(clocked/request.still)*request.still:start))
    time=when
    if(known!==weather.changes||moment!==when){
      known=weather.changes;moment=when
      const {parts,extras,systems}=weather.at(when)
      stands=JSON.stringify([parts,[...extras],systems&&[...systems.strokes]])
    }
    const done=still.step({...input,time,revision:stands,sudden,fade:Math.max(1,Math.min(20,over))},now)
    system.answers.blow(clocked)
    stood.show(still.front,still.back,still.mix(now),{eye:input.eye,near:still.near,inside:still.inside})
    return done
  }
  // Radiance per unit sunlight and the share of the sky behind that shows.
  // "latest" asks for the picture with clouds, used to light the scene.
  function sample(dir,latest=false){
    if(still&&!latest)return stood.sample(dir,dome.sample(domeUv(dir)).level(0))
    if(latest||!picture)return dome.sample(domeUv(dir)).level(0)
    return vec4(whole.sample(skyUv(dir,light,height)).level(0).rgb,1)
  }
  // What a game may ask and change, and what plants need of the wind.
  const desk=weatherDesk({weather,datum,asks:()=>system.answers,here:()=>({time:clocked,at:eye}),point:p=>new T.Vector3(p.x,p.y,p.z)})
  if(still)Object.assign(desk,{weatherSystems:()=>weather.systems(time),lightning:()=>[]})
  // Everything keeps still for as long as somebody paints this sky. "then"
  // gets what it needs for that, and what there is to say about the sky.
  async function hold(then){
    if(held)throw Error('This sky is being painted already')
    await ready
    while(still?.busy||!system.answers)await new Promise(go=>setTimeout(go,20))
    held=true
    try{
      still?.wake()
      const painter=still?.painter??(brush??=skyPainter(device,{space:system.space,air:system.air})),{tune,overhead,around}=system
      await painter.ready
      return await then({painter,pace:[tune.fine*.6,tune.growth*.6,Math.round(tune.steps*1.6),0],gain:gainOf(system.level),
        state:{solar:published.toArray(),sunlight,overhead,around,eye:system.eye[1],hour,time,weather:weather.getState()}})
    }finally{held=false}
  }
  function dispose(){
    projectClouds(sun,null)
    if(sun.colorNode===shaded)sun.colorNode=original
    picture?.connect(null)
    still?.dispose();brush?.dispose()
    if(!picture?.stood)stood?.dispose()
    system.dispose()
  }
  return {...desk,ready,hold,get overhead(){return system.overhead},get swift(){return system.swift},update,
    // For whoever lights the scene with the dome: how bright the sky is now
    // and was in the dome, and what the dome is multiplied by. A still sky
    // changes all at once and needs nothing of the kind.
    get brightness(){return still?null:system.brightness},
    set strength(k){region.against(k)},
    // before(eye,place): what the air between two places adds to a picture
    // and leaves of it. A flash lights the land behind it.
    set air(before){if(picture)picture.air=before},
    // What stands for the picture that lights the scene.
    surroundings:texture=>region.over(texture),
    sample,published,dispose,system,weather,at,
    // How sharply this machine draws the clouds, from the next frame on.
    setQuality(next){system.setQuality(next);quality=next},
    // The wind at the eye for plants, see swayOf in wind.js.
    get sway(){const {answers}=system;return answers&&swayOf(answers.wind(eye.x,eye.z))},
    // What storms add to the wind there, [x,z], for the one wind of a world
    // (render/shared-wind.js).
    get gale(){const {answers}=system;return answers?answers.wind(eye.x,eye.z).storm:null},
    stats:()=>({weather:weather.current,quality,time,hour,laps,revision,...system.stats(),picture:picture?.stats()??null,still:still?.stats()??null,eye:system.eye,drift:system.drift})}
}
