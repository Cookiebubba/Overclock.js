import {texture,positionWorld,normalWorldGeometry,faceDirection,vec2,vec3,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"
import * as T from "../node_modules/three/build/three.webgpu.js"
import {centreLine} from './roads.js'

// XZ in metres, laid out once per map. An opaque mesh on either side of
// a junction sees the same load of silt, rut, standing water and print.
// Store signed compression around 128 to leave a displaced rim at each step.
const sat=x=>Math.max(0,Math.min(1,x))
const smooth=(a,b,t)=>T.MathUtils.smoothstep(t,a,b)
const byte=x=>Math.round(255*sat(x))
const density={low:[512,16],medium:[1024,32],high:[3072,96],ultra:[4096,144]}

function valid(x,n,min,max){
  if(!Number.isFinite(x)||x<min||x>max)throw RangeError('Invalid ground.mud '+n)
  return x
}
function pair(v){
  if(!Array.isArray(v)||v.length!==2)throw TypeError('Expected XZ pair for ground.mud')
  return v.map(n=>valid(n,'coordinate',-1e5,1e5))
}

export function siltField(map,preset='high'){
  const input=map.ground?.mud
  if(input==null)return
  if(Array.isArray(input)||typeof input!=='object')throw TypeError('Expected ground.mud object')
  const bounds=input.bounds??map.bounds
  if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite))throw TypeError('Missing ground.mud bounds')
  const [x0,x1,z0,z1]=bounds,w=valid(x1-x0,'width',.01,2e5),h=valid(z1-z0,'height',.01,2e5)
  const [limit,rate]=density[preset]
  const ppm=Math.min(rate,limit/Math.max(w,h))
  const nx=Math.ceil(w*ppm),nz=Math.ceil(h*ppm)
  const dx=w/nx,dz=h/nz
  const data=new Uint8Array(nx*nz*4)
  const base=byte(valid(input.base??0,'base',0,1))
  for(let k=0;k<data.length;k+=4){data[k]=base;data[k+3]=128}
  const visit=(l,r,b,t,fn)=>{
    const a=Math.max(0,Math.floor((l-x0)/dx)),c=Math.min(nx,Math.ceil((r-x0)/dx))
    const j0=Math.max(0,Math.floor((b-z0)/dz)),j1=Math.min(nz,Math.ceil((t-z0)/dz))
    for(let j=j0;j<j1;j++)for(let i=a;i<c;i++)fn((j*nx+i)*4,x0+(i+.5)*dx,z0+(j+.5)*dz)
  }
  // R = target wetness times coverage, G = coverage. Filtering therefore
  // never creates dry halos. Use the strongest stroke at a joint, even
  // where several adjacent spline segments paint the same texel.
  let paint
  const stroke=value=>{
    if(value===undefined)return
    valid(value,'wetness',0,1)
    paint??=new Uint8Array(nx*nz*2)
    return (k,weight)=>{
      const i=k/2,w=byte(weight)
      if(w>=paint[i+1]){
        paint[i]=Math.round(value*w)
        paint[i+1]=w
      }
    }
  }
  const fade=input.heightFade
  if(fade!==undefined){
    pair(fade)
    if(fade[0]>=fade[1])throw RangeError('Invalid ground.mud heightFade')
  }
  for(const p of input.patches??[]){
    const [x,z]=pair(p.pos)
    const [a,b]=pair(Array.isArray(p.radius)?p.radius:[p.radius,p.radius])
    valid(a,'radius',.01,1e5);valid(b,'radius',.01,1e5)
    const rad=Math.max(a,b)
    const t=valid(p.angle??0,'angle',-1e5,1e5),co=Math.cos(t),sn=Math.sin(t)
    const cover=stroke(p.wetness)
    const mud=valid(p.amount??(cover?0:.7),'amount',-1,1),water=valid(p.water??0,'water',-1,1)
    visit(x-rad,x+rad,z-rad,z+rad,(i,u,v)=>{
      const r=((co*(u-x)+sn*(v-z))/a)**2+((co*(v-z)-sn*(u-x))/b)**2
      const m=1-smooth(.08,1,r)
      cover?.(i,m)
      data[i]=byte(data[i]/255+mud*m)
      data[i+2]=byte(data[i+2]/255+water*m)
    })
  }
  let seed=valid(input.seed??9751,'seed',0,4294967295)>>>0
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  function print(x,z,t,hoof,gain){
    const co=Math.cos(t),sn=Math.sin(t)
    // Vary pressure and drag independently from the path RNG. Changing
    // contact shape must never move the next footprint along the route.
    const roll=Math.sin(59*x+37*z),toeBias=.77+.18*Math.cos(17*x-23*z)
    visit(x-.23,x+.23,z-.23,z+.23,(i,a,b)=>{
      const side=co*(b-z)-sn*(a-x),along=co*(a-x)+sn*(b-z)
      const heel=(side/.047)**2+((along+.095)/.047)**4
      const toe=(side/.06)**2+((along-.059)/.088)**2
      const tear=Math.sin(81*a-106*b)*.05+Math.sin(213*a+87*b)*.07
      const shoe=(side/(.074+.005*roll))**2+((along-.004)/.091)**2
      // The two heels bite independently and the central pad barely
      // compresses the clay. Break the rim where the foot dragged out.
      const gap=(.051-Math.abs(side))/.017*smooth(.006,.047,-along)
      const hoofShape=Math.max(shoe,(.55-shoe)*3.37,gap)
      const d=(hoof?hoofShape:Math.min(heel,toe))+tear
      if(d>1.92)return
      const pad=hoof?.28*(1-smooth(.02,.58,shoe)):0
      const depth=Math.max(pad,1-smooth(.48,1.23,d))
      const rim=smooth(.91,1.24,d)*(1-smooth(1.24,1.92,d))
      const pressure=sat(toeBias+roll*side*4+along*.95+tear*1.61)
      const tread=hoof?1:1-.41*smooth(.13,.88,Math.sin(164*along+Math.abs(side)*78))
      const v=Math.round(126*(depth*tread-.41*rim)*gain*pressure)
      if(Math.abs(v)>Math.abs(data[i+3]-128))data[i+3]=128+v
    })
  }
  for(const path of input.tracks??[]){
    const kind=path.type??'cart'
    if(!['cart','hoof','foot','channel','drip'].includes(kind))throw TypeError('Invalid ground.mud track')
    const cover=stroke(path.wetness)
    if(cover&&kind!=='channel'&&kind!=='drip')throw TypeError('Wetness override requires a channel or drip')
    const width=valid(path.width??({cart:1.36,hoof:.37,foot:.19,channel:.58,drip:.36})[kind],'track width',.04,10)
    const strength=valid(path.strength??1,'strength',0,1),fade=valid(path.fade??.9,'fade',.01,40)
    if(!Array.isArray(path.points))throw TypeError('Expected ground.mud track points')
    const knots=centreLine(path.points.map(pair),Math.max(width,1))
    if(!knots.length)throw RangeError('Short ground.mud track')
    const length=knots.slice(1).reduce((n,b,i)=>n+b.distanceTo(knots[i]),0)
    const intensity=s=>strength*smooth(0,fade,Math.min(s,length-s))
    let distance=0,next=.14,side=1
    const sway=s=>Math.sin(s*1.6)*.042+Math.sin(s*3.26)*.019+Math.sin(s*8.28)*.007
    for(let j=1;j<knots.length;j++){
      const a=knots[j-1],b=knots[j],len=b.distanceTo(a)
      if(len<1e-6)continue
      const u=(b.x-a.x)/len,v=(b.y-a.y)/len
      if(kind==='foot'||kind==='hoof'){
        while(next<=distance+len){
          const step=next-distance,offset=side*(width*.5+(rand()-.5)*.08)+sway(next)
          print(a.x+u*step-v*offset,a.y+v*step+u*offset,Math.atan2(v,u)+side*(.06+.19*rand()),kind==='hoof',intensity(next))
          side=-side
          next+=(kind==='hoof'?.42:.63)*(.84+.32*rand())
        }
      }else{
        const pad=width*.5+.4
        visit(Math.min(a.x,b.x)-pad,Math.max(a.x,b.x)+pad,Math.min(a.y,b.y)-pad,Math.max(a.y,b.y)+pad,(k,x,z)=>{
          const ax=x-a.x,az=z-a.y,s=ax*u+az*v
          const end=Math.max(-s,s-len,0)
          if(end>.32)return
          const at=distance+Math.max(0,Math.min(len,s))
          const d=Math.abs(az*u-ax*v-sway(at))
          const radius=Math.hypot(d,end)
          const gain=intensity(at)
          if(kind==='cart'){
            const delta=Math.hypot(d-width*.5,end)
            const depth=1-smooth(.023,.137+Math.sin(at*9.7)*.014,delta)
            const ridge=1-smooth(.124,.315,delta)
            data[k+1]=Math.max(data[k+1],byte(depth*gain))
            data[k]=Math.max(data[k],byte((ridge*.49+depth*.16)*gain))
            data[k+2]=Math.max(data[k+2],byte(depth*.79*gain))
          }else{
            const runoff=kind==='drip'?.87+.24*Math.sin(at*15.6)+.13*Math.sin(at*47.74):1
            const m=(1-smooth(.04,.51,radius/(width*runoff)))*gain
            data[k+2]=Math.max(data[k+2],byte(m))
            cover?.(k,m)
            if(kind==='drip')data[k]=Math.max(data[k],byte(m*.84))
          }
        })
      }
      distance+=len
    }
  }
  const mask=new T.DataTexture(data,nx,nz)
  mask.name='Street deposits and pressure'
  mask.magFilter=T.LinearFilter
  mask.minFilter=T.LinearMipmapLinearFilter
  mask.generateMipmaps=true
  mask.needsUpdate=true
  let wet
  if(paint){
    wet=new T.DataTexture(paint,nx,nz,T.RGFormat)
    wet.name='Rain exposure'
    wet.magFilter=mask.magFilter
    wet.minFilter=mask.minFilter
    wet.generateMipmaps=true
    wet.needsUpdate=true
  }
  return {mask,wet,fade,origin:[x0,z0],extent:[w,h]}
}

function fieldCoords(field){
  const st=positionWorld.xz.sub(vec2(...field.origin)).div(vec2(...field.extent))
  const delta=st.min(st.oneMinus()).mul(vec2(...field.extent))
  const fade=field.fade?smoothstep(...field.fade,positionWorld.y).oneMinus():1
  return {st,edge:smoothstep(0,.14,delta.x.min(delta.y)).mul(fade)}
}

export function wetOverride(field,state){
  if(!field?.wet)return
  const {st,edge}=fieldCoords(field)
  return (field.read?field.read(st,1):texture(field.wet,st)).rg.mul(edge).mul(state.wetMask)
}

// Work in world metres. The contact edge between soil and stone follows the
// authored relief value, regardless of the source UV chart or its rotation.
export function deposits(field,state,noise,level,joint,material,finish){
  const p=positionWorld.xz
  const {st,edge}=fieldCoords(field)
  const up=smoothstep(.61,.96,normalWorldGeometry.y.mul(faceDirection))
  const active=edge.mul(state.streetMud).mul(state.weathering).mul(up)
  const map=field.read?field.read(st,0):texture(field.mask,st)
  const grain=texture(noise,p.mul(1.851))
  const grit=texture(noise,p.mul(.713).add(.17))
  const puddle=map.b
  const rut=map.g
  const stamp=map.a.mul(255).sub(128).div(126)
  const pit=stamp.max(0),rim=stamp.negate().max(0)
  const broken=grit.r.sub(.5).mul(.31).add(grit.g.sub(.5).mul(.28))
    .add(grain.g.sub(.5).mul(.18)).add(grain.b.sub(.5).mul(.14))
  // The floor of each joint fills first. On a busy route a proud stone
  // loses its film of mud before the surrounding soil dries.
  const soft=map.r.mul(.864).add(broken.mul(1.24))
  const load=soft.add(rut.mul(.082)).add(rim.mul(.291)).add(pit.mul(.28))
  const elevation=level.mul(.81).add(.12).sub(joint.mul(.147))
  const coverage=smoothstep(-.13,.095,load.sub(elevation)).mul(smoothstep(0,.094,map.r)).mul(active)
  const polish=smoothstep(.53,.88,level).mul(coverage.oneMinus()).mul(rut).mul(active)
  const pressure=pit.mul(.83).add(rut.mul(.61)).clamp()
  const cap=state.exposureMask?state.exposureMask.y.oneMinus().add(state.exposureMask.x):1
  const moisture=state.wetness.mul(cap)
  const fleck=smoothstep(.61,.87,grain.b.add(grit.b.mul(.29)).sub(.14)).mul(pressure.mul(.72).oneMinus())
  const clay=mix(vec3(.051,.022,.008),vec3(.28,.15,.064),grit.r.mul(.61).add(grain.g.mul(.39)))
    .mul(grain.b.mul(.74).add(.62)).mul(moisture.mul(.38).oneMinus())
    .mul(fleck.mul(1.48).add(.92))
    .mul(pit.mul(.65).oneMinus()).mul(rim.mul(1.69).add(1)).mul(rut.mul(.42).oneMinus())
  const color=mix(material.mul(polish.mul(.4).add(1)),clay,coverage)
  const pond=standingWater(puddle,stamp,active,state).mul(mix(1,.28,polish)).min(cap)
  const smoothMud=pressure.mul(.28).add(grit.g.mul(.08))
  const dry=coverage.mul(pond.oneMinus())
  const rough=mix(mix(finish.rough,polish.mul(-.18).add(.34),polish),
    smoothMud.negate().add(.62),dry)
  const pool=mix(finish.pool,finish.pool.mul(.19),coverage).max(pond)
  const spec=mix(finish.spec,pressure.mul(.48).add(.18).mul(moisture),coverage).max(pool)
  const wet=finish.wet.max(pool)
  const roughness=mix(rough,.095,pool.mul(active))
  const ridges=smoothstep(.03,.37,rut).mul(smoothstep(.37,.74,rut).oneMinus())
  const height=grit.g.mul(.014).add(grain.b.mul(.004)).add(ridges.mul(.009)).sub(rut.mul(.023))
    .add(fleck.mul(.006)).sub(pit.mul(.026)).add(rim.mul(.027)).add(map.r.mul(.018))
  return {color,coverage,height,finish:{...finish,rough:roughness,pool,spec,wet}}
}

function standingWater(puddle,stamp,active,state){
  return smoothstep(.31,.91,puddle.add(stamp.mul(.31))).mul(active).mul(state.wetness).mul(state.puddles)
}
