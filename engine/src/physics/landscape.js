// The landscapes of src/landscape as ground for physics. Everything is worked
// out from the recipe alone, by the same functions that say where it is drawn:
// the ground, the stones on it, trunks and fallen wood. So nobody has to have
// seen a place for things to lie there, and a server has the same world.
//
//   physics.pages(landscapeGround(range,{trunks}))        a page
//   sim.pages(landscapeSquares(range,{trunks}))           a server
//
//   range    landscape recipe with seed, terrain, deposits, forest, deadwood
//   trunks   tree stems by model, {fir:[[[x,y,z,radius],..],..]} in parts of its height.
//            What is not in it gets one straight stem
//   size     m, how long a square is
//   least    m: what sticks out of the ground less than that is not felt
//   helpers  for a page: how many threads work it out
//
// Hits, rays and people say `page: [i, j, k]` of what stands in a square: k is
// the place in STANDS, and `item` which stone or which tree of it.
import {worldGround} from '../landscape/world-ground.js'
import {forest,treeStride} from '../landscape/forest.js'
import {depositLayer,stoneStride} from '../landscape/deposits.js'
import {woodSource,woodStride} from '../landscape/deadwood.js'
import {stoneSeed,stoneJoints} from '../landscape/stone-joints.js'
import {fractureMesh} from '../landscape/fractured-stone.js'
import {stoneForm} from '../landscape/stone-form.js'
import {woodForm} from '../landscape/wood-form.js'
import {groundSquares,squaresFrom} from './squares.js'
import {trunk} from './trunks.js'
import {sin,cos} from './turns.js'

export const STANDS=['ground','boulders','cobbles','trees','wood']
export const LANDSCAPE={trunks:{},size:32,least:.06,maker:null}
// What is felt may be off what is drawn by so many metres at most, and by such a
// part of the size of a stone or of the thickness of a log. Nearly everywhere it
// is less than a tenth of that.
const OFF=.03,STONE=.03,LOG=.06
// One form does for sizes from its own down to such a part of it.
const LESS=.25
// A stem that is thinner than that at a height of one metre, fallen wood, and the
// twigs on it give way: m.
const THIN=.05,BRANCH=.06,TWIG=.03
// So many thicknesses long is a log at its natural proportions.
const LONG=20
const FULL=Math.PI*2

const settingsOf=given=>{
  for(const key in given)if(!(key in LANDSCAPE))throw RangeError(`The ground of a landscape has no setting "${key}". Known: ${Object.keys(LANDSCAPE).join(', ')}`)
  return {...LANDSCAPE,...given}
}
// How far something may lie over the border of its square: half of the longest
// log with what sticks out of it, or a boulder.
function reachOf({deadwood:{woods,shore}={}}){
  const long=Math.max(...[woods,shore,shore?.stranding?.wrack].map(w=>w?.density?w.length?.[1]??0:0))
  return Math.max(2,Math.ceil(long/2+.6))
}

export function landscapeSquares(range,given={}){
  const {trunks,size,least,maker}=settingsOf(given)
  const ground=worldGround({...range.terrain,version:2},range.seed,{cacheNodes:true}),edge=-ground.manifest.origin[0]
  const layers={boulders:stones('boulders'),cobbles:stones('cobbles'),trees:trees(),wood:wood()}

  // Those rows of a layer whose middles lie in a square.
  function each(page,long,stride,i,j,use){
    const from=v=>Math.floor(v*size/long),to=v=>Math.ceil((v+1)*size/long)
    for(let q=from(j);q<to(j);q++)for(let p=from(i);p<to(i);p++){
      const d=page(p,q)
      for(let o=0;o<d.length;o+=stride)if(Math.floor(d[o]/size)===i&&Math.floor(d[o+2]/size)===j)use(d,o)
    }
  }
  function stones(kind){
    if(!range.deposits?.[kind])return null
    const layer=depositLayer(ground,range.deposits,kind),{recipe,maxWidth}=layer,{forms,crease,faceted}=recipe,page=remember(layer.page),templates=new Map()
    // As stone-material.js draws them from near by.
    const library=sizes(maxWidth,s=>({coarse:Math.min(OFF,STONE*s)}),i=>{
      const form=i>=forms?fractureMesh(stoneJoints(recipe,i-forms),crease,faceted):stoneForm(stoneSeed(kind)+i,forms===1?.53:.08+.86*i/(forms-1),templates)
      return form.shell(kind==='boulders'?24:15,false)
    })
    return (i,j,low,ready)=>{
      const all=library.some(ready)
      each(page,layer.size,stoneStride,i,j,(d,o)=>{
        const x=d[o],y=d[o+1],z=d[o+2],wide=d[o+3],high=d[o+4],long=d[o+5],up=[d[o+7],d[o+8],d[o+9]]
        if((y-ground.heightAt(x,z))*up[1]+high/2<least)return
        all.add(d[o+13],[x-i*size,y-low,z-j*size],standing(d[o+6]*FULL,up),[wide,high,long])
      })
      return all.thing('stone')
    }
  }
  function trees(){
    if(!range.forest)return null
    const wood=forest(ground,range.forest),page=remember(wood.page),stems=wood.models.map(stem),of=stems.map(s=>s.shape)
    return (i,j,low)=>{
      const rows=[]
      each(page,wood.size,treeStride,i,j,(d,o)=>{
        const high=d[o+3],wide=d[o+5]*high,model=d[o+6]
        if(stems[model].thick(1/high)*wide<THIN)return
        rows.push(model,d[o]-i*size,d[o+1]-low,d[o+2]-j*size,...standing(d[o+4]*FULL),wide,high,wide)
      })
      return rows.length?{shape:{type:'many',of,rows:Float32Array.from(rows)},matter:'wood'}:null
    }
  }
  // The trunk of one kind of tree, one metre high, and how thick that is where.
  function stem({asset,role,form}){
    const thin=range.floor?.[role]?.stem??.016
    const stems=(trunks[asset]??[[[0,-.02,0,thin*1.2],[0,.3,0,thin],[0,.7,0,thin*.6]]]).map(rings=>rings.map(([x,y,z,r])=>{
      const at={x,y,z,r},{sweep}=form??{}
      // Where the wind bent it: plant-crown.js bends the drawn one like this.
      if(sweep){const s=Math.max(0,Math.min(1,y)),bend=s*s*(3-2*s);at.x+=(sweep.curl??0)*bend*sin(2.5*Math.PI*s);at.z+=(sweep.lean??0)*bend}
      return at
    }))
    const thick=y=>2*Math.max(...stems.map(s=>{const k=s.findIndex(p=>p.y>y);if(k<1)return k?0:s[0].r;const [a,b]=[s[k-1],s[k]];return a.r+(b.r-a.r)*(y-a.y)/(b.y-a.y)}))
    return {shape:{type:'pieces',pieces:trunk(stems,[1,1,1]),matter:'wood'},thick}
  }
  function wood(){
    if(!range.deadwood)return null
    const source=woodSource(ground,{settings:range.deadwood,stand:range.forest,stones:range.deposits}),{models,recipe}=source,page=remember(source.page)
    const thick=Math.max(...[recipe.woods,recipe.shore,recipe.shore.stranding?.wrack].map(w=>w?.diameter?.[1]??0))
    const library=sizes(thick,s=>({coarse:Math.min(OFF,LOG*s),twigs:TWIG}),i=>{const {kind,asset,form}=models[i];return woodForm(asset,form,recipe[kind]?.wash).shell(kind==='wrack'?1:0).scale(1,LONG,1)})
    return (i,j,low,ready)=>{
      const all=library.some(ready)
      each(page,source.size,woodStride,i,j,(d,o)=>{
        const along=[d[o+3],d[o+4],d[o+5]],long=Math.sqrt(along[0]*along[0]+along[1]*along[1]+along[2]*along[2]),wide=d[o+6]
        if(wide<BRANCH)return
        // It is rolled first, then laid along its line (wood-region.js).
        all.add(d[o+8],[d[o]-i*size,d[o+1]-low,d[o+2]-j*size],standing(d[o+7]*FULL,along.map(v=>v/long)),[wide,long/LONG,wide])
      })
      return all.thing('wood')
    }
  }

  function matter(x,z){
    const {biome:b,depth,till=0,talus=0,iceDepth=0}=ground.groundAt(x,z)
    if(depth>0||b.shore>.5)return 'gravel'
    const most=Math.max(b.snow,b.rock,b.forest,b.meadow,b.high)
    if(b.snow===most)return iceDepth>.5?'ice':'snow'
    if(b.rock===most)return Math.max(till,talus)>.5?'gravel':'stone'
    return b.forest===most?'soil':'grass'
  }
  return groundSquares({size,over:Math.min(size,reachOf(range)),cell:ground.manifest.cell,window:(x,z,size)=>ground.heightWindow(x,z,size),matter,maker,
    within:[-edge,-edge,edge,edge],stands:(i,j,low,ready)=>STANDS.slice(1).map(name=>layers[name]?.(i,j,low,ready)??null)})
}

// The same for a page, worked out in threads of their own.
export function landscapeGround(range,{helpers=1,...given}={}){
  const {maker,...settings}=settingsOf(given)
  return squaresFrom(()=>new Worker(new URL('./landscape-worker.js',import.meta.url),{type:'module',name:'ground'}),{range,settings},{size:settings.size,over:Math.min(settings.size,reachOf(range)),helpers})
}

// Upright, turned by so many radians, then tipped so that its axis points along
// `up`: as plant-stand.js puts things.
function standing(yaw,[x,y,z]=[0,1,0]){
  const s=sin(yaw/2),c=cos(yaw/2),w=Math.sqrt(Math.max(0,(1+y)/2))
  if(w<1e-4)return [-s,0,c,0]
  const a=z/(2*w),b=-x/(2*w)
  return [a*c-b*s,w*s,b*c+a*s,w*c]
}
// The last few answers. A page of trees is asked for by every square in it.
function remember(page,most=128){
  const kept=new Map()
  return (i,j)=>{
    const key=i+' '+j
    let d=kept.get(key)
    if(!d){d=page(i,j);if(kept.size>=most)kept.delete(kept.keys().next().value);kept.set(key,d)}
    return d
  }
}
// Forms that come in all sizes up to `largest`: each is made once for every
// four times, with as few triangles as that size needs. how(size): how it is
// felt then. shape(i): the finest that is drawn, at size 1.
function sizes(largest,how,shape){
  const made=[]
  return {some(ready){
    const of=[],rows=[],places=new Map()
    return {
      add(form,at,turn,size){
        const most=Math.max(...size)
        let k=0,s=largest
        while(most<=s*LESS&&s>THIN){k++;s*=LESS}
        const which=form*16+k
        let place=places.get(which)
        if(place===undefined){
          if(!made[which]){
            const g=shape(form),{stretch,...one}=ready({type:'mesh',points:g.attributes.position.array,triangles:g.index?.array,stretch:s,...how(s)})
            made[which]=one;g.dispose?.()
          }
          places.set(which,place=of.push(made[which])-1)
        }
        rows.push(place,...at,...turn,...size)
      },
      thing:matter=>rows.length?{shape:{type:'many',of,rows:Float32Array.from(rows)},matter}:null
    }
  }}
}
