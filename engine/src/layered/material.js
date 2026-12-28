// The layers as a material Three can draw. It asks the evaluator once for
// each pixel and hands what it says to the light: colour, cavity shade,
// roughness, which way the surface faces, and of the rarer things (metal, clear
// coat, sheen, brushing, thin films ..) those that some layer of it has.
//
// It does so in one shader, or in two with a few numbers written down between
// them (once.js).
import {DoubleSide,FrontSide,LightingNode,MeshPhysicalNodeMaterial,MeshStandardNodeMaterial,NodeMaterial,PhysicalLightingModel} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,anisotropyB,anisotropyT,attribute,bool,cameraPosition,cameraProjectionMatrix,cameraViewMatrix,cameraWorldMatrix,depth,diffuseColor,diffuseContribution,float,frontFacing,int,ivec3,lightPosition,lightTargetPosition,mix,modelWorldMatrix,mrt,negateOnBackSide,normalView,normalWorld,normalWorldGeometry,positionLocal,positionPrevious,positionView,positionViewDirection,positionWorld,roughness,smoothstep,struct,uniform,unpackUnorm4x8,uvec3,uvec4,varying,vec2,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {across,beside,bytes,fold,pick,unfold} from './words.js'
import {CHANNELS} from './maps.js'

// Three numbers from 0 to 1 for a cell, always the same ones.
const chance=cell=>{
  const v=uvec3(cell).mul(1664525).add(1013904223).toVar()
  v.x.addAssign(v.y.mul(v.z));v.y.addAssign(v.z.mul(v.x));v.z.addAssign(v.x.mul(v.y))
  v.assign(v.bitXor(v.shiftRight(uvec3(16))))
  v.x.addAssign(v.y.mul(v.z));v.y.addAssign(v.z.mul(v.x));v.z.addAssign(v.x.mul(v.y))
  return vec3(v).div(4294967296).toVar()
}

// What a clear film does to a mirror: light from its top and from its bottom
// meet, and how far apart their ways are says which colours gain by it and which
// lose (after Belcour and Barla, 2017). base: what the thing mirrors without it,
// thick: nanometres.
function filmed(base,thick,cos,n=1.33){
  const inside=cos.mul(cos).oneMinus().div(n*n).oneMinus().max(0).sqrt().toVar(),steep=(r,c)=>{const q=c.oneMinus().max(0),q2=q.mul(q);return r.add(r.oneMinus().mul(q2.mul(q2).mul(q)))}
  const s=base.clamp(0,.9999).sqrt().toVar(),below=s.add(1).div(s.oneMinus()).toVar(),q=below.sub(n).div(below.add(n)).toVar()
  const top=steep(float(((n-1)/(n+1))**2),cos).toVar(),floor=steep(q.mul(q),inside).toVar(),gone=top.oneMinus().toVar(),both=floor.mul(top).clamp(1e-5,.999).toVar(),r=both.sqrt()
  // What the eye makes of waves that far apart, as red, green and blue.
  const way=thick.mul(2*n*2*Math.PI*1e-9).mul(inside).toVar(),turn=mix(vec3(Math.PI),vec3(2*Math.PI),below.lessThan(n)).toVar()
  const seen=(times,by)=>{
    const p=way.mul(times).toVar(),pp=p.mul(p).toVar(),wave=(val,pos,width,by)=>p.mul(pos).add(by).cos().mul(val*Math.sqrt(2*Math.PI*width)/1.0685e-7).mul(pp.mul(-width).exp())
    const X=wave(5.4856e-13,1.6810e6,4.3278e9,by.x).add(wave(9.7470e-14,2.2399e6,4.5282e9,by.x)),Y=wave(4.4201e-13,1.7953e6,9.3046e9,by.y),Z=wave(5.2481e-13,2.2084e6,6.6121e9,by.z),v=vec3(X,Y,Z).toVar()
    return vec3(v.dot(vec3(3.2404542,-1.5371385,-.4985314)),v.dot(vec3(-.969266,1.8760108,.041556)),v.dot(vec3(.0556434,-.2040259,1.0572252)))
  }
  const through=gone.mul(gone).mul(floor).div(both.oneMinus()).toVar(),part=through.sub(gone).toVar(),all=through.add(top).toVar()
  for(const m of [1,2]){part.mulAssign(r);all.addAssign(part.mul(seen(m,turn.mul(m))).mul(2))}
  return all.clamp(0,1)
}

// How much of the light on one side of a thin thing comes out of the other, of
// each colour: more of its own colour the further it had to go (Burley 2015: how
// light spreads under a skin, summed up for a sheet).
const passed=(albedo,behind)=>{
  const short=albedo.sub(.8).pow2().mul(3.5).add(1.9).sub(albedo).toVar(),left=vec3(behind)
  return left.pow(short.mul(3)).add(left.pow(short).mul(3)).mul(.25)
}
// What a mirror sees of a sky of which so much is seen, as three.js has it.
const mirrors=much=>much.sub(normalView.dot(positionViewDirection).clamp(0,1).add(much).pow(roughness.mul(-16).sub(1).exp2()).oneMinus()).clamp(0,1)
// What the light does beyond the usual. wrap: how far around a shape it gets
// under the skin, as in snow and wax: where the light ends, it ends softly, and
// away from there nothing changes. glint: grains that are small mirrors, each
// facing its own way, that flash when the sun hits them right. behind: what light
// falls on the far side comes through as far as the thing is thin there. Of the
// sky there is taken to be as much on both sides.
class LayeredLighting extends PhysicalLightingModel {
  constructor(more,...kinds){super(...kinds);this.more=more}
  direct(given,builder){
    const {wrap:w,glint,place,cast,behind}=this.more,input=cast?{...given,lightColor:given.lightColor.mul(given.lightDirection.dot(cast.sun).greaterThan(.99999).select(cast.light,1)).toVar()}:given
    super.direct(input,builder)
    const {lightDirection:L,lightColor,reflectedLight}=input
    if(w){
      const c=normalView.dot(L).toVar(),near=w.sub(c.abs()).max(0),spread=near.mul(near).div(w.mul(4).max(1e-4)),albedo=diffuseContribution.clamp(0,1)
      reflectedLight.directDiffuse.addAssign(lightColor.mul(albedo.mul(albedo.mul(.5).add(.5))).mul(spread).div(Math.PI))
    }
    if(behind)If(behind.greaterThan(.004),()=>{
      const back=normalView.dot(given.lightDirection).negate().max(0),albedo=diffuseContribution.clamp(0,1).toVar()
      reflectedLight.directDiffuse.addAssign(given.lightColor.mul(albedo).mul(passed(albedo,behind)).mul(back).div(Math.PI))
    })
    if(glint)If(glint.x.greaterThan(.001),()=>{
      const H=cameraWorldMatrix.transformDirection(L.add(positionViewDirection).normalize()).toVar(),N=cameraWorldMatrix.transformDirection(normalView).toVar()
      const size=glint.y,foot=place.fwidth().length().max(1e-6),level=foot.mul(2.5).div(size).log2().max(1).toVar(),low=level.floor().toVar()
      const sum=float(0).toVar(),wide=.02 // radians a grain's flash is wide
      for(const step of [0,1]){
        // A cell with as many grains as fit in it, of which one stands for all.
        const l=low.add(step),c=size.mul(l.exp2()).toVar(),q=place.div(c).toVar(),cell=ivec3(q.floor()).add(l.toInt().mul(7919)).toVar(),r=chance(cell.add(int(1<<20))).toVar(),s=chance(cell.add(int(1<<19))).toVar()
        const spot=q.fract().sub(r.mul(.4).add(.3)).length().div(.3).oneMinus().clamp(0,1)
        const z=s.x,a=s.y.mul(Math.PI*2),flat=z.mul(z).oneMinus().sqrt(),up=vec3(a.cos().mul(flat),a.sin().mul(flat),z.mul(2).sub(1)).normalize(),grain=up.mul(up.dot(N).sign())
        const n=c.div(size).pow2(),open=n.mul(wide*wide/2).min(1).toVar() // the share of all ways that flash
        const flash=grain.dot(H).oneMinus().div(open).oneMinus().clamp(0,1)
        sum.addAssign(flash.mul(spot).div(n).mul(step?level.fract():level.fract().oneMinus()))
      }
      // A mirror's flash next to a white wall in the same light, spread over
      // its cone.
      reflectedLight.directSpecular.addAssign(lightColor.mul(sum.mul(glint.x).mul(.04*1.8/(4*Math.PI*wide*wide))).mul(normalView.dot(L).max(0).sqrt()))
    })
  }
  // The sky lies around a place only as far as its own relief leaves it free. What
  // is rough mirrors at a flat angle what is just above the ground, and there
  // stands the next clod: each side that is turned away from the eye would shine
  // blue without this. So of the ways it mirrors only those count that lie in the
  // open (Jimenez and others, 2016: of two caps on a sphere, how much of the one
  // is in the other), beside those there are for a level place that faces the same
  // way. On the others lies what is lit as it is itself. What is smooth sees by a
  // ray of its own what stands there (MirrorOnSmooth).
  //
  // open is what the relief leaves free of the sky. Three's ambientOcclusion has
  // the engine's share in it as well: how much of the sky gets to this part of
  // the scene, past walls and boulders (VolumeLight in scene/three-light.js). That
  // one makes everything darker and says nothing about the relief.
  indirectSpecular(builder){
    const {rises,open}=this.more,{radiance,irradiance,iblIrradiance}=builder.context
    if(rises)radiance.assign(Fn(()=>{
      const c=roughness.mul(roughness).mul(-3.32193).exp2().toVar(),wide=c.acos().toVar(),facing=normalView.dot(positionViewDirection).clamp(0,1).toVar(),k=roughness.pow(4).toVar()
      const cap=(cos,d)=>{const a=cos.acos().toVar(),least=a.sub(wide).abs().toVar(),x=d.sub(least).div(a.add(wide).sub(least).max(1e-3)).clamp(0,1).oneMinus().toVar();return x.mul(x).mul(x.mul(-2).add(3)).mul(cos.max(c).oneMinus())}
      const level=k.oneMinus().mul(facing).add(k).div(k.oneMinus().mul(k).mul(facing.oneMinus()).mul(-2).add(1).sqrt())
      const rough=cap(open.oneMinus().clamp(0,1).sqrt(),rises.clamp(-1,1).acos()).div(cap(float(0),level.clamp(0,1).acos()).max(1e-3)).min(1)
      return mix(irradiance.add(iblIrradiance).mul(diffuseColor.rgb).div(Math.PI),radiance,mix(mirrors(open),rough,smoothstep(.2,.5,roughness)))
    })())
    super.indirectSpecular(builder)
  }
  // What a groove takes from the light around it, it throws about in itself, the
  // more the lighter it is: between walls of snow it is hardly darker for it,
  // between coals it is (Jimenez and others, 2016). Not so what does not get to
  // this part of the scene at all: the light that is thrown about there is in the
  // engine's own light already. What is mirrored knows of the relief (above), and of
  // the engine's share it gets as much as three.js would give it.
  ambientOcclusion(builder){
    const {rises,open}=this.more,{reflectedLight,ambientOcclusion}=builder.context,C=diffuseContribution.clamp(0,1).toVar(),mirrored=rises&&reflectedLight.indirectSpecular.toVar()
    super.ambientOcclusion(builder)
    if(mirrored)reflectedLight.indirectSpecular.assign(mirrored.mul(mirrors(ambientOcclusion.div(open.max(.004)).min(1).toVar())))
    reflectedLight.indirectDiffuse.mulAssign(C.mul(2.0404).sub(.3324).mul(open).add(C.mul(-4.7951).add(.6417)).mul(open).add(C.mul(2.7552).add(.6903)).max(1))
  }
  indirectDiffuse(builder){
    super.indirectDiffuse(builder)
    const {behind}=this.more,{irradiance,reflectedLight}=builder.context
    if(behind){const albedo=diffuseContribution.clamp(0,1).toVar();reflectedLight.indirectDiffuse.addAssign(irradiance.mul(albedo).mul(passed(albedo,behind)).div(Math.PI))}
  }
}
// Metres that light gets into what lets all of it through.
const SINK=.02
// What the engine's one ray a pixel finds in the way of a mirror. Beside
// something bright and low, a rim of snow, every other ray passes over it and
// leaves a pattern of dots. So what is a little rough takes the mean of those
// around it, and what is rough has no such picture at all.
class MirrorOnSmooth extends LightingNode {
  static get type(){return 'MirrorOnSmooth'}
  constructor(light){super();this.light=light}
  setup({context}){
    if(!context.radiance)return
    const much=smoothstep(.2,.5,roughness).oneMinus().toVar(),aside=smoothstep(.05,.2,roughness).mul(2).toVar(),x=positionWorld.dFdx().mul(aside).toVar(),y=positionWorld.dFdy().mul(aside).toVar(),sum=vec3(0).toVar()
    // Those rays leave from the triangles, as those lie. Where these lie another
    // way than what is seen, as where level water meets a stone, they have gone
    // somewhere else.
    const near=roughness.mul(.15).add(.015),off=normalWorldGeometry.normalize().sub(normalWorld).length()
    much.mulAssign(smoothstep(near,near.mul(3),off).oneMinus())
    If(much.greaterThan(0),()=>{
      for(const [i,j] of [[-1,-1],[1,-1],[-1,1],[1,1]]){const seen=this.light.screen.mirror(positionWorld.add(x.mul(i)).add(y.mul(j)),normalWorld).toVar();sum.addAssign(seen.rgb.mul(seen.a))}
    })
    context.radiance.addAssign(sum.mul(much).mul(.25))
  }
}
// Where the light of the sun is looked for: from as far out as it gets in, and
// where only the far side is lit, on that side.
const BESIDE=.02
const lit=C=>class extends C {
  setupLighting(builder){
    const given=this.lightsNode,all=(given??builder.lightsNode)?.getLights?.()??[],{through}=this.userData.layered,sun=through&&all.find(l=>l.isDirectionalLight&&l.castShadow)
    if(sun){
      const to=lightPosition(sun).sub(lightTargetPosition(sun)).normalize().toVar(),out=cameraWorldMatrix.transformDirection(this.normalNode).toVar(),thick=through.behind.max(1e-3).log().mul(-3).mul(through.far)
      this.receivedShadowPositionNode=through.place.add(out.dot(to).lessThan(0).select(to.mul(thick.div(out.dot(to).abs().max(.15)).add(BESIDE)),out.mul(through.far)))
    }
    if(!all.some(l=>l.isMirrorLight))return super.setupLighting(builder)
    this.lightsNode=builder.renderer.lighting.createNode(all.map(l=>l.isMirrorLight?new MirrorOnSmooth(l):l))
    try{return super.setupLighting(builder)}finally{this.lightsNode=given}
  }
}
const kinds=m=>[m.useClearcoat,m.useSheen,m.useIridescence,m.useAnisotropy,m.useTransmission,m.useDispersion,m.useRetroreflection,m.useDiffuseRoughness]
class LayeredMaterial extends lit(MeshStandardNodeMaterial) {
  static get type(){return 'LayeredMaterial'}
  setupLightingModel(){return this.userData.layered.light?new LayeredLighting(this.userData.layered.light):super.setupLightingModel()}
}
class PhysicalLayeredMaterial extends lit(MeshPhysicalNodeMaterial) {
  static get type(){return 'PhysicalLayeredMaterial'}
  setupLightingModel(){return this.userData.layered.light?new LayeredLighting(this.userData.layered.light,...kinds(this)):super.setupLightingModel()}
  // Which way it is brushed is said along two ways across the one it faces.
  // Three has it along those of its pictures.
  setupVariants(builder){
    super.setupVariants(builder)
    const {faces}=this.userData.layered
    if(!this.useAnisotropy||!faces)return
    const a=this.anisotropyNode.toVar(),l=a.length().toVar(),d=l.lessThan(1e-4).select(vec2(1,0),a.div(l.max(1e-4))).toVar(),x=across({n:faces,second:false}).toVar(),y=across({n:faces,second:true}).toVar()
    anisotropyT.assign(x.mul(d.x).add(y.mul(d.y)));anisotropyB.assign(y.mul(d.x).sub(x.mul(d.y)))
  }
}

// How a thing that moves lies in the world, seen from where its layers were
// worked out: they go with it. Turned there and back, and where a pixel is.
const turnBy=(q,v)=>v.add(q.xyz.cross(q.xyz.cross(v).add(v.mul(q.w))).mul(2))
const FRAMES={
  // It stands still.
  none:({world})=>({turn:v=>v,back:v=>v,at:world,key:'position',normal:'normal',tangent:'tangent'}),
  // Vertices say how each of the things is turned (tessellate.js).
  each:({read})=>{const q=read('layeredTurn','vec4').normalize().toVar();return {turn:v=>turnBy(q,v),back:v=>turnBy(vec4(q.xyz.negate(),q.w),v),at:read('layeredAt','vec3').toVar(),key:'layeredAt',normal:'layeredNormal',tangent:'layeredTangent'}},
  // A mesh of its own that was baked where it stood without any turn.
  mesh:({world})=>{
    const M=[0,1,2].map(k=>modelWorldMatrix.element(k).xyz.toVar()),size=M[0].length().toVar(),turn=v=>M[0].mul(v.x).add(M[1].mul(v.y)).add(M[2].mul(v.z)).div(size),back=v=>vec3(...M.map(c=>c.dot(v))).div(size)
    return {turn,back,at:back(world.sub(modelWorldMatrix.element(3).xyz)).toVar(),normal:'normal',tangent:'tangent'}
  },
}
// What a pixel is told by the vertices around it. read: one of the things they
// say, by name. change: how it changes to the next pixel on the right and to the
// one above. front: 1, or -1 where one sees the back of it. once.js has the same
// from the triangle that is seen there.
const pass=(key,type)=>varying(attribute(key,type))
const vertices=()=>({read:pass,change:(key,v)=>[v.dFdx().toVar(),v.dFdy().toVar()],world:positionWorld,eye:cameraPosition,front:negateOnBackSide(float(1)).toVar()})

// What the layers say at a pixel, as a node with several parts. told: `vertices`
// or the like. Which way it is brushed is said along the two ways across the one
// it faces (words.js).
function layersAt(evaluator,{up,trace=12,frame='none',thing=false},told){
  const {extras,needs}=evaluator,has=c=>extras.includes(c)
  // The rarer things, packed four numbers at a time: three of a colour and
  // one more beside it.
  const where={},rooms=[]
  for(const c of [...extras].sort((a,b)=>CHANNELS[b].size-CHANNELS[a].size)){
    const n=CHANNELS[c].size;let r=rooms.findIndex(v=>v.used+n<=4)
    if(r<0){r=rooms.length;rooms.push({used:0,parts:[]})}
    where[c]=[r,rooms[r].used,n];rooms[r].used+=n;rooms[r].parts.push(c)
  }
  // Nor where places go aside: then one cannot tell what lies above them.
  const reach=trace&&!needs.bent?uniform(Number.isFinite(trace)?trace:12):null
  const Surface=struct({colour:'vec4',facing:'vec4',more:'vec4',...told.far||needs.open?{on:'float'}:{},...told.far?{loose:'float',clear:'float'}:{},rises:'float',...has('through')?{deep:has('thickness')?'vec3':'vec2'}:{},...has('clearcoat')?{coat:'vec3'}:{},...Object.fromEntries(rooms.map((_,i)=>['x'+i,'vec4'])),...thing?{thing:'float'}:{}})
  const seen=Fn(()=>{
    const from=told(),{read}=from,its=FRAMES[frame](from),place=read('layeredPlace','vec3').toVar(),own=read('layeredOwn','vec2').toVar(),normal=read(its.normal,'vec3').normalize().toVar(),[dx,dy]=from.change('layeredPlace',place),at={place,normal,up,perUV:own.x,own:own.y,dx,dy}
    if(needs.uv||has('brushed')){
      const lean=read(its.tangent,'vec4').toVar(),flat=lean.xyz.sub(normal.mul(lean.xyz.dot(normal))).toVar()
      at.right=flat.div(flat.length().max(1e-9)).toVar();at.down=normal.cross(at.right).mul(lean.w.sign()).toVar()
      at.uv=read('uv','vec2').toVar();[at.ux,at.uy]=from.change('uv',at.uv)
    }
    if(needs.paint){at.paint=read('color','vec4').toVar();at.paintBy=from.change('color',at.paint)}
    if(needs.even){
      // The same place on the shape evened out, and how that changes.
      const go=read('layeredGo','vec3').toVar(),[gx,gy]=from.change('layeredGo',go);at.even=read('layeredEven','vec3').normalize().toVar();at.sunk=go.dot(at.even).toVar();at.aside=go.sub(at.even.mul(at.sunk)).toVar()
      at.ex=dx.add(gx).toVar();at.ey=dy.add(gy).toVar()
      if(needs.bend)at.bend=read('layeredBend','vec3').toVar()
    }
    if(needs.edges){at.edges=read('layeredEdges','vec2').toVar();at.edgesBy=from.change('layeredEdges',at.edges)}
    if(needs.above)at.above=read('layeredAbove','vec4').toVar()
    if(needs.above||needs.even||reach||has('through'))[at.tx,at.ty]=from.change(its.key,its.at)
    if(needs.above||needs.even||reach)at.lift=its.at.sub(place).toVar()
    at.view=its.back(from.world.sub(from.eye).normalize()).toVar()
    if(reach){
      at.reach=dx.length().max(dy.length()).mul(reach).toVar();at.grain=at.tx.cross(at.ty).length().max(1e-14).sqrt().toVar();at.guess=trace==='guess'
    }
    const s=evaluator.surfaceAt(at)
    const smooth=s.facing.normalize().toVar(),facing=smooth.sub(s.bump).normalize().toVar()
    // What faces away from the eye cannot be seen. If the mean over a pixel does,
    // as at the back of a ridge that is no wider, it is the other side of that one
    // sees. It would mirror the sky there otherwise, as all does at a flat angle.
    const side=from.front??float(1)
    facing.subAssign(at.view.mul(facing.dot(at.view).mul(side).max(0).mul(side).mul(2)))
    // Where the way it faces changes from pixel to pixel, a highlight would jump
    // between them. It is as wide as they differ instead (Tokuyoshi, Kaplanyan).
    const fx=facing.dFdx().toVar(),fy=facing.dFdy().toVar(),rough=s.rough.pow(4).add(fx.dot(fx).add(fy.dot(fy)).mul(.5).min(.18)).pow(.25).toVar()
    // How high above its shape that lies which it mirrors: 1 straight out from it,
    // 0 along it and less than that below it. What is rough mirrors rather what it
    // faces (as Three has it).
    const rises=mix(at.view.sub(facing.mul(at.view.dot(facing)).mul(2)),facing.mul(side),rough.pow(4)).normalize().dot(at.even??normal).mul(side)
    // Light that got in comes out again a little way off: around a bend as far
    // as from there one can see the light over it. The more it bends, the more.
    const deep=has('through')?Fn(()=>{
      const n=smooth,a=n.dFdx().toVar(),b=n.dFdy().toVar(),p=at.tx,q=at.ty,bend=a.dot(a).add(b.dot(b)).div(p.dot(p).add(q.dot(q)).max(1e-14)).sqrt(),far=s.extras.through.mul(SINK).toVar()
      const open=bend.mul(far).add(1).toVar()
      const wrap=float(1).sub(float(1).div(open.mul(open))).max(0).sqrt().min(.8)
      return has('thickness')?vec3(wrap,far,s.extras.thickness.div(far.max(1e-5).mul(3)).negate().exp()):vec2(wrap,far)
    })():null
    // A clear coat fills the finest relief: it faces as the shape does.
    const way=v=>cameraViewMatrix.transformDirection(from.front?its.turn(v).mul(from.front):its.turn(v)),x={...s.extras}
    if(x.brushed){
      const n=unfold({w:fold({n:way(facing)})}).toVar(),hard=x.brushed.length().toVar(),along=way(x.brushed.add(facing.mul(1e-6))).toVar(),flat=along.sub(n.mul(along.dot(n))).toVar(),b=flat.mul(hard.div(flat.length().max(1e-6))).toVar()
      x.brushed=vec3(b.dot(across({n,second:false})),b.dot(across({n,second:true})),0)
    }
    // How far light has to go from here to be above all of the relief, as a share
    // of how far its shadows are looked for at most.
    const clear=told.far&&evaluator.most.sub(s.height).add(at.sunk?at.sunk.abs().mul(2):0).max(0).div(way(normal).dot(told.sun).max(.02)).div(told.longest)
    return Surface(s.colour,vec4(way(facing),rough),vec4(s.height,s.hollow,s.glint??vec2(0,.001)),...told.far||needs.open?[(told.far??float(1)).mul(frame==='none'&&reach?s.on.div(from.world.sub(from.eye).length().max(1e-6)).add(1):1)]:[],...told.far?[deep?s.turned.add(deep.x):s.turned,clear]:[],rises,...deep?[deep]:[],...has('clearcoat')?[way(normal)]:[],...rooms.map(r=>vec4(...r.parts.map(c=>x[c]),...Array(4-r.used).fill(0))),...thing?[read('layeredThing','float')]:[])
  })().toVar()
  const part=c=>{const [r,from,n]=where[c];return seen.get('x'+r)['xyzw'.slice(from,from+n)]},parts={}
  for(const c of extras)parts[c]=c==='brushed'?part(c).xy:part(c)
  if(has('clearcoat'))parts.coat=seen.get('coat')
  if(has('through')){parts.wrap=seen.get('deep').x;parts.far=seen.get('deep').y;if(has('thickness'))parts.behind=seen.get('deep').z}
  if(needs.glint){parts.glint=seen.get('more').z;parts.glintSize=seen.get('more').w}
  if(thing)parts.thing=seen.get('thing')
  delete parts.through;delete parts.thickness
  // How much further away than its triangle it is, where one can look in below
  // something.
  if(needs.open&&!told.far)parts.deep=seen.get('on')
  return {seen,reach,said:{colour:seen.get('colour').rgb,shade:seen.get('colour').a,facing:seen.get('facing').xyz,rough:seen.get('facing').w,rises:seen.get('rises'),...parts}}
}

// A material with all of that in the places where Three looks for it. said: from
// layersAt, or read back. place: where the pixel is, for what lies on the thing.
// cast: {sun,light,open}, how much of the sun and of the sky its own relief
// leaves it (cast.js). The shade of a picture is of the same relief, so the
// darker of the two holds and not both.
// deep: how many times as far away it is as the triangle that is drawn there.
function litBy(said,{name,frame='none',cast=null,deep=said.deep,...rest},place){
  const faces=said.brushed&&said.facing,really=deep?cameraPosition.add(positionWorld.sub(cameraPosition).mul(deep)):positionWorld
  const has=c=>said[c]!==undefined,physical=['clearcoat','sheen','film','brushed','specular'].some(has)
  const m=new (physical?PhysicalLayeredMaterial:LayeredMaterial)({name,...rest}),metal=has('metal')?said.metal:float(0)
  let rgb=said.colour
  const open=cast?.open?said.shade.min(cast.open):said.shade
  m.aoNode=open;m.normalNode=said.facing;m.roughnessNode=said.rough;m.metalnessNode=metal
  if(has('opacity')){m.opacityNode=said.opacity;m.alphaTest=.5}
  if(has('glow'))m.emissiveNode=said.glow
  if(has('clearcoat')){m.clearcoatNode=said.clearcoat;m.clearcoatRoughnessNode=said.clearcoatRoughness??float(.05);m.clearcoatNormalNode=said.coat}
  if(has('sheen')){m.sheenNode=said.sheen;m.sheenRoughnessNode=said.sheenRoughness??float(.5)}
  if(has('brushed'))m.anisotropyNode=said.brushed
  if(has('specular'))m.specularIntensityNode=said.specular
  if(has('film')){
    // As the colour of its mirror, so every reflection has it.
    const plainly=rgb,tint=Fn(()=>filmed(mix(vec3(.04),plainly,metal),(said.filmThickness??float(.4)).mul(1000),positionViewDirection.dot(m.normalNode).clamp(0,1).toVar()))().toVar()
    rgb=mix(rgb,tint,metal.mul(said.film));m.specularColorNode=mix(vec3(1),tint.div(.04),said.film)
  }
  m.colorNode=vec4(rgb,1)
  // The sun is looked for from as far out as light gets in.
  if(has('far'))m.receivedShadowPositionNode=really.add(cameraWorldMatrix.transformDirection(m.normalNode).mul(said.far))
  else if(deep)m.receivedShadowPositionNode=really
  const glint=has('glint')?vec2(said.glint,said.glintSize):null,wrap=said.wrap??null,behind=said.behind??null,rises=said.rises??null
  m.userData.layered={light:{glint,wrap,place,cast,behind,rises,open},faces,through:behind&&{behind,far:said.far,place:really}}
  return m
}

// ---- what is said, in as few bits as it can be. Colour 32, facing 32, and a
// byte each for how rough it is, its shade, how much of a metal, and how far
// around a shape light gets. The rest where there is room.
const packColour=wgslFn(`
fn layeredPackColour(c: vec3f) -> u32 {
  let v=vec3u(sqrt(clamp(c,vec3f(0),vec3f(1)))*vec3f(2047,2047,1023)+.5);
  return v.x | (v.y << 11u) | (v.z << 22u);
}`)
const unpackColour=wgslFn(`
fn layeredColour(w: u32) -> vec3f {
  let v=vec3f(vec3u(w,w >> 11u,w >> 22u) & vec3u(2047,2047,1023))/vec3f(2047,2047,1023);
  return v*v;
}`)
// Nine bits for each colour and five for how bright all of it is.
const packGlow=wgslFn(`
fn layeredPackGlow(c: vec3f) -> u32 {
  let v=clamp(c,vec3f(0),vec3f(65000));
  let e=clamp(floor(log2(max(max(v.x,v.y),max(v.z,1.5e-5))))+16.0,0.0,31.0);
  let m=vec3u(min(v*exp2(24.0-e)+.5,vec3f(511)));
  return m.x | (m.y << 9u) | (m.z << 18u) | (u32(e) << 27u);
}`)
const unpackGlow=wgslFn(`
fn layeredGlow(w: u32) -> vec3f {
  return vec3f(vec3u(w,w >> 9u,w >> 18u) & vec3u(511u))*exp2(f32(w >> 27u)-24.0);
}`)
// How many bytes, there and back.
const BYTES={
  rises:[1,v=>v.mul(.5).add(.5),v=>v.mul(2).sub(1)],far:[1,v=>v.div(SINK),v=>v.mul(SINK)],behind:[1,v=>v,v=>v],glint:[1,v=>v.div(4),v=>v.mul(4)],glintSize:[1,v=>v.max(1e-5).log2().div(17).add(1),v=>v.sub(1).mul(17).exp2()],
  thing:[2,v=>vec2(v.mod(256),v.div(256).floor()).div(255),v=>{const b=v.mul(255).add(.5).floor();return b.x.add(b.y.mul(256))}],
  sheen:[3,v=>v.sqrt(),v=>v.mul(v)],brushed:[2,v=>v.mul(.5).add(.5),v=>v.mul(2).sub(1)],...Object.fromEntries(['specular','clearcoat','clearcoatRoughness','sheenRoughness','film','filmThickness'].map(k=>[k,[1,v=>v,v=>v]])),
},WHOLE={glow:[({v})=>packGlow({c:v}),w=>unpackGlow({w})],coat:[({v})=>fold({n:v}),w=>unfold({w})]},ALWAYS=['colour','shade','facing','rough','metal','wrap']
// Where each of these goes in so many words after the first three: [word, byte].
// Null if there is no room for all of them.
export function roomFor(names,words){
  const out={},size=k=>WHOLE[k]?4:BYTES[k]?.[0]??9,used=Array(words).fill(0)
  for(const k of names.filter(k=>!ALWAYS.includes(k)).sort((a,b)=>size(b)-size(a))){
    const word=used.findIndex(n=>n+size(k)<=4)
    if(word<0)return null
    out[k]=[word,used[word]];used[word]+=size(k)
  }
  return out
}
// spare: the one of metal and wrap that there is none of. How high it rises what
// is mirrored goes there.
function pack(said,places,words,spare){
  const w=Array(words).fill(null),small=Array.from({length:words},()=>[0,0,0,0].map(()=>float(0)))
  for(const [k,[word,at]] of Object.entries(places)){
    if(WHOLE[k]){w[word]=WHOLE[k][0]({v:said[k]});continue}
    const [n,to]=BYTES[k],v=to(said[k]);for(let i=0;i<n;i++)small[word][at+i]=n>1?v['xyz'[i]]:v
  }
  const all=[packColour({c:said.colour}),fold({n:said.facing}),bytes({v:vec4(said.rough,said.shade,...['metal','wrap'].map(k=>k===spare?BYTES.rises[1](said.rises):said[k]??0))}),...w.map((v,i)=>v??bytes({v:vec4(...small[i])}))]
  return [uvec4(...all.slice(0,4)),...all.length>4?[uvec4(...all.slice(4,8))]:[]]
}
function unpack(texels,places,names,spare){
  const word=i=>texels[i>>2]['xyzw'[i&3]],first=unpackUnorm4x8(word(2)).toVar(),said={colour:unpackColour({w:word(0)}),facing:unfold({w:word(1)}),rough:first.x,shade:first.y},four=new Map()
  if(names.includes('metal'))said.metal=first.z
  if(names.includes('wrap'))said.wrap=first.w
  if(spare)said.rises=BYTES.rises[2](spare==='metal'?first.z:first.w)
  for(const [k,[at,byte]] of Object.entries(places)){
    if(WHOLE[k]){said[k]=WHOLE[k][1](word(3+at));continue}
    const [n,,from]=BYTES[k],v=four.get(at)??four.set(at,unpackUnorm4x8(word(3+at)).toVar()).get(at);said[k]=from(v['xyzw'.slice(byte,byte+n)])
  }
  return said
}
// The same material in two halves, for once.js: say works out the layers and
// writes down what they said, light reads that. Null where that cannot be told
// in so few words, and for what is cut out, as leaves are: that has to be known
// before.
export function layeredHalves(evaluator,{up,trace,frame='none',name='layered',was=null,...rest}={}){
  const {extras,needs}=evaluator,names=[...ALWAYS,...extras.filter(c=>c!=='through'&&c!=='thickness'),...extras.includes('clearcoat')?['coat']:[],...extras.includes('through')?['far']:[],...extras.includes('thickness')?['behind']:[],...needs.glint?['glint','glintSize']:[],...was?['thing']:[]].filter(k=>(k!=='metal'||extras.includes(k))&&(k!=='wrap'||extras.includes('through')))
  const spare=['metal','wrap'].find(k=>!names.includes(k));if(!spare)names.push('rises')
  const few=roomFor(names,1),words=few?1:5,places=few??roomFor(names,words)
  if(!places||extras.includes('opacity')||needs.glint&&frame!=='none')return null
  return {words:few?1:2,
    say(told){
      const {said,seen}=layersAt(evaluator,{up,trace,frame,thing:!!was},told),m=new NodeMaterial(),out=pack(said,places,words,spare)
      Object.assign(m,{name:name+' layers',lights:false,fog:false,colorNode:vec4(0,0,0,1),mrtNode:mrt({...Object.fromEntries(out.map((v,i)=>['said'+i,v])),...told.far?{reached:vec4(beside({v:seen.get('on'),small:seen.get('loose'),more:seen.get('clear')}),0,0,1)}:{}})})
      return m
    },
    light(texels,cast){
      const said=unpack(texels,places,names,spare),m=litBy(said,{...rest,cast,deep:needs.open?cast?.deep:null,name:name+' light'},positionWorld)
      if(was)m.userData.layered.was=at=>was(said.thing,at)
      return m
    },
  }
}

// Three draws into the map of a light what looks away from it. At the foot of a
// stone that is what has gathered there, and a low sun runs along it: one texel
// of the map is a hand deep there, and light comes out from below the stone. So
// what has an inside throws its shadow with the side the light falls on as well,
// from a little way in: as far as that side can be off within a few texels. What
// is thinner than that keeps the shadow it had, and nothing shades itself.
const INSIDE=.03,TEXELS=4 // metres, and texels of the map
export function castWhole(m){
  if(m.side!==FrontSide||m.shadowSide!==null||m.maskShadowNode)return
  m.shadowSide=DoubleSide
  m.maskShadowNode=Fn(()=>{
    const p=positionView.toVar(),two=cameraProjectionMatrix.element(2).toVar(),three=cameraProjectionMatrix.element(3).toVar(),deep=p.z.fwidth().mul(TEXELS).add(INSIDE).toVar()
    // Away from the light: straight on for a sun, and else from where it stands.
    const z=p.z.sub(pick(frontFacing,deep,0).mul(mix(p.z.negate().div(p.length()),1,three.w))).toVar()
    depth.assign(z.mul(two.z).add(three.z).div(z.mul(two.w).add(three.w))).toStack()
    return bool(true)
  })()
  m.needsUpdate=true
}

// evaluator: from evaluate.js. up: a node, which way is up for the layers.
// trace: over how many pixels at most each is put right by how much its
// triangle is off, 'guess' to do so only roughly, or false. frame: one of FRAMES, for things that move. was:
// where a place on one of them was before (tessellate.js), for who smooths over
// time.
export function layeredMaterial(evaluator,{up,name='layered',trace=12,frame='none',was=null,...rest}={}){
  const {extras,needs}=evaluator,{seen,reach,said}=layersAt(evaluator,{up,trace,frame},vertices)
  const m=litBy(said,{name,...rest},frame==='none'?positionWorld:frame==='each'?pass('layeredAt','vec3'):pass('layeredPlace','vec3')),extra=c=>said[c]
  Object.assign(m.userData.layered,{seen,reach})
  if(was)m.setupPosition=function(builder){
    const now=NodeMaterial.prototype.setupPosition.call(this,builder)
    if(builder.needsPreviousData())positionPrevious.assign(was(attribute('layeredThing','float'),positionLocal))
    return now
  }
  // One of the things the layers say, as a picture without any light on it, to
  // see where a fault comes from. Null: as it was.
  const views={colour:()=>seen.get('colour').rgb,facing:()=>cameraWorldMatrix.transformDirection(seen.get('facing').xyz).mul(.5).add(.5),rough:()=>vec3(seen.get('facing').w),shade:()=>vec3(seen.get('colour').a),
    height:()=>vec3(seen.get('more').x.mul(10).add(.5).clamp(0,1)),hollow:()=>vec3(seen.get('more').y),...needs.paint?{paint:()=>pass('color','vec4').rgb}:{},...Object.fromEntries(extras.filter(extra).map(c=>[c,()=>c==='brushed'?vec3(extra(c),0):vec3(extra(c))]))}
  const nodes=['colorNode','aoNode','emissiveNode','roughnessNode','metalnessNode'],usual=Object.fromEntries(nodes.map(k=>[k,m[k]]))
  m.userData.layered.show=what=>{
    if(what&&!views[what])throw Error(`Nothing called "${what}" to show. There is: ${Object.keys(views).join(', ')}`)
    Object.assign(m,what?{colorNode:vec4(0,0,0,1),aoNode:null,emissiveNode:views[what](),roughnessNode:float(1),metalnessNode:float(0)}:usual);m.needsUpdate=true
  }
  return m
}

