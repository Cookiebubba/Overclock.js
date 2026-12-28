// Serializable requests shared by the game and the scene host. A project
// can author its own defaults. Device admission is recorded by the runtime.
export const HIGH=Object.freeze({
  tier:'dedicated',geo:'virtual',gi:'lumen',gather:'screen',reflect:'traced',sky:'scene',fieldatlas:'budget',
  sun:'cache',prepass:'cutouts',dagshare:'on',dagdraws:'offset',dagsmall:'on',liquidlook:'day',liquidfoam:'on',liquidblend:'on',
  finish:'high'
})

export const cameraMeter=value=>value==='camera'||value?.mode==='camera'

// rays: 'plain' traces the light's rays probe by probe with every step
// worked out anew. gathertaps: 'loads' lets every material read the light of
// the last picture texel by texel. The same light for more work, to compare.
export function lightSettings({gather,reflect,sky,follow,volume,expose,probes,rays,gathertaps},adapt=false){
  if(!['straight','plain',undefined,null].includes(rays))throw RangeError('Use rays=straight or plain')
  if(!['filtered','loads',undefined,null].includes(gathertaps))throw RangeError('Use gathertaps=filtered or loads')
  return {
    gather:['screen','field'].includes(gather)?gather:null,mirror:reflect==='traced',
    matchSky:sky==='scene'||sky==='match'||sky==='environment',environment:sky==='environment',
    follow:follow==='whole'||follow==='once'?follow:follow!=='off',
    even:volume==='even',expose:expose==null?adapt:!cameraMeter(expose)&&expose!=='off',probes:probes??'',rays:rays??'straight',taps:gathertaps??'filtered'
  }
}

// Optional page diagnostics. Iterating a URL or saving a settings object
// is not evidence of use. Trace actual reads during setup and rendering.
const traces=new WeakMap()
function observed(values,reads){
  const data=new Proxy(values,{get(target,key){
    if(Object.hasOwn(target,key))reads.add(key)
    return target[key]
  }})
  traces.set(data,{values,reads})
  return data
}
export function copySettings(settings){
  const trace=traces.get(settings)
  return trace?observed({...trace.values},trace.reads):{...settings}
}
export class WorldParams extends URLSearchParams{
  reads=new Set()
  get(key){this.reads.add(key);return super.get(key)}
  has(key,...args){this.reads.add(key);return super.has(key,...args)}
  settings(){return observed(Object.fromEntries(this),this.reads)}
}
