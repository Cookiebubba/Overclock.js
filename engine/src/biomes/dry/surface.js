import * as T from "../../../node_modules/three/build/three.webgpu.js"
import {Fn,If,texture,mix,vec2,vec3,float,positionWorld,cameraPosition,smoothstep,normalize,fwidth} from "../../../node_modules/three/build/three.tsl.js"
import {hash,noise} from '../../landscape/noise.js'
import {bedStrip} from '../../landscape/strata.js'
import {tilePattern,layerPair,projectedSlope} from '../../render/layer-sample.js'
import {sandstone} from './country.js'

// A seamless four-channel field. Coarse patches bend the trains of
// ripples, fine ones break the crests. The final channel is sand grains.
function minerals(seed){
  const n=512,pixels=new Uint8Array(n*n*4)
  const period=(x,z,k,s)=>{
    const u=x/k,v=z/k
    return (noise(x,z,s)*(1-u)+noise(x-k,z,s)*u)*(1-v)+
      (noise(x,z-k,s)*(1-u)+noise(x-k,z-k,s)*u)*v
  }
  for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++){
    for(const f of [6,23,84]){
      const a=period(i*f/n,j*f/n,f,seed+f)
      pixels[k++]=Math.max(0,Math.min(255,128+210*a))
    }
    pixels[k++]=hash(i,j,seed)&255
  }
  const t=new T.DataTexture(pixels,n,n)
  t.wrapS=t.wrapT=T.RepeatWrapping
  t.magFilter=T.LinearFilter
  t.minFilter=T.LinearMipmapLinearFilter
  t.generateMipmaps=true
  t.anisotropy=4
  t.needsUpdate=true
  return t
}

// Follow the inclined bed contacts used for erosion, with finer
// laminations and darker streaks running down exposed faces.
function strata(column,map){
  const strip=new T.DataTexture(bedStrip(column,2048),2048,1)
  strip.wrapS=T.RepeatWrapping
  strip.magFilter=T.LinearFilter
  strip.minFilter=T.LinearMipmapLinearFilter
  strip.generateMipmaps=true
  strip.needsUpdate=true
  const p=positionWorld
  let elevation=p.y.add(p.xz.dot(vec2(...column.gradient))).add(column.offset)
  for(const {axis,phase,scale} of column.folds){
    const t=p.xz.dot(vec2(...axis)).add(phase).fract().mul(2).sub(1).abs()
    elevation=elevation.add(smoothstep(0,1,t).sub(.5).mul(scale))
  }
  const horizontal=p.x.mul(.73).add(p.z.mul(.94))
  const runs=texture(map,vec2(horizontal.mul(.045),p.y.mul(.008))).sub(.5)
  const trace=elevation.add(runs.g.mul(.16)).add(runs.r.mul(.31))
  const bed=texture(strip,vec2(trace.div(column.span),.5))
  const line=texture(map,vec2(horizontal.mul(.019),elevation.mul(.31).add(runs.r.mul(.085)))).sub(.5)
  // Shear the fine bedding toward runoff channels. The darker shale
  // shows more of these recesses than the massive blocks.
  const seams=texture(map,vec2(horizontal.mul(.037),trace.mul(.135).add(line.r.mul(.056)))).sub(.5)
  const recess=smoothstep(.14,.34,seams.g.add(line.r.mul(.57)).add(runs.b.mul(.33)))
    .mul(bed.b.mul(.24).add(.34))
  const varnish=smoothstep(.035,.37,runs.r.add(runs.g.mul(.5)))
  const base=vec3(.459,.204,.093).mul(bed.r).add(vec3(.431,.174,.082).mul(bed.g))
    .add(vec3(.36,.143,.07).mul(bed.b))
  const colour=base.mul(bed.a.mul(.74).add(.63)).mul(varnish.mul(.55).oneMinus())
    .mul(line.r.mul(.46).add(line.g.mul(.29)).add(1)).mul(recess.oneMinus())
  // A high ridge seen through hundreds of metres of air can cover
  // many more pixels than the elevation lattice. Narrow quartz ribs
  // and dark gullies follow the folded plane past the last scan mip.
  const slope=texture(map,vec2(p.x.mul(.013).add(p.z.mul(.006)),trace.mul(.005))).sub(.5)
  const fault=texture(map,vec2(p.z.mul(.013).sub(p.x.mul(.009)),trace.mul(.007)).add(slope.rg.mul(.074))).sub(.5)
  const crag=smoothstep(.03,.38,slope.r.add(fault.g.mul(.76)).abs())
  const mountain=mix(vec3(.089,.071,.067),vec3(.198,.15,.128),crag)
    .mul(fault.b.mul(.4).add(slope.g.mul(.48)).add(1))
  const cleave=vec3(slope.g.add(fault.b),fault.r.mul(.53).add(line.r.mul(.19)),fault.g.sub(slope.b))
  return {strip,colour,mountain,cleave,recess}
}

export function drySurface(world,n,habitat,detail,maps){
  const map=minerals(world.settings.seed),wind=vec2(...world.wind)
  const {from,to}=world.blend
  const share=id=>from===to?float(+(id===from)):id===from?habitat.x.oneMinus():id===to?habitat.x:float(0)
  const savanna=share('savanna'),canyon=share('canyon'),dunes=share('dunes')
  const p=positionWorld.xz
  const pool=world.settings.pool
  const wet=from===to?habitat.x:pool?smoothstep(.9,1.55,p.sub(vec2(...pool.at))
    .mul(vec2(1,1.25)).length().div(pool.radius)).oneMinus():float(0)
  const h=habitat
  const loose=dunes.add(share('desert').mul(.22).mul(h.w.oneMinus())).mul(h.y.oneMinus())
  const large=texture(map,p.mul(.0061)).sub(.5)
  const local=texture(map,p.mul(.151)).sub(.5)
  const grit=texture(map,p.mul(1.47)).sub(.5)
  const sand=mix(vec3(.422,.215,.083),vec3(.675,.472,.264),
    large.r.mul(.56).add(local.r.mul(.17)).add(h.w.mul(.21)).add(.42))
  const tone=large.g.mul(.14).add(local.g.mul(.11)).add(grit.b.mul(.175)).add(grit.a.mul(.47))
  const stone=strata(sandstone(world.settings),map)
  const ground=mix(vec3(.325,.192,.103),vec3(.445,.285,.158),h.w)
  // As individual stems taper away, carry their straw colour in the
  // ground. Keep the same bare patches, even when viewed from above.
  const far=smoothstep(18,42,positionWorld.sub(cameraPosition).length())
  const straw=mix(vec3(.306,.171,.064),vec3(.465,.303,.119),far)
  const density=h.z.add(large.b.mul(.24)).add(local.r.mul(.19))
  // At a distance the view crosses several tufts even over thin turf.
  // Keep the red of the soil in the larger bare washes.
  const litter=smoothstep(.08,.88,density).mul(.69).add(.31)
  const cover=mix(smoothstep(.09,.87,density),litter.mul(h.w.mul(.56).oneMinus()),far)
  const stalks=mix(vec3(.251,.077,.037),straw,cover)
  let base=mix(mix(ground,stalks,savanna),sand,dunes)
  for(const [id,colour] of world.external)base=mix(base,vec3(...colour),share(id))
  const block=mix(mix(stone.mountain,vec3(.393,.265,.177),dunes.oneMinus().mul(.53)),stone.colour,canyon)
  const exposed=h.y.max(smoothstep(.49,.89,n.y).oneMinus().mul(dunes.oneMinus()))
  const ridges=stone.cleave.add(vec3(0,canyon.mul(stone.recess).mul(1.46),0))
  const relief=ridges.sub(n.mul(n.dot(ridges)))
  let normal=normalize(n.add(relief.mul(exposed).mul(canyon.mul(-.22).add(.49))))
  let colour=mix(base,block,exposed).mul(tone.add(1))
  // Slightly different wind directions leave two sets of ripples.
  // When crests go out of phase one line dies or forks into two.
  const cross=wind.mul(.9798).add(vec2(wind.y.negate(),wind.x).mul(.2))
  function trains(point,regional,patch){
    const drift=point.dot(wind).mul(5.9).add(regional.g.mul(21))
      .add(patch.r.mul(1.28)).add(patch.g.mul(.43)).add(patch.b.mul(.073))
    const oblique=point.dot(cross).mul(4.82).add(regional.r.mul(12))
      .add(patch.g.mul(1.16)).sub(patch.r.mul(.39))
    const share=smoothstep(-.16,.35,regional.b.add(patch.r.mul(.61))).mul(.83)
    return {drift,oblique,share}
  }
  const rippleAmount=(normal,sand,patch)=>smoothstep(.085,.4,normal.xz.dot(wind)).mul(.985).oneMinus()
    .mul(sand).mul(smoothstep(-.25,.15,patch.r).mul(.84).add(.16))
  // Both phases displace the near silhouette and the shadow surface.
  const displace=(point,normal,sand,eye)=>Fn(()=>{
    const d=point.sub(eye).length(),rise=float(0).toVar()
    If(d.lessThan(3.1),()=>{
      const a=texture(map,point.xz.mul(.0061)).level(0).sub(.5)
      const b=texture(map,point.xz.mul(.151)).level(0).sub(.5)
      const {drift,oblique,share}=trains(point.xz,a,b)
      const waveAt=t=>t.mul(6.2831853).cos().add(t.mul(12.5663706).cos().mul(.2))
      const wave=mix(waveAt(drift),waveAt(oblique),share)
      rise.assign(wave.mul(.00391).mul(rippleAmount(normal,sand,b)).mul(smoothstep(1.9,3.1,d).oneMinus()))
    })
    return vec3(point.x,point.y.add(rise),point.z)
  })()
  if(detail){
    // Slip faces slump smooth. The firmer floor and windward slope
    // carry ripples, losing them before their period drops below a pixel.
    const {drift,oblique,share}=trains(p,large,local)
    const strength=rippleAmount(n,loose,local)
    const slope=t=>t.mul(6.2831853).sin().add(t.mul(12.5663706).sin().mul(.4))
      .mul(smoothstep(.11,.48,fwidth(t)).oneMinus()).mul(strength)
    const a=slope(drift).mul(share.oneMinus()),b=slope(oblique).mul(share).mul(4.82/5.9)
    const d=wind.mul(a).add(cross.mul(b)).mul(.145).add(grit.ra.mul(.16)).add(local.gb.mul(.034))
    normal=normalize(normal.add(vec3(d.x,0,d.y)))
    colour=colour.mul(a.add(b).mul(.057).add(1))
  }
  if(maps){
    const distance=positionWorld.sub(cameraPosition).length()
    const close=smoothstep(9,31,distance).oneMinus()
    const X=vec3(1,0,0),Y=vec3(0,1,0),Z=vec3(0,0,1)
    let tint=vec3(1),bend=vec3(0)
    function scan(id,uv,extent,mean,u,v,w,amount){
      const coord=uv.div(extent)
      const pair=layerPair(maps[id],coord,w.greaterThan(0),tilePattern(coord,.91))
      const textureColour=pair.diffuse.rgb.div(vec3(...mean)).clamp(.17,2.2)
      tint=tint.add(textureColour.sub(1).mul(w).mul(amount))
      bend=bend.add(projectedSlope(pair.normal,u,v).xyz.mul(w))
    }
    const floor=close.mul(exposed.oneMinus())
    scan('sandy_gravel',p,.64,[.423,.368,.306],X,Z,floor.mul(h.w.mul(.49).add(.44)),.87)
    scan('dry_river_pebbles',p,1.73,[.232,.164,.099],X,Z,floor.mul(h.w).mul(dunes.oneMinus()),.78)
    const a=n.abs().pow2().pow2(),weights=a.div(a.x.add(a.y).add(a.z))
    const wall=smoothstep(65,200,distance).oneMinus().mul(exposed)
    for(const [u,v,w] of [[Z,Y,weights.x],[X,Z,weights.y],[X,Y,weights.z]])
      scan('rock_face_03',vec2(positionWorld.dot(u),positionWorld.dot(v)),4.32,[.233,.146,.084],u,v,wall.mul(w),.79)
    colour=colour.mul(tint.max(.16))
    normal=normalize(normal.add(bend.sub(n.mul(bend.dot(n))).mul(.81)))
  }
  return {normal,displace,sand:loose,grain:map,colour:colour.mul(wet.mul(.44).oneMinus()),roughness:float(.89).sub(wet.mul(.24)),
    dispose(){map.dispose();stone.strip.dispose()}}
}
