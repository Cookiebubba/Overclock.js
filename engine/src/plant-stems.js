import {workerTask} from './worker-task.js'
import {BufferGeometry,BufferAttribute} from "../node_modules/three/build/three.webgpu.js"

// The host's normal levels stay intact for the lighting field, distant
// views and branch fitting. Install this extra level after those steps
// so it inherits the final material and visibility rules of every part.
export function closeStems(models,rows,meshes){
  if(!Array.isArray(meshes)||meshes.length!==rows.length)throw Error('Incomplete bark relief')
  const result=models.slice()
  for(const [i,{model,profile}] of rows.entries()){
    const m=result[model]
    if(!m||!Number.isFinite(profile.radius)||profile.radius<=0||
      m.detail?.closeRadius!==undefined||m.levels[0].filter(p=>p.stem).length!==1)
      throw RangeError('Expected one stem and a positive close radius')
    const {index,...channels}=meshes[i],geometry=new BufferGeometry()
    geometry.name=m.levels[0].find(p=>p.stem).geometry.name
    geometry.setIndex(new BufferAttribute(index,1))
    for(const [key,array] of Object.entries(channels))
      geometry.setAttribute(key,new BufferAttribute(array,key==='uv'?2:3))
    const near=m.levels[0].map(p=>p.stem?{...p,geometry}:p)
    const detail={...m.detail,closeRadius:profile.radius}
    result[model]={...m,detail,levels:[near,...m.levels]}
  }
  return result
}

export async function prepareStems(models,plans,spawn){
  const rows=[]
  for(const [model,plan] of plans.entries())if(plan){
    const part=models[model].levels[0].find(p=>p.stem)
    if(!part)throw Error('Missing stem for bark relief')
    const source=part.geometry.toJSON()
    const knots=models[model].levels[0].flatMap(p=>p.knots??[])
    const profile=knots.length?{...plan.profile,knots}:plan.profile
    rows.push({model,source,url:plan.url,profile,share:!!plan.share})
  }
  if(!rows.length)return null
  const worker=spawn?spawn():new Worker(new URL('./plant-relief-worker.js',import.meta.url),{type:'module'})
  const {meshes,scans}=await workerTask(worker,rows)
  const apply=live=>closeStems(live,rows,meshes)
  apply.scans=plans.map(p=>p?.share?scans.get(p.url):null)
  return apply
}
