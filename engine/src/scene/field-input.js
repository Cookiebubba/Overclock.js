import {rangeIndices,checksum} from './source.js'

// Fixed scenery and resident pages have separate budgets by default.
// A caller may still set one combined limit for both.
export const fixedFieldLimit=40000

// Split the budget across source shapes, then take spaced samples of
// each shape's world positions. One seat per shape when possible. Large
// surfaces get preference when the budget cannot even cover that.
function select(groups,limit){
  const total=groups.reduce((sum,g)=>sum+g.rows.length,0)
  if(total<=limit)return
  groups.sort((a,b)=>b.radius-a.radius||a.key.localeCompare(b.key))
  const at=(row,i)=>row.matrix[i]
  const seats=Math.min(groups.length,limit)
  let remaining=limit-seats,weight=total-groups.length
  for(let i=0;i<groups.length;i++){
    const g=groups[i],n=g.rows.length
    const extra=weight?Math.round(remaining*(n-1)/weight):0
    remaining-=extra
    weight-=n-1
    const take=i<seats?1+extra:0
    if(n===take)continue
    g.rows.sort((a,b)=>at(a,12)-at(b,12)||at(a,14)-at(b,14)||at(a,13)-at(b,13))
    g.rows=Array.from({length:take},(_,j)=>g.rows[Math.floor((j+.5)*n/take)])
  }
}

// The placements in an array of matrices: {mesh, matrix}.
function rowsOf(a,mesh){
  const rows=[]
  for(let i=0;i<a.length;i+=16){
    const m=a.subarray(i,i+16)
    const det=m[0]*(m[5]*m[10]-m[6]*m[9])+m[1]*(m[6]*m[8]-m[4]*m[10])+m[2]*(m[4]*m[9]-m[5]*m[8])
    if(!(det>0&&Number.isFinite(det)&&Number.isFinite(m[12]+m[13]+m[14]))||
      m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1)throw Error('Invalid streamed field transform')
    rows.push({mesh,matrix:m})
  }
  return rows
}
// A placement that stands where one stood stays the same object, so that
// whoever keeps something for each of them (field-splats.js) finds it again:
// looked for at the same place of the array, then anywhere in it.
function recognise(rows,before){
  const same=(a,b)=>{for(let k=0;k<16;k++)if(a.matrix[k]!==b.matrix[k])return false;return true}
  const key=({matrix:m})=>m[12]+m[13]*1009.3+m[14]*92821.7,strange=[],spare=new Map()
  rows.forEach((row,i)=>{if(before[i]&&same(row,before[i]))rows[i]=before[i];else strange.push(i)})
  if(strange.length)before.forEach((row,i)=>{
    if(rows[i]===row)return
    if(spare.has(key(row)))spare.get(key(row)).push(row)
    else spare.set(key(row),[row])
  })
  for(const i of strange){
    const those=spare.get(key(rows[i])),k=those?those.findIndex(row=>same(row,rows[i])):-1
    if(k>=0)rows[i]=those.splice(k,1)[0]
  }
  return rows
}
// What the streams of a group place now. A page of a list never changes, and is
// looked at once. Of one array for everything the live scene may edit a
// placement in place: keep the last published transform intact until we have
// checked the change. What came and what is gone is added to `news`.
function look(g,news){
  const sound=a=>a instanceof Float32Array&&!(a.length%16),pages=[],turn=++g.turn
  for(const stream of g.streams){
    const given=stream.population.matrices.get(stream.object),paged=Array.isArray(given)
    if(!(paged?given.every(sound):sound(given)))throw Error('Invalid field placement array')
    if(!paged){
      const before=stream.rows??[],rows=stream.rows=recognise(rowsOf(given.slice(),g.mesh),before)
      if(news){
        const was=new Set(before),is=new Set(rows)
        news.came.push(rows.filter(row=>!was.has(row)))
        news.left.push(before.filter(row=>!is.has(row)))
      }
      pages.push({rows,turn})
      continue
    }
    if(stream.rows){news?.left.push(stream.rows);stream.rows=null}
    for(const page of given){
      let own=g.pages.get(page)
      if(!own)g.pages.set(page,own={rows:rowsOf(page,g.mesh),turn:-1,page:true})
      if(own.turn<turn-1)news?.came.push(own.rows)
      own.turn=turn
      pages.push(own)
    }
  }
  if(news)for(const own of g.resident)if(own.page&&own.turn!==turn)news.left.push(own.rows)
  g.resident=pages
  g.streamed=pages.flatMap(own=>own.rows)
}

// Choose instances independently of the shape atlas. A stream may
// introduce a tree of a species that had zero placements when we first
// cooked the field. Keep all of its templates in the material palette.
// Only what a population that has `changed` places is looked at again.
function populate(groups,limit,changed=()=>true,news=null){
  const live=[]
  let total=0
  for(const g of groups){
    if(g.streams.some(s=>changed(s.population)))look(g,news)
    const original=(g.fixedCount??g.rows.length)+g.streamed.length
    // (Of a copy, because a sample sorts it.)
    if(original)live.push({...g,source:g,rows:g.streams.length?g.rows.concat(g.streamed):g.rows,original})
    total+=original
  }
  if(limit!==undefined)select(live,limit)
  const loss=[]
  for(const {ranges,rows,key,original} of live)if(rows.length!==original)
    loss.push({shape:key,name:ranges[0].material.name,total:original,kept:rows.length})
  return {live,total,loss}
}

export function fieldInput(input,limit,populations=[]){
  if(!populations.length&&limit===undefined)limit=fixedFieldLimit
  if(limit!==undefined&&(!Number.isSafeInteger(limit)||limit<0))throw RangeError('Invalid field placement limit')
  const streams=new Map()
  for(const population of populations){
    if(!(population.matrices instanceof Map)||!Number.isSafeInteger(population.revision))
      throw TypeError('Expected a field population')
    for(const object of population.matrices.keys()){
      if(streams.has(object))throw Error('Duplicate field template')
      streams.set(object,population)
    }
  }
  const groups=[],byGeometry=new Map(),ids=new Map()
  for(const {object,geometry:g,ranges,matrices} of input.fields){
    if(!byGeometry.has(g))byGeometry.set(g,new Map())
    const variants=byGeometry.get(g)
    const key=ranges.map(({start,count,material:m})=>{
      if(!ids.has(m))ids.set(m,ids.size)
      return [start,count,ids.get(m)].join('/')
    }).join(',')
    if(!variants.has(key)){
      const digest=checksum()
      digest.add(g.attributes.position.array)
      if(g.index)digest.add(g.index.array)
      for(const r of ranges)digest.add([r.start,r.count,r.material.name,r.material.color])
      g.computeBoundingSphere()
      const group={geometry:g,ranges,key:digest.hex(),radius:g.boundingSphere.radius,rows:[],mesh:-1,
        streams:[],pages:new WeakMap(),resident:[],streamed:[],turn:0}
      variants.set(key,group)
      groups.push(group)
    }
    const group=variants.get(key)
    if(streams.has(object)){
      group.streams.push({population:streams.get(object),object})
      streams.delete(object)
    }else for(let j=0;j<matrices.length;j+=16)group.rows.push({mesh:-1,matrix:matrices.subarray(j,j+16)})
  }
  if(streams.size)throw Error('Unregistered or unsupported field template')
  if(limit===undefined){
    // The stream already selected its resident pages. Sample the
    // fixed rows only once, before adding any moving population.
    // Preserve the loss count even for a fully omitted fixed shape.
    const fixed=groups.filter(g=>g.rows.length)
    for(const g of fixed)g.fixedCount=g.rows.length
    select(fixed,fixedFieldLimit)
  }
  const selected=populate(groups,limit)
  const materials=[],slots=new Map(),meshes=[]
  // Preserve the compact cook for fixed scenes. Only moving populations
  // need to keep shapes with no currently selected rows.
  const templates=populations.length?groups:selected.live.filter(g=>g.rows.length).map(g=>g.source)
  for(const source of templates){
    const {geometry:g,ranges}=source
    const count=ranges.reduce((n,r)=>n+r.count,0)
    const indices=new Uint32Array(count),per=new Uint32Array(count/3)
    let offset=0
    for(const r of ranges){
      if(!slots.has(r.material)){slots.set(r.material,materials.length);materials.push(r.material)}
      indices.set(rangeIndices(g,r),offset)
      per.fill(slots.get(r.material),offset/3,(offset+r.count)/3)
      offset+=r.count
    }
    source.mesh=meshes.length
    for(const rows of [source.rows,source.streamed])for(const row of rows)row.mesh=source.mesh
    meshes.push({positions:g.attributes.position.array,indices,materials:per})
  }
  const placements=({live,total,loss})=>({instances:[].concat(...live.map(g=>g.rows)),total,loss})
  const result={meshes,materials,...placements(selected)}
  if(populations.length){
    const previous=populations.map(p=>p.revision)
    let sure=limit===undefined
    result.refresh=()=>{
      const changed=new Set(populations.filter((p,i)=>p.revision!==previous[i]))
      if(!changed.size)return null
      const from=result.instances,came=[],left=[],told=sure
      sure=false
      const next=placements(populate(groups,limit,p=>changed.has(p),{came,left}))
      sure=limit===undefined
      populations.forEach((p,i)=>{previous[i]=p.revision})
      Object.assign(result,next)
      // The list says what is new in it (field-splats.js, `take`), unless it is
      // a sample or something was wrong with the one before. (And that one no
      // longer does, or it would keep all others.)
      if(from.news)from.news=null
      if(told)Object.defineProperty(result.instances,'news',{value:{from,came:came.flat(),left:left.flat()},writable:true})
      return result.instances
    }
  }
  return result
}

// The field stores one byte per voxel. Give analytic boxes and terrain
// separate slots and map every mesh colour explicitly BEFORE the cook.
export function fieldPalette(found,table,boxes,terrain){
  const colours=boxes?.rows?.length?boxes.colours??[[.6,.6,.6]]:[]
  const ground=terrain?terrain.colours??[terrain.albedo??[.2,.19,.15]]:[]
  if(terrain&&(terrain.colours!=null||terrain.slots!=null)){
    if(!Array.isArray(terrain.colours)||!ground.length||!Array.from(ground).every(rgb=>Array.isArray(rgb)&&rgb.length===3&&
      Array.from(rgb).every(c=>Number.isFinite(c)&&c>=0&&c<=1))||
      ![terrain.nx,terrain.nz].every(n=>Number.isSafeInteger(n)&&n>0)||
      !(terrain.slots instanceof Uint8Array)||terrain.slots.length!==terrain.nx*terrain.nz||
      terrain.slots.some(i=>i>=ground.length))throw RangeError('Invalid terrain colour grid')
  }
  const capacity=254-colours.length-ground.length
  if(capacity<1)throw RangeError('Field palette exhausted by analytic surfaces')
  const all=new Float32Array(254*8),ids=new Map(),remap=[]
  let merged=0
  for(let i=0;i<found.materials.length;i++){
    const row=table.subarray(8*i,8*i+8),key=row.join(',')
    if(!ids.has(key)&&ids.size<capacity){
      all.set(row,ids.size*8)
      ids.set(key,ids.size)
    }
    let slot=ids.get(key)
    if(slot===undefined){
      let best=Infinity
      for(let j=0;j<capacity;j++){
        let error=0
        for(let k=0;k<8;k++)error+=(row[k]-all[8*j+k])**2
        if(error<best){slot=j;best=error}
      }
      merged++
    }
    remap.push(slot)
  }
  for(const {materials} of found.meshes)for(let i=0;i<materials.length;i++)materials[i]=remap[materials[i]]
  let slots=ids.size,boxSlots=null,terrainSlot=null
  if(colours.length){
    const count=boxes.rows.length/18
    if(!Number.isInteger(count)||boxes.slots&&boxes.slots.length!==count)throw RangeError('Invalid box count')
    boxSlots=new Uint8Array(count)
    for(let i=0;i<count;i++){
      const local=boxes.slots?.[i]??0
      if(!Number.isInteger(local)||local<0||local>=colours.length)throw RangeError('Unknown box colour')
      boxSlots[i]=slots+local
    }
    for(const c of colours)all.set([...c,.9,0,0,0,0],8*slots++)
  }
  if(terrain){
    terrainSlot=slots
    for(const c of ground)all.set([...c,.95,0,0,0,0],8*slots++)
  }
  return {all,slots,merged,boxSlots,terrainSlot}
}
