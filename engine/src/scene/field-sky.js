import {Color} from "../../node_modules/three/build/three.webgpu.js"
import {skyFromHemisphere,skyIrradiance,openIrradiance} from './three-light.js'
import {cubeSkyReader} from './sky-cube.js'
import {environmentSky} from './environment-sky.js'

// One light source description for tracing and for the open-sky
// denominator in materials. The environment supplements the actual
// hemisphere, which remains a separate direct input to Three.
export function fieldSky({scene,renderer,fill,environment=false,matchSky=false,skyScale=2}){
  const cube=environment?cubeSkyReader(renderer):null
  const black=new Color(0,0,0),zenith=new Color(),ground=new Color()
  let previous=null,source=null,reason=null,strength=null,clear=null,white=null
  function update(light){
    cube?.reset()
    const result=environment?environmentSky(scene,source,cube):null
    reason=result?.reason??null
    const image=reason?null:result
    const intensity=fill?.visible===false?0:fill?.intensity??0
    const up=fill?.color??black,down=fill?.groundColor??up
    if(strength===intensity&&zenith.equals(up)&&ground.equals(down)&&image===source)return 0
    source=image
    strength=intensity
    zenith.copy(up);ground.copy(down)
    if(environment||matchSky)Object.assign(light,skyFromHemisphere({color:up,groundColor:down,intensity}))
    else{
      const k=intensity*skyScale/Math.PI
      light.zenith=[up.r*k,up.g*k,up.b*k]
      light.ground=[down.r*k,down.g*k,down.b*k]
      light.horizon=[(up.r+down.r)*k/2,(up.g+down.g)*k/2,(up.b+down.b)*k/2]
    }
    light.environment=image
    clear=light.clear=skyIrradiance(light)
    white=source?openIrradiance(clear,[0,1,0]):null
    // Follow a running clock on the regular schedule. Give a colour
    // change, rotation or sudden weather jump the same chance as a
    // sudden change in the intensity of the hemisphere.
    let change=0,energy=0
    for(const key of ['a','x','b','z'])for(let c=0;c<3;c++){
      change+=Math.abs(clear[key][c]-(previous?.[key][c]??0))
      energy+=Math.abs(clear[key][c])
    }
    const delta=change/Math.max(1e-6,energy)
    if(!previous||delta>.02)previous=clear
    return delta
  }
  function stats(){
    return {sky:source?'environment':fill&&(matchSky||environment)?'match':'scaled',
      skyCapture:cube?.stats(),skyFallback:reason,skyIntensity:source?.intensity,openSky:clear&&{
        up:openIrradiance(clear,[0,1,0]),down:openIrradiance(clear,[0,-1,0]),
        east:openIrradiance(clear,[1,0,0]),west:openIrradiance(clear,[-1,0,0])}}
  }
  return {update,stats,get white(){return white},ready:()=>cube?.ready()}
}
