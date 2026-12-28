import * as T from "../node_modules/three/build/three.webgpu.js"
import {detailRadius} from './render/detail.js'
import {previousFrame} from './render/per-render.js'
import {Fn,positionPrevious,attribute,positionGeometry,cameraPosition,cameraViewMatrix,uniform,time,vec2,vec3,vec4,float,sin,smoothstep,mix,fract,dot,varying,texture} from "../node_modules/three/build/three.tsl.js"

// Procedural grass: opaque blade clumps instanced on the GPU.
//
// The caller passes one record per clump: x, y, z of the root and a
// scale in 0..1. The clumps are bucketed into square cells, each with
// two instanced meshes: the full clump, and a card of a few broad
// blades drawn by a share of the clumps. Each clump takes its level by
// its own distance from the eye in the vertex stage (full within
// `near`, card to `far`, nothing beyond), and a cell draws a mesh only
// while part of it lies in that mesh's range. The vertex stage turns,
// sizes, bends in the wind and sinks each clump into the ground as the
// eye recedes, so nothing pops. Built once; per frame there is only a
// distance test per cell. No alpha, no textures required, no shadow
// casting. The fine camera layer keeps it out of mirrors and shadow
// maps.
//
//   const field=grassField(records,{cell:16,near:13,far:38})
//   scene.add(field.group)
//
// Options: height [min,max] m, width m, near / far m, cell m, layer,
// colour(nodeBase,t,seed) -> vec3, emissive(colour) -> vec3, tint (a
// texture sampled at the root in world xz for the ground colour, with
// tintScale and tintLevel), wind {strength, speed}, blades [near, card]
// per clump, segments along a near blade, shadows (receive: true, false
// or 'near' for the full clumps only), cardWidth (blade width there, in
// near blade widths), cardShare: the share of clumps drawn as cards. kind 'flowers' draws a few stems with a small open head
// each instead of blades, the heads in one of `palette` ([r,g,b] list)
// chosen per clump.
export function grassField(records,options={}){
  const {cell=16,near:change=13,far:end=38,height=[.22,.5],width=.1,layer=1,blades=[7,3],segments=2,kind='blades',cardShare=.5,cardWidth=1.8,shadows=true}=options
  const strength=uniform(options.wind?.strength??.075),speed=uniform(options.wind?.speed??1.35)
  // Keep both the clump-to-card blend and the longest fade outside
  // the requested radius. The LOD cells and vertex shader agree.
  const blend=1.5,fadeLength=uniform(Math.min(12,end*.35))
  const detail=records.length?detailRadius(options.renderer,kind==='flowers'?'herbs':'grass'):0
  const near=detail?Math.max(change,detail+blend):change
  const far=detail?Math.max(end,detail+fadeLength.value):end
  const fade=uniform(far)
  const count=records.length/4
  const group=new T.Group()
  group.name='Grass field'
  if(!count)return {group,count:0,cells:0,triangles:0,strength,speed,fade}
  // The card stands for a full clump with fewer, broader blades, and only
  // `cardShare` of the clumps draw it: it spreads wider to fill in.
  const widen=1/Math.sqrt(cardShare)
  const shapes=kind==='flowers'?[bloom(blades[0],.16,width),bloom(blades[1],.16*widen,width)]:
    [clump(blades[0],.4,segments,width),clump(blades[1],.42*widen,1,width*cardWidth)]
  // Each clump is drawn at its own level by its own distance: the full
  // clump within `near`, the card beyond, sizing one down as the other
  // comes up over `blend` metres. A cell draws a level only while some
  // of it lies in that level's range.
  const split=uniform(near)
  const previous=previousFrame(new T.Vector4(),(v,frame)=>{
    const a=frame.camera.matrixWorld.elements
    v.set(a[12],a[14],frame.time*speed.value,strength.value)
  })
  const limits=previousFrame(new T.Vector2(),v=>v.set(split.value,fade.value))
  const materials=[0,1].map(level=>bladeMaterial(options,{fade,fadeLength,strength,speed,height,split,blend,level,previous,limits}))
  const buckets=new Map()
  for(let i=0;i<count;i++){
    const x=records[i*4],z=records[i*4+2],key=Math.floor(x/cell)+','+Math.floor(z/cell)
    if(!buckets.has(key))buckets.set(key,[])
    buckets.get(key).push(i)
  }
  // Shuffle each cell, so any leading share of it is an even thinning.
  let shuffle=7
  const rand=()=>((shuffle=(Math.imul(shuffle,1664525)+1013904223)>>>0)/4294967296)
  for(const list of buckets.values())for(let i=list.length-1;i>0;i--){
    const j=Math.floor(rand()*(i+1));[list[i],list[j]]=[list[j],list[i]]
  }
  let triangles=0,cardTriangles=0
  for(const list of buckets.values()){
    const data=new Float32Array(list.length*4),box=new T.Box3()
    const p=new T.Vector3()
    list.forEach((i,k)=>{
      data.set(records.subarray(i*4,i*4+4),k*4)
      box.expandByPoint(p.set(records[i*4],records[i*4+1],records[i*4+2]))
    })
    box.max.y+=height[1]
    box.expandByScalar(height[1])
    const sphere=box.getBoundingSphere(new T.Sphere())
    const stream=new T.InstancedBufferAttribute(data,4)
    const lod=new T.LOD()
    lod.layers.set(layer)
    lod.position.copy(sphere.center)
    const meshes=[]
    shapes.forEach((shape,level)=>{
      const g=new T.InstancedBufferGeometry()
      g.setIndex(shape.index)
      for(const [name,attr] of Object.entries(shape.attributes))g.setAttribute(name,attr)
      g.setAttribute('clump',stream)
      g.instanceCount=level?Math.ceil(list.length*cardShare):list.length
      // The vertex stage writes world positions, so the mesh matrix is
      // the identity and the culling sphere is in world space.
      g.boundingSphere=sphere.clone()
      const mesh=new T.Mesh(g,materials[level])
      // Cancel the LOD's placement, which serves the distance test only.
      mesh.position.copy(sphere.center).negate()
      mesh.matrixAutoUpdate=false
      mesh.updateMatrix()
      mesh.layers.set(layer)
      mesh.castShadow=false
      mesh.receiveShadow=shadows===true||(shadows==='near'&&!level)
      mesh.raycast=()=>{}
      mesh.name=(kind==='flowers'?'Flowers ':'Grass ')+(level?'card':'clump')
      lod.add(mesh)
      meshes.push(mesh)
      if(!level)triangles+=shape.index.count/3*list.length
      else cardTriangles+=shape.index.count/3*g.instanceCount
    })
    // The renderer calls update(camera) on a LOD before drawing it. The
    // distances are across the ground: an eye above the grass sees it
    // as it would standing there.
    const r=Math.hypot(box.max.x-box.min.x,box.max.z-box.min.z)*.5,eye=new T.Vector3()
    lod.update=camera=>{
      eye.setFromMatrixPosition(camera.matrixWorld)
      const d=Math.hypot(eye.x-sphere.center.x,eye.z-sphere.center.z)
      meshes[0].visible=d-r<near
      meshes[1].visible=d+r>near-blend&&d-r<far
    }
    lod.updateMatrix()
    lod.matrixAutoUpdate=false
    group.add(lod)
  }
  group.updateMatrixWorld(true)
  return {group,count,cells:buckets.size,triangles,cardTriangles,strength,speed,fade,split}
}

// Blade dimensions are fractions of the clump height. The sides twist
// along a bent centreline. A single vertex closes the tip. The distant
// single-triangle blade is wider to cover roughly the same area.
function clump(blades,spread,segments,width){
  const position=[],blade=[],normal=[],index=[]
  let seed=917
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  for(let b=0;b<blades;b++){
    const a=(b+rand()*.6)/blades*Math.PI*2,r=spread*(.15+rand()*.85)
    const x=Math.cos(a),z=Math.sin(a)
    const face=a+Math.PI*.5+(rand()-.5)*.9
    const tall=.55+rand()*.45,lean=.27+rand()*.48,phase=rand()
    const twist=(phase-.5)*1.5
    const first=position.length/3
    for(let s=0;s<=segments;s++){
      const t=s/segments,w=width*(segments===1?1.38:1-.55*t*t)
      const bend=lean*t*t*tall,cy=t*tall*(1-.32*lean*lean*t*t)
      const fx=Math.cos(face+twist*t),fz=Math.sin(face+twist*t)
      const tilt=.19+t*lean*.6
      const vertex=side=>{
        position.push(x*(r+bend)+fx*w*.5*side,cy,z*(r+bend)+fz*w*.5*side)
        blade.push(t,phase,tall,0)
        normal.push(x*tilt+fx*side*.12,1,z*tilt+fz*side*.12)
      }
      if(s===segments)vertex(0)
      else {vertex(-1);vertex(1)}
    }
    for(let s=0;s<segments;s++){
      const i=first+s*2
      if(s===segments-1)index.push(i,i+1,i+2)
      else index.push(i,i+1,i+3,i,i+3,i+2)
    }
  }
  return pack(position,normal,blade,index)
}

// A flower clump: `stems` thin stems, each carrying a small open head of
// two crossed petal cards tilted to the sky.
function bloom(stems,spread,width){
  const position=[],blade=[],normal=[],index=[]
  let seed=331
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  for(let k=0;k<stems;k++){
    const a=(k+rand()*.7)/stems*Math.PI*2,r=spread*(.15+rand()*.85)
    const rx=Math.cos(a)*r,rz=Math.sin(a)*r,tall=.7+rand()*.3,phase=rand()
    const lean=.06+rand()*.08,hx=rx+Math.cos(a)*lean,hz=rz+Math.sin(a)*lean
    const fx=-Math.sin(a),fz=Math.cos(a),w=width*.22
    let first=position.length/3
    // The stem: a single thin triangle up to the head.
    position.push(rx-fx*w,0,rz-fz*w, rx+fx*w,0,rz+fz*w, hx,tall,hz)
    blade.push(0,phase,tall,0, 0,phase,tall,0, 1,phase,tall,0)
    normal.push(0,1,0, 0,1,0, 0,1,0)
    index.push(first,first+1,first+2)
    // The head: two crossed cards, a little cupped.
    const petal=width*(1.05+rand()*.5),turn=rand()*Math.PI
    for(const q of [0,Math.PI*.5]){
      const c=Math.cos(turn+q),s=Math.sin(turn+q)
      first=position.length/3
      for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
        // Across the card u, along it v; cupped up at the ends.
        const ox=(c*u-s*v*.35)*petal,oz=(s*u+c*v*.35)*petal
        position.push(hx+ox,tall+Math.abs(u)*petal*.35,hz+oz)
        blade.push(1,phase,tall,1)
        normal.push(0,1,0)
      }
      index.push(first,first+1,first+2,first,first+2,first+3)
    }
  }
  return pack(position,normal,blade,index)
}

function pack(position,normal,blade,index){
  const n=new T.Float32BufferAttribute(normal,3)
  for(let i=0;i<n.count;i++){
    const v=new T.Vector3().fromBufferAttribute(n,i).normalize()
    n.setXYZ(i,v.x,v.y,v.z)
  }
  return {index:new T.Uint16BufferAttribute(index,1),attributes:{
    position:new T.Float32BufferAttribute(position,3),normal:n,blade:new T.Float32BufferAttribute(blade,4)}}
}

const hash=p=>fract(sin(dot(p,vec2(127.1,311.7))).mul(43758.5453))

// The stock Lambert material ignores the scene environment. Reuse the
// standard material's filtered sky and fold only its diffuse irradiance
// into the Lambert light sum, before occlusion. A blade gets the same sky
// as the floor and still avoids the per-light specular lobe.
class BladeLighting extends T.PhongLightingModel{
  constructor(){super(false)}
  indirect(builder){
    const {irradiance,iblIrradiance}=builder.context
    irradiance.addAssign(iblIrradiance)
    super.indirect(builder)
  }
}

class BladeMaterial extends T.MeshStandardNodeMaterial{
  static get type(){return 'BladeMaterial'}
  setupLightingModel(){return new BladeLighting()}
}

function bladeMaterial(options,{fade,fadeLength,strength,speed,height,split,blend,level,previous,limits}){
  // Diffuse only: blades are rough, and the light loop is most of their cost.
  const m=new BladeMaterial({side:T.DoubleSide})
  m.name=level?'grass cards':'grass blades'
  const root=attribute('clump','vec4'),info=attribute('blade','vec4')
  const xz=root.xz,t=info.x
  const turn=hash(xz).mul(6.2832),r=hash(xz.add(17.3))
  const c=turn.cos(),s=turn.sin()
  const local=positionGeometry
  // Height from the record's scale, then a per-clump spread.
  const tall=float(height[0]).add(float(height[1]-height[0]).mul(root.w)).mul(r.mul(.35).add(.82))
  const turned=vec3(local.x.mul(c).sub(local.z.mul(s)),local.y,local.x.mul(s).add(local.z.mul(c)))
  // The local blade vertex alone has neither the clump's placement nor
  // the bend. The level blend also changes shape when the eye moves.
  function posed(eye,clock,bend,near,far){
    const distance=eye.distance(xz)
    const fadeStart=far.sub(fadeLength.mul(r.mul(.6).add(.4)))
    const keep=smoothstep(fadeStart,far,distance).oneMinus()
    const card=smoothstep(near.sub(blend),near,distance)
    const size=tall.mul(keep).mul(level?card:card.oneMinus())
    // A travelling gust plus the flutter of each blade. Both vanish at
    // the root and reach full strength at the tip.
    const phase=dot(xz,vec2(.21,.13)).sub(clock)
    const gust=sin(phase).mul(.6).add(sin(phase.mul(2.3).add(info.y.mul(6.28))).mul(.25)).add(.45)
    const sway=t.mul(t).mul(bend).mul(gust).mul(size.mul(2.2))
    return root.xyz.add(turned.mul(size)).add(vec3(sway,sway.mul(-.18),sway.mul(.46)))
  }
  m.positionNode=Fn(builder=>{
    if(builder.needsPreviousData()){
      positionPrevious.assign(posed(previous.xy,previous.z,previous.w,limits.x,limits.y))
    }
    return posed(cameraPosition.xz,time.mul(speed),strength,split,fade)
  })()
  const along=varying(t),seed=varying(r)
  const base=options.tint?texture(options.tint,varying(xz.mul(vec2(options.tintScale??.5,-(options.tintScale??.5))))).level(options.tintLevel??5).rgb:vec3(.2,.26,.12)
  let colour=options.colour?options.colour(base,along,seed):mix(base.mul(.55),base.mul(vec3(1.25,1.2,1)),along)
  if(options.palette?.length){
    // One head colour per clump, from the palette by the clump's hash.
    const pick=hash(xz.add(5.7)).mul(options.palette.length)
    let head=vec3(...options.palette[0])
    options.palette.slice(1).forEach((c,i)=>{head=pick.greaterThanEqual(i+1).select(vec3(...c),head)})
    colour=mix(colour,varying(head).mul(seed.mul(.25).add(.85)),varying(info.w))
  }
  m.colorNode=colour
  // Darker towards the root, where the clump shades itself. Both faces
  // take the leaning normal of the blade, so the clump lights as a tuft
  // of the ground it stands on rather than as thin cards.
  m.aoNode=along.mul(.35).add(.65)
  const n=attribute('normal','vec3')
  const world=varying(vec3(n.x.mul(c).sub(n.z.mul(s)),n.y,n.x.mul(s).add(n.z.mul(c))))
  m.normalNode=cameraViewMatrix.mul(vec4(world,0)).xyz.normalize()
  if(options.emissive)m.emissiveNode=options.emissive(colour)
  return m
}
