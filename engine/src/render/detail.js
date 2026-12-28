// A distance override is scoped to a renderer, from before content
// creation. A client may add its own system by reading its named radius.
// Report which systems actually exist instead of silently claiming a
// reference for a misspelt name or for a feature the scene did not use.
const profiles=new WeakMap()

export function detailSettings(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Expected detail distances in metres')
  const result={}
  for(const [name,radius] of Object.entries(input)){
    if(!/^[a-z][a-z0-9-]*$/.test(name)||!Number.isFinite(radius)||radius<=0||radius>1e6)
      throw RangeError('Invalid detail distance for '+name)
    result[name]=radius
  }
  return result
}

export function configureDetail(renderer,settings){
  if(profiles.has(renderer))throw Error('Detail settings must be fixed before creating content')
  profiles.set(renderer,{distances:detailSettings(settings),systems:new Set()})
}

export function detailRadius(renderer,name){
  const profile=profiles.get(renderer)
  if(!profile)return 0
  profile.systems.add(name)
  return Object.hasOwn(profile.distances,name)?profile.distances[name]:0
}

export function detailReport(renderer){
  const profile=profiles.get(renderer)
  if(!profile)return
  const {distances,systems}=profile
  return {distances:{...distances},available:[...systems].sort(),
    unavailable:Object.keys(distances).filter(k=>!systems.has(k))}
}
