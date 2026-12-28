const limits={
  low:[8,24,4],medium:[16,32,8],high:[24,128,12],ultra:[32,192,16]
}
export function budgetFor(preset='high'){
  const [emitters,particles,marks]=limits[preset]??limits.high
  const denseParticles=preset==='high'?10240:preset==='ultra'?12288:particles
  return Object.freeze({emitters,particles,denseParticles,marks,lights:128,volumes:emitters})
}

function fields(input,names,where){
  if(!input||typeof input!=='object'||Array.isArray(input)) throw TypeError('Expected object at '+where)
  for(const k of Object.keys(input)) if(!names.includes(k)) throw TypeError('Unknown '+where+' field '+k)
}
function scalar(n,name,lo=0,hi=1e4) {
  if(!Number.isFinite(n)||n<lo||n>hi) throw RangeError('Invalid '+name)
  return n
}
function color(n){
  return n===undefined?undefined:Number.isInteger(n)?scalar(n,'color',0,0xffffff):scalar(NaN,'color')
}
function choice(value,options,name){
  if(!options.includes(value)) throw TypeError('Invalid '+name)
  return value
}

// Copy validated data, never retain or execute a caller's definition. Existing
// instances keep the old revision when the studio reloads an effect library.
export function recipe(data,budget) {
  fields(data,['color','life','scale','particles','smoke','ribbon','distortion','lights','decal'],'effect')
  const p=data.particles??{}
  fields(p,['count','speed','gravity','size','dense','curl','drag','stretch','brightness'],'particles')
  if(p.dense!==undefined&&typeof p.dense!=='boolean')throw TypeError('Expected boolean dense')
  const maximum=p.dense?budget.denseParticles:budget.particles
  const count=scalar(p.count??budget.particles,'particle count',0,65535)
  if(!Number.isInteger(count)) throw RangeError('Fractional particle count')
  const lights=data.lights??[]
  if(!Array.isArray(lights)||lights.length>8) throw RangeError('Expected up to eight lights')
  const result={
    color:color(data.color)??0xffba67,life:scalar(data.life??.8,'life',.001),scale:scalar(data.scale??1,'scale',.001,100),
    count:Math.min(maximum,count),speed:scalar(p.speed??1,'speed',0,20),
    curl:scalar(p.curl??0,'curl',0,100),drag:scalar(p.drag??0,'drag',0,80),
    stretch:scalar(p.stretch??1,'stretch',0,10),brightness:scalar(p.brightness??1,'brightness',0,50),
    gravity:scalar(p.gravity??9.8,'gravity',-100,100),size:scalar(p.size??1,'size',0,20),
    smoke:scalar(data.smoke??1,'smoke',0,8),ribbon:scalar(data.ribbon??1,'ribbon',0,8),
    distortion:scalar(data.distortion??1,'distortion',0,4),
    lights:Object.freeze(lights.map(l=>{
      fields(l,['at','color','intensity','radius','life','shadow'],'light')
      if(l.shadow!==undefined&&typeof l.shadow!=='boolean')throw TypeError('Expected boolean shadow')
      return Object.freeze({shadow:l.shadow??false,at:choice(l.at??'pos',['pos','from'],'anchor'),color:color(l.color),
        intensity:scalar(l.intensity??10,'intensity'),radius:scalar(l.radius??5,'radius',.01),
        life:l.life===undefined?undefined:scalar(l.life,'light life',.001)})
    }))
  }
  if(data.decal!==undefined) {
    const d=data.decal
    fields(d,['radius','life','color','shape'],'decal')
    result.decal=Object.freeze({radius:scalar(d.radius??.45,'radius',.001),life:scalar(d.life??6,'life',.001),
      color:color(d.color),shape:choice(d.shape??'seal',['seal','ring','disc'],'decal shape')})
  }
  return Object.freeze(result)
}

export function checkHook(output,keys,label){
  fields(output,keys,label)
  for(const [key,node] of Object.entries(output)) {
    if(!node?.isNode) throw TypeError(label+'.'+key+' must be a TSL node')
  }
  return output
}
