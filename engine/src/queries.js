import {movingObject} from './scene/motion.js'
import {levels} from './roads.js'
import {readerOf} from './mesh-numbers.js'
import {Box3,Vector3,Triangle,MathUtils} from "../node_modules/three/build/three.webgpu.js"

// Archive codes share the category and texture-layer packing used by the
// material graph. Explicit metadata takes precedence for imported assets.
const fuels=/\b(wood|timber|cloth|straw|hay|awnings?|flags?|banner|canvas|barrels?|crates?|cart|paper|haywain|weighcart)\b/i
export function fuel(placement,piece){
  for(const row of [placement,piece]){
    if(typeof row.flammable==='boolean')return row.flammable
    if(row.tags?.includes('flammable'))return true
    if(fuels.test(row.surface??'')||row.surface==='fabric')return true
  }
  return fuels.test(String(placement.piece).replaceAll('_',' '))
}
function material(code){
  if(code===undefined)return 'unknown'
  switch(Math.floor(code/10)){
    case 2:return 'metal'
    case 3:case 5:case 7:return 'glass'
    case 6:return 'paving'
    case 8:return 'cloth'
    case 12:return 'wood'
  }
  return ({2:'plaster',3:'plaster',4:'wood',7:'roof'})[code]??'stone'
}
const smooth=(a,b,x)=>MathUtils.smoothstep(x,a,b)

// Repeat and bilinear filtering at mip zero in the same texel convention
// as the GPU. Excludes camera-dependent parallax and minification.
export function texel(t,u,v,c,layer=0,stride=4){
  const {width,height,data}=t.image
  const x=(u-Math.floor(u))*width-.5,y=(v-Math.floor(v))*height-.5
  const l=Math.floor(x),b=Math.floor(y),fx=x-l,fy=y-b
  function row(j){
    const offset=stride*width*(layer*height+(j+height)%height)+c
    const a=data[offset+stride*((l+width)%width)],d=data[offset+stride*((l+1)%width)]
    return a+(d-a)*fx
  }
  return (row(b)*(1-fy)+row(b+1)*fy)/255
}

function roadCoords(x,z,roads,noise){
  const {mask,origin,extent}=roads
  const u=(x+(texel(noise,x*.236,z*.236,0)-.5)*.24-origin[0])/extent[0]
  const v=(z+(texel(noise,x*.236,z*.236,1)-.5)*.24-origin[1])/extent[1]
  if(u<=0||v<=0||u>=1||v>=1)return null
  const l=.5/mask.image.width,t=.5/mask.image.height
  return [MathUtils.clamp(u,l,1-l),MathUtils.clamp(v,t,1-t)]
}
function bedCoverage([x,,z],{roads,noise}){
  const st=roadCoords(x,z,roads,noise)
  return st?texel(roads.mask,...st,0):0
}

export function wetSurface({point,normal,uv,code,material},s,{noise,maps,roads,silt},bed=false,kit){
  if(material==='water')return {wetness:1,puddle:1}
  if(!s.wetness||!noise)return {wetness:0,puddle:0}
  const [x,y,z]=point
  const u=x+.61*y,v=z+.83*y
  const macro=c=>texel(noise,u*.081,v*.081,c)
  const small=c=>texel(noise,u*.267+.246,v*.267+.246,c)
  const up=smooth(.64,.98,normal[1])
  const m=macro(1)
  let pocket=macro(0)*.72+small(0)*.22+m*.18
  let absorption=bed ? .21 : 1
  const layout=kit?.surface??material
  const soft=s.soilFinish&&(layout==='soil'||layout==='grass')
  const ground=layout==='paving'||soft
  if((ground||bed)&&roads&&s.roadWear){
    const st=roadCoords(x,z,roads,noise)
    if(st){
      for(let i=0;i<4;i++){
        const value=texel(roads.mask,st[0],st[1],i)
        pocket+=value*levels[i]*up
        if(!i&&bed)absorption+=.79*value
      }
    }
  }
  if(maps&&uv&&code!==undefined){
    const layer=({124:10,83:11,22:12,106:13})[code]??code%10
    const stone=[0,1,5,8,9].includes(layer)
    const shift=c=>stone&&s.parallax&&s.surfaceMaps?
      (texel(noise,(x+y*.72)*.132,(z+y*.43)*.132,c)-.5)*.013:0
    const a=uv[0]+shift(0),b=uv[1]+shift(1)
    pocket+=(1-texel(maps[0],a,b,3,layer))*.18
    if(s.wetCoat)pocket+=(stone?(texel(maps[1],a,b,2,layer)-.54)*-.235:0)+(small(1)-.5)*.12
  }
  let pool=(s.puddles===false||kit?.puddles===false?0:1)*smooth(.48,.64,pocket)*up*(ground?1:1-smooth(.5,2.1,y))
  let wetness=absorption*Math.max(up*.54+m*.21+.19,pool)
  if(silt&&kit?.surface){
    const [w,h]=silt.extent,a=x-silt.origin[0],b=z-silt.origin[1]
    const edge=smooth(0,.14,Math.min(a,w-a,b,h-b))*(silt.fade?1-smooth(...silt.fade,y):1)
    const du=.5/silt.mask.image.width,dv=.5/silt.mask.image.height
    const u=MathUtils.clamp(a/w,du,1-du),v=MathUtils.clamp(b/h,dv,1-dv)
    let cap=1
    if(edge&&silt.wet&&s.wetMask){
      const value=c=>edge*texel(silt.wet,u,v,c,0,2)
      const target=value(0),remain=1-value(1)
      wetness=wetness*remain+target
      cap=remain+target
      pool=Math.min(pool,wetness)
    }
    const enabled=(kit.deposits??ground)&&(layout==='paving'||s.soilFinish)
    if(edge&&enabled&&s.streetMud&&s.weathering&&s.puddles&&kit.puddles!==false){
      const sample=c=>texel(silt.mask,u,v,c)
      const stamp=(sample(3)*255-128)/126
      pool=Math.max(pool,Math.min(cap,edge*smooth(.61,.96,normal[1])*smooth(.31,.91,sample(2)+stamp*.31)))
      wetness=Math.max(wetness,pool)
    }
  }
  return {wetness,puddle:absorption*pool}
}

function position(v){
  const p=v?.isVector3?v:new Vector3().fromArray(v??[])
  if(![p.x,p.y,p.z].every(v=>Number.isFinite(v)&&Math.abs(v)<Number.MAX_SAFE_INTEGER-8))
    throw TypeError('Expected a finite world point')
  return p
}

// Index on first use, independent of the camera and later LOD selections.
// One-metre columns hold triangle offsets instead of duplicate vertices.
// Broad triangles use eight-metre bins. Huge ground planes stay separate.
export function surfaceIndex(sources,s,textures,distant=new Set()){
  const meshes=[],flammables=[]
  for(const {root,placement,piece,water} of sources){
    if(movingObject(root))continue
    const combustible=placement?fuel(placement,piece):false
    const extent=new Box3()
    root.traverse(o=>{
      if(!o.isMesh||movingObject(o)||o.isInstancedMesh||!o.geometry.attributes.position)return
      for(let node=o;node&&node!==root;node=node.parent)if(distant.has(node))return
      const g=o.geometry
      if(!g.boundingBox)g.computeBoundingBox()
      const box=g.boundingBox.clone().applyMatrix4(o.matrixWorld)
      if(o.userData.riverSurface){box.min.y-=2;box.max.y+=.1}
      extent.union(box)
      const kit=o.material?.userData?.engine
      const name=kit?.surface==='relief'?undefined:kit?.surface??(kit?.glass||kit?.room?'glass':kit?.scatter?.profile)
      meshes.push({g,box,transform:o.matrixWorld.clone(),placement,combustible,kit,bed:o.userData.roadBed,
        surface:o===water||o.userData.riverSurface?'water':placement?.surface??piece?.surface??o.userData.surface??name??(o.material?.name||undefined)})
    })
    if(combustible){
      const center=extent.isEmpty()?position(placement.pos):extent.getCenter(new Vector3())
      flammables.push({id:placement.id,piece:placement.piece,point:center.toArray(),size:extent.getSize(new Vector3()).toArray()})
    }
  }
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),closest=new Vector3(),weights=new Vector3()
  const tri=new Triangle(a,b,c)
  const globalFine=new Map(),coarse=new Map(),oversize=[]
  const key=(x,z)=>x+','+z
  const join=new Vector3()
  function read(entry,offset){
    const {g,transform}=entry
    const {position,riverJoin}=g.attributes
    const i=g.index
    if(riverJoin&&s.slopeWater){
      for(let j=0;j<3;j++){
        const k=i?i.getX(offset+j):offset+j
        const point=j===0?a:j===1?b:c
        point.fromBufferAttribute(position,k).add(join.fromBufferAttribute(riverJoin,k)).applyMatrix4(transform)
      }
      return
    }
    a.fromBufferAttribute(position,i?i.getX(offset):offset).applyMatrix4(transform)
    b.fromBufferAttribute(position,i?i.getX(offset+1):offset+1).applyMatrix4(transform)
    c.fromBufferAttribute(position,i?i.getX(offset+2):offset+2).applyMatrix4(transform)
  }
  let prepared=false
  function prepare(){
    if(prepared)return
    for(const entry of meshes){
      const {g}=entry
      const fineBins=new Map(),largeBins=new Map()
      const n=g.index?.count??g.attributes.position.count
      const big=[]
      for(let i=0;i+2<n;i+=3){
        read(entry,i)
        const l=Math.floor(Math.min(a.x,b.x,c.x)),r=Math.floor(Math.max(a.x,b.x,c.x))
        const t=Math.floor(Math.min(a.z,b.z,c.z)),d=Math.floor(Math.max(a.z,b.z,c.z))
        if(!Number.isSafeInteger(l)||!Number.isSafeInteger(r)||!Number.isSafeInteger(t)||!Number.isSafeInteger(d))continue
        const large=(r-l+1)*(d-t+1)>128
        const scale=large?8:1
        const local=large?largeBins:fineBins
        if((r-l+1)*(d-t+1)>8192){big.push(i);continue}
        for(let z=Math.floor(t/scale);z<=Math.floor(d/scale);z++)for(let x=Math.floor(l/scale);x<=Math.floor(r/scale);x++){
          const k=key(x,z)
          let bin=local.get(k)
          if(!bin){bin=[];local.set(k,bin)}
          bin.push(i)
        }
      }
      for(const [local,grid] of [[fineBins,globalFine],[largeBins,coarse]])for(const [k,bin] of local){
        if(!grid.has(k))grid.set(k,[])
        grid.get(k).push([entry,Uint32Array.from(bin)])
      }
      if(big.length)oversize.push([entry,Uint32Array.from(big)])
    }
    prepared=true
  }
  function query(point,{above=.22,below=3,radius=null,heightOnly=false}={}){
    const p=position(point)
    if(![above,below,radius??0].every(n=>Number.isFinite(n)&&n>=0)||radius>4)
      throw RangeError('Expected non-negative ranges and at most 4 m contact radius')
    prepare()
    const contact=radius!==null
    const lo=p.y-(radius??below),hi=p.y+(radius??above)
    const span=radius??0
    let best=Infinity,found=null,offset
    const hit=new Vector3()
    function scan(groups){
      if(!groups)return
      for(const [entry,bin] of groups){
        const {min,max}=entry.box
        if(max.y<lo||min.y>hi||min.x>p.x+span||max.x<p.x-span||min.z>p.z+span||max.z<p.z-span)continue
        if(entry.surface==='water'&&!s.water)continue
        for(const i of bin){
          read(entry,i)
          if(Math.max(a.y,b.y,c.y)<lo||Math.min(a.y,b.y,c.y)>hi)continue
          let distance
          if(contact){
            tri.closestPointToPoint(p,closest)
            distance=closest.distanceToSquared(p)
            if(distance>span*span)continue
          }else{
            const dx=b.x-a.x,dz=b.z-a.z,ex=c.x-a.x,ez=c.z-a.z
            const det=dx*ez-dz*ex
            if(Math.abs(det)<1e-12)continue
            const u=((p.x-a.x)*ez-(p.z-a.z)*ex)/det,v=((p.z-a.z)*dx-(p.x-a.x)*dz)/det
            if(u<0||v<0||u+v>1)continue
            const y=a.y+(b.y-a.y)*u+(c.y-a.y)*v
            if(y<lo||y>hi)continue
            distance=hi-y
            closest.set(p.x,y,p.z)
          }
          if(distance>=best)continue
          best=distance
          found=entry
          offset=i
          hit.copy(closest)
        }
      }
    }
    for(let z=Math.floor(p.z-span);z<=Math.floor(p.z+span);z++)for(let x=Math.floor(p.x-span);x<=Math.floor(p.x+span);x++)
      scan(globalFine.get(key(x,z)))
    for(let z=Math.floor((p.z-span)/8);z<=Math.floor((p.z+span)/8);z++)
      for(let x=Math.floor((p.x-span)/8);x<=Math.floor((p.x+span)/8);x++)scan(coarse.get(key(x,z)))
    scan(oversize)
    if(!found)return null
    // Sampling a ground profile needs no material or UV evaluation.
    if(heightOnly)return hit.y
    read(found,offset)
    const normal=tri.getNormal(new Vector3())
    if(contact?normal.dot(closest.subVectors(p,hit))<0:normal.y<0)normal.negate()
    const {g,placement}=found
    const {tone,uv}=g.attributes
    const index=k=>g.index?g.index.getX(offset+k):offset+k
    const code=tone?Math.round(tone.getW(index(0))*255):undefined
    tri.getBarycoord(hit,weights)
    const of=uv&&readerOf(uv),interpolate=channel=>weights.x*of(index(0),channel)+
      weights.y*of(index(1),channel)+weights.z*of(index(2),channel)
    const result={point:hit.toArray(),normal:normal.toArray(),uv:uv?[interpolate(0),interpolate(1)]:null,
      material:found.surface??material(code),code,id:placement?.id??null,piece:placement?.piece??null,flammable:found.combustible}
    if(found.bed){
      result.material='paving'
      const rain=s.roadWear?wetSurface(result,s,textures,true):{wetness:0,puddle:0}
      if(!s.roadWear||bedCoverage(result.point,textures)<.5)result.material='soil'
      return Object.assign(result,rain)
    }
    const dry=found.kit&&(!s.kitSurfaces||!found.kit.surface||found.kit.wet===false)
    return Object.assign(result,dry?{wetness:0,puddle:0}:wetSurface(result,s,textures,false,found.kit))
  }
  return {prepare,at:query,flammables:()=>flammables.map(o=>({...o,point:o.point.slice(),size:o.size.slice()}))}
}

export function sceneQueries(current){
  const at=(point,options)=>current()?.at(point,options)??null
  const batch=(points,options)=>Array.from(points,p=>at(p,options))
  return {
    prepare(){current()?.prepare()},at,batch,
    wetness(point,options){
      const wet=p=>at(p,options)?.wetness??0
      return Array.isArray(point)&&typeof point[0]!=='number'?point.map(wet):wet(point)
    },
    flammables:()=>current()?.flammables()??[]
  }
}
