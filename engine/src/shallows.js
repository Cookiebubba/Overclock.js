import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,float,uniform,uniformArray,screenCoordinate,vec2,vec4,texture,mix,smoothstep,sin} from "../node_modules/three/build/three.tsl.js"

// World-space grid. Each tick runs two equal substeps so the water material
// always sees a complete field and the same texture binding.
export const rippleRate=45
const dt=.5/rippleRate
export function rippleGrid(channel,preset='high'){
  const {left,right,start,end}=channel
  const x=right-left,z=end-start
  const density=({low:7,medium:10,high:16,ultra:21})[preset]??16
  const width=T.MathUtils.clamp(Math.ceil(x*density),2,512)
  const height=T.MathUtils.clamp(Math.ceil(z*density),2,4096)
  const dx=x/width,dz=z/height
  // CFL for the 2D central difference scheme. Maintain margin even on
  // narrow channels and on maps smaller than the minimum two-cell grid.
  const c=Math.min(2.45,.82/(dt*Math.hypot(1/dx,1/dz)))
  return {width,height,dx,dz,c,left,start,x,z,level:channel.level}
}

// Intersect the solid mesh with a horizontal plane. Draw only the
// intersection segments, so an arch above the water is open underneath.
export function waterline(grid,root,distant=new Set(),water){
  const {width,height,dx,dz,level,left,start}=grid
  const pixels=new Uint8Array(width*height)
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3()
  const one=new T.Vector3(),two=new T.Vector3()
  const box=new T.Box3()
  function segment(p,q){
    const ax=(p.x-left)/dx,ay=(p.z-start)/dz
    const x=(q.x-p.x)/dx,y=(q.z-p.z)/dz
    if(Math.min(ax,ax+x)>=width||Math.max(ax,ax+x)<0||Math.min(ay,ay+y)>=height||Math.max(ay,ay+y)<0)return
    const steps=Math.max(1,Math.ceil(Math.max(Math.abs(x),Math.abs(y))*1.6))
    for(let k=0;k<=steps;k++){
      const i=Math.floor(ax+x*k/steps),j=Math.floor(ay+y*k/steps)
      if(i>=0&&j>=0&&i<width&&j<height)pixels[j*width+i]=255
    }
  }
  function visit(o){
    if(o===water||distant.has(o)||movingObject(o)||o.isInstancedMesh)return
    if(o.isMesh){
      const g=o.geometry
      if(!g.boundingBox)g.computeBoundingBox()
      box.copy(g.boundingBox).applyMatrix4(o.matrixWorld)
      if(box.min.y<level&&box.max.y>=level&&box.max.x>=left&&box.min.x<=left+grid.x&&
        box.max.z>=start&&box.min.z<=start+grid.z){
        const {position}=g.attributes,idx=g.index
        const read=(v,i)=>v.fromBufferAttribute(position,idx?idx.getX(i):i).applyMatrix4(o.matrixWorld)
        let count=0
        const cut=(u,v)=>{
          if((u.y<level)===(v.y<level))return
          ;(count++?two:one).lerpVectors(u,v,(level-u.y)/(v.y-u.y))
        }
        for(let j=0,n=idx?.count??position.count;j+2<n;j+=3){
          read(a,j);read(b,j+1);read(c,j+2)
          count=0
          cut(a,b);cut(b,c);cut(c,a)
          if(count===2)segment(one,two)
        }
      }
    }
    for(const obj of o.children)visit(obj)
  }
  visit(root)
  return pixels
}

export function splashInput({pos,radius=.55,strength=1}={}){
  const point=pos?.isVector3?pos.toArray():pos
  if(!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite))
    throw TypeError('Expected finite splash position')
  if(!Number.isFinite(radius)||radius<.2||radius>4||!Number.isFinite(strength)||Math.abs(strength)>4)
    throw RangeError('Invalid splash')
  return {pos:[...point],radius,strength}
}

export function rippleSources(channel){
  const impulses=[],p=new T.Vector3()
  let previous=new WeakMap()
  const circles=Array.from({length:24},()=>new T.Vector4())
  const motion=circles.map(()=>new T.Vector4())
  const count=uniform(0,'int')
  const near=(x,y,z,r)=>x+r>channel.left&&x-r<channel.right&&z+r>channel.start&&z-r<channel.end&&
    Math.abs(y-channel.level)<Math.max(.48,r)
  function splash(options){
    const source=splashInput(options)
    if(!source.strength||!near(...source.pos,source.radius))return false
    if(impulses.length>=12)impulses.shift()
    impulses.push(source)
    return true
  }
  function sample(actors,seconds,remaining=1){
    let n=0
    for(const {pos:[x,,z],radius,strength} of impulses){
      circles[n].set(x,z,1/radius,strength)
      motion[n++].set(0,0,0,0)
    }
    impulses.length=0
    if(!actors?.visible)previous=new WeakMap()
    else for(const actor of actors.children){
      if(!actor.visible||n>=circles.length){previous.delete(actor);continue}
      actor.getWorldPosition(p)
      const last=previous.get(actor)
      const vx=last?(p.x-last.x)/seconds:0,vz=last?(p.z-last.z)/seconds:0
      if(!last)previous.set(actor,p.clone())
      else if(remaining>1&&Math.hypot(vx,vz)<=18)p.copy(last.lerp(p,1/remaining))
      else last.copy(p)
      if(!near(p.x,p.y,p.z,.46))continue
      const v=Math.hypot(vx,vz)
      const speed=v>18?0:Math.min(v,7)
      circles[n].set(p.x,p.z,1/.47,.06+speed*.07)
      motion[n++].set(vx/Math.max(.01,v),vz/Math.max(.01,v),speed,1)
    }
    count.value=n
    return n
  }
  return {splash,sample,count,circles,motion,clear(){
    previous=new WeakMap()
    count.value=impulses.length=0
  }}
}

// Damped shallow-water wave equation in two half-float targets. R carries
// surface height, G vertical velocity, B aeration, A solid boundaries.
// Neumann banks reflect waves. Sponge strips absorb them at the two outlets.
export function shallows(channel,preset,own){
  const grid=rippleGrid(channel,preset)
  const {width,height,left,start,x,z,dx,dz,c}=grid
  const span=vec2(x,z),origin=vec2(left,start)
  const texel=vec2(1/width,1/height)
  const ux=vec2(1/width,0),uz=vec2(0,1/height)
  const uv=screenCoordinate.xy.mul(texel)
  const sources=rippleSources(channel)
  const circles=uniformArray(sources.circles,'vec4')
  const motion=uniformArray(sources.motion,'vec4')
  const obstacle=own(new T.DataTexture(new Uint8Array(width*height),width,height,T.RedFormat))
  obstacle.needsUpdate=true
  const target=()=>own(new T.RenderTarget(width,height,{type:T.HalfFloatType,depthBuffer:false}))
  const field=target(),work=target()
  const clock=uniform(0),active=uniform(0),clear=uniform(0),elapsed=uniform(0)
  const read=(t,q)=>texture(t.texture,q).level(0)
  function stage(input,impact){
    const mat=own(new T.NodeMaterial())
    mat.depthTest=mat.depthWrite=false
    mat.fragmentNode=Fn(()=>{
      const solid=texture(obstacle,uv).level(0).r
      const result=vec4(0,0,0,solid).toVar()
      If(solid.lessThan(.5).and(clear.lessThan(.5)),()=>{
        const world=uv.mul(span).add(origin).toVar()
        const center=read(input,uv).toVar()
        const near=q=>{
          const tap=read(input,q).toVar()
          return mix(tap,center,tap.a)
        }
        const l=near(uv.sub(ux)),r=near(uv.add(ux)),b=near(uv.sub(uz)),t=near(uv.add(uz))
        const gradX=l.r.add(r.r).sub(center.r.mul(2)).mul(1/(dx*dx))
        const gradZ=b.r.add(t.r).sub(center.r.mul(2)).mul(1/(dz*dz))
        const lap=gradX.add(gradZ)
        const v=center.g.add(lap.mul(c*c*dt)).toVar()
        const foam=mix(center.b,t.b,Math.min(.8,.76*dt/dz)).mul(.976).toVar()
        const body=float(0).toVar()
        Loop({start:0,end:sources.count,type:'int'},({i})=>{
          const disk=circles.element(i),actor=motion.element(i)
          const rel=world.sub(disk.xy).mul(disk.z)
          const radius=rel.length()
          const reach=smoothstep(.08,1,radius).oneMinus()
          const impactRing=radius.mul(radius).mul(4.46).sub(1).mul(reach)
          const bow=rel.dot(actor.xy).mul(reach).mul(3)
          const force=mix(impactRing.mul(impact?2.25:0),bow,actor.w).mul(disk.w)
          v.addAssign(force)
          foam.assign(foam.max(reach.mul(force.abs().mul(.91).add(actor.z.mul(.068)))))
          body.assign(body.max(actor.w.mul(smoothstep(.28,.5,radius).oneMinus())))
        })
        for(const w of channel.wheels){
          const along=vec2(Math.sin(w.angle),Math.cos(w.angle))
          const exit=Math.sqrt(Math.max(0,w.radius**2-(w.y-channel.level)**2))
          const offset=world.sub(vec2(w.x,w.z)).add(along.mul(exit))
          const across=offset.dot(vec2(Math.cos(w.angle),-Math.sin(w.angle)))
          const lateral=across.abs().sub(w.width*.37).max(0)
          const r=vec2(lateral,offset.dot(along)).length()
          const press=smoothstep(.02,.46,r).oneMinus()
          v.addAssign(sin(clock.mul(14.7).add(across.mul(3))).mul(.128).mul(press))
          foam.assign(foam.max(press.mul(.92)))
        }
        const border=smoothstep(0,1.6,uv.y.min(uv.y.oneMinus()).mul(z))
        const damping=border.mul(.25).add(.735)
        const vertical=v.mul(damping).clamp(-5,5)
        const level=center.r.add(vertical.mul(dt)).mul(border.mul(.138).add(.861)).clamp(-.19,.19)
        const white=foam.max(smoothstep(1.03,2.67,vertical.abs()).mul(.86))
        result.assign(vec4(level.mul(body.oneMinus()),vertical.mul(body.oneMinus()),white.clamp(),body))
      })
      return result
    })()
    return new T.QuadMesh(mat)
  }
  const advanceA=stage(field,true),advanceB=stage(work,false)
  let accumulator=0,ticks=0,initialized=false
  function advance(r,delta,s,actors){
    elapsed.value=0
    active.value=+(s.water&&s.riverFlow&&s.shallowWater)
    if(!active.value){
      sources.clear()
      if(delta>0){initialized=false;accumulator=0;ticks=0}
      return
    }
    const old=r.getRenderTarget()
    try{
      if(!initialized){
        clear.value=1
        r.setRenderTarget(field)
        advanceB.render(r)
        clear.value=0
        initialized=true
      }
      accumulator+=Math.min(.1,delta)*rippleRate
      let steps=Math.floor(accumulator+1e-7)
      accumulator-=steps
      if(steps<1)return
      elapsed.value=steps/rippleRate
      while(steps>0){
        sources.sample(actors,steps/rippleRate,steps)
        steps--
        clock.value=(ticks+.5)/rippleRate
        r.setRenderTarget(work)
        advanceA.render(r)
        clock.value=++ticks/rippleRate
        r.setRenderTarget(field)
        advanceB.render(r)
      }
    }finally{r.setRenderTarget(old)}
  }
  const point=xz=>xz.sub(origin).div(span)
  // Estimate the last pose from vertical velocity for the temporal pass.
  // On paused frames the previous pose and current pose must be identical.
  function elevation(xz,previous){
    const v=read(field,point(xz))
    const h=previous?v.r.sub(v.g.mul(elapsed)).clamp(-.19,.19):v.r
    return h.mul(active)
  }
  function sample(xz){
    const q=point(xz)
    const l=read(field,q.sub(ux)).r,r=read(field,q.add(ux)).r
    const b=read(field,q.sub(uz)).r,t=read(field,q.add(uz)).r
    const slope=vec2(r.sub(l).div(2*dx),t.sub(b).div(2*dz)).mul(active)
    const h=read(field,q)
    const crest=smoothstep(.017,.076,h.r).mul(.68).add(smoothstep(.26,.58,slope.length()).mul(.36))
    return {slope,foam:h.b.max(crest).mul(active)}
  }
  function setup(root,distant,water){
    obstacle.image.data=waterline(grid,root,distant,water)
    obstacle.needsUpdate=true
  }
  return {advance,splash:sources.splash,elevation,sample,setup,field,grid,get ticks(){return ticks}}
}
