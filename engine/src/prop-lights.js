import {movingObject} from './scene/motion.js'
import {Box3,Vector3} from "../node_modules/three/build/three.webgpu.js"

// Imported lighting is opt-in. Decorative signs, windows and emissive paint
// on ordinary scene meshes stay entirely under their material's control.
function options(piece,placement){
  const value=placement.propLight??piece.propLight
  if(value===undefined)return piece.category==='lighting'&&piece.emissive===true?{}:null
  if(value===false)return null
  if(value===true)return {}
  const invalid=()=>{throw TypeError('Invalid propLight on '+placement.id)}
  if(typeof value!=='object'||Array.isArray(value))invalid()
  for(const [key,x] of Object.entries(value)){
    if(key==='color'){
      if(!Number.isInteger(x)||x<0||x>0xffffff)invalid()
    }else if(key==='intensity'||key==='radius'){
      if(!Number.isFinite(x)||x<=0||x>(key==='radius'?12:200))invalid()
    }else invalid()
  }
  return value
}

// A multi-primitive file may share its POSITION buffer with the frame.
// Work in world space on just the triangles that carry the emission.
function measure(root,distant){
  const box=new Box3(),point=new Vector3(),emitters=[]
  let tagged=false,peak=0,tint
  function visit(o){
    if(distant?.has(o))return
    if(o.isMesh&&!movingObject(o)&&!o.isInstancedMesh){
      const {index,attributes:{position},groups,drawRange}=o.geometry
      const limit=index?.count??position?.count??0
      function add(material,start,count){
        if(!material?.visible)return
        if(material.userData.lanternPane){tagged=true;return}
        const e=material.emissive
        if(!e||!position||material.userData.engine?.glass||material.userData.engine?.room)return
        const v=Math.max(e.r,e.g,e.b),strength=v*material.emissiveIntensity
        if(!(strength>0&&Number.isFinite(strength)))return
        const a=Math.max(start,drawRange.start),b=Math.min(start+count,drawRange.start+drawRange.count,limit)
        if(b-a<3)return
        for(let i=a;i<b;i++)
          box.expandByPoint(point.fromBufferAttribute(position,index?index.getX(i):i).applyMatrix4(o.matrixWorld))
        emitters.push([o,material])
        if(strength>peak){
          peak=strength
          // A warm flame behind a textured diffuser often uses a near-white
          // multiplier. Plain and coloured lamps retain their linear hue.
          tint=material.emissiveMap&&e.r>=v&&e.g>.6*v&&e.b>.45*v?0xffa35b:[e.r/v,e.g/v,e.b/v]
        }
      }
      if(Array.isArray(o.material))for(const g of groups)add(o.material[g.materialIndex],g.start,g.count)
      else add(o.material,0,limit)
    }
    for(const child of o.children)visit(child)
  }
  visit(root)
  if(tagged||!peak||box.isEmpty())return
  const size=box.getSize(point),extent=Math.max(size.x,size.y,size.z)
  if(!(extent>=.025&&extent<=1.5))return
  return {center:box.getCenter(new Vector3()),half:Math.min(.45,extent*.5),tint,peak,emitters}
}

// Capture the resident tier once, before refinement. Later swaps cannot
// multiply light count or shift the origin of the static shadow bake.
export function lightProps(sources,distant,lights=[],fixtures=[]){
  const known=[...lights,...fixtures].map(l=>l.pos?.isVector3?l.pos:new Vector3().fromArray(l.pos??[0,0,0]))
  const emitting=new WeakMap()
  for(const {piece,placement,root} of sources){
    if(!piece||!placement)continue
    const config=options(piece,placement)
    if(!config)continue
    const result=measure(root,distant)
    if(!result)continue
    const {center,half,tint,peak,emitters}=result
    if(known.some(p=>p.distanceToSquared(center)<=.7))continue
    for(const [mesh,material] of emitters){
      if(!emitting.has(mesh))emitting.set(mesh,new Set())
      emitting.get(mesh).add(material)
    }
    const pos=center.toArray()
    const intensity=config.intensity??Math.min(20,Math.sqrt(peak)*(2.6+half*14))
    fixtures.push({pos,pane:[...pos,half],color:config.color??tint,intensity,
      radius:config.radius??Math.min(8,2.5+Math.sqrt(intensity)),control:'propLights'})
  }
  return emitting
}
