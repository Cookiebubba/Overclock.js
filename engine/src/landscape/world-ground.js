import {watershed,watershedRecipe} from './watershed.js'

// One recipe is used by CPU queries and the tile workers. The half-width
// outside each edge is visible and streamed like any other ground. The
// size of the cache does not determine the height a player stands on.
export function worldGround(settings,seed,{cacheNodes=false}={}){
  if(typeof cacheNodes!=='boolean')throw RangeError('Invalid terrain node cache')
  const recipe=watershedRecipe(settings,seed)
  const source=watershed(recipe)
  const {size,range}=recipe
  const tile=128,cell=.5
  const rootLevel=Math.ceil(Math.log2(2*size/(tile*cell)))
  const edge=tile*cell*2**(rootLevel-1)
  const levels={}
  // Quantize in powers of two so agreeing vertices decode exactly. Very
  // tall or compressed ridges need more headroom per page.
  // Closely spaced, deeply incised gullies can also put two slopes
  // of opposite sign inside one tile. Allow for that curvature even
  // after removing the mean slope. Use the same quantum at every seam.
  const {cuts,cirques}=range
  const steep=cuts?Math.max(1,cuts.scarp/.72,
    Math.min(2.4,cuts.depth/.315*Math.sqrt(1260/cuts.interval)*(.65+.72*cuts.branches))):1
  // Shorter cirques can put a pointed crest and its floor on one
  // page. Allow for that turn even with the valley cuts turned off.
  const span=cirques?1630/cirques.interval:0
  const curve=cirques?span*cirques.peaks*(.68+.425*cirques.depth):0
  const summit=curve>1?1+(curve-1)*cirques.strength:1
  const ratio=range.height/1690*5600/range.spacing*Math.max(steep,summit)
  let q=1/128
  while(q*128<ratio)q*=2
  for(let i=0;i<=rootLevel;i++)
    levels[i]={quantum:Math.min(.25,q*2**i),nx:0,nz:0,x0:0,z0:0,tiles:[]}
  const manifest={tile,cell,rootLevel,finest:cell,origin:[-edge,-edge],generate:recipe,levels,
    control:{format:'habitat',texels:tile,gutter:0}}
  const drift=!!recipe.climate.drifts,glacial=!!recipe.climate.glaciers
  // Capture the depth on the same three samples. The full node
  // lookup returns habitat information. Windows use height alone.
  const moraine=!!recipe.climate.glaciers?.moraine
  const fans=range.talus?.depth?{}:null
  let lastSnow=0,lastIce=0,lastTill=0,lastTalus=0
  const quantize=h=>Math.round(Math.fround(h)/q)*q
  // NaN for a node certainly higher than the ceiling, if there is one.
  const read=(x,z,ceiling)=>{
    const s=ceiling===undefined?source.sample(x,z,cell,fans):source.sampleBelow(x,z,cell,fans,ceiling)
    if(!s)return NaN
    if(drift)lastSnow=s[9]
    if(glacial)lastIce=s[10]
    if(moraine)lastTill=s[11]
    if(fans)lastTalus=fans.talus
    return quantize(s[0])
  }

  // Adjacent stones and shoots can land on triangles with the same
  // corners. Cache only exact grid nodes, including the snow, ice
  // and loose rock that the plane will interpolate from them.
  const cache=()=>new Float64Array(64*64*7).fill(NaN)
  let memo=cacheNodes?cache():null
  function node(x,z,ceiling){
    if(!memo)return read(x,z,ceiling)
    const i=x/cell,j=z/cell
    const row=((j&63)*64+(i&63))*7
    if(memo[row]!==i||memo[row+1]!==j){
      const h=read(x,z,ceiling)
      if(Number.isNaN(h))return h
      memo[row+2]=h
      memo[row]=i;memo[row+1]=j
      memo[row+3]=lastSnow;memo[row+4]=lastIce
      memo[row+5]=lastTill;memo[row+6]=lastTalus
    }else{
      lastSnow=memo[row+3];lastIce=memo[row+4]
      lastTill=memo[row+5];lastTalus=memo[row+6]
    }
    return memo[row+2]
  }

  // Match the actual diagonal of the terrain triangles, including at a
  // negative coordinate. The other corner of the quad has no influence.
  const face=new Float64Array(7)
  function triangle(x,z,get=node,limits=null){
    if(!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>edge||Math.abs(z)>edge)
      throw RangeError('Outside world terrain')
    const x0=Math.floor(x/cell)*cell,z0=Math.floor(z/cell)*cell
    const u=(x-x0)/cell,v=(z-z0)/cell
    // Most sites of a population limited by the climate are far too
    // high. The bare rock shows that. Leave a margin for the rounding
    // of the height, the exact comparison is below.
    const b=get(x0+cell,z0,limits?.maxClimate===undefined?undefined:
      source.heightAtClimate(x,z,limits.maxClimate,limits.aspect)+limits.drop+q+.001)
    if(Number.isNaN(b))return null
    const sb=lastSnow,ib=lastIce,tb=lastTill,fb=lastTalus
    // Both possible triangles include b and c. With a slope limit,
    // the site's height cannot fall more than one diagonal's drop
    // below b. The most favourable aspect then bounds climate height.
    // Reverse the bound for plants that grow only above the tree
    // line. Even on the coldest aspect the root cannot be above
    // b plus one diagonal's rise at the steepest allowed slope.
    if(limits){
      if(limits.highOnly&&!source.canBeHigh(x,z,b+limits.drop+1e-7))return null
      if(limits.maxClimate!==undefined&&source.climateHeight(x,z,b-limits.drop,limits.aspect)>limits.maxClimate+1e-7)return null
    }
    const c=get(x0,z0+cell),sc=lastSnow,ic=lastIce,tc=lastTill,fc=lastTalus
    if(limits&&Math.abs(b-c)>limits.drop+1e-7)return null
    if(u+v<=1){
      const a=get(x0,z0)
      face[0]=a+(b-a)*u+(c-a)*v
      face[1]=(b-a)/cell;face[2]=(c-a)/cell
      if(drift&&get===node)face[3]=lastSnow+(sb-lastSnow)*u+(sc-lastSnow)*v
      if(glacial&&get===node)face[4]=lastIce+(ib-lastIce)*u+(ic-lastIce)*v
      if(moraine&&get===node)face[5]=lastTill+(tb-lastTill)*u+(tc-lastTill)*v
      if(fans&&get===node)face[6]=lastTalus+(fb-lastTalus)*u+(fc-lastTalus)*v
    }else{
      const d=get(x0+cell,z0+cell)
      face[0]=d+(c-d)*(1-u)+(b-d)*(1-v)
      face[1]=(d-c)/cell;face[2]=(d-b)/cell
      if(drift&&get===node)face[3]=lastSnow+(sc-lastSnow)*(1-u)+(sb-lastSnow)*(1-v)
      if(glacial&&get===node)face[4]=lastIce+(ic-lastIce)*(1-u)+(ib-lastIce)*(1-v)
      if(moraine&&get===node)face[5]=lastTill+(tc-lastTill)*(1-u)+(tb-lastTill)*(1-v)
      if(fans&&get===node)face[6]=lastTalus+(fc-lastTalus)*(1-u)+(fb-lastTalus)*(1-v)
    }
    return face
  }
  // Dense ground detail can query the same four corners thousands of
  // times. Cache just one local window for the life of the worker page.
  // Preserve the ordinary query outside it (e.g. a twig over a seam).
  function heightWindow(x,z,width,depth=width,{cover=false}={}){
    if(typeof cover!=='boolean')throw RangeError('Invalid terrain cover request')
    if(![x,z,width,depth].every(Number.isFinite)||width<=0||depth<=0||
        width>256||depth>256)throw RangeError('Invalid terrain window')
    const i=Math.floor(x/cell),j=Math.floor(z/cell)
    const w=Math.floor((x+width)/cell)-i+2,h=Math.floor((z+depth)/cell)-j+2
    const spare=w*h,values=new Float64Array(spare+1).fill(NaN)
    const depths=cover?new Float64Array(spare+1):null
    const soil=cover&&fans?{}:null
    // Keep an extra slot for a query outside this page. When depth
    // is requested it comes from the same three nodes as the height.
    // The ordinary terrain memo has fractional cover, not metres.
    const get=(a,b)=>{
      const u=a/cell-i,v=b/cell-j
      const k=u<0||v<0||u>=w||v>=h?spare:v*w+u
      if(k===spare||Number.isNaN(values[k])){
        if(cover){
          const s=source.sample(a,b,cell,soil)
          values[k]=quantize(s[0])
          depths[k]=(drift?s[9]:0)+(glacial?s[10]:0)+(moraine?s[12]:0)+(soil?.depth??0)
        }else values[k]=node(a,b)
      }
      return k
    }
    const elevation=(a,b)=>values[get(a,b)]
    const height=(a,b)=>triangle(a,b,elevation)[0]
    if(cover){
      const above=(a,b)=>depths[get(a,b)]
      height.coverAt=(a,b)=>triangle(a,b,above)[0]
    }
    return height
  }
  function groundAt(x,z,limits=null){
    // Alpine planting benefits even if the caller didn't opt in.
    if(limits?.highOnly)memo??=cache()
    const plane=triangle(x,z,node,limits)
    if(!plane)return null
    const [height,dx,dz,snowDepth,iceDepth,till,talus]=plane
    const slope=Math.sqrt(dx*dx+dz*dz),inv=1/Math.sqrt(1+slope*slope)
    if(limits&&(slope>limits.maxSlope||
      limits.maxClimate!==undefined&&source.climateHeight(x,z,height,-dz*inv)>limits.maxClimate))return null
    const {moisture,level,bank,lake}=source.site(x,z)
    const depth=bank<cell?Math.max(0,level-height):0
    const normal=[-dx*inv,inv,-dz*inv]
    const biome=source.biome(x,z,height,slope,normal[2],moisture,bank,{},snowDepth,cell,iceDepth,fans?Math.max(till,talus):till)
    if(limits?.highOnly&&!biome.high)return null
    return {height,slope,normal,level,depth,bank,lake,moisture,...drift&&{snowDepth},...glacial&&{iceDepth},...moraine&&{till},...fans&&{talus},
      rock:range.style==='bedded'?source.column.bedAt(height+source.column.plane(x,z)).rock:'block',
      biome}
  }
  // Prepare the bounds once for a population. Rejected sites return
  // null. Every accepted site is the ordinary full ground query.
  function limitedGround({maxSlope,maxClimate,highOnly=false}){
    if(!Number.isFinite(maxSlope)||maxSlope<0||typeof highOnly!=='boolean'||
      (!highOnly||maxClimate!==undefined)&&!Number.isFinite(maxClimate))
      throw RangeError('Invalid terrain query limits')
    const limits={maxSlope,maxClimate,highOnly,drop:Math.SQRT2*cell*maxSlope,aspect:maxSlope/Math.hypot(1,maxSlope)}
    return (x,z)=>groundAt(x,z,limits)
  }
  return {recipe,manifest,column:source.column,groundAt:(x,z)=>groundAt(x,z),limitedGround,heightWindow,heightAt:(x,z)=>triangle(x,z)[0],
    sample:source.sample,site:source.site,shoreDistance:source.shoreDistance,climateHeight:source.climateHeight,canBeHigh:source.canBeHigh,watercourse:source.watercourse,channelSlope:source.channelSlope,lakeDistance:source.lakeDistance,bounds:[-size/2,-size/2,size/2,size/2]}
}
