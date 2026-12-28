// Shared with the synthetic scenes. Separate streams keep cosmetic draws
// out of gameplay sequences. An explicit zero is a valid stream seed.
export function randomStream(seed=1){
  let s=seed>>>0
  return ()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/2**32)
}
