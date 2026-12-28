import {Fn,If,float,struct,vec2,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"

// A card shades four pixels at a time, two by two, and learns how fast
// anything changes from their differences. A branch that some of the four
// take and others do not spoils every derivative inside it, and with them
// the level of every texture read there. A branch that all four take
// because one of them needs it spoils nothing: what the pixels get is what
// they would have got without the branch, and a block that shows none of it
// pays for the question alone.
export const blockCode=`
fn anyOfBlock(needed: bool) -> bool {
  let own = select(0.0, 1.0, needed);
  let side = max(own, max(abs(dpdxFine(own)), abs(dpdyFine(own))));
  return max(side, abs(dpdxFine(side))) > 0.0;
}`
export const anyOfBlock=wgslFn(blockCode)

const kinds={float,vec2,vec3,vec4}

// needed: a bool, whether this pixel shows any of it.
// types: {name: 'float' | 'vec2' | 'vec3' | 'vec4'}, the values to work out.
// make: returns them by name. Called while the branch is written, so that
// everything it creates lies inside.
// instead: what a value is where no pixel of the block needs it, zero if
// not named.
// shared: values that are also used outside, or in another branch. Worked
// out before the branch, or the shader would hold them once for each place.
// Fragment stage only.
export function inBlock(needed,types,make,{instead={},shared=[]}={}){
  const names=Object.keys(types)
  for(const name of names)if(!Object.hasOwn(kinds,types[name]))throw TypeError('Unknown type of '+name)
  const Values=struct(types)
  const values=Fn(()=>{
    for(const value of shared)value?.toVar()
    const out=names.map(name=>kinds[types[name]](instead[name]??0).toVar())
    If(anyOfBlock(needed),()=>{
      const made=make()
      names.forEach((name,i)=>out[i].assign(made[name]))
    })
    return Values(...out)
  })()
  return Object.fromEntries(names.map(name=>[name,values.get(name)]))
}
