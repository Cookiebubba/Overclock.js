// Take a slice through the same grains, pits and slopes the layered
// materials use. This fallback only needs a pair of ordinary 2D maps.
// Games can supply their own full materials for both sides of a cut.
import {DataTexture,LinearMipmapLinearFilter,MeshStandardMaterial,RepeatWrapping,Vector2} from "../../node_modules/three/build/three.webgpu.js"
import {blockReader} from '../layered/ask.js'
import {noiseVolume,stampVolume} from '../layered/volumes.js'

function maps(wood){
  const n=256,cloud=blockReader(noiseVolume())
  const grain=wood?cloud:blockReader(stampVolume('grains'))
  const pit=wood?null:blockReader(stampVolume('pits'))
  const colour=new Uint8Array(n*n*4),normal=new Uint8Array(n*n*4)
  for(let y=0,i=0;y<n;y++)for(let x=0;x<n;x++,i+=4){
    const u=(x+.5)/n,v=(y+.5)/n
    const broad=cloud([u,v,.43]),row=v+(wood?.027*broad:0)
    // Along a split, the long grain and the finer fibres bend together.
    const [a,ax,ay]=grain(wood?[u,7*row,.12]:[u*5,v*5,u+v],0,3)
    const [b,bx,by]=wood?cloud([u*2,row*19,.81],0,3):pit([u*13,v*13,v-u],0,3)
    const shade=wood?.42+.19*broad+.29*a+.19*b:.36+.24*broad+.23*a+.37*b
    colour[i]=colour[i+1]=colour[i+2]=255*Math.min(1,shade)
    colour[i+3]=255
    const dx=wood?.0017*ax+.0012*bx:.009*ax+.006*bx
    const dy=wood?.012*ay+.011*by:.009*ay+.006*by
    const s=127/Math.sqrt(1+dx*dx+dy*dy)
    normal[i]=128-dx*s;normal[i+1]=128-dy*s;normal[i+2]=128+s;normal[i+3]=255
  }
  function texture(data){
    const t=new DataTexture(data,n,n)
    t.wrapS=t.wrapT=RepeatWrapping;t.generateMipmaps=true;t.minFilter=LinearMipmapLinearFilter
    t.anisotropy=4;t.needsUpdate=true
    return t
  }
  return {map:texture(colour),normalMap:texture(normal)}
}

export function surfaces(){
  const cache=new Map(),tiles=new Map()
  function get(m,inside){
    const glass=m.kind==='glass',wood=m.kind==='wood',key=[glass,wood,inside].join()
    if(!cache.has(key)){
      if(!glass&&!tiles.has(wood))tiles.set(wood,maps(wood))
      const options=glass?{transparent:!inside,depthWrite:inside,opacity:inside?1:.24,
        roughness:inside?.24:.08,metalness:.12}:{roughness:inside?.96:.8,...tiles.get(wood),
        normalScale:new Vector2().setScalar(inside?1.65:.85)}
      cache.set(key,new MeshStandardMaterial({name:inside?'Broken face':'Outer skin',vertexColors:true,...options}))
    }
    return cache.get(key)
  }
  return {get,dispose(){
    for(const m of cache.values())m.dispose()
    for(const {map,normalMap} of tiles.values()){map.dispose();normalMap.dispose()}
    cache.clear();tiles.clear()
  }}
}
