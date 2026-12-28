// Bounded cache of source pages for a neighbourhood query. A callback
// may stop early after finding a match. Nothing depends on camera state.
export function nearby(step,load,limit){
  const cache=new Map()
  function page(i,j){
    const key=i+','+j
    if(!cache.has(key)){
      if(cache.size>=limit)cache.delete(cache.keys().next().value)
      cache.set(key,load(i,j))
    }
    return cache.get(key)
  }
  const visit=(x,z,r,accept)=>{
    for(let j=Math.floor((z-r)/step);j<=Math.floor((z+r)/step);j++)
      for(let i=Math.floor((x-r)/step);i<=Math.floor((x+r)/step);i++)
        if(accept(page(i,j)))return true
    return false
  }
  return {page,visit}
}
