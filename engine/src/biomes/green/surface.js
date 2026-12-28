import {float,materialColor,mix,normalWorldGeometry,positionWorld,smoothstep,vec2,vec3,vec4} from "../../../node_modules/three/build/three.tsl.js"
import {projectedNormal,projectedSlope} from '../../render/layer-sample.js'

// Map rock and bark over three planes so roots and the undersides of
// stones have just as much grain as the faces. Keep this off cutouts,
// whose colour and shadow masks belong to the forest transition.
export function detailSurface(material,maps,wood){
  const p=positionWorld.mul(wood?.92:1.64)
  const axes=normalWorldGeometry.abs().pow(5)
  const w=axes.div(axes.x.add(axes.y).add(axes.z).max(.001))
  const side=vec3(1,0,0),up=vec3(0,1,0),out=vec3(0,0,1)
  const read=(st,u,v,weight)=>({
    color:maps.diffuse.sample(st).rgb.mul(weight),
    slope:projectedSlope(maps.normal.sample(st),u,v).mul(weight)
  })
  const a=read(p.zy,out,up,w.x),b=read(p.xz,side,out,w.y),c=read(p.xy,side,up,w.z)
  const grain=a.color.add(b.color).add(c.color).mul(wood?14:6).clamp(.23,2.9)
  material.colorNode=materialColor.mul(vec4(grain,1))
  const slope=a.slope.add(b.slope).add(c.slope)
  material.normalNode=projectedNormal(mix(vec4(0,0,0,1),slope,.83))
}

// A shade callback for landscape(). Read the same filtered habitat and
// geometric normal that the stream resolves for the two active levels.
export function soil({from,to,waterline},maps){
  const a=maps?.[from]??maps?.[to],b=maps?.[to]??a
  return ({position,normal,habitat})=>{
    const {x:light,y:ice,z:pack,w:t}=habitat
    const h=position.y.sub(waterline)
    function colour(id){
      if(id==='jungle')return vec3(.079,.099,.023)
      if(id==='autumn')return mix(vec3(.11,.048,.016),vec3(.29,.119,.026),light)
      if(id==='tundra')return mix(vec3(.093,.09,.07),vec3(.207,.143,.036),light)
      const peat=mix(vec3(.009,.008,.006),vec3(.055,.086,.021),smoothstep(-.03,.29,h))
      return peat.mul(float(1).sub(smoothstep(.18,.64,h).mul(.48)))
    }
    let colorNode=mix(colour(from),colour(to),t).mul(light.mul(2))
    let roughnessNode=smoothstep(-.03,.21,h).mul(.59).add(.33)
    let detail,breakup=float(0)
    if(a){
      const layer=(key,st)=>a===b?a[key].sample(st).rgb:mix(a[key].sample(st).rgb,b[key].sample(st).rgb,t)
      const st=position.xz.mul(vec2(.46,-.46)),grain=layer('diffuse',st)
      const wide=layer('diffuse',st.yx.mul(.234).add(.17))
      const variation=wide.dot(vec3(.33,.53,.14)).mul(3.2).add(.69).clamp(.69,1.39)
      breakup=variation.sub(1).mul(.57).add(grain.g.sub(.1).mul(.73)).clamp(-.23,.23)
      colorNode=colorNode.mul(grain.mul(7).clamp(.21,2.3)).mul(variation)
      detail=layer('normal',st)
    }
    if(from==='tundra'||to==='tundra'){
      const snow=smoothstep(.33,.67,pack.add(breakup))
      const white=vec3(.74,.795,.84).mul(breakup.mul(.19).add(.97))
      colorNode=mix(mix(colorNode,vec3(.145,.189,.208),ice),white,snow)
      roughnessNode=mix(mix(roughnessNode,.23,ice),.82,snow)
      if(detail)detail=mix(detail,vec3(.5,.5,1),snow.mul(.84).add(ice.mul(.67)))
    }
    const surface={colorNode,roughnessNode}
    if(detail)surface.normalNode=projectedNormal(projectedSlope(detail,vec3(1,0,0),vec3(0,0,-1)),normal)
    return surface
  }
}
