// Only fixed placements can occlude a static light field. Keep the
// original key for maps without movers, including existing cooked maps.
export function staticLayout(map,manifest){
  const placements=map.placements?.filter(p=>!(p.moving??manifest.pieces?.[p.piece]?.moving))
  return placements?.length===map.placements?.length?map:{...map,placements}
}

// A changed placement, light or ground invalidates layout-dependent lighting.
export function layoutKey(map) {
  const data=JSON.stringify([map.bounds,map.placements,map.ground,map.lights])
  let h=2166136261
  for(let i=0;i<data.length;i++) h=Math.imul(h^data.charCodeAt(i),16777619)
  return (h>>>0).toString(16)
}
