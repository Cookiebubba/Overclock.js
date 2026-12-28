import {valleyField,valleyFog} from './fog-terrain.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { Fn, If, Loop, float, vec2, vec3, vec4, texture, texture3D, screenUV, positionView, uniform,
  smoothstep, mix } from "../node_modules/three/build/three.tsl.js"
import {aerosols} from './aerosols.js'
import { volumeGrid } from './volume-grid.js'
import { opening } from './indirect.js'
import {smokeDetail} from './smoke-detail.js'
import {mistFlow} from './mist-flow.js'
import {plumes} from './hearth.js'

// Quadratic Z slices allocate the finest samples to the street immediately
// around the eye. The first slice holds zero radiance and full transmittance.
export const fogRange=68
export const sliceDistance=(slice,slices)=>fogRange*(slice/(slices-1))**2

export function atmosphere({terrain,shelter,forestCover,sunbeam,bounds,local,lights,controls,noise,clock,gi,dome,roof,limits,channel,own,ultra}){
  const [w,h,slices]=ultra?[192,108,64]:[144,81,48]
  const grid=volumeGrid(w,h,slices,own)
  const [left,right,z0,z1]=limits??[-50,50,-50,50]
  const lens=uniform(new T.Vector4())
  const world=uniform(new T.Matrix4())
  const active=uniform(0),view=uniform(0),slice=uniform(0),coarse=uniform(0)
  const valley=!channel&&!forestCover?valleyField(terrain):null
  if(valley)own(valley)
  const flow=mistFlow({limits,noise,roof,own,ultra,channel})
  const smoke=plumes(limits,noise,clock,controls,own)
  const depth=k=>k.div(slices-1).pow(2).mul(fogRange)
  const light=grid.stage(Fn(()=>{
    const cell=grid.cell().toVar()
    const footprint=mix(cell.xy.add(.5),cell.xy.div(2).floor().mul(2).add(1),coarse)
    const coord=footprint.div(vec2(w,h))
    const ray=vec3(coord.sub(.5).mul(vec2(2,-2)).add(lens.zw).div(lens.xy),-1)
    const start=depth(cell.z.sub(1).max(0)),end=depth(cell.z)
    const p=world.mul(vec4(ray.mul(start.add(end).mul(.5)),1)).xyz.toVar()
    const st=p.sub(vec3(...bounds.min)).div(vec3(...bounds.extent))
    const probe=texture3D(local.value,st).level(0).toVar()
    const wind=p.xz.mul(.083).add(p.y.mul(vec2(.047,.091))).add(clock.mul(vec2(.004,-.009)))
    const shape=texture(noise,wind).level(0)
    const swirl=texture(noise,p.xz.mul(.17).sub(p.y.mul(.143)).add(shape.r.mul(.11)).add(clock.mul(.007))).level(0)
    const billow=smoothstep(.3,.69,shape.r.mul(.71).add(swirl.r.mul(.29)))
    const datum=p.y.max(-2).mul(-.63).exp()
    const q=p.xz.sub(vec2(left,z0)).div(vec2(right-left,z1-z0))
    const layer={}
    const bank=valleyFog(valley,p,q,datum,controls.terrainFog,layer)
    // The street layer is calibrated at street height. Extending its
    // exponential down to the bed fills a sunken channel with blue fog.
    // Blend to a thinner, sheltered layer near the mean water level.
    let canal=float(0)
    if(channel){
      const inside=p.x.sub(channel.left).min(float(channel.right).sub(p.x))
        .min(p.z.sub(channel.start)).min(float(channel.end).sub(p.z))
      canal=smoothstep(-1.25,.31,inside).mul(smoothstep(.85,2.6,p.y.sub(channel.level)).oneMinus())
        .mul(controls.channelMist).mul(controls.water).toVar()
    }
    const street=bank.mul(billow.mul(.044).add(.003)).mul(controls.heightFog).mul(canal.mul(.73).oneMinus())
    // A low sheet of spray stays close to the exposed surface. Use the
    // roof raster to reject covered streets and the water level for the
    // river under bridges. Curl the top edge with two moving wind fields.
    const vapor=float(0).toVar()
    If(controls.groundMist.greaterThan(0).and(p.y.lessThan(5)),()=>{
      const edge=q.min(q.oneMinus())
      const inside=smoothstep(.001,.039,edge.x.min(edge.y))
      // Below the roof atlas floor its open texels all decode to -5 m.
      // Keep roof rejection on covered ground and move both the vapour
      // sheet and its advected density onto the surveyed valley floor.
      const roofY=roof.sample(q).level(0).r.mul(255/7).sub(5).toVar()
      const top=valley?mix(roofY,layer.datum,layer.weight).toVar():roofY
      const river=channel?smoothstep(0,.95,p.x.sub(channel.left).min(float(channel.right).sub(p.x)))
        .mul(smoothstep(0,.34,p.z.sub(channel.start).min(float(channel.end).sub(p.z)))).mul(controls.water):float(0)
      const land=controls.wetness.mul(smoothstep(.65,2.1,roofY).oneMinus())
      const surface=mix(top,float(channel?.level??0),river)
      const gap=p.y.sub(surface).toVar()
      const ground=p.xz.add(surface.mul(vec2(.61,.83)))
      const macro=texture(noise,ground.mul(.081)).level(0)
      const small=texture(noise,ground.mul(.267).add(.246)).level(0)
      const pool=smoothstep(.405,.69,macro.r.mul(.72).add(small.r.mul(.22)).add(macro.g.mul(.18)))
      const moisture=land.mul(pool.mul(.68).add(.32)).max(river)
      const water=valley?moisture.mul(layer.weight.mul(layer.water.mul(.31).add(.54)).oneMinus()):moisture
      const eddy=texture(noise,p.xz.mul(.136).add(p.y.mul(vec2(.31,-.51))).add(clock.mul(vec2(.023,-.013)))
        .add(shape.rg.mul(.21))).level(0)
      const curls=smoothstep(.275,.766,billow.mul(.46).add(eddy.r.mul(.42)).add(eddy.g.mul(.24)))
      const gust=smoothstep(.41,.775,eddy.r.mul(.61).add(shape.r.mul(.21)).add(eddy.g.mul(.18)))
      const rise=curls.mul(.81).add(.135).mul(river.mul(.9).add(1))
        .mul(mix(1,gust.mul(.19).add(.178),canal))
      const height=smoothstep(-.19,.05,gap).mul(smoothstep(.02,1,gap.div(rise)).oneMinus())
      // Keep sight lines through the water arches. Denser banks remain
      // in drifting plumes and at the spray on the wheel's exit side.
      const wake=controls.breakers.mul(controls.riverFlow).mul(river)
      let spray=float(0)
      for(const wheel of channel?.wheels??[]){
        const exit=Math.sqrt(Math.max(0,wheel.radius**2-(wheel.y-channel.level)**2))
        const xz=vec2(wheel.x-exit*Math.sin(wheel.angle),wheel.z-exit*Math.cos(wheel.angle))
        const plume=p.xz.sub(xz).add(eddy.rg.sub(.5).mul(.54))
        const fade=smoothstep(.22,wheel.width*.72+.73,plume.length()).oneMinus()
        spray=spray.max(fade.mul(smoothstep(.08,.92,gap).oneMinus()))
      }
      const open=curls.pow(3).mul(.47).add(.21).add(spray.mul(1.13))
      const drifting=height.mul(curls).mul(water).mul(inside).mul(river.mul(.035).add(.31)).mul(mix(1,open,wake))
      const blown=spray.mul(curls).mul(wake).mul(.052).mul(smoothstep(-.13,.046,gap))
      const base=drifting.mul(mix(1,gust.mul(.68).add(.25),canal)).add(blown.mul(canal))
      vapor.assign(flow.vapor(q,gap,shape,eddy,river,water,inside,base,top,p.y))
    })
    const altitude=p.y.sub(4).max(0).mul(-.134).exp()
    const structure=mix(1,billow.mul(.62).add(.433),sunbeam.available)
    const density=forestCover?controls.fog.mul(.009).mul(altitude.max(.085)).add(street.mul(.12)):
      controls.fog.mul(.0067).mul(altitude).add(street).mul(structure)
    const length=end.sub(start).mul(ray.length()).toVar()
    const dir=world.mul(vec4(ray,0)).xyz.normalize()
    const sun=vec3(-.56,.6,.57).normalize()
    const mu=dir.dot(sun)
    // Forward scattering in suspended droplets. Project a drifting cloud
    // shadow along the same incident ray as the directional visibility bake.
    const phase=mu.mul(-1.26).add(1.3969).max(.12).pow(-1.5).mul(.6031)
    const intercept=p.xz.sub(sun.xz.mul(p.y.div(sun.y)))
    const cloud=texture(noise,intercept.mul(.039).add(clock.mul(.0016))).level(0)
    const clear=smoothstep(.46,.69,cloud.r.mul(.81).add(cloud.g.mul(.19)))
    const beam=mix(.4,clear.mul(1.52).add(.085),controls.lightShafts)
    const ambient=mix(vec3(.22,.32,.46),vec3(.013,.041,.083),controls.twilight)
    const visible=shelter.sunAt(p,dir,length,probe.g).toVar()
    const access=shelter.skyAt(p,probe.r).toVar()
    const sky=ambient.mul(probe.r.mul(.71).add(.29)).mul(access)
    const moon=vec3(.087,.196,.343).mul(phase.mul(.38).add(.29).min(1.76)).mul(beam).mul(visible).mul(controls.sun)
    const width=end.mul(2/h).div(lens.y).mul(coarse.add(1))
    const {incident:localLight,forward}=lights.fogLight(p,controls.spellScattering.mul(.91),
      dir,length,width,controls.dropletScattering)
    const intensity=forward.r.max(forward.g).max(forward.b)
    const corona=forward.mul(controls.wetness.mul(.136).add(.154)).div(intensity.mul(.021).add(1))
    const droplets=corona.mul(density.add(vapor.mul(.155))).toVar()
    const diffuse=gi.sample(p).rgb.mul(controls.dynamicGI).mul(.081)
    const peak=localLight.r.max(localLight.g).max(localLight.b)
    const luminous=localLight.mul(.21).div(peak.mul(.14).add(1))
    const key=vec3(...opening).normalize()
    const keyUV=p.xz.sub(key.xz.mul(p.y.div(key.y)))
    const shade=texture(noise,keyUV.mul(.067).sub(clock.mul(.002))).level(0)
    const gaps=smoothstep(.45,.68,shade.r.mul(.74).add(shade.g.mul(.26)))
    const alignment=dir.dot(key).max(0).pow(9).mul(1.56).add(.21)
    const incoming=dome.through(p)
    const dusk=mix(vec3(.46,.81,1.23),vec3(2.18,1.22,.79).mul(incoming.mul(.93).add(.215)),controls.volumetricClouds)
    const projection=shelter.duskAt(p,dir,length,sunbeam.scatter(p,dir,length,gi.openingAt(p)),controls.twilight)
    const grazing=dir.dot(key).clamp()
    const warm=vec3(1.,.478,.227).mul(incoming.mul(.83).add(.116))
    const hot=warm.mul(grazing.pow(14).mul(2.3).add(grazing.pow(4).mul(.816)).add(.265))
      .mul(mix(.065,1.8,gaps)).mul(billow.mul(.51).add(.74))
      .mul(mix(1.27,.54,smoothstep(4.,12.,p.y)))
    const direct=aerosols({enabled:controls.aerosols.mul(sunbeam.available),dome,clock,
      controls,p,dir,key,street,altitude,billow,warm,gaps,hot})
    const shaft=mix(dusk.mul(alignment).mul(gaps),direct,sunbeam.available).mul(projection)
      .mul(controls.lightShafts).mul(controls.sun).mul(controls.twilight)
    let directLight=moon,ambientLight=sky,transmission=visible
    if(forestCover){
      // Project toward the same directional source as the local cascade.
      // Coverage tapers above the spruce crowns and at the edge of the field.
      const uv=intercept.sub(vec2(0,144)).div(512).add(.5)
      const edge=uv.min(uv.oneMinus())
      const canopy=texture(forestCover.map,uv).level(0).r
      const weight=smoothstep(.01,.06,edge.x.min(edge.y)).mul(smoothstep(11,28,p.y).oneMinus())
        .mul(forestCover.enabled).mul(controls.lightShafts)
      const opening=mix(canopy.oneMinus(),visible,shelter.direct)
      const scatter=opening.mul(phase.mul(1.15).add(.127)).mul(controls.sun)
        .mul(mix(.42,1.15,swirl.g)).mul(controls.twilight.oneMinus())
      directLight=mix(moon,vec3(1,.662,.327).mul(scatter),weight)
      ambientLight=mix(sky,sky.mul(.316),weight)
      transmission=mix(visible,opening,weight)
    }
    const scattering=ambientLight.add(directLight).add(luminous).add(diffuse).add(shaft).toVar()
    const irradiance=sky.mul(2.15).add(moon).add(shaft.div(shaft.mul(sunbeam.available).mul(.74).add(1))).add(diffuse)
      .add(localLight.mul(.33).div(peak.mul(.024).add(1))).toVar()
    const injected=lights.volumes.inject(noise,p,dir,length,irradiance)
      .add(smoke.inject(p,dir,length,irradiance)).toVar()
    const extinction=density.add(vapor).add(injected.a).toVar()
    const alpha=extinction.mul(length).clamp(0,12).negate().exp().oneMinus()
    const still=vec3(.071,.106,.134).add(irradiance.mul(.32)).add(shaft.mul(.105))
    // Local droplets sit in the cool occluded skylight. Keep their forward
    // response to the low sun, and let warm lamps take over in the shade.
    const low=vec3(.026,.047,.063).mul(probe.r.mul(.75).add(.48))
      .add(irradiance.mul(.534)).add(diffuse.mul(.84)).add(shaft.mul(.085))
    const veil=mix(still,low,flow.active)
    const radiance=scattering.mul(density).add(droplets).add(veil.mul(vapor)).add(injected.rgb).div(extinction.max(.000001))
    const result=vec4(radiance.mul(alpha),alpha).toVar()
    If(view.equal(2),()=>{result.rgb.assign(directLight.add(shaft).mul(alpha))})
    If(view.equal(3),()=>{result.rgb.assign(ambientLight.mul(alpha))})
    If(view.equal(4),()=>{result.rgb.assign(vec3(alpha))})
    If(view.equal(5),()=>{result.assign(vec4(vec3(transmission),1))})
    If(view.equal(6),()=>{result.assign(vec4(vec3(access),1))})
    return result
  })())
  const integrate=grid.stage(Fn(()=>{
    const cell=grid.cell().toVar()
    const column=vec4(0).toVar()
    Loop({start:1,end:cell.z.toInt(),condition:'<=',type:'int'},({i})=>{
      const sample=grid.load(light.texture,vec3(cell.xy,i.toFloat()))
      column.addAssign(sample.mul(column.a.oneMinus()))
    })
    If(view.equal(5).or(view.equal(6)),()=>{column.assign(grid.load(light.texture,vec3(cell.xy,slice)))})
    return column
  })())
  const far=grid.sample(integrate.texture,vec3(screenUV.mul(vec2(w,h)).sub(.5),slices-1))
  function aerial(viewDepth){
    const z=viewDepth.div(fogRange).clamp().sqrt().mul(slices-1)
    return grid.sample(integrate.texture,vec3(screenUV.mul(vec2(w,h)).sub(.5),z))
  }
  const detail=smokeDetail({clock,own,gi,sunbeam,dome,lights,controls,aerial,ultra})
  const lookup=Fn(()=>{
    const z=positionView.z.negate().div(fogRange).clamp().sqrt().mul(slices-1)
    return grid.sample(integrate.texture,vec3(screenUV.mul(vec2(w,h)).sub(.5),z))
  })()
  return {
    view,active,lookup,far,flow,plumes:detail.draw,
    hearths(list){smoke.setup(list);detail.setup(list)},
    draw(r,camera,s){
      coarse.value=+(s.fogView===8)
      view.value=coarse.value?1:s.fogView??0
      slice.value=Math.round(Math.min(slices-1,Math.max(1,s.fogSlice??24)))
      const e=camera.projectionMatrix.elements
      world.value.copy(camera.matrixWorld)
      lens.value.set(e[0],e[5],e[8],e[9])
      light.draw(r)
      integrate.draw(r)
      active.value=1
    }
  }
}
