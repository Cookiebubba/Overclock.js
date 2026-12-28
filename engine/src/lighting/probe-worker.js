import {boxField} from './box-field.js'
import {probeLattice,farPitch} from './transport.js'

let volume,far
self.onmessage=({data})=>{
  const start=performance.now()
  if(data.boxes){
    const field=boxField(data.boxes)
    volume=probeLattice(field)
    far=probeLattice(field,{spacing:farPitch})
    self.postMessage({field:field.stats,buildMs:performance.now()-start})
    return
  }
  const result=volume.update(data.cell,data.lights,data.budget,data.env)
  const buffers=[result.values.buffer]
  if(data.env){
    const outer=result.far=far.update(data.farCell,data.lights,data.farBudget,data.env)
    for(const k in result.stats)result.stats[k]+=outer.stats[k]
    buffers.push(result.moments.buffer,outer.values.buffer,outer.moments.buffer)
  }
  result.elapsed=performance.now()-start
  self.postMessage(result,buffers)
}
