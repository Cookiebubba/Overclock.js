import {vec2,vec3,vec4,float,mix,smoothstep,positionView,transformNormalToView} from "../../node_modules/three/build/three.tsl.js"
import {subsurface} from '../render/subsurface.js'
import {dielectric} from '../render/dielectric.js'
import {layerSample} from '../render/layer-sample.js'
import {inBlock} from '../render/in-block.js'
import {iceVolume} from './ice-volume.js'

export function iceFinish(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid ice surface')
  const {scale=1,relief=1,dust=1,ior=1.31,scatter=.68,spread=.46,penetration=[.47,1.54,2.07],
    frost=[.56,.64,.68],clear=[.087,.322,.415]}=input
  const triple=(v,min,max)=>Array.isArray(v)&&v.length===3&&Array.from(v).every(x=>Number.isFinite(x)&&x>=min&&x<=max)
  if(![scale,relief,dust,ior,scatter,spread].every(Number.isFinite)||
    ior<1||ior>2||scatter<0||scatter>1||spread<0||spread>3||!triple(penetration,.01,16)||
    scale<.5||scale>2||relief<0||relief>3||dust<0||dust>2||
    !triple(frost,0,1)||!triple(clear,0,1))throw RangeError('Invalid ice surface')
  return {scale,relief,dust,ior,scatter,spread,penetration:[...penetration],frost:[...frost],clear:[...clear]}
}

const PARTS={colour:'vec3',bump:'vec4',rough:'float',clean:'float',clarity:'float',dirt:'float'}

// blocks: work the ice out only in blocks of pixels that show some of it.
export function glacierMaterial(settings,noise,blocks=false){
  const options=iceFinish(settings)
  const field=iceVolume(noise.map)
  function sheet({p,n,d,climate,datum,glacier,broad,coarse,colour,bump,rough,distant}){
    const visible=glacier.greaterThan(0)
    const U=vec3(.8,0,.6),V=vec3(-.6,0,.8),Y=vec3(0,1,0)
    const x=p.dot(U),z=p.dot(V),point=vec3(x,p.y,z)
    // Derivatives in view space keep the footprint precise on a
    // distant mountain. Fade each frequency as its facets fall below
    // one pixel. Every scale has relief in all three dimensions.
    const span=positionView.dFdx().length().max(positionView.dFdy().length())
    function solid(q,m){
      const size=m*options.scale
      const weight=smoothstep(size*.09,size*.39,span).oneMinus()
      return field.sample(q,size,weight,visible)
    }
    const flat=(uv,m)=>layerSample(noise.node,uv.div(noise.periods*m),visible)
    const line=climate.snowLine+climate.glaciers.balance+datum
    const melt=smoothstep(line-190,line+290,p.y.add(broad.y.mul(198))).oneMinus()
    const edge=smoothstep(.022,.46,glacier)
    const rim=smoothstep(.29,1,glacier).oneMinus()
    // Thin beds of grit are folded into the ice. Break them up at
    // the melting surface and catch fragments between the lobes.
    const mark=p.y.add(z.mul(.133)).sub(x.mul(.036)).add(broad.y.mul(17.21)).add(coarse.x.mul(3.83))
    const sheet=vec2(z.add(x.mul(.63)),mark)
    const roll=flat(sheet.mul(vec2(.26,.76)),6.83)
    const streak=flat(sheet.add(roll.xz.mul(5.35)).mul(vec2(.218,1)),1.83)
    const folds=roll.r.sub(.5).add(broad.x.mul(.76)).add(coarse.y.mul(.66))
    const vein=streak.r.add(streak.b.mul(.48)).sub(.74)
    const face=solid(point,5.35)
    const swept=point.mul(vec3(.97,.64,1.21)).add(face.xyz.mul(.59))
    const flake=solid(swept,.82)
    const band=sheet.mul(vec2(.27,.78)).add(roll.zx.mul(2.13)).add(streak.xz.mul(.64))
    const wrinkle=flat(band.add(face.zw.mul(.72)).add(flake.xw.mul(.18)),.43)
    const lineOfGrit=wrinkle.r.sub(.5).add(vein.mul(.17)).add(flake.a.mul(.31))
    const trail=smoothstep(.016,.148,lineOfGrit.abs()).oneMinus().mul(smoothstep(.007,.076,span).oneMinus())
    const lens=wrinkle.b.sub(.5).mul(.37).add(streak.r.sub(.5)).add(face.a.mul(.29))
    const split=smoothstep(.086,.727,n.y.oneMinus().add(folds.mul(.31)).add(vein.mul(.37)).add(face.a.mul(.26)))
    const exposed=split.max(melt.mul(.92)).max(rim.mul(.8))
    const broken=edge.mul(exposed.mul(.925).add(.075))
    let slope=face.xyz.mul(.39).add(flake.xyz.mul(.56))
    let clarity=split.mul(.64).add(folds.mul(.36)).sub(lens.mul(.56))
      .sub(face.a.mul(.42)).sub(flake.a.mul(.37)).add(.103)
    let dust=folds.mul(.68).add(vein.mul(.34)).add(rim.mul(.37)).add(melt.mul(.14))
      .add(trail.mul(.205)).sub(face.a.mul(.37)).sub(flake.a.mul(.38))
    let chalk=flake.a.mul(.25).add(face.a.mul(.26)).add(lens.mul(.23))
    let fissure=float(0),crust=float(0),sand=float(0)
    if(!distant){
      const here=smoothstep(86,178,d).oneMinus()
      const close=smoothstep(14,32,d).oneMinus()
      const hand=smoothstep(.00042,.0039,span).oneMinus().mul(close)
      const pocket=solid(swept.add(flake.xyz.mul(.103)),.182)
      const peel=solid(point.add(pocket.xyz.mul(.029)),.044)
      const crystal=solid(point.add(peel.xyz.mul(.0058)),.0097)
      const sugar=solid(point,.0034)
      const pores=crystal.a.mul(.73).add(sugar.a.mul(.62)).mul(close)
      const chips=pocket.a.mul(.78).add(peel.a.mul(.68))
      const fine=crystal.xyz.mul(.74).add(sugar.xyz.mul(.57)).mul(close)
      const local=pocket.xyz.mul(.98).add(peel.xyz.mul(.82)).add(fine)
      // Hairline flaws run in inclined planes. Interrupt them at the
      // edge of each cloudy lens and let the finest grit cluster there.
      const axis=x.mul(.73).add(z.mul(.61)).sub(p.y.mul(.126))
      const rise=p.y.mul(.87).sub(x.mul(.61)).add(z.mul(.57))
      const warped=vec2(axis,rise).add(flake.xy.mul(.059)).add(pocket.zw.mul(.018))
      const flaw=layerSample(noise.node,warped.div(noise.periods*.123),visible.and(d.lessThan(32)))
      const seam=smoothstep(.604,.881,flaw.g.add(flaw.r.mul(.135)))
      const interior=smoothstep(-.23,.27,lens.sub(pocket.w.mul(.21)))
      fissure=seam.mul(interior).mul(close).mul(smoothstep(.001,.011,span).oneMinus())
      const grains=sugar.a.mul(.94).add(crystal.a.mul(.81)).add(peel.a.mul(.36))
      const flecks=smoothstep(.26,.72,grains.negate())
      sand=flecks.mul(flecks).mul(hand).mul(smoothstep(-.074,.613,dust).mul(.76).add(.24))
      crust=smoothstep(-.26,.165,grains.add(lens.mul(.26))).sub(.47).mul(hand)
      const pitted=smoothstep(-.28,.35,lens.add(vein.mul(.27))).mul(.73).add(.46)
      slope=slope.add(local.mul(here.mul(pitted)))
      chalk=chalk.add(chips.mul(.34).add(pores.mul(.24)).mul(here)).add(crust.mul(.34))
      clarity=clarity.sub(chips.mul(.42).add(pores.mul(.28)).mul(here))
      dust=dust.sub(chips.mul(.42).add(pores.mul(.82)).mul(here)).add(fissure.mul(.28))
    }
    const loose=smoothstep(.493,.774,dust).mul(melt.mul(.64).add(.36))
    const dirt=loose.add(sand).mul(options.dust).min(1)
    const base=mix(vec3(...options.frost),vec3(...options.clear),clarity.clamp().mul(smoothstep(12,270,d).mul(-.36).add(1)))
    const bright=chalk.add(.968).sub(trail.mul(.097)).sub(fissure.mul(.38)).clamp(.36,1.45)
    const ice=mix(base.mul(bright).min(.97),vec3(.031,.03,.029),dirt)
    const lateral=U.mul(slope.x).add(Y.mul(slope.y)).add(V.mul(slope.z))
    // When a pixel covers multiple chips, keep their spread of
    // normals in the width of the highlight as they fade away.
    const wet=float(.59).sub(clarity.clamp().mul(.186)).sub(melt.mul(.066))
      .add(dirt.mul(.4)).add(crust.mul(.24)).clamp(.194,.96)
    const grain=smoothstep(.001,.048,span).mul(.217).add(.321)
    const shine=wet.max(grain)
    return {colour:mix(colour,ice,broken),bump:mix(bump,vec4(lateral.mul(options.relief),1),broken),
      rough:mix(rough,shine,broken),clean:broken.mul(dirt.oneMinus()),clarity,dirt}
  }
  // all: it is ice all over, and there is no block without it.
  function shade(input){
    const {n,d,glacier,colour,bump,rough,distant,all}=input
    const parts=blocks&&!all?inBlock(glacier.greaterThan(0),PARTS,()=>sheet(input),
      {instead:{colour,bump,rough},shared:[glacier,d]}):sheet(input)
    const {clean,clarity,dirt}=parts,response=dielectric(options.ior,clean)
    if(options.scatter&&!distant){
      const depth=clarity.clamp().mul(.83).add(.45).mul(dirt.mul(.78).oneMinus())
      const length=vec3(...options.penetration).mul(depth)
      const share=clean.mul(options.scatter).mul(smoothstep(96,160,d).oneMinus())
      const exit=transformNormalToView(n)
      Object.assign(response,subsurface(length,share,exit,options.spread?float(options.spread):null))
      // What its light needs of it (render/material-record.js).
      response.carried=[[clean,'unit'],[depth,'half'],[exit,'direction']]
    }
    else response.carried=[[clean,'unit']]
    return {colour:parts.colour,bump:parts.bump,rough:parts.rough,response}
  }
  shade.dispose=field.dispose
  return shade
}
