import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,struct,vec2,vec3,vec4,texture,float,smoothstep,mix,normalize} from "../../node_modules/three/build/three.tsl.js"
import {projectedSlope,tilePattern,layerSample,layerPair,preparedLayerPair} from '../render/layer-sample.js'
import {rockColumn,bedStrip} from './strata.js'
import {shelfRelief} from './shelf-relief.js'
import {cliffMap,cliffSample} from './cliff-relief.js'
import {rockLichen} from './stone-lichen.js'
import {rockBeds,rockGrain,oneStack} from './rock-sides.js'

// The same inclined and folded coordinate as rockColumn.plane, evaluated
// at the exposed surface. The warp is smooth across every tile boundary.
function elevation(column,p){
  let h=p.y.add(p.xz.dot(vec2(...column.gradient))).add(column.offset)
  for(const {axis,phase,scale} of column.folds){
    const t=p.xz.dot(vec2(...axis)).add(phase).fract().mul(2).sub(1).abs()
    h=h.add(smoothstep(0,1,t).sub(.5).mul(scale))
  }
  return h
}

// Projecting (z,bed), (x,z) and (x,bed) onto the triangle scales area
// by these factors. Approximate the bed by its mean dip. A smooth
// normal can favour a projection that collapses to a line on a lip.
// Ease away from that axis, retaining a nonzero sum.
function projectionArea(face,dip){
  const slope=vec3(dip[0],0,dip[1])
  return face.sub(slope.mul(face.y)).abs()
}

function axisWeights(n,area,aligned=false){
  let project=n.abs().pow2().pow2()
  if(aligned){
    // The direction preferred by the slope can disappear entirely
    // on a fold. Let the face carry the grain when that happens.
    project=project.mul(smoothstep(.19,.41,area)).add(area.pow2().pow2().mul(.002))
  }else if(area)project=project.mul(smoothstep(.15,.38,area).mul(.98).add(.02))
  return project.div(project.x.add(project.y).add(project.z))
}

// A projection shared across a bend can stretch the photographed grain.
// Add only the missing fine variation. Two centred noise channels give
// light and dark flecks without turning the lighting or moving a vein.
function mineralFlecks({node,periods},p,face,d,weights,area){
  const stretch=smoothstep(.35,.5,weights.dot(area)).oneMinus()
  const amount=stretch.mul(smoothstep(1.5,4,d).oneMinus())
  const close=amount.greaterThan(0)
  // The strongest axis has at least 1/9 of the fourth-power weight.
  // Drop grazing projections, then normalise the remaining weights.
  const axes=face.abs().pow2().pow2().sub(.012).max(0)
  const blend=axes.div(axes.x.add(axes.y).add(axes.z))
  const uv=[p.zy,p.xz,p.xy]
  let grain=float(0)
  for(let k=0;k<3;k++){
    const w=blend.element(k)
    const fleck=layerSample(node,uv[k].div(periods*.002),close.and(w.greaterThan(0)))
    grain=grain.add(fleck.r.sub(fleck.b).mul(w))
  }
  return grain.clamp(-.55,.55).mul(amount).add(1)
}

// Each projection produces colour and a surface perturbation together.
// Accumulate them in the same order so that a later use of the normal
// need not keep all the individual sampled normals alive.
const RockSum=struct({colour:'vec3',slope:'vec4'})
const ShelfSum=struct({colour:'vec3',slope:'vec4',grain:'vec3'})
function accumulate(beds,paired,weights){
  const sum=Fn(()=>{
    const c=vec3(0).toVar(),s=vec4(0).toVar()
    // A mesh may derive its face normal from neighbouring positions.
    // Evaluate the axis weights for every lane before testing the bed.
    const axes=weights.toVar()
    for(const {contributes,project} of beds){
      // The three projections and the joints have independent filter
      // footprints. Take all of them before branching on the rock type.
      const parts=project(paired?preparedLayerPair:layerPair,axes)
      const add=()=>{
        for(const part of parts){
          c.addAssign(part.colour)
          s.addAssign(part.slope)
        }
      }
      if(paired)If(contributes,add)
      else add()
    }
    return RockSum(c,s)
  })()
  return k=>sum.get(k)
}

// How the scans are read. written: once in the shader for every side of every
// bed. false: in loops over the sides and beds (rock-sides.js), where their
// pictures allow it.
export const rockReading={written:false}

export function rockMaterial({slab,block,shale,grain:chip,lichen},recipe,weathered=false,paired=false,accumulateRock=false,shelves=null,cliffRelief=0){
  if(!Number.isFinite(cliffRelief)||cliffRelief<0||cliffRelief>2)throw RangeError('Invalid cliff relief')
  const beds={slab,block,shale}
  const colony=weathered&&lichen?.outcrop?rockLichen(lichen,paired):null
  const cracks=weathered?chip?.joints:null
  for(const {spacing,outcrop,aged} of Object.values(beds)){
    if(spacing!=null&&(!Number.isFinite(spacing)||spacing<=0))throw RangeError('Invalid rock tile spacing')
    if(!weathered)continue
    if(outcrop!=null&&(!Number.isFinite(outcrop)||outcrop<=0))throw RangeError('Invalid outcrop size')
    if(aged!=null&&(!Array.isArray(aged)||aged.length!==3||!aged.every(v=>Number.isFinite(v)&&v>=0)))
      throw RangeError('Invalid weathering tint')
  }
  if(weathered)for(const joints of [slab.joints,block.joints,shale.joints,cracks]){
    if(joints!=null){
      const {source,width,height,strength,relief,tint,end}=joints
      if(typeof source!=='string'||!Object.hasOwn(beds,source)||
        ![width,height,end].every(n=>Number.isFinite(n)&&n>0)||
        !Number.isFinite(strength)||strength<0||strength>1||!Number.isFinite(relief)||relief<0||
        !Array.isArray(tint)||tint.length!==3||!Array.from(tint).every(n=>Number.isFinite(n)&&n>=0))
        throw RangeError('Invalid rock joints')
    }
  }
  const column=rockColumn(recipe),size=column.span>4096?8192:4096
  const ledges=shelves==null?null:shelfRelief(column,recipe,shelves)
  const cliff=cliffRelief?cliffMap(recipe.seed):null
  const map=new DataTexture(bedStrip(column,size),size,1)
  map.name='Rock beds'
  map.wrapS=RepeatWrapping
  if(cliff)map.wrapT=RepeatWrapping
  map.magFilter=LinearFilter
  map.minFilter=LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  const X=vec3(1,0,0),Z=vec3(0,0,1)
  const Y=normalize(vec3(column.gradient[0],1,column.gradient[1]))
  // A patch beyond every close term can omit their textures and
  // arithmetic. Keep the transition constants shared with the full path.
  const grainEnd=32,wideEnd=193,edgeEnd=83
  // Loops need every scan in one stack, copies for the close scans of all beds,
  // and joints in the softest bed alone.
  const loops=distant=>paired&&accumulateRock&&oneStack(distant?[slab,block,shale]:[slab,block,shale,chip])&&
    (distant||[slab,block,shale].every(r=>r.spacing!=null)&&!(weathered&&(slab.joints||block.joints)))
  const from=Math.max(grainEnd,wideEnd,ledges?.end??0,edgeEnd,cracks?.end??0,colony?lichen.outcrop.end:0,...Object.values(beds).map(r=>weathered?r.joints?.end??0:0))
  function sample(p,n,d,exposed,noise,distant=false,facet=null){
    const layered=recipe.range.style==='bedded'
    const bed=layered?elevation(column,p):p.y
    const strike=vec2(p.x.mul(.64).add(p.z),bed)
    const weather=noise(strike,38)
    const chips=noise(strike,1.1).add(noise(p.xz,.13).mul(.18))
    const boundary=bed.add(chips.x.mul(.64)).add(weather.x.mul(2.55))
      .add(noise(strike,.038).y.mul(.047))
    const layer=layered?texture(map,vec2(boundary.div(column.span),.5)):vec4(0,1,0,.5)
    // Resolve a chipped edge at arm's length. Fade back to the exact
    // filtered fractions once several beds can enter the same pixel.
    const hard=layer.rgb.pow2().pow2().pow2()
    const sharp=distant?float(0):smoothstep(edgeEnd,8,d)
    const material=distant?layer.rgb:mix(layer.rgb,hard.div(hard.dot(vec3(1)).max(.000001)),sharp)
    const contact=distant?float(0):layer.rgb.dot(layer.rgb).mul(2).oneMinus().add(1).clamp().pow(8).mul(sharp)
    const area=facet?.face?projectionArea(facet.face,layered?column.gradient:[0,0]):null
    const weights=axisWeights(n,area,facet?.aligned)
    // Near grains and broad fractured faces use fixed world projections.
    // Crossfade their influence, never slide UVs when the eye moves.
    const wide=distant?float(1):smoothstep(28,wideEnd,d)
    const uv=[vec2(p.z,bed),p.xz,vec2(p.x,bed)]
    const axes=[[Z,Y],[X,Z],[X,Y]]
    const lines=noise(strike.mul(vec2(.14,1)),3.9)
    const seams=noise(strike.mul(vec2(.31,1)),.93)
    const axis=vec2(p.x.mul(.77).sub(p.z.mul(.42)),p.z.mul(.87).add(p.x.mul(.41)))
    const cuts=noise(axis.add(bed.mul(.045)),14.4)
    const splits=noise(axis.add(cuts.mul(1.61)).add(bed.mul(.04)),4.8)
    const fissure=smoothstep(-.43,-.18,cuts.x.mul(.76).add(splits.y.mul(.58))).mul(.53).add(.47)
    const stain=weather.y.mul(.51).add(noise(p.xz,113).y.mul(.46))
    const bands=layered?lines.x.mul(.46).add(seams.y.mul(.4)):seams.y.mul(.08)
    let value=stain.add(bands).add(1).clamp(.29,1.64).mul(fissure).mul(layer.a.mul(2))
    // How deep the pixel lies in a groove, and how far out on a lip.
    let groove=null,lip=contact.mul(.34)
    if(weathered){
      // Fractures cut across adjacent beds. The narrow recesses darken
      // and the broken lips catch the sun. Split the softer stone into
      // thinner layers. The noise texture filters out subpixel detail.
      const seam=layered?material.b:float(0)
      const joint=noise(axis.add(bed.mul(.067)).add(cuts.mul(5.55)),27)
      const cut=joint.x.add(splits.y.mul(.21))
      const scar=smoothstep(.018,.089,cut.abs()).oneMinus()
      const split=strike.add(cuts.mul(2.3)).add(weather.mul(6.1))
      const ledge=noise(split.mul(vec2(.23,1)),8.5)
      const ledge2=noise(split.mul(vec2(.38,1)),4.3)
      const face=ledge.x.add(ledge2.y.mul(.61))
      const ink=smoothstep(-.219,-.132,face).oneMinus()
      const thin=seam.mul(.57).add(.54).mul(joint.y.add(.91))
      const edge=ink.mul(thin).mul(.31).add(scar.mul(.28)).min(.72)
      const warmth=weather.x.mul(.43).add(noise(axis,79).x.mul(.45))
      value=value.mul(edge.oneMinus()).mul(warmth.add(1).clamp(.5,1.43))
      groove=scar.mul(cut.mul(20).clamp(-1,1)).mul(.72)
      lip=lip.add(face.mul(thin).mul(.94))
    }
    const warp=st=>noise(st,12.7).mul(4.33).add(noise(st,4.1).mul(.86))
    const near=distant?float(0):smoothstep(grainEnd,4,d)
    const close=!distant&&cracks?smoothstep(cracks.end*.37,cracks.end,d).oneMinus():null
    const bend=mix(float(1.12),float(1.82),wide)
    const carved=(bump,deep=groove,out=lip)=>(deep?bump.add(vec3(.77,0,-.42).mul(deep)):bump).add(Y.mul(out))
    // Both scan paths light the same ridges. Only a near ledge needs the
    // filtered grain before carving to work out how much sky it sees.
    const shelf=ledges&&!distant
    function finish(colour,base,grain){
      let signal=base.xyz
      if(facet?.flecks)colour=colour.mul(mineralFlecks(facet.flecks,p,facet.face,d,weights,area))
      let skyShift
      if(shelf){
        // Roll the face under the lip gradually. A deep, uniform tilt
        // puts all the small facets on the dark side of the sun at once.
        const turn=ledges.bend(p,n.y,bed,d,exposed,chips)
        const shade=turn.max(0)
        const slope=turn.mul(shade.mul(-.5).add(1.4))
        signal=signal.sub(Y.mul(slope))
        // Relative to that turned face, upward chips see more sky and
        // downward chips less. Use the filtered scan before the tilt.
        // Only the shaded side needs this correction. The exposed top
        // gets its light from the new normal and the ordinary sky view.
        skyShift=shade.mul(grain.dot(Y).mul(4.1).add(.14).clamp(-.57,.86))
      }
      if(cliff&&!facet){
        const joint=cliffSample(cliff,map,cliffRelief,{p,bed,up:n.y,weights,weather,cuts,lines,d,exposed,distant})
        signal=signal.add(joint.slope)
        skyShift=(skyShift??float(0)).add(1).mul(joint.shelter.oneMinus()).sub(1)
      }
      const slope=vec4(signal,base.w)
      if(colony&&!distant){
        // With aligned grain carry the colony through the same break.
        // In the original modes it follows the lighting normal.
        const blend=facet&&!facet.aligned?axisWeights(facet.normal,area):weights
        const coat=colony(uv,axes,blend,p,facet?.up??n.y,d,exposed,colour,slope)
        return {colour:coat.colour,slope:coat.bump,skyShift}
      }
      return {colour,slope,skyShift}
    }
    if(!rockReading.written&&loops(distant)){
      const rock=Fn(()=>{
        const place=vec3(p.z,p.x,bed).toVar(),parts=material.toVar(),sides=weights.toVar()
        // All that needs no scan comes first and leaves three numbers behind.
        const tone=value.mul(contact.mul(.52).oneMinus()).toVar(),deep=groove?.toVar(),out=lip.toVar()
        const joints=weathered&&!distant?shale.joints:null
        const made=rockBeds({place,up:Y,weights:sides,parts,warp,lattice:64,exposed,wide:distant?null:wide,
          beds:[slab,block,shale].map(r=>({scan:r,size:r.size,spacing:r.spacing,broad:weathered?r.outcrop??r.broad:r.broad,
            tint:weathered&&r.aged?r.tint.map((v,k)=>v*r.aged[k]):r.tint})),
          joints:joints?{...joints,bed:2,scan:beds[joints.source],amount:smoothstep(joints.end*.37,joints.end,d).oneMinus()}:null})
        const colour=made.colour.mul(tone).toVar(),slope=vec4(carved(made.slope.xyz.mul(bend),deep,out),made.slope.w).toVar()
        if(!distant){
          const fine=rockGrain({place,up:Y,weights:sides,exposed,slope:slope.xyz,
            chip:{scan:chip,size:chip.size,spacing:.93,amount:near,strength:.74,relief:.92,light:[1.38,3.14,1.21],least:.28,most:1.69},
            cracks:close?{...cracks,scan:beds[cracks.source],amount:close}:null})
          colour.mulAssign(fine.tint)
          slope.xyz.assign(fine.slope)
        }
        return shelf?ShelfSum(colour,slope,made.slope.xyz):RockSum(colour,slope)
      })()
      const colour=rock.get('colour'),slope=rock.get('slope')
      return finish(colour,slope,shelf?rock.get('grain'):null)
    }
    const warps=uv.map(warp)
    const offsets=uv.map(st=>tilePattern(st,64))
    const groups=[]
    for(let j=0;j<3;j++){
      const rock=[slab,block,shale][j]
      const broad=weathered?rock.outcrop??rock.broad:rock.broad
      const tint=weathered&&rock.aged?rock.tint.map((v,k)=>v*rock.aged[k]):rock.tint
      const joints=weathered&&!distant?rock.joints:null
      const local=joints?smoothstep(joints.end*.37,joints.end,d).oneMinus():null
      const part=material.element(j)
      const contributes=exposed.and(part.greaterThan(0))
      function project(readPair,blend=weights){
        const parts=[]
        for(let k=0;k<3;k++){
          const [u,v]=axes[k]
          const w=blend.element(k)
          const axis=w.greaterThan(.00001)
          const use=paired&&accumulateRock?axis:contributes.and(axis)
          const close=use.and(wide.lessThan(1)),far=use.and(wide.greaterThan(0))
          const st=uv[k],grain=st.div(rock.size)
          const blocks=st.add(warps[k]).div(broad)
          // Move whole patches of the close scan along the folded bed.
          // Use the original, continuous coordinate for both footprints.
          const patches=!distant&&rock.spacing!=null?tilePattern(st,rock.spacing,{sharp:true}):null
          const small=distant?null:readPair(rock,grain,close,patches,paired)
          const large=readPair(rock,blocks,distant?use:far,offsets[k],paired)
          let colour=(distant?large.diffuse:mix(small.diffuse,large.diffuse,wide)).rgb.mul(vec3(...tint))
          let slope=projectedSlope(distant?large.normal:mix(small.normal,large.normal,wide),u,v)
          if(joints){
            // Retain the host's mineral grain. At the scale of metre-wide
            // blocks another scan supplies cracks and relief. Shorten its
            // vertical projection along the bedding, keeping ledges broad.
            const {width,height,source,strength,relief,tint}=joints
            const scan=beds[source],show=use.and(local.greaterThan(0))
            const coord=st.add(warps[k].mul(.21)).div(vec2(width,k===1?width:height))
            const pat=tilePattern(st,width*.72)
            const texel=readPair(scan,coord,show,pat,paired)
            const joint=texel.diffuse.rgb.mul(vec3(...tint))
            const bump=projectedSlope(texel.normal,u,v)
            colour=colour.mul(mix(vec3(1),joint.min(1.67),local.mul(strength)))
            slope=slope.add(vec4(bump.xyz.mul(local).mul(relief),0))
          }
          const share=part.mul(w)
          parts.push({colour:colour.mul(share),slope:slope.mul(share)})
        }
        return parts
      }
      groups.push({contributes,project})
    }
    const parts=accumulateRock?null:groups.flatMap(b=>b.project(layerPair))
    const joined=accumulateRock?accumulate(groups,paired,weights):k=>parts.map(p=>p[k]).reduce((a,b)=>a.add(b))
    // Keep the centimetre cracks of the large scan and add sub-mm
    // pits. Filter the grain independently of the block scale. A small
    // roughness signal survives even on the lightest face of a slab.
    const detail=joined('slope')
    let minerals=vec3(0),pits=vec3(0),veins=vec3(0),relief=vec3(0)
    if(!distant)for(let k=0;k<3;k++){
      const [u,v]=axes[k],w=weights.element(k)
      const use=exposed.and(near.greaterThan(0)).and(w.greaterThan(.00001))
      const st=uv[k].div(chip.size)
      const pat=tilePattern(st,.93)
      const {diffuse:c,normal:b}=layerPair(chip,st,use,pat,paired)
      minerals=minerals.add(c.rgb.mul(w))
      pits=pits.add(projectedSlope(b,u,v).xyz.mul(w))
      if(close){
        // Small joints cross the boundary between beds. Share the
        // grain's random translations but filter at the crack scale.
        const {width,height,source,tint}=cracks
        const coord=uv[k].div(vec2(width,k===1?width:height))
        const show=exposed.and(close.greaterThan(0)).and(w.greaterThan(.00001))
        const sample=layerPair(beds[source],coord,show,pat,paired)
        veins=veins.add(sample.diffuse.rgb.mul(vec3(...tint)).min(2.1).mul(w))
        relief=relief.add(projectedSlope(sample.normal,u,v).xyz.mul(w))
      }
    }
    const grain=minerals.dot(vec3(1.38,3.14,1.21)).clamp(.28,1.69)
    const intensity=mix(float(1),grain,near.mul(.74)).mul(contact.mul(.52).oneMinus())
    let signal=carved(detail.xyz.mul(bend).add(pits.mul(near).mul(.92)))
    let colour=joined('colour').mul(value).mul(intensity)
    if(close){
      colour=colour.mul(mix(vec3(1),veins,close.mul(cracks.strength)))
      signal=signal.add(relief.mul(close).mul(cracks.relief))
    }
    return finish(colour,vec4(signal,detail.w),detail.xyz)
  }
  return {sample,from,shelfRelief:ledges?.stats,dispose:()=>{map.dispose();ledges?.dispose();cliff?.dispose()}}
}
