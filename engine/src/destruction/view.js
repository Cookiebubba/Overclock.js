import {panelMesh} from './mesh.js'
import {surfaces} from './surface.js'
import {debris} from './debris.js'

// A game may supply its own two materials per panel, including layered
// ones. The caller keeps ownership of every material it passes in.
export function destructionView({scene,materials,effects}){
  const fallback=surfaces(),particles=effects===false?null:debris({...effects,scene})
  return {
    add(panel){
      const m=panel.plan.material,paint=materials?.(panel)
      return panelMesh(scene,panel,[paint?.skin??fallback.get(m,false),paint?.inside??fallback.get(m,true)])
    },
    update(time){particles?.update(time)},
    burst(event,time){particles?.burst(event,time)},
    land:particles?.land,
    dispose(){particles?.dispose();fallback.dispose()}
  }
}
