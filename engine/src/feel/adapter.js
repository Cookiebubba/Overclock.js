import {Color,PointLight,Vector3,Matrix4} from "../../node_modules/three/build/three.webgpu.js"

// Freeze only the displayed matrices. Leave the mixer's TRS, clocks and
// authored release sockets untouched. Each binding owns both buffers.
function pose(root){
  if(!root)return null
  const nodes=[],held=[],live=[],auto=[]
  // Keep the host's pre-draw world transforms, including equipment.
  // Rebind after a hierarchy change. No second world traversal at restore.
  const all=[],world=[],dirty=[]
  root.traverse(o=>{
    all.push(o);world.push(new Matrix4());dirty.push(false)
    if(o===root||o.isBone){
      nodes.push(o);held.push(new Matrix4());live.push(new Matrix4());auto.push(false)
    }
  })
  let holding=false,saved=0
  function apply(stop,adjust){
    // The first held frame already has the right pose. Capture it once.
    if(stop&&!holding)for(let i=0;i<nodes.length;i++){
      const o=nodes[i]
      if(o.matrixAutoUpdate)o.updateMatrix()
      held[i].copy(o.matrix)
    }
    saved=stop&&holding?nodes.length:adjust?1:0
    if(saved)for(let i=0;i<all.length;i++){
      const o=all[i]
      world[i].copy(o.matrixWorld);dirty[i]=o.matrixWorldNeedsUpdate
    }
    for(let i=0;i<saved;i++){
      const o=nodes[i]
      auto[i]=o.matrixAutoUpdate
      if(auto[i]&&!stop)o.updateMatrix()
      live[i].copy(o.matrix)
      if(stop)o.matrix.copy(held[i])
      o.matrixAutoUpdate=false
      o.matrixWorldNeedsUpdate=true
    }
    holding=stop
  }
  function restore(){
    if(!saved)return
    for(let i=0;i<saved;i++){
      const o=nodes[i]
      o.matrix.copy(live[i]);o.matrixAutoUpdate=auto[i]
    }
    for(let i=0;i<all.length;i++){
      const o=all[i]
      o.matrixWorld.copy(world[i]);o.matrixWorldNeedsUpdate=dirty[i]
    }
    saved=0
  }
  return {apply,root,restore}
}
// Write Y-X-Z directly into an existing affine matrix. Avoid boxing the
// sixteen arguments to Matrix4.set on each axis and every affected actor.
function orientation(m,o,arm){
  const x=arm?o.recoil*.83-o.pull*.49:o.pitch,y=arm?0:o.yaw,z=arm?0:o.roll
  const e=m.elements,a=Math.cos(x),b=Math.sin(x),c=Math.cos(y),d=Math.sin(y),u=Math.cos(z),v=Math.sin(z)
  e[0]=c*u+d*b*v;e[4]=d*b*u-c*v;e[8]=a*d
  e[1]=a*v;e[5]=a*u;e[9]=-b
  e[2]=c*b*v-d*u;e[6]=d*v+c*b*u;e[10]=a*c
  return m
}
export function createAdapter(engine,feel){
  if(engine.apiVersion!==1)throw Error('Expected renderer API 1')
  const {slots,flags}=feel
  const bodies=slots.map(()=>null)
  let fp=null,active=false,view=null,fov=0,dirty=false
  const rotation=new Matrix4(),axis=new Vector3(),original=new Matrix4(),rgb=new Color(),offset=new Vector3()
  let modified=false,automatic=true
  const hand=new PointLight(0xffffff,0,1.25)
  engine.viewmodel.add(hand)
  // Bounded world-light budget. The owner always gets first choice.
  const lights=Array.from({length:4},(_,i)=>engine.lights.spawn({intensity:0,life:Infinity,radius:i?2.25:3.65}))
  let used=0,palmColor=-1
  const hues=new Int32Array(lights.length).fill(-1)
  const screen={tint:new Color(),strength:0,desaturate:0,vignette:0,chromatic:0}
  const base={tint:new Color(),strength:0,desaturate:0,vignette:0,chromatic:0}
  // Supply this facade only to createVFX. Do not patch the engine.
  const vfxEngine=Object.create(engine)
  vfxEngine.fx=Object.create(engine.fx)
  vfxEngine.fx.screen=patch=>{
    if(!patch){
      base.tint.setHex(0xffffff)
      base.strength=base.desaturate=base.vignette=base.chromatic=0
    }else{
      if(patch.tint!==undefined)base.tint.set(patch.tint)
      base.strength=patch.strength??base.strength
      base.desaturate=patch.desaturate??base.desaturate
      base.vignette=patch.vignette??base.vignette
      base.chromatic=patch.chromatic??base.chromatic
    }
    dirty=true
  }
  function post(o){
    if(!(o.edge||o.flash||o.fringe)){
      if(dirty){engine.fx.screen(base);dirty=false}
      return
    }
    const c=screen.tint,b=base.tint,w=base.strength
    c.setRGB(1+(b.r-1)*w,1+(b.g-1)*w,1+(b.b-1)*w)
    if(o.flash){
      const p=o.tint,k=o.flash
      c.r*=1+k*(p.red/90+.22)
      c.g*=1+k*(p.green/90+.22)
      c.b*=1+k*(p.blue/90+.22)
    }
    c.g*=1-o.edge*.63;c.b*=1-o.edge*.57
    screen.strength=1;screen.desaturate=base.desaturate
    screen.vignette=Math.max(o.edge,base.vignette)
    screen.chromatic=Math.abs(base.chromatic)>o.fringe?base.chromatic:o.fringe
    engine.fx.screen(screen);dirty=true
  }
  function illuminate(now,camera,first){
    let n=0
    hand.intensity=0
    const k=feel.strength
    if(k)for(let i=0;i<slots.length&&n<(feel.low?1:lights.length);i++){
      const s=slots[i]
      const flash=flags.light?s.light*Math.max(0,1-(now-s.lightT)/.156)**2*k:0
      const v=flags.light?(flash||s.glow*4)*flags.flashes:0
      if(!v)continue
      const p=flash?s.lightP:s.p,point=flash?s.point:s.palm
      if(!point||!p)continue
      // r180's shared Vector3.fromArray path boxes three components under
      // the full workload. Pass a pooled vector to the public handle.
      offset.x=point[0];offset.y=point[1];offset.z=point[2]
      const hue=p.red*65536+p.green*256+p.blue
      if(!i&&first&&s.palm&&!feel.low&&engine.settings.handLight){
        axis.x=s.palm[0];axis.y=s.palm[1];axis.z=s.palm[2]
        axis.applyMatrix4(camera.matrixWorldInverse)
        const gain=Math.tan(57*Math.PI/360)*camera.projectionMatrix.elements[5]
        hand.position.x=axis.x*gain;hand.position.y=axis.y*gain+.085;hand.position.z=axis.z+.035
        if(palmColor!==hue){
          hand.color.setRGB(p.red/255,p.green/255,p.blue/255)
          palmColor=hue
        }
        hand.intensity=Math.min(.27,.034*v)
      }
      if(!feel.low||flash){
        // Cache the colour until it changes. Send fixed-point intensity
        // through the shared setter to avoid temporary boxed numbers.
        const change=hues[n]!==hue
        if(change){
          rgb.setRGB(p.red/16320,p.green/16320,p.blue/16320)
          hues[n]=hue
        }
        lights[n++].set(offset,change?rgb:undefined,Math.round(v*64))
      }
    }
    for(let j=n;j<used;j++)lights[j].set(undefined,undefined,0)
    used=n
  }
  function bind(i,body,arms){
    bodies[i]=pose(body)
    if(i===0)fp=pose(arms)
  }
  function apply(now,camera,first=true){
    if(active)throw Error('Previous draw still open')
    const o=feel.sample(now)
    active=true;view=camera;fov=camera.fov;modified=false
    illuminate(now,camera,first)
    post(o)
    if(o.fov){camera.fov=Math.max(10,Math.min(135,fov+o.fov));camera.updateProjectionMatrix()}
    if(o.pitch||o.yaw||o.roll){
      modified=true;automatic=camera.matrixAutoUpdate
      if(automatic)camera.updateMatrix()
      original.copy(camera.matrix);camera.matrixAutoUpdate=false
      camera.matrix.multiply(orientation(rotation,o,false))
      camera.matrixWorldNeedsUpdate=true
      camera.updateMatrixWorld()
    }
    if(fp){
      fp.apply(first&&o.stop,first&&!!(o.pull||o.recoil))
      if(first&&(o.pull||o.recoil)){
        const m=fp.root.matrix
        m.premultiply(orientation(rotation,o,true))
        m.elements[14]+=o.pull+o.recoil
        m.elements[13]+=o.recoil*.32-o.pull*.41
      }
    }
    for(let i=0;i<bodies.length;i++){
      const b=bodies[i]
      if(!b)continue
      const s=slots[i]
      b.apply(!s.dir||(!i&&!first&&o.stop),!!(s.offset||s.lean))
      if(s.offset||s.lean){
        const m=b.root.matrix,e=m.elements,x=e[12],y=e[13],z=e[14]
        axis.set(s.dz,0,-s.dx)
        if(s.lean&&axis.lengthSq()>.5)m.premultiply(rotation.makeRotationAxis(axis,s.lean))
        e[12]=x+s.dx*s.offset;e[13]=y;e[14]=z+s.dz*s.offset
      }
    }
    return o
  }
  function restore(){
    if(!active)return
    if(modified){
      view.matrix.copy(original);view.matrixAutoUpdate=automatic
      view.matrixWorldNeedsUpdate=true;view.updateMatrixWorld()
    }
    if(view.fov!==fov){view.fov=fov;view.updateProjectionMatrix()}
    fp?.restore()
    for(let i=0;i<bodies.length;i++)bodies[i]?.restore()
    active=false
  }
  function render(now,dt,camera,first=true){
    try{apply(now,camera,first);engine.render(dt,camera)}
    finally{restore()}
  }
  function dispose(){
    restore()
    for(const l of lights)l.remove()
    engine.viewmodel.remove(hand);hand.dispose()
    if(dirty)engine.fx.screen(base)
    feel.reset()
    bodies.fill(null);fp=null
  }
  return {vfxEngine,bind,apply,restore,render,dispose}
}
