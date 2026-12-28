// Layered materials with real depth, for any mesh.
//
//   const layered=await createLayered(renderer,{surfaces:{
//     stone:{maps:['stone_diff.jpg','stone_nor_gl.jpg','stone_disp.jpg','stone_rough.jpg'],size:2},
//     soil:{maps:[..],size:1.3},
//   }})
//   const ground=layered.material({layers:[{surface:'stone'},{surface:'soil',rule:'fill',cover:.45}]})
//   scene.add(ground.add(new PlaneGeometry(40,40).rotateX(-Math.PI/2)))
//   // every frame, before it is drawn
//   layered.update(camera)
//
// Whatever is drawn, in the picture, the depth or a shadow, is the shape with
// all of its relief (tessellate.js). Rules, masks and all numbers: stack.js.
//
// Things that move: layered.material(.., {moving:true}). Then the layers stick
// to each mesh given to add(), and go where it goes. Without that they lie in
// the world, and neighbours share them without a seam.
//
// Things with more triangles than are worth dividing, or that are wanted as
// plain meshes: await ground.bake(mesh,{spacing:.01}).
//
// What the layers say is worked out once for each pixel one sees (once.js).
// layered.once.on=false, or once:false here: again for every triangle, as Three
// does it. shadows: over how many metres the relief throws shadows on itself that
// are finer than the sun's map (cast.js), 0 for none. sun: the light they are of,
// or the strongest in the scene that throws any. shade: over how many metres what
// stands around a place takes some of the sky from it.
//
// masks: {name:texture} of a material are its pictures by the names its layers
// use. They can change while it runs. What is painted in the page is seen by
// itself (needsUpdate); after drawing on the card: ground.touch().
import {DoubleSide,Group,Matrix4,Mesh,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {float,uniform,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {loadSurfaces} from './pack.js'
import {stackOf} from './stack.js'
import {evaluator} from './evaluate.js'
import {sendLevels} from './volumes.js'
import {hasInside,patchesOf} from './patches.js'
import {shapesOf} from './shapes.js'
import {createRoom,tessellator} from './tessellate.js'
import {castWhole,layeredHalves,layeredMaterial} from './material.js'
import {shadeOnce} from './once.js'
import {dressed,kept,partOf,surfacesOf} from './model.js'
import {asker} from './ask.js'
import {footing} from './footing.js'
import {forMask,rangeOf,steepestOf} from './pictures.js'
import {byWeather} from './weather.js'

// Whether any of these numbers is another than when it was last asked.
function watch(nodes){
  const last=[]
  return ()=>{
    let n=0,other=false
    const see=v=>{if(last[n]!==v){last[n]=v;other=true}n++}
    for(const {value:v} of nodes)if(typeof v==='number')see(v);else{see(v.x);see(v.y);if('z' in v)see(v.z)}
    return other
  }
}

// vertices, triangles: the most there may be of all layered things together.
export async function createLayered(renderer,{surfaces,limit,anisotropy,onProgress,vertices,triangles,once:single=true,shadows,shade,sun,turns,...common}){
  const given=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined))
  const made=new Set(),room=createRoom(renderer,given({vertices,triangles,turns})),once=single?shadeOnce(renderer,given({room,shadows,shade,sun})):null
  const [set]=await Promise.all([surfaces.surfaces?surfaces:loadSurfaces(renderer,surfaces,{limit,anisotropy,onProgress}),once?.ready]).catch(e=>{once?.dispose();room.dispose();throw e})
  // alive: its masks change by themselves, so it is worked out every frame.
  // on: the material of the ground the things of this one stand on, or its
  // name, for what gathers at their feet.
  // solid: whether no light gets in below them, however low the sun (castWhole).
  // 'auto': as soon as one of them has an inside. That is drawn twice into the
  // map of a sun, so a piece of ground goes without.
  function material(description,options={}){
    const {pixels,finest,outside,back,error,masks,reach=1.2,up=[0,1,0],moving=false,alive=false,on=description.on??null,name=description.name??'layered',together=null,solid='auto',...look}={...common,...options}
    const stack=stackOf(description,set.surfaces),upward=uniform(new Vector3(...up)),ground=typeof on==='string'?[...made].find(m=>m.group.name===on):on
    if(on&&!ground)throw Error(`There is no "${on}" to stand on. Known: ${[...made].map(m=>m.group.name).join(', ')||'none'}`)
    if(on&&moving)throw Error('Things that move cannot have anything gathered at their feet')
    // The pictures its masks go by, and what is known of every piece of them.
    const held=new Map(),versions=new Map(),known=what=>(file,channel)=>{
      const map=masks?.[file],key=what.name+' '+file+' '+channel
      if(!map?.isTexture)return null
      if(!held.has(key)){held.set(key,{...what(renderer,map,channel),picture:map});versions.set(map,map.version)}
      return held.get(key).map
    }
    let touched=false,fresh=false,over=false
    if(masks)for(const map of Object.values(masks))forMask(map)
    const e=evaluator(stack,set,{masks,on:ground?.ground,rangeOf:known(rangeOf),steepestOf:known(steepestOf)})
    sendLevels(renderer,e.blocks)
    const numbers=watch([...Object.values(e.params).filter(p=>!p.array),upward])
    // What is known of the evened shape goes to those who ask for it.
    const round=({even,sunk,aside,turning,bent,...at})=>({...at,up:upward,...(e.needs.even?{even,sunk,aside,bent}:{}),...(e.needs.bend?{bend:turning(upward)}:{})})
    const cut=tessellator(renderer,{room,height:at=>e.heightAt(round(at)),name,on:ground?.cut,together,edges:e.needs.edges,painted:e.needs.paint,smooth:e.needs.even,bend:e.needs.bend?upward:null,moving,told:e.needs.above,drawn:e.drawn,walls:e.walls,rim:e.rimAt&&(at=>e.rimAt(round(at))),changed:()=>{const now=numbers()||alive||fresh||e.flows;fresh=false;return now},aside:!!e.aboveAt||e.needs.bent||e.needs.even||e.needs.pushed,...given({pixels,finest,outside,error,back:look.side===DoubleSide?1:back})})
    const things=[]
    let under=null,whole=false
    const group=new Group(),{was}=cut,shader=layeredMaterial(e,{up:upward,name,frame:moving?'each':'none',was,...look}),mesh=cut.mesh(shader)
    group.name=name;group.add(mesh)
    const halves=once&&layeredHalves(e,{up:upward,name,frame:moving?'each':'none',was,...look}),apart=halves&&once.join({cut,mesh,group,both:look.side===DoubleSide,...halves})
    // Of a geometry as long as there is that, so that what comes back is there at once.
    const shapes=new WeakMap(),follow=new Set(),placed=group.userData.placed=[],without=(list,x)=>{const at=list.indexOf(x);if(at>=0)list.splice(at,1)}
    // A mesh with a place, or a geometry and where it stands, as patches, or a
    // promise of them. uv: whether anybody asks for its texture places.
    const shapeOf=(object,matrix,uv=e.needs.uv||e.extras.includes('brushed'),part=null)=>{
      const geometry=partOf(object.isMesh?object.geometry:object,part)
      if(object.isMesh){object.updateWorldMatrix(true,false);matrix??=object.matrixWorld}
      matrix??=new Matrix4()
      // How long a metre is in the mesh's own numbers: snow is as thick on a
      // stone drawn twice as large.
      const unit=+(1/Math.cbrt(Math.abs(matrix.determinant()))).toPrecision(2),key=unit+(uv?' uv':''),made=shapes.get(geometry)??new Map()
      if(!shapes.has(geometry)){shapes.set(geometry,made);geometry.addEventListener?.('dispose',()=>shapes.delete(geometry))}
      if(!made.has(key)){
        const levels=shapesOf(geometry,{reach,unit,drape:e.drape,edges:e.needs.edges,uv})
        made.set(key,levels);if(levels.then)levels.then(all=>made.set(key,all),()=>made.delete(key))
      }
      return {levels:made.get(key),matrix,unit}
    }
    // Those that are still being made, and why some could not be: until they are
    // added again or taken away.
    const coming=new Set(),failed=new Map()
    let baked=null,ask=null,told=null
    const throughout=shape=>{if(whole||!(solid==='auto'?shape&&hasInside(shape):solid))return;whole=true;for(const m of new Set([shader,baked]))if(m)castWhole(m)}
    throughout(null)
    const its={group,mesh,material:shader,stack,cut,evaluator:e,params:e.params,up:upward,
      // Metres above the bare shape at a place on it, in plain code and at once.
      // at: {place:[x,y,z],normal} (ask.js). upto: with so many of its layers only.
      heightAt(at,upto){ask??=asker(stack,set,e.knobs,{masks,clock:e.clock});return ask({up:upward.value.toArray(),...at},upto)},
      // What the weather has left there, for its layers that go by that: {wet: 0
      // to 1, water: millimetres, snow: centimetres} (weather.js).
      weather(now){if(stack.layers.some(l=>l.weather)){told??=byWeather(stack.layers,e.params,(at,i)=>its.heightAt(at,i));told(now)}},
      // One of its pictures has been drawn on by the card.
      touch(){touched=true},
      // What has changed since the last picture. time: seconds.
      begin(time){
        e.clock.value=time;e.most.value=e.tallest()
        for(const h of held.values())if(touched||alive||versions.get(h.picture)!==h.picture.version){h.refresh();fresh=true}
        for(const map of versions.keys())versions.set(map,map.version)
        touched=false
      },
      // A large mesh, and one whose edges matter, is made ready beside the
      // frames and is there when that is done: see ready. Of an InstancedMesh
      // every copy. part: which of a mesh's materials it is about, if it has
      // several (their places in the list): only the triangles of that one.
      add(object,matrix,{own,part=null}={}){
        if(object.isInstancedMesh&&!matrix)return addEach(object,{own,part})
        const {levels,unit,...at}=shapeOf(object,matrix,undefined,part),where=at.matrix.clone();let its=null,last=null,gone=false,followed=null
        failed.delete(object)
        const put=all=>{
          if(gone||over)return
          its=cut.add(all,where,{own});if(last)its.move(last)
          // For what gathers at its foot, two millimetres are near enough.
          its.thing={shape:all.findLast(l=>l.error<=.002*unit).shape,matrix:where};things.push(its.thing);under?.refresh();throughout(its.thing.shape)
        }
        const one={
          move(m){last=m.clone();its?.move(m)},
          remove(){
            if(gone)return
            gone=true;follow.delete(followed);without(placed,one);if(failed.get(object)?.one===one)failed.delete(object)
            if(its){its.remove();without(things,its.thing);under?.refresh()}
          }}
        if(levels.then){
          const p=levels.then(put).catch(error=>{
            console.error(`A mesh of "${name}" could not be made ready: ${error.message}`)
            if(!gone)failed.set(object,{one,error})
          }).finally(()=>coming.delete(p))
          coming.add(p)
        }else put(levels)
        if(moving&&object.isMesh&&!matrix)follow.add(followed={object,placed:one,last:where.clone()})
        placed.push(one)
        return group
      },
      // When all that has been added so far is there. It fails as long as something
      // is missing that could not be made ready.
      get ready(){return Promise.all(coming).then(()=>{for(const {error} of failed.values())throw error;return its})},
      // What others that stand on it are told.
      get ground(){
        under??=footing(()=>things)
        return {at:(x,z)=>under.at(x,z),height:xz=>under.height(xz),relief:(place,spacing)=>e.heightAt({place,normal:vec3(0,1,0),up:upward,uv:place.xz,right:vec3(1,0,0),down:vec3(0,0,1),perUV:float(1),paint:vec4(1),edges:vec2(4),spacing}).all}
      },
      // Where those that can move have gone.
      follow(){for(const f of follow){
        f.object.updateWorldMatrix(true,false)
        const {matrixWorld:now,instanceMatrix:each}=f.object
        if(f.last.equals(now)&&f.version===each?.version)continue
        f.last.copy(now);f.version=each?.version;f.placed.move(f.last)
      }},
      // The same as a mesh of its own, for good: a vertex every `spacing`
      // metres where there is relief, fewer where there is none. Of a moving
      // material it can be moved, and carries its layers with it.
      async bake(object,{matrix,spacing=.01,own}={}){
        const at=shapeOf(object,matrix,true),levels=await at.levels,free=moving?new Matrix4().makeScale(...new Vector3().setFromMatrixScale(at.matrix).toArray()):at.matrix
        baked??=moving?layeredMaterial(e,{up:upward,name:name+' baked',frame:'mesh',...look}):shader
        if(whole)castWhole(baked);else throughout(levels[0].shape)
        const out=new Mesh(await cut.bake(levels,free,{spacing,own}),baked)
        out.name=name+' baked';out.castShadow=out.receiveShadow=true
        if(moving){const s=new Vector3();at.matrix.decompose(out.position,out.quaternion,s)}
        return out
      },
      set(path,value){
        const p=e.params[path]
        if(!p)throw Error(`No such number "${path}". Known: ${Object.keys(e.params).join(', ')}`)
        if(typeof value==='number')p.value=value;else p.value.set(...value)
        told?.anew()
      },
      // 'colour', 'facing', 'rough', 'shade', 'height' .. alone, null for all.
      show(what=null){if(apart)apart.on=!what;shader.userData.layered.show(what)},
      get stats(){return cut.stats},
      dispose(){over=true;made.delete(its);for(const h of held.values())h.dispose();apart?.leave();group.removeFromParent();shader.dispose();if(baked!==shader)baked?.dispose();under?.dispose();cut.dispose()}}
    // Every copy of an InstancedMesh by itself, all of them as one thing to move and
    // to take away.
    function addEach(object,options){
      object.updateWorldMatrix(true,false)
      const each=new Matrix4(),at=(i,world)=>{object.getMatrixAt(i,each);return each.premultiply(world)},geometry=partOf(object.geometry,options.part),from=placed.length
      for(let i=0;i<object.count;i++)its.add(geometry,at(i,object.matrixWorld).clone(),{own:options.own})
      const mine=placed.splice(from);let followed=null
      const one={
        move(world){mine.forEach((p,i)=>p.move(at(i,world)))},
        // (The last first: each is the last of the list it is taken out of.)
        remove(){follow.delete(followed);without(placed,one);for(const p of mine.splice(0).reverse())p.remove()}}
      if(moving)follow.add(followed={object,placed:one,last:object.matrixWorld.clone(),version:object.instanceMatrix.version})
      placed.push(one)
      return group
    }
    made.add(its)
    return its
  }
  // A model with layers over what it is made of (model.js). Returns a group to
  // put in its place; the model itself stays as it is.
  function dress(object,over=[],options={}){
    const group=new Group(),{list,rest}=dressed(object,surface=>!!set.surfaces[surface])
    if(!list.length)throw Error(`None of the materials of "${object.name}" is among the surfaces: give surfacesOf(model) to createLayered, of this very model (one that was loaded again has materials of its own)`)
    group.name='dressed '+object.name;group.userData.layers=[]
    // What one sees through, what is hidden and what bends with bones stays as it
    // was. That which goes with bones needs those of the model, so it cannot be
    // put here.
    const boned=rest.filter(r=>r.mesh.isSkinnedMesh)
    for(const r of rest)if(!boned.includes(r))group.add(kept(r))
    group.userData.left=rest.map(r=>r.mesh)
    if(boned.length)console.warn(`Layers do not go on what bends with bones yet: ${boned.map(r=>r.mesh.name).join(', ')} of "${object.name}" is left out`)
    for(const {surface,meshes} of list){
      const {base,...more}=options,m=material({layers:[{surface,project:'uv',size:'uv',sides:set.surfaces[surface].once?false:'auto',...base},...over],name:surface},{together:group,...more})
      for(const {mesh,part} of meshes)m.add(mesh,null,{part})
      group.add(m.group);group.userData.layers.push(m)
    }
    return group
  }
  return {set,material,dress,room,once,
    // Awaited before the first picture, what makes the triangles and works out
    // the layers does not hold that up. Pictures may go on meanwhile; what is
    // new is not in them until this is done.
    async compile(camera){await Promise.all([room.compile(),once?.compile(camera),...[...made].map(m=>m.ready)])},
    // time: seconds, for what flows. The page's own clock if nothing is said.
    // weather: what it has left on the ground, or who says so of a place, such as
    // world.wetAt, for the layers that go by it. That is asked where the eye is.
    update(camera,{time=performance.now()/1000,weather=null,...options}={}){
      const left=typeof weather==='function'?weather(camera.position):weather
      for(const m of made){if(left)m.weather(left);m.follow();m.begin(time)}
      once?.begin();room.update(camera,options)
    },
    get stats(){return {surfaces:Object.keys(set.surfaces).length,megabytes:+(set.bytes/2**20).toFixed(1),room:room.stats,materials:[...made].map(m=>({name:m.group.name,...m.stats}))}},
    dispose(){for(const m of [...made])m.dispose();once?.dispose();room.dispose();set.dispose()}}
}
export {loadSurfaces,stackOf,patchesOf,surfacesOf}
