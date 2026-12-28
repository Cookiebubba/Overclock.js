import {crownProfile} from '../crown-profile.js'
import {timberline,timberlineSettings} from './timberline.js'
import {hash,noise} from './noise.js'

// A tree is named by its integer column, even where it grows over the
// edge of a neighbouring page. Each row is also two vec4s for the GPU.
// xyz, height in metres, heading in turns, relative girth, model, tint.
export const treeStride=8
const columns=32
const mix=(a,b,t)=>a+(b-a)*t
const clamp=x=>Math.min(1,Math.max(0,x))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const range=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b

const radius=8

function crowns(forms){
  if(!Array.isArray(forms)||!forms.length)throw RangeError('Expected a list of crown forms')
  return Array.from(forms,(form,index)=>{
    const competition=form?.competition
    if(!range(competition,0,64)||(index?competition<=forms[index-1].competition:competition!==0))
      throw RangeError('Invalid crown form')
    return {competition,...crownProfile(form)}
  })
}

export function forestRecipe({pitch=4,density=1,trees,timberline}={}){
  if(!range(pitch,2,16)||!range(density,0,1))throw RangeError('Invalid planting pitch or density')
  const models={}
  for(const role of ['shade','sun','young','bank']){
    const tree=trees?.[role]
    if(!tree||typeof tree.asset!=='string'||!tree.asset.trim()||!range(tree.height,.5,90))
      throw RangeError('Invalid tree for '+role)
    models[role]={asset:tree.asset,height:tree.height}
    if(tree.forms!==undefined)models[role].forms=crowns(tree.forms)
  }
  const recipe={pitch,density,trees:models}
  if(timberline!==undefined)recipe.timberline=timberlineSettings(timberline)
  return recipe
}

export function forest(ground,settings){
  const recipe=forestRecipe(settings)
  const {pitch,density,trees}=recipe
  // Keep the first four slots stable. Extra shapes of the same species
  // have their own distant views, shadow casters and lighting geometry.
  const models=Object.entries(trees).map(([role,{asset,height,forms}])=>
    ({role,asset,height,form:forms?.[0]}))
  const choices=Object.values(trees).map(({forms},base)=>forms?.map((form,i)=>
    i?models.push({...models[base],form})-1:base))
  // Only the new clumps get this shape. Leave the existing young
  // trees and all competition choices in their original slots.
  const edge=recipe.timberline
  const exposed=edge?.density&&edge.crown?models.push({...models[2],form:edge.crown,timberline:true})-1:2
  const halo=choices.some(c=>c?.length>1)?Math.ceil(radius/pitch):0
  const {seed,climate,insets}=ground.recipe
  const extent=-ground.manifest.origin[0]
  const size=pitch*columns
  const maxSlope=1.04,maxClimate=climate.treeLine+52
  const limit=climate.treeLine+Math.max(52,recipe.timberline?.above??0)
  const query=ground.limitedGround?.({maxSlope,maxClimate:limit})??((x,z)=>ground.groundAt(x,z))
  const draw=(i,j,k)=>hash(i+17077,j-23911,seed+k)/4294967296
  const islands=recipe.timberline?.density?timberline(ground,recipe.timberline,draw):null
  const axis=(i,t)=>Math.fround((i+t)*pitch)

  // Competition is decided *before* suitability. Only the next column
  // can be closer than half the pitch. No order of loading or removal
  // changes which stem has priority, including across tile boundaries.
  function clear(i,j,x,z){
    const priority=draw(i,j,314)
    const di=x<(i+.5)*pitch?-1:1,dj=z<(j+.5)*pitch?-1:1
    for(let k=1;k<=3;k++){
      const a=i+(k&1?di:0),b=j+(k&2?dj:0)
      const dx=x-axis(a,draw(a,b,312)),dz=z-axis(b,draw(a,b,313))
      if(dx*dx+dz*dz>=pitch*pitch*.25)continue
      const other=draw(a,b,314)
      if(other>priority||other===priority&&(a<i||a===i&&b<j))return false
    }
    return true
  }

  function plant(i,j,out,offset){
    const x=axis(i,draw(i,j,312)),z=axis(j,draw(i,j,313))
    if(Math.abs(x)>extent||Math.abs(z)>extent||!clear(i,j,x,z))return false
    for(const p of insets)if((x-p.centre[0])**2+(z-p.centre[1])**2<p.radius*p.radius)return false
    const chance=draw(i,j,315)
    if(chance>=density)return false
    const site=query(x,z)
    if(!site)return false
    const {height:y,normal,moisture,bank,depth,biome,slope}=site
    if(depth>0||bank<1.3||slope>maxSlope||biome.rock+biome.snow>.62)return false
    const elevation=ground.climateHeight(x,z,y,normal[2])
    const alpine=ramp(climate.treeLine-217,maxClimate,elevation)
    if(alpine===1&&!islands)return false

    // A wet belt of broadleaf trees, closed stands on sheltered slopes,
    // small colonies at the edge of open grass. Local gaps are several
    // tree widths across and thin out towards their centre.
    const wet=ramp(41,5,bank)*ramp(.48,.78,moisture)*(1-alpine)
    const patch=noise(x/47,z/39,seed+316)+.62*noise(x/13,z/17,seed+317)
    const colony=noise(x/102,z/138,seed+318)
    const edge=biome.forest+.36*patch+.22*colony
    const cover=ramp(.38,.85,edge)
    const thicket=wet*ramp(-.17,.34,patch+.53*colony)
    const beach=ground.shoreDistance?.(x,z,bank)??bank
    const habitat=(1-alpine)*ramp(.97,.58,slope)*ramp(1.3,5,Math.min(bank,beach))
    const gap=ramp(-.69,-.2,patch)
    const pop=clamp(.003+.03*ramp(.14,.47,edge)+.93*cover*gap+.63*thicket)
    if(chance>=density*pop*habitat){
      if(!islands)return false
      const p=islands(i,j,x,z,elevation,site,chance/density,Math.min(beach,bank))
      if(!p)return false
      out[offset]=x;out[offset+1]=y;out[offset+2]=z;out[offset+3]=p.height
      out[offset+4]=p.yaw;out[offset+5]=p.girth;out[offset+6]=exposed;out[offset+7]=p.tint
      return true
    }

    // Size and local cohorts vary independently of model or render LOD.
    // Near the tree line both density and growth fall off. Suppressed
    // trees keep a broader crown relative to their height.
    const cohort=noise(x/74,z/58,seed+319)
    const age=clamp(.67+.32*cohort+.53*(draw(i,j,320)-.5)+.25*(draw(i,j,321)-.5))
    const juvenile=draw(i,j,322)<.14+.35*(1-cover)+.48*alpine||age<.28
    const broad=draw(i,j,323)<wet*(.46+.48*thicket)
    const pine=draw(i,j,324)<clamp(.13+.78*colony-.28*normal[2]-.63*(moisture-.38))
    const kind=juvenile?2:broad?3:pine?1:0
    const growth=juvenile ? .23+draw(i,j,325)**2*2.09 : mix(.013,1.32,age)
    const height=models[kind].height*growth*mix(1,.19,alpine)
    const girth=mix(.63,1.13,draw(i,j,326))*(1+alpine*.67)
    out[offset]=x;out[offset+1]=y;out[offset+2]=z;out[offset+3]=height
    out[offset+4]=draw(i,j,327);out[offset+5]=girth;out[offset+6]=kind
    out[offset+7]=clamp(.5+.41*cohort+.78*(draw(i,j,328)-.5))
    return true
  }

  function page(px,pz){
    if(!Number.isSafeInteger(px)||!Number.isSafeInteger(pz))throw RangeError('Invalid forest page')
    if(px*size>extent||pz*size>extent||(px+1)*size< -extent||(pz+1)*size< -extent||density===0)
      return new Float32Array()
    const span=columns+2*halo
    const data=new Float32Array(span*span*treeStride)
    const offsets=new Int32Array(span*span)
    let n=0
    function sample(i,j){
      const k=(j+halo)*span+i+halo
      if(!offsets[k]){
        if(!plant(px*columns+i,pz*columns+j,data,n))offsets[k]=-1
        else{offsets[k]=n+1;n+=treeStride}
      }
      return offsets[k]-1
    }
    for(let j=0;j<columns;j++)for(let i=0;i<columns;i++)sample(i,j)
    const end=n
    // Keep site selection independent of shape. Only visit the halo
    // when an accepted stem needs it. Each neighbour contributes up to
    // one, falling to zero at eight metres or below the base of the stem.
    if(halo&&end)for(let j=0;j<columns;j++)for(let i=0;i<columns;i++){
      const k=sample(i,j)
      if(k<0)continue
      const forms=choices[data[k+6]]
      if(!(forms?.length>1))continue
      let load=0
      for(let b=j-halo;b<=j+halo;b++)for(let a=i-halo;a<=i+halo;a++){
        const q=sample(a,b)
        if(q<0||q===k)continue
        const d2=(data[q]-data[k])**2+(data[q+2]-data[k+2])**2
        if(d2>=radius*radius)continue
        const above=data[q+1]+data[q+3]-data[k+1]
        load+=clamp(above/data[k+3])*(1-Math.sqrt(d2)/radius)
      }
      for(const id of forms){
        if(models[id].form.competition>load)break
        data[k+6]=id
      }
    }
    return data.slice(0,end)
  }

  return {recipe,models,size,page}
}
