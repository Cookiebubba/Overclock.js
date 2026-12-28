import {Fn,If,int,float,vec2,vec3,vec4,cameraPosition,positionWorld,normalWorldGeometry,uv,
  texture,smoothstep,mix,sin} from "../node_modules/three/build/three.tsl.js"
import * as T from "../node_modules/three/build/three.webgpu.js"
import {layered} from './relief.js'
import {walls} from './atelier.js'

// A closed facade gets an interior, with no extra submissions. Reconstruct
// the aperture in metres, then intersect the view ray with the enclosing
// walls. Explicit levels avoid derivatives in non-uniform control flow.
export function interiors({noise,controls,clock,own,maps,quality}){
  const size=typeof OffscreenCanvas==='undefined'?1:quality==='low'||quality==='medium'?512:2048
  let atlas=maps?.[0]
  function roomTexture(){
    if(atlas)return atlas
    atlas=own(new T.DataTexture(size===1?new Uint8Array(4):new Uint8Array(walls(size)),size,size))
    atlas.magFilter=T.LinearFilter
    atlas.minFilter=T.LinearMipmapLinearFilter
    atlas.generateMipmaps=true
    atlas.needsUpdate=true
    return atlas
  }
  const footprint=maps?.width?.isNode?maps.width.div(5500):(atlas?.image.width??size)/5500
  return function room(id,opt,offset){
    const enabled=opt?controls.windowInteriors:controls.windowInteriors.mul(id.greaterThanEqual(70).and(id.lessThan(78)).toFloat())
    const aperture=offset?offset.xy:opt?uv().sub(.5).mul(vec2(opt.width,-opt.height)):
      vec2(uv().x.sub(uv().x.div(4).round().mul(4)),uv().y)
    const inhabited=opt?float(+opt.lit):id.lessThan(74).toFloat()
    return Fn(()=>{
      const result=vec4(0).toVar()
      If(enabled.greaterThan(0),()=>{
        const eye=cameraPosition.sub(positionWorld).toVar()
        const dir=eye.normalize()
        const n=normalWorldGeometry.normalize()
        const horizontalN=vec3(n.z,0,n.x.negate())
        const right=horizontalN.div(horizontalN.length().max(.0001))
        const center=positionWorld.sub(right.mul(aperture.x)).sub(vec3(0,aperture.y,0))
        const seed=texture(noise,center.xz.mul(.082).add(center.y.mul(.13))).level(2).rgb.toVar()
        const distance=eye.length()
        const glazing=texture(noise,aperture.mul(.324).add(seed.rg)).level(distance.mul(.083).min(4)).toVar()
        const fogged=glazing.b.mul(.44).add(glazing.g.mul(.22)).add(.05)
        const wave=glazing.rg.sub(.5).mul(controls.wetness.mul(.044).add(.019))
        const cosine=dir.dot(n).abs().clamp(.035,1)
        const slope=vec2(dir.dot(right),dir.y).negate().div(cosine).add(wave).toVar()
        const size=vec2(opt?Math.max(1.6,opt.width*.72):1.6,opt?Math.max(1.3,opt.height*.72):1.3)
        const deep=opt?float(opt.depth):seed.b.mul(1.4).add(2.04)
        const far=size.sub(aperture.mul(slope.sign())).div(slope.abs().max(.0001))
        const t=far.x.min(far.y).min(deep).max(0).toVar()
        const hit=vec3(aperture.add(slope.mul(t)),t).toVar()
        const p=vec3(hit.xy.div(size),t.div(deep).mul(2).sub(1))
        const side=far.x.lessThanEqual(far.y).and(far.x.lessThan(deep))
        const horizontal=far.y.lessThan(far.x).and(far.y.lessThan(deep))
        const coords=vec2(side.select(p.z,p.x),horizontal.select(p.z,p.y).negate())
        const library=seed.g.greaterThan(.53)
        const board=horizontal.select(vec2(1,1),side.select(vec2(0,1),vec2(library.toFloat(),0)))
        const level=distance.add(t).mul(footprint).div(cosine.max(.3)).max(1).log2().add(.69).min(5.6)
        const st=coords.mul(.5).add(.5).clamp(.016,.984).add(board).mul(.5)
        const finish=maps?layered((maps.read?maps.read(0,st):texture(atlas,st)).depth(int(14)).level(level)).rgb:texture(roomTexture(),st).level(level).rgb
        const wall=finish.max(.002).pow(1.5)
        const flicker=clock.mul(4.3).add(seed.b.mul(54))
        const pulse=sin(flicker).mul(.034).add(sin(flicker.mul(2.87)).mul(.022)).add(.99)
        const fire=vec3(seed.r.sub(.5).mul(1.6),seed.g.mul(.6).sub(.22),deep.mul(.55)).toVar()
        const falloff=hit.sub(fire).length().pow(2).mul(.87).add(.4).reciprocal()
        const tint=mix(vec3(1,.213,.044),vec3(1,.52,.197),seed.b)
        const inhabitedRoom=offset?seed.g.mul(9.29).add(seed.r.mul(7.67)).fract()
          .lessThan(opt.occupancy).toFloat().mul(opt.brightness).mul(controls.twilight):inhabited
        const flame=inhabitedRoom.mul(controls.lanterns).mul(pulse).mul(seed.r.mul(1.05).add(.58))
        const radiance=tint.mul(flame)
        const lime=wall.mul(falloff.mul(3.41).add(.29)).add(fogged.mul(.52))
        // A suspended lamp between the eye and the far wall. The frame
        // masks the light from the wick. Falloff stays in the room.
        const q=aperture.add(slope.mul(fire.z)).sub(fire.xy)
        const radial=q.mul(vec2(1,.81)).length()
        const lamp=q.abs().mul(vec2(1,.7))
        const frame=lamp.x.max(lamp.y)
        const inFront=smoothstep(-.01,.01,t.sub(fire.z))
        const bright=smoothstep(.053,.075,frame).oneMinus().mul(2.68)
          .add(radial.mul(-6.1).exp().mul(1.18)).add(radial.mul(-32).exp().mul(12))
        const chain=smoothstep(.003,.011,lamp.x).oneMinus().mul(smoothstep(.062,.08,q.y))
        const iron=smoothstep(.062,.075,frame).mul(smoothstep(.077,.091,frame).oneMinus()).max(chain)
        const lit=lime.add(bright.mul(inFront)).mul(iron.mul(inFront).mul(.82).oneMinus())
        // Backlit curtains hang behind the sill, in front of the room.
        const near=aperture.add(slope.mul(.108))
        const drape=near.x.abs().add(glazing.g.sub(.5).mul(.019)).add(near.y.add(.28).abs().pow(2).mul(.144)).sub(seed.g.mul(.43).add(.079))
        const edge=smoothstep(-.011,.012,drape).mul(smoothstep(.08,.15,t))
        const pleat=sin(drape.mul(49).add(sin(near.y.mul(2.9)).mul(.44))).mul(.146).add(.265)
        const cloth=vec3(.87,.55,.39).mul(pleat.mul(glazing.b.mul(.42).add(.75)))
        const visible=mix(lit,cloth,edge.mul(.89)).mul(radiance)
        const reflection=dir.negate().reflect(n).add(vec3(wave.x,wave.y,0)).normalize()
        const alpha=smoothstep(-.08,.52,reflection.y)
        const cloud=texture(noise,reflection.xz.mul(.61).add(clock.mul(.0016))).level(2).r
        const glint=reflection.dot(vec3(.951,.302,-.157).normalize()).max(0).pow(38)
        const sky=mix(vec3(.45,.58,.73),vec3(.055,.14,.31),controls.twilight)
          .mul(cloud.mul(1.65).add(.15)).add(vec3(1,.71,.53).mul(glint).mul(controls.sun))
        const fresnel=cosine.oneMinus().pow(4).mul(.6).add(.094)
        const shine=mix(vec3(.014,.031,.057),sky,alpha).mul(fresnel)
        const cool=mix(vec3(.23,.33,.4),vec3(.042,.093,.162),controls.twilight)
        const bounce=cool.mul(wall.mul(.35).add(fogged.mul(.22)))
        result.assign(vec4(visible.add(shine).add(bounce),1))
      })
      return result
    })()
  }
}
