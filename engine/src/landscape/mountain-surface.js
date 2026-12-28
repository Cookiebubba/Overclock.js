import {DataTexture,LinearFilter,LinearMipmapLinearFilter} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,bool,struct,transformNormalToView,vec2,vec3,vec4,float,smoothstep,mix,clamp,normalize,positionView,normalWorldGeometry,texture,uniform} from "../../node_modules/three/build/three.tsl.js"
import {projectedNormal,projectedSlope,tilePattern,layerPair,layerMasks,layerSample} from '../render/layer-sample.js'
import {inBlock} from '../render/in-block.js'
import {sedimentMaterial} from './sediment-material.js'
import {bankSand} from './bank-sand.js'
import {rockMaterial} from './rock-material.js'
import {meadowColour} from './meadow-cover.js'
import {turfMats} from './turf-mats.js'
import {turfCrowns} from './turf-crowns.js'
import {glacierMaterial} from './ice-surface.js'
import {snowMaterial} from './snow-surface.js'
import {liquidNoise} from '../liquid-surface.js'

// Skip a sample only at an exact endpoint of every mix it feeds.
// Gravel also supplies the texture on nearby debris. Snow retains
// some of the normal underneath even when it covers all the colour.
export function groundLayers(floor,fallen,gravel,broken,slab,face,distance){
  const [grass,forest,shore,debris]=layerMasks([floor,gravel,broken,face])
  const woods=fallen?forest.and(fallen.notEqual(1)):forest
  const needles=fallen?forest.and(fallen.notEqual(0)):null
  const stones=shore.or(debris.and(distance.lessThan(16)))
  const loose=debris.and(slab.notEqual(1))
  const crags=debris.and(slab.notEqual(0))
  return {grass,forest,woods,needles,stones,debris,loose,crags}
}

// Resolve the colour and normal of the ground below exposed bedrock
// together. Its individual texels can then expire before the cliff
// projections. Every layer is laid over the ones before it as soon as it
// is worked out, so that the shader holds their sum and not all of them.
const Substrate=struct({colour:'vec3',slope:'vec4'})
function substrate(first,over,paired){
  if(!paired)return over.reduce((sum,[{c,b},share])=>({colour:mix(sum.colour,c,share),slope:mix(sum.slope,b,share)}),{colour:first.c,slope:first.b})
  const layer=Fn(()=>{
    const colour=first.c.toVar(),slope=first.b.toVar()
    for(const [{c,b},share] of over){
      colour.assign(mix(colour,c,share))
      slope.assign(mix(slope,b,share))
    }
    return Substrate(colour,slope)
  })()
  return {colour:layer.get('colour'),slope:layer.get('slope')}
}

// What each part of the ground hands on, for the parts that are worked out
// only in blocks of pixels that show them.
const BED={c:'vec3',b:'vec4'},ROCK={colour:'vec3',slope:'vec4'},CRUST={colour:'vec3',bump:'vec4',roughness:'float'}

// Material for a generated landscape. The four continuous weights are
// supplied by tile workers. Small variation and geological detail below
// the resolution of the height pages belong to the picture only.
// Each layer supplies {diffuse,normal} texture nodes, a tint (linear
// multipliers), and the width in metres of the photographed square.
// blocks: leave out whole parts of the ground, reads and sums alike, where
// no pixel of a card's block of four shows them. The picture is the same.
export function mountainSurface(layers,recipe,skyView=null,bank=null,mask=null,{ice,fall=null,contact=null,weathered=false,forestCover=null,meadowCover=null,skipCovered=false,paired=false,splitRock=false,splitSnow=false,limitStretch=false,cliffRelief=0,shelfRelief=null,shelfProjection=limitStretch?'area':'normal',accumulateRock=false,accumulateSoil=false,blocks=false}={}){
  if(typeof limitStretch!=='boolean')throw TypeError('Expected a boolean for limitStretch')
  if(!['normal','area','aligned','mineral'].includes(shelfProjection))throw RangeError('Invalid shelfProjection')
  const aligned=shelfProjection==='aligned'||shelfProjection==='mineral'
  if(forestCover&&!mask)throw Error('Distant forest cover needs a local litter map')
  const {meadow,forest,shore,talus,scree}=layers
  const where=blocks?inBlock:(needed,types,make)=>make()
  const sand=layers.sand&&bankSand(layers.sand,paired)
  const sedimentBed=layers.till&&sedimentMaterial(layers.till,material)
  const crowns=layers.turf?.crowns&&turfCrowns(layers.turf.crowns,recipe.seed)
  const mats=layers.turf?.mats&&turfMats(layers.turf.mats,recipe.seed)
  const rock=rockMaterial(layers,recipe,weathered,paired,accumulateRock,shelfRelief,cliffRelief)
  function rockAmbient(shift){
    const ambient=skyView&&skyView.pow(1.75)
    if(shift)return {aoNode:(ambient||float(1)).mul(shift.add(1))}
    return ambient?{aoNode:ambient}:{}
  }
  let map
  if(fall){
    map=new DataTexture(fall.pixels,fall.nx,fall.nz)
    map.name='Rockfall'
    map.magFilter=LinearFilter
    map.minFilter=LinearMipmapLinearFilter
    map.generateMipmaps=true
    map.needsUpdate=true
  }
  const grainMap=liquidNoise()
  const {node,periods}=grainMap
  const glacierSurface=recipe.climate.glaciers?glacierMaterial(ice,grainMap,blocks):null
  const crust=layers.snow&&snowMaterial(layers.snow,recipe.climate.drifts?.wind,{node,periods})
  const noise=(p,w)=>node.sample(p.div(periods*w)).xz.sub(.5)
  const X=vec3(1,0,0),Z=vec3(0,0,1)
  function material(layer,uv,u,v,pattern,needed){
    const st=uv.div(layer.size)
    const texel=layerPair(layer,st,needed,pattern,paired)
    const c=texel.diffuse.rgb.mul(vec3(...layer.tint))
    const b=projectedSlope(texel.normal,u,v)
    return {c,b,scan:texel.diffuse}
  }
  // Use the same projected ground between shoots and at the edges of
  // raised patches. Share the texture footprint and all three scales.
  function grassBed(p,d,pat,high,turf,sample,needed,distant,up){
    const {broad,coarse,fine,speck}=sample
    const loam=material(meadow,p.xz,X,Z,pat,needed)
    const exposed=clamp(broad.x.mul(.74).add(coarse.y.mul(.6)).add(.5),0,1)
    const green=loam.c.mul(mix(vec3(.86,.97,.75),vec3(1.05,.99,.88),exposed))
    let grass=green.mul(mix(vec3(1),vec3(1.09,.9,.78),high))
    if(meadowCover)grass=meadowColour(meadowCover,grass,d,up,high,{...sample,scan:loam.scan,xz:p.xz})
    if(turf&&layers.turf){
      const live=turf.greaterThan(0)
      const cover=material(layers.turf,p.xz,X,Z,tilePattern(p.xz,layers.turf.size*.71),live)
      const lush=smoothstep(-.31,.43,fine.x.mul(.48).add(coarse.x).add(broad.y.mul(.57)))
      const canopy=mix(vec3(.94,.78,.79),vec3(.49,.84,.71),lush)
      // Preserve blade-scale detail at the root. When the blades
      // thin in the distance the same patches carry the colour.
      const far=smoothstep(2,14,d)
      const pigment=mix(green.mul(vec3(.91,.74,.74)),cover.c,far.mul(.39).add(.46))
      grass=mix(grass,pigment.mul(canopy),turf)
      loam.b=loam.b.add(vec4(cover.b.xyz.mul(turf.mul(.83)),0))
      if(layers.roots&&!distant){
        // Between tufts the coarse hillside scan no longer resolves
        // individual leaves. Keep that colour at a distance and let
        // the much smaller patch supply the exposed root layer.
        const roots=layers.roots
        const close=smoothstep(5.6,1.23,d).mul(turf)
        const mat=material(roots,p.xz,X,Z,tilePattern(p.xz,roots.size*.68),close.greaterThan(0))
        const dry=smoothstep(-.31,.31,speck.x.add(fine.y.mul(.51)).sub(lush.mul(.12)))
        const tint=mix(vec3(.65,.89,.79),vec3(1.09,.87,.96),dry)
        const under=mat.c.mul(tint).mul(cover.c.y.mul(3.2).add(.57).clamp(.63,1.21))
        grass=mix(grass,under,close)
        loam.b=mix(loam.b,vec4(mat.b.xyz.mul(roots.relief??1),mat.b.w),close)
      }
      const blades=crowns?crowns(p,d,turf,{node,periods},grass,loam.b):{c:grass,b:loam.b}
      return mats?mats(p,d,turf,up,sample,blades.c,blades.b):blades
    }
    return {c:grass,b:loam.b}
  }
  const shade=({position:p,normal:n,habitat:h,sediment,snowDust},distant=false,clear=false)=>{
    if(!h)throw Error('Mountain materials require habitat weights')
    const d=positionView.length()
    const broad=noise(p.xz,57),coarse=noise(p.xz,7.6),fine=noise(p.xz,1.27),speck=noise(p.xz,.18)
    const grain=fine.x.mul(.31).add(speck.x.mul(.19))
    const grow=(w,spread)=>smoothstep(.05,.95,w.add(spread.mul(w.mul(4).mul(w.oneMinus()))))
    let floor=grow(h.x,grain.add(coarse.x.mul(.5))),fallen,overhead
    if(mask){
      const area=uniform(mask.area)
      // The map repeats: each texel of the world's grid has its place in it.
      const uv=p.xz.mul(area.z).div(mask.map.image.width)
      const fade=smoothstep(area.w.mul(.65),area.w,d)
      let leaves=texture(mask.map,uv).g.mul(fade.oneMinus())
      if(forestCover){
        // The habitat says where trees could grow. Outside the local
        // map let openings in the actual stand show the meadow below.
        const {weights,edge}=forestCover.sample(p.xz)
        const far=fade.mul(edge)
        leaves=leaves.add(weights.g.mul(far))
        const cover=grow(weights.r,grain.mul(.71).add(coarse.x.mul(.38)))
        const woods=smoothstep(.02,.51,weights.r).max(cover)
        floor=mix(floor,woods.max(floor.mul(.08)),far)
        overhead=woods.mul(far)
      }
      const shelter=smoothstep(0,.53,leaves)
      floor=floor.max(shelter)
      fallen=grow(leaves,grain.mul(1.92).add(coarse.x.mul(.69)).sub(.06))
    }
    const gravel=grow(h.w,grain.add(fine.y.mul(.21)))
    // With permanent ice, the part of the frozen cover also marked as
    // bare rock is the ice itself. Both weights filter on the same grid.
    const glacier=recipe.climate.glaciers?h.y.add(h.z).sub(1).max(0):null
    let face=grow(glacier?h.y.sub(glacier):h.y,grain.add(coarse.y.mul(.45)))
    const icy=grow(h.z,grain.add(coarse.x.mul(.81)).add(broad.y.mul(.63)))
    const high=smoothstep(recipe.climate.treeLine-155,recipe.climate.treeLine+95,p.y.sub(recipe.datum))
    const pat=tilePattern(p.xz,1.63)
    // Use the supply from uphill only where the surface can retain
    // rubble. The incoming fragments carry their own bed brightness.
    let deposit=float(0),source=float(1),tarnish=float(1)
    if(fall){
      const grid=p.xz.sub(vec2(...fall.origin)).div(fall.cell)
      const size=vec2(fall.nx,fall.nz)
      const edge=grid.min(size.sub(1).sub(grid))
      const valid=smoothstep(1,10,edge.x.min(edge.y))
      const flow=texture(map,grid.add(.5).div(size))
      const noiseBand=grain.mul(.8).add(coarse.x.mul(.44)).add(broad.y.mul(.35))
      const stable=smoothstep(.39,.78,n.y.add(noiseBand.mul(.26)))
      const supply=flow.r.mul(noiseBand.add(1).max(0)).mul(fall.options.deposit)
      deposit=supply.mul(stable).mul(valid).mul(gravel.oneMinus()).mul(floor.oneMinus()).clamp()
      face=face.mul(deposit.oneMinus())
      source=mix(float(1),flow.a.mul(2),deposit)
      const channel=flow.g.mul(.53).add(flow.b.mul(.58)).add(noiseBand.mul(.26))
      const wash=smoothstep(.25,1.12,channel)
      tarnish=wash.mul(fall.options.stain*.65).mul(valid).oneMinus().max(.24)
    }
    // A deposit can lie over steep intact rock, even without any
    // recent rockfall. Snow and ice are resolved above this surface.
    const till=!clear&&sediment&&layers.till?grow(sediment,grain.add(fine.y.mul(.35))):null
    if(till){
      face=face.mul(till.oneMinus())
      deposit=deposit.max(till)
    }
    // On a sheltered bench the same soil that roots the short grass
    // also buries the gravel between shoots. Leave fresh falls on top.
    const turf=recipe.climate.alpine?high.mul(smoothstep(.18,.77,h.y.add(h.z).add(h.w).oneMinus())):null
    const alpine=turf?high.mul(turf.mul(.64).oneMinus()):high
    const broken=smoothstep(.13,.64,n.y.oneMinus().add(alpine.mul(.39)).add(coarse.x.mul(.24)))
      .mul(gravel.oneMinus()).mul(floor.mul(.85).oneMinus()).max(deposit)
    const slab=smoothstep(.13,.46,n.y.oneMinus().add(coarse.y.mul(.2)))
    const use=skipCovered||blocks?groundLayers(floor,fallen,gravel,broken,slab,face,d):null
    const common=[p,n,d,broad,coarse,fine,speck]
    const bed=where(use?.grass,BED,()=>grassBed(p,d,pat,high,turf,{broad,coarse,fine,speck},use?.grass,distant,n.y),
      {shared:[...common,use?.grass]})
    const moss=where(use?.forest,BED,()=>{
      const moss=material(forest,p.xz,X,Z,pat,use?.woods??floor.greaterThan(0))
      if(mask){
        const litter=use?.needles??fallen.greaterThan(0)
        const bed=material(layers.litter,p.xz,X,Z,pat,litter)
        if(layers.litter.grain){
          // Fine fibres and crumbling edges, sampled at a different size
          // within arm's reach. Keep the photographed needle lengths.
          const strength=smoothstep(.65,3.5,d).oneMinus()
          const st=p.xz.div(layers.litter.grain),needed=litter.and(d.lessThan(3.5))
          const texel=layerPair(layers.litter,st,needed,null,paired)
          const fibre=texel.diffuse.r
          const b=projectedSlope(texel.normal,X,Z)
          bed.c=bed.c.mul(mix(float(1),fibre.mul(3.9).add(.285).min(2.1),strength))
          bed.b=bed.b.add(vec4(b.xyz.mul(strength.mul(.52)),0))
        }
        moss.c=mix(moss.c,bed.c,fallen)
        moss.b=mix(moss.b,bed.b,fallen)
        if(forestCover)moss.c=moss.c.mul(mix(vec3(1),vec3(...forestCover.options.tint),overhead))
      }
      return moss
    },{shared:[...common,floor,fallen,overhead]})
    const stones=material(shore,p.xz,X,Z,pat,use?.stones??gravel.greaterThan(0).or(d.lessThan(16)))
    const bankLayer=sand&&!distant?sand(stones,p,d,gravel,speck):stones

    // Preserve the local sky contribution across the block's shader boundary.
    const outputs=cliffRelief||rock.shelfRelief&&!distant?{...ROCK,skyShift:'float'}:ROCK
    const outcrop=where(face.greaterThan(0),outputs,()=>rock.sample(p,n,d,face.greaterThan(0),noise,distant),{shared:[p,n,d,face]})
    const snow=vec3(.77,.82,.86).mul(coarse.x.mul(.16).add(1))
    const fragments=where(use?.debris,BED,()=>{
      const loose=material(talus,p.xz,X,Z,tilePattern(p.xz,58),use?.loose??broken.greaterThan(0))
      const crags=material(scree,p.xz,X,Z,tilePattern(p.xz,41),use?.crags??broken.greaterThan(0))
      const grainColour=mix(stones.c.mul(1.42),vec3(1),smoothstep(0,16,d))
      let debris=mix(loose.c,crags.c,slab).mul(mix(vec3(1),grainColour,.46))
      let rubble=mix(loose.b,crags.b,slab).add(vec4(stones.b.xyz.mul(smoothstep(16,2,d)),0))
      if(till){
        // Fragments of the beds above mixed with fine pale rock flour.
        // Keep the grain at its scanned scale. Use the broad values of
        // the debris for streaks of darker stone, without the vegetation.
        const band=mix(loose.c,crags.c,slab).dot(vec3(.32,.51,.17))
        const chalk=smoothstep(.19,.72,fine.y.mul(.42).add(coarse.y).add(.47))
        const tone=band.mul(2.51).add(.58).clamp(.46,1.59).mul(chalk.mul(.43).add(.76))
        const scars=mix(loose.b,crags.b,slab)
        const chips=sedimentBed({p,d,up:n.y,till,fine,speck,chalk,pat,scars,stones})
        debris=mix(debris,chips.c.mul(tone),till)
        rubble=mix(rubble,chips.b,till)
      }
      return {c:debris.mul(source),b:rubble}
    },{shared:[...common,slab,stones.c,stones.b,till,source]})
    const base=substrate(bed,[[moss,floor],[bankLayer,gravel],[fragments,broken]],accumulateSoil)
    const near=mix(base.colour,outcrop.colour.mul(tarnish),face)
    const detail=mix(base.slope,outcrop.slope,face)
    const roughness=float(.93).sub(gravel.mul(.18))
    const finish=!clear&&crust&&!distant?where(icy.greaterThan(0),CRUST,
      ()=>crust({p:p.xz,d,n:normalize(n),fine,speck,coarse,icy,snow,near,detail,roughness}),
      {instead:{colour:near,bump:detail,roughness},shared:[icy]}):null
    let colour=clear?near:finish?.colour??mix(near,snow,icy)
    let bump=clear?detail:finish?.bump??mix(detail,vec4(0,0,0,1),icy.mul(.94))
    let rough=clear?roughness:finish?.roughness??roughness.sub(icy.mul(.26))
    if(!clear&&snowDust){
      // Dust accumulates in melt runs. Dark mineral chips and a
      // damp, grey crust break up the retreating rim. Preserve the
      // colour of clean snow and the relief of exposed gravel.
      const stain=snowDust.mul(icy)
      const ridges=fine.y.mul(.31).add(speck.x.mul(.37))
      const wash=stain.mul(ridges.add(1.08)).clamp()
      const grit=smoothstep(.39,.76,wash.add(speck.y.mul(.3)))
      const wet=wash.mul(.92)
      let clods=grit.mul(wash)
      if(!distant){
        const needed=stain.greaterThan(0).and(d.lessThan(19))
        const gritAt=w=>layerSample(node,p.xz.div(periods*w),needed).xz.sub(.5)
        const dirt=gritAt(.026),bits=gritAt(.006)
        const flecks=dirt.x.mul(.68).add(bits.y.mul(.91)).sub(speck.x.mul(.22))
        const pepper=smoothstep(.26,.48,flecks.add(wash.mul(.26)))
        clods=clods.max(pepper.mul(stain.mul(2.63).clamp()).mul(smoothstep(19,4,d)))
      }
      colour=mix(colour,vec3(.101,.122,.131),wet)
      colour=mix(colour,near.mul(.65),clods)
      bump=mix(bump,detail,clods)
      rough=mix(rough,float(.57),wet)
    }
    let response
    if(!clear&&glacier){
      const surface=glacierSurface({p,n:normalize(n),d,climate:recipe.climate,datum:recipe.datum,glacier,
        broad,coarse,colour,bump,rough,distant})
      colour=surface.colour
      bump=surface.bump
      response=surface.response
      rough=surface.rough
    }
    const bend=mix(float(1),float(.72),smoothstep(120,650,d))
    const shift=outcrop.skyShift?.mul(clear?face:face.mul(icy.oneMinus()))
    const materialNodes={
      ...response,colorNode:colour,
      ...rockAmbient(shift),
      normalNode:projectedNormal(vec4(bump.xyz.mul(bend),bump.w),normalize(n)),
      roughnessNode:rough
    }
    if(contact&&!distant){
      // A ground receiver sees less open sky close to the foot of a
      // stone. The tightest gaps also hold darker grains and damp sand.
      const seen=contact.sediment&&till?contact.read(p,gravel,till.mul(icy.oneMinus())):contact.read(p,gravel)
      materialNodes.aoNode=(materialNodes.aoNode??float(1)).mul(seen.mul(.88).oneMinus())
      materialNodes.colorNode=colour.mul(seen.mul(.58).oneMinus())
    }
    if(forestCover)materialNodes.aoNode=(materialNodes.aoNode??float(1))
      .mul(overhead.mul(forestCover.options.shade).oneMinus())
    return bank?bank.coat(materialNodes,p,gravel,transformNormalToView(n)):materialNodes
  }
  if(recipe.climate.alpine&&layers.turf)shade.turf=(p,weight)=>{
    const q=p.xz
    const sample={broad:noise(q,57),coarse:noise(q,7.6),fine:noise(q,1.27),speck:noise(q,.18)}
    const live=weight.greaterThan(0)
    return grassBed(p,positionView.length(),tilePattern(q,1.63),float(1),live.select(float(1),float(0)),sample,live,false,normalWorldGeometry.y)
  }
  // Project the veins across adjacent facets on the underlying slope.
  // Turn the projection for the underside of a lip. Light individual
  // chips with their actual shape, including as they retract.
  shade.cliff=(position,base,face)=>{
    // Keep the grain on the slope through modest turns. Only take
    // the face direction outright as the lip turns underneath.
    const turn=smoothstep(aligned?.02:.29,aligned?.63:.82,base.dot(face)).oneMinus()
    const project=normalize(mix(base,face,turn))
    // A shared slope can face the sun even on the underside. Move the
    // lighting normal onto the actual face by 30 degrees below horizontal.
    const lightTurn=aligned?mix(float(1),turn,smoothstep(-.5,0,face.y)):turn
    const normal=normalize(mix(base,face,lightTurn.mul(.54).add(.46)))
    // Smooth projection can point up even where the lip turns under.
    // Limit exposure to the sky using the actual face as well.
    const up=project.y.min(face.y.add(.04))
    const outcrop=rock.sample(position,project,positionView.length(),bool(true),noise,false,{
      up,normal,aligned,face:shelfProjection==='normal'?null:face,
      flecks:shelfProjection==='mineral'?grainMap:null
    })
    return {colorNode:outcrop.colour,
      normalNode:projectedNormal(outcrop.slope,normal),roughnessNode:float(.93),
      ...rockAmbient(outcrop.skyShift)}
  }
  // The wall and its raised folds share the same solid material, so
  // inclusions carry around the lip. Turn the shading normal on a sharp
  // underside while retaining the smooth shape on rounded surfaces.
  if(glacierSurface)shade.ice=(p,base,face)=>{
    const turn=smoothstep(.24,.79,base.dot(face)).oneMinus()
    const n=normalize(mix(base,face,turn.mul(.92).add(.08)))
    const coarse=noise(p.xz,7.6)
    const surface=glacierSurface({p,n,d:positionView.length(),climate:recipe.climate,datum:recipe.datum,
      all:true,glacier:float(1),broad:noise(p.xz,57),coarse,colour:vec3(.77,.82,.86).mul(coarse.x.mul(.16).add(1)),
      bump:vec4(0,0,0,1),rough:float(.67)})
    return {...surface.response,colorNode:surface.colour,normalNode:projectedNormal(surface.bump,n),
      // Do not let a grain in the normal map move a grazing receiver
      // back through the ice. Start 5 mm out along the untextured fold.
      receivedShadowPositionNode:p.add(normalize(mix(base,face,.36)).mul(.005)),
      roughnessNode:surface.rough,...(skyView?{aoNode:skyView.pow(1.75)}:{})}
  }
  if((recipe.climate.glaciers?.moraine||recipe.range.talus?.depth)&&layers.till)shade.sediment=true
  if(recipe.climate.glaciers?.moraine&&recipe.climate.drifts?.dust)shade.snowDust=true
  // Both resident pages must be clear of frozen ground and sediment.
  // Rock and grass can still mix, as can soil, needles and loose stone.
  if(splitSnow)shade.absent={channel:2,sediment:true,sample:inputs=>shade(inputs,false,true)}
  if(splitRock)shade.distant={from:rock.from,sample:inputs=>shade(inputs,true)}
  shade.shelfRelief=rock.shelfRelief
  shade.dispose=()=>{rock.dispose();glacierSurface?.dispose();map?.dispose()}
  return shade
}
