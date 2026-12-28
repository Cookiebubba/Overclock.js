import {SPRAY,liquidSpray,PLUNGE,waterfallSpray} from '../liquid-spray.js'
import {particleLayer} from './three-particles.js'

// Landings and thrown stones share one particle list and draw.
export async function sprayLayer(renderer,{scene,camera,stack,ripples=null,bands=[],light=null,capacity=1<<14,plunge={}}){
  const falls=waterfallSpray(bands,plunge)
  const layer=await particleLayer(renderer,{capacity,light,effects:bands.length?{...SPRAY,...PLUNGE}:SPRAY})
  const {system,mesh}=layer
  mesh.userData.noBounds=mesh.userData.noDag=mesh.userData.noField=true
  scene.add(mesh)
  for(const e of falls)system.spawn(e)
  // Base a visual timeline near zero. A large absolute wave time must
  // not emit hours of backlogged spray on the first frame. Leave a
  // short lead-in for the continuous streams, even in a fixed view.
  const dropRate=falls.filter(e=>e.effect==='spume').reduce((n,e)=>n+e.rate,0)
  const mistRate=falls.filter(e=>e.effect==='mistCloud').reduce((n,e)=>n+e.rate,0)
  let origin=null
  const local=seconds=>seconds-(origin??=Math.floor(seconds)-(falls.length?1.8:0))
  const spray=liquidSpray(system,{ripples:ripples?{splash:e=>ripples.splash({...e,time:e.time+origin})}:null})
  let sun=null,fill=null,floor=null,low=Infinity
  return {
    get count(){return spray.count},
    stats:()=>({...layer.stats(),fallEmitters:falls.length,dropRate,mistRate,lighting:light?'world':'sky'}),
    dispose:layer.dispose,
    // False where there is no liquid: the caller then makes the rings alone.
    splash(stone,seconds){
      const here=stack.query(stone.x,stone.z)
      if(!here)return false
      low=Math.min(low,here.surface)
      spray.splash({...stone,y:here.surface,time:local(seconds)})
      return true
    },
    tick(seconds){
      if(!sun)scene.traverse(o=>{if(o.isDirectionalLight)sun??=o;else if(o.isHemisphereLight)fill??=o})
      if(low<Infinity){floor=low-.02;low=Infinity}
      layer.step(local(seconds),{camera,sun,fill,floor:floor??0})
    }
  }
}
