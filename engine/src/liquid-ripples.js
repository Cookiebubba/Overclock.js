import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,Loop,vec2,vec4,float,uniform,uniformArray,uv,texture,fract,exp,smoothstep,select} from "../node_modules/three/build/three.tsl.js"
import {perRender} from './render/per-render.js'

// Rings on a liquid: the surface answers what falls into it.
//
// The simulation that says where liquid is (liquid-sim.js) has cells of a
// quarter of a metre and no momentum: a stone dropped in changes nothing
// there, and should not (a ring is not gameplay). What the eye expects is
// a crater that closes, throws a rim outward and leaves a few rings that
// run to the bank, turn back from it and die. That is a height field with
// the wave equation in it, kept only near where someone is looking:
//
//   a square window of `size` x `size` cells, `span` metres across, that
//   follows a focus point. The texture is addressed by world position and
//   wraps, so moving the window copies nothing: a texel that now stands
//   for another place is cleared in the next step;
//   each step: v += c^2 laplace(h) dt, h += v dt, both damped; c is the
//   speed of a wave `wavelength` long in liquid as deep as the stack says
//   (slower in the shallows, so rings bunch up toward a bank); a dry cell
//   beside a wet one mirrors it, so rings come back from banks and stones;
//   the state is carried along by the liquid's flow, in a pass of its own
//   every second step, read with a cubic (Catmull-Rom) filter: read with
//   the plain linear one, a ring in a river running at 2 m/s was smeared
//   away within a fifth of a second;
//   an impulse lifts the surface by `lift` times (1 - r^2) exp(-r^2), r in
//   units of its radius: a dip with a raised rim (or the reverse), which
//   adds no volume.
//
// A plain wave equation has one speed for every wavelength, so one
// impulse gives one ring where water gives a train of them. `splashImpulses`
// makes the train the way it is made in the world: the crater, then the
// column that rises when the crater closes, then that column falling back
// (the three-impulse scheme is the one the Swash demo by Zicore uses on its
// shallow-water solver; the sizes and numbers here are our own).
//
// Visual only, and driven by events with a time: nothing here feeds the
// simulation or gameplay. The steps are fixed (`rate` a second) and counted
// from the time given to update(), so the same events and times give the
// same rings on one machine; on two machines they differ in the last bits
// (GPU floats), which is why this is not replicated state.

// The speed of a wave `wavelength` metres long in `depth` metres of liquid
// (gravity waves; m/s).
export function rippleSpeed(wavelength,depth,gravity=9.81){
  const k=2*Math.PI/wavelength
  return Math.sqrt(gravity/k*Math.tanh(k*depth))
}

// What a body of `radius` metres entering at `speed` m/s does to the
// surface, as impulses [{x, z, radius, lift, time}]: a crater, the column
// thrown up when it closes, and the column falling back. `depth` (metres
// of liquid there, if known) keeps the crater from going through the bed;
// `least` is the smallest radius the window can hold (about a cell and a
// half). A cavity behind a sphere closes about 2 sqrt(radius / g) seconds
// after entry (Duclaux et al., J. Fluid Mech. 2007, as we remember it).
export function splashImpulses({x,z,radius=.08,speed=4,depth=Infinity,time=0,least=0,gravity=9.81}){
  const crater=Math.min(radius*Math.sqrt(Math.max(speed,0)/3),.8*depth,2*radius)
  if(!(crater>0))return []
  const close=2*Math.sqrt(radius/gravity),wide=Math.max(1.4*radius,least)
  return [
    {x,z,radius:wide,lift:-crater,time},
    {x,z,radius:Math.max(radius,least),lift:.75*crater,time:time+close},
    {x,z,radius:Math.max(1.6*radius,least),lift:-.35*crater,time:time+2*close}
  ]
}

// The point of the window round `centre` that a texel at `u` (0..1 along
// one axis) stands for.
export const rippleWorld=(u,centre,span)=>{const f=u-centre/span+.5;return centre+(f-Math.floor(f)-.5)*span}

// One step on the CPU, for tests and as the definition of the GPU step:
// `h`, `v` Float32Array n x n, wrapping; `depth(i, j)` metres (0 dry).
export function rippleReference({n,cell,dt,wavelength=.5,damping=.5,gravity=9.81,depth=()=>1}){
  const h=new Float32Array(n*n),v=new Float32Array(n*n),limit=.6*cell/dt
  const at=(i,j)=>((j+n)%n)*n+(i+n)%n
  return {h,v,
    impulse({x,z,radius,lift}){
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        if(!(depth(i,j)>.01))continue
        const r=((i+.5)*cell-x)**2+((j+.5)*cell-z)**2,q=r/(radius*radius)
        h[at(i,j)]+=lift*(1-q)*Math.exp(-q)
      }
    },
    step(){
      const fade=Math.exp(-damping*dt),old=h.slice()
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const c=at(i,j),d=depth(i,j)
        if(!(d>.01)){h[c]=v[c]=0;continue}
        const side=(a,b)=>depth(a,b)>.01?old[at(a,b)]:old[c]
        const speed=Math.min(rippleSpeed(wavelength,d,gravity),limit)
        const lap=(side(i-1,j)+side(i+1,j)+side(i,j-1)+side(i,j+1)-4*old[c])/(cell*cell)
        v[c]=(v[c]+speed*speed*lap*dt)*fade
        h[c]=(old[c]+v[c]*dt)*fade
      }
    }}
}

// Foam that drifts: how much is made a second, as a share of full
// cover, by each cause. Plain numbers; the pass below uses the same FOAM.
//   speed, depth   of the liquid, m/s and m
//   blocked        0..1: something dry stands a short way up or down the flow
//   height         the ring height here, m (a splash throws foam)
export const FOAM={life:2.5,thin:.06,reach:.3,
  splash:[.02,.06,2.5],     // ring heights between which a splash froths, and its rate
  riffle:[1.1,1.9,.5],     // Froude numbers between which shallow fast liquid breaks, and its rate
  block:[.3,1.2,1.5]}      // speeds between which liquid froths at an obstacle, and its rate
const ramp=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
export function foamRate({speed=0,depth=1,blocked=0,height=0,gravity=9.81,foam=FOAM}={}){
  if(!(depth>.01))return 0
  const froude=speed/Math.sqrt(gravity*depth)
  return ramp(foam.splash[0],foam.splash[1],Math.abs(height))*foam.splash[2]
    +ramp(foam.riffle[0],foam.riffle[1],froude)*foam.riffle[2]
    +blocked*ramp(foam.block[0],foam.block[1],speed)*foam.block[2]
}
// Foam after `seconds` with nothing making it: thick foam lasts `life`
// seconds to 1/e, a thin film goes sooner.
export const foamFade=(amount,seconds,foam=FOAM)=>Math.max(0,amount*Math.exp(-seconds/foam.life)-seconds*foam.thin)

// The window on the GPU.
//   size        cells along an edge (512; 256 on weak devices)
//   span        metres across (32)
//   rate        steps a second (120); they are taken two at a time, so the
//               newest state is always in the same texture
//   wavelength  the waves the window is meant to carry, metres (0.5)
//   damping     how fast rings die, 1/s (0.5)
//   stack       stackTextures(): depth, flow and dry cells; without one the
//               liquid is `depth` metres deep everywhere and still
//   most        impulses a step (16; the rest wait a step)
//   foam        true or a FOAM-like object: a second field of drifting foam
//               (made by splashes, riffles and obstacles in a current,
//               carried by the flow, fading); foam(worldXZ) is then a node
//               of how much lies there, 0 to 1
// Returns {impulse(e), splash(e), update(renderer, seconds, focus),
// slope(worldXZ), getState(), setState(), dispose()}. update() goes once a
// frame, outside a render; `focus` is [x, z] of what the window should be
// centred on. slope() is a node: x, y the slope along x and z, z the
// height, w how far inside the window (0 at its edge).
export function liquidRipples({size=512,span=32,rate=120,wavelength=.5,damping=.5,stack=null,depth=1,most=16,cap=6,gravity=9.81,foam=false}={}){
  const cell=span/size,dt=1/rate
  const make=()=>{
    const t=new T.RenderTarget(size,size,{type:T.HalfFloatType,format:T.RGBAFormat,depthBuffer:false,generateMipmaps:false,
      minFilter:T.LinearFilter,magFilter:T.LinearFilter,wrapS:T.RepeatWrapping,wrapT:T.RepeatWrapping,colorSpace:T.NoColorSpace})
    t.texture.name='liquid ripples'
    return t
  }
  // With a flow to carry the state there is a third target: carried, stepped, stepped.
  const targets=stack?[make(),make(),make()]:[make(),make()]
  const centre=uniform(new T.Vector2()),before=uniform(new T.Vector2()),count=uniform(0,'int')
  const impulses=uniformArray(Array.from({length:most},()=>new T.Vector4(0,0,1,0)),'vec4')
  // The same centre for surfaces, which are many objects with one material.
  const shown=perRender(new T.Vector2()),live=perRender(0)
  const k=2*Math.PI/wavelength
  const stepper=from=>{
    const material=new T.NodeMaterial()
    material.fragmentNode=Fn(()=>{
      const world=c=>c.add(fract(uv().sub(c.div(span)).add(.5)).sub(.5).mul(span))
      const w=world(centre).toVar()
      const wet=p=>stack?stack.sample(p).y:float(depth)
      const here=stack?stack.sample(w).toVar():vec4(0,depth,0,0)
      const old=texture(from.texture,uv()).level(0).toVar()
      const side=(dx,dz)=>wet(w.add(vec2(dx*cell,dz*cell))).greaterThan(.01).select(texture(from.texture,uv().add(vec2(dx/size,dz/size))).level(0).x,old.x)
      const l=side(-1,0).toVar(),r=side(1,0).toVar(),d=side(0,-1).toVar(),u=side(0,1).toVar()
      const kd=here.y.mul(k),e=exp(kd.mul(-2)),speed=e.oneMinus().div(e.add(1)).mul(gravity/k).sqrt().min(.6*cell/dt)
      const lap=l.add(r).add(d).add(u).sub(old.x.mul(4)).div(cell*cell)
      const fade=Math.exp(-damping*dt)
      const v=old.y.add(speed.mul(speed).mul(lap).mul(dt)).mul(fade).toVar()
      const h=old.x.add(v.mul(dt)).mul(fade).toVar()
      Loop({start:0,end:count,type:'int',condition:'<'},({i})=>{
        const m=impulses.element(i),q=w.sub(m.xy).lengthSq().div(m.z.mul(m.z))
        h.addAssign(m.w.mul(q.oneMinus()).mul(exp(q.negate())))
      })
      // Nothing crosses the window's edge, where the texture wraps.
      const off=w.sub(centre).abs().div(span*.5),edge=smoothstep(1,.9,off.x.max(off.y))
      // Dry, or a texel that stood for another place a step ago: flat.
      const keep=here.y.greaterThan(.01).and(world(before).sub(w).abs().dot(vec2(1)).lessThan(cell*.5)).select(edge,0)
      return vec4(h.mul(keep),v.mul(keep),r.sub(l).div(2*cell).mul(keep),u.sub(d).div(2*cell).mul(keep))
    })()
    return new T.QuadMesh(material)
  }
  // Carried by the flow: each texel takes the state from where its liquid
  // was two steps ago. Nine linear reads make the 16 of a Catmull-Rom filter.
  const carrier=from=>{
    const material=new T.NodeMaterial()
    material.fragmentNode=Fn(()=>{
      const w=centre.add(fract(uv().sub(centre.div(span)).add(.5)).sub(.5).mul(span))
      const here=stack.sample(w)
      const at=fract(w.sub(here.zw.mul(2*dt)).div(span)).mul(size).toVar()
      const c=at.sub(.5).floor().add(.5).toVar(),f=at.sub(c).toVar()
      const w0=f.mul(f.mul(f.mul(-.5).add(1)).sub(.5)),w1=f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1)
      const w2=f.mul(f.mul(f.mul(-1.5).add(2)).add(.5)),w3=f.mul(f).mul(f.mul(.5).sub(.5))
      const w12=w1.add(w2).toVar(),t0=c.sub(1).div(size).toVar(),t3=c.add(2).div(size).toVar(),t12=c.add(w2.div(w12)).div(size).toVar()
      const tap=(x,y)=>texture(from.texture,vec2(x,y)).level(0)
      const row=y=>tap(t0.x,y).mul(w0.x).add(tap(t12.x,y).mul(w12.x)).add(tap(t3.x,y).mul(w3.x))
      return row(t0.y).mul(w0.y).add(row(t12.y).mul(w12.y)).add(row(t3.y).mul(w3.y)).mul(here.y.greaterThan(.01).select(1,0))
    })()
    return new T.QuadMesh(material)
  }
  // Drifting foam: two targets, two passes an update (there and back), so
  // the newest is always in the first.
  const F=foam?{...FOAM,...(foam===true?{}:foam)}:null
  const makeFoam=()=>{
    const t=new T.RenderTarget(size,size,{type:T.HalfFloatType,format:T.RedFormat,depthBuffer:false,generateMipmaps:false,
      minFilter:T.LinearFilter,magFilter:T.LinearFilter,wrapS:T.RepeatWrapping,wrapT:T.RepeatWrapping,colorSpace:T.NoColorSpace})
    t.texture.name='liquid foam'
    return t
  }
  const foamTargets=F?[makeFoam(),makeFoam()]:[]
  const foamWas=uniform(new T.Vector2()),lapse=uniform(0)
  const foamer=from=>{
    const material=new T.NodeMaterial()
    material.fragmentNode=Fn(()=>{
      const world=c=>c.add(fract(uv().sub(c.div(span)).add(.5)).sub(.5).mul(span))
      const w=world(centre).toVar()
      const here=stack?stack.sample(w).toVar():vec4(0,depth,0,0)
      const speed=here.zw.length().toVar()
      // Carried by the flow: soft, so the plain filter will do.
      const old=texture(from.texture,stack?uv().sub(here.zw.mul(lapse).div(span)):uv()).level(0).x
      const left=old.mul(exp(lapse.div(-F.life))).sub(lapse.mul(F.thin)).max(0)
      const ring=texture(targets[0].texture,uv()).level(0).x.abs()
      const made=smoothstep(F.splash[0],F.splash[1],ring).mul(F.splash[2]).toVar()
      if(stack){
        const froude=speed.div(here.y.max(.01).mul(gravity).sqrt())
        made.addAssign(smoothstep(F.riffle[0],F.riffle[1],froude).mul(F.riffle[2]))
        // Something dry a short way up or down the flow: a rock in a current.
        const along=here.zw.div(speed.max(1e-4)).mul(F.reach)
        const dry=p=>stack.sample(p).y.lessThan(.01)
        made.addAssign(select(dry(w.add(along)).or(dry(w.sub(along))),1,0).mul(smoothstep(F.block[0],F.block[1],speed)).mul(F.block[2]))
      }
      const off=w.sub(centre).abs().div(span*.5),edge=smoothstep(1,.9,off.x.max(off.y))
      const keep=here.y.greaterThan(.01).and(world(foamWas).sub(w).abs().dot(vec2(1)).lessThan(cell*.5)).select(edge,0)
      return vec4(left.add(made.mul(lapse)).min(1).mul(keep),0,0,1)
    })()
    return new T.QuadMesh(material)
  }
  const foamPasses=F?[{quad:foamer(foamTargets[0]),to:1},{quad:foamer(foamTargets[1]),to:0}]:[]
  const foamRead=F?texture(foamTargets[0].texture):null
  // Each pass reads one target and writes the next; the last writes the first.
  const passes=stack?[{quad:carrier(targets[0]),to:1},{quad:stepper(targets[1]),to:2,step:true},{quad:stepper(targets[2]),to:0,step:true}]
    :[{quad:stepper(targets[0]),to:1,step:true},{quad:stepper(targets[1]),to:0,step:true}]
  let step=null,queue=[],steps=0,started=false
  // Steps go in pairs, so the newest state is always in the first target
  // and a surface's material never has its texture changed under it.
  const read=texture(targets[0].texture)
  const api={size,span,cell,rate,targets,
    get steps(){return steps},get waiting(){return queue.length},
    // {x, z, radius, lift, time}: metres, and the second it happens (now if left out).
    impulse(e){queue.push({x:e.x,z:e.z,radius:Math.max(e.radius,1.5*cell),lift:e.lift,time:e.time??-Infinity})},
    // Something of `radius` metres falls in at `speed` m/s.
    splash(e){for(const i of splashImpulses({least:1.5*cell,gravity,...e,time:e.time??(step??0)/rate}))api.impulse(i)},
    update(renderer,seconds,focus=null){
      const target=Math.floor(seconds*rate)
      // The first call, a clock that went back or a long pause: start from here.
      if(step===null||target<step||target-step>rate)step=target
      let n=target-step
      if(n>cap){step=target-cap;n=cap}
      n-=n%2
      if(n<2)return 0
      const rt=renderer.getRenderTarget()
      before.value.copy(centre.value)
      if(focus)centre.value.set(Math.round(focus[0]/cell)*cell,Math.round(focus[1]/cell)*cell)
      if(!started){before.value.copy(centre.value);foamWas.value.copy(centre.value);started=true}
      for(let s=0;s<n;s+=2)for(const pass of passes){
        if(pass.step){
          step++;steps++
          const t=step/rate,due=[],later=[]
          for(const e of queue)(e.time<=t&&due.length<most?due:later).push(e)
          queue=later
          due.forEach((e,i)=>impulses.array[i].set(e.x,e.z,e.radius,e.lift))
          count.value=due.length
        }
        renderer.setRenderTarget(targets[pass.to]);pass.quad.render(renderer)
        // A texel that stood for another place is cleared by the first step only.
        if(pass.step)before.value.copy(centre.value)
      }
      // The foam drifts for the same time in two halves.
      lapse.value=n*dt/2
      for(const pass of foamPasses){
        renderer.setRenderTarget(foamTargets[pass.to]);pass.quad.render(renderer)
        foamWas.value.copy(centre.value)
      }
      renderer.setRenderTarget(rt)
      shown.value.copy(centre.value);live.value=1
      return n
    },
    slope:Fn(([p])=>{
      const s=read.sample(p.div(span)).level(0),off=p.sub(shown).abs().div(span*.5)
      const inside=smoothstep(.9,.75,off.x.max(off.y)).mul(live)
      return vec4(s.zw.mul(inside),s.x.mul(inside),inside)
    }),
    // How much foam lies at a world place, 0 to 1 (null without `foam`).
    foam:F?Fn(([p])=>{
      const off=p.sub(shown).abs().div(span*.5)
      return foamRead.sample(p.div(span)).level(0).x.mul(smoothstep(.9,.75,off.x.max(off.y))).mul(live)
    }):null,
    // The heights now, for tests and tools: Float32Array size x size, metres.
    async read(renderer){
      const raw=await renderer.readRenderTargetPixelsAsync(targets[0],0,0,size,size),out=new Float32Array(size*size)
      for(let i=0;i<out.length;i++)out[i]=raw instanceof Uint16Array?T.DataUtils.fromHalfFloat(raw[i*4]):raw[i*4]
      return out
    },
    // What is still to come; the rings already running are not kept (they
    // die within seconds and nothing depends on them).
    getState(){return {step,queue:queue.map(e=>({...e}))}},
    setState(s){step=s.step;queue=s.queue.map(e=>({...e}))},
    dispose(){for(const t of [...targets,...foamTargets])t.dispose();for(const q of [...passes,...foamPasses])q.quad.material.dispose()}
  }
  return api
}
