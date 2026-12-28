import {Material} from "../../node_modules/three/build/three.webgpu.js"

let installed=null
// Shadow-pass materials seen so far, held weakly: a light that goes takes its material with it.
let passes=[],known=new WeakSet()

// Call once, before or after the renderer exists. Returns {restore(),
// get quiet()}: `quiet` counts the version bumps spared.
export function steadyShadowKeys(Base=Material){
  if(installed)return installed
  const stock=Object.getOwnPropertyDescriptor(Base.prototype,'alphaTest')
  if(!stock?.set)throw Error('Material.alphaTest is not an accessor in this Three')
  let quiet=0
  Object.defineProperty(Base.prototype,'alphaTest',{configurable:true,enumerable:stock.enumerable,get:stock.get,
    set(value){
      const crossed=this._alphaTest>0!==value>0
      if(this.isShadowPassMaterial===true){
        if(!known.has(this)){known.add(this);passes.push(new WeakRef(this))}
        if(crossed)quiet++
        this._alphaTest=value
        return
      }
      stock.set.call(this,value)
      if(crossed&&passes.length)passes=passes.filter(ref=>{const pass=ref.deref();if(pass)pass.version++;return !!pass})
    }})
  installed={get quiet(){return quiet},
    restore(){Object.defineProperty(Base.prototype,'alphaTest',stock);passes=[];known=new WeakSet();installed=null}}
  return installed
}
