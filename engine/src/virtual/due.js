// Which of the things that are drawn as clusters have to be looked at for a
// picture (adopt.js, follow).
//
// Nearly all of a scene is from one picture to the next what it was. To find that
// out from each object and from each list of its vertices takes longer than all
// that there is to do for those that have changed. So only these are looked at:
//
//   what has moved, or is not what it was to look at, as the roll call of the
//     scene has found (scene/roll-call.js)
//   all with a material that is not what it was. There are few materials
//   all of a shape of which a list has been said to be another one (hooks.js,
//     onEdited), or of which another part is drawn
//   what has something about it that no roll call tells of: where each of many
//     instances is, a pose, what is in a batch. And what is old and only stays
//     until its successor is there
//   what is new, or is to be told that it has come to rest (soon)
//
// Two things happen to a shape without a word: a list is put in the place of
// another, or its version is counted up by hand. For those a sixteenth of the
// shapes is looked at closely in each frame.
//
// Where there is no roll call, or the matrices are not from this very picture,
// it is all of them.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {rollOf} from '../scene/roll-call.js'
import {onEdited} from './hooks.js'
import {ofEach} from './asks.js'

const SLICES=16,{onBeforeRender:nothing}=T.Object3D.prototype
const listsOf=({index,attributes,morphAttributes})=>{
  const all=index?[index]:[]
  for(const k in attributes)if(!ofEach(attributes[k]))all.push(attributes[k].data??attributes[k])
  for(const k in morphAttributes)for(const a of morphAttributes[k])all.push(a.data??a)
  return all
}

// entryOf(object): what stands for it, or null. stampOf(material), cutOf(shape):
// one number for all that counts about it.
//   put(entry)       it is there, or its object has another shape or material
//   leave(entry)     it is not there any more
//   soon(entry)      it has to be looked at for the next picture in any case
//   other(entry)     its shape has turned out not to be what it was: so have all
//                    that are of the same
//   all()            so has everything
//   unheard(entry)   is it out of the scene, so that no roll call tells of it?
//   next(first,top)  for a picture of `top`, the first in its frame or a further
//                    one: a list in the order in which they came, or null for all
export function dueEntries(scene,{entryOf,stampOf,cutOf}){
  const paints=new Map(),shapes=new Map(),rows=[],users=new Map(),every=new Set(),next=new Set(),due=new Set(),edited=new Set()
  let roll=null,stirred=null,turn=-1,told=false,whole=true,slice=0,count=0,looked=null
  const unhear=onEdited(list=>{const of=users.get(list);if(of)for(const shape of of)edited.add(shape)})
  function unread(shape){
    for(const list of shape.lists){
      const of=users.get(list).filter(s=>s!==shape)
      if(of.length)users.set(list,of);else users.delete(list)
    }
  }
  function read(shape){
    const {geometry:g}=shape,{drawRange:range}=g
    if(shape.lists)unread(shape)
    shape.lists=[...new Set(listsOf(g))]
    for(const list of shape.lists)users.set(list,[...users.get(list)??[],shape])
    Object.assign(shape,{range,start:range.start,count:range.count,cut:cutOf(g)})
  }
  function out(entry){
    const {paint,form}=entry
    entry.paint=entry.form=null
    every.delete(entry);next.delete(entry)
    if(paint&&paint.on.delete(entry)&&!paint.on.size)paints.delete(paint.material)
    if(form&&form.on.delete(entry)&&!form.on.size){
      const last=rows.pop()
      if(last!==form)rows[last.row=form.row]=last
      shapes.delete(form.geometry);edited.delete(form)
      unread(form)
    }
  }
  function put(entry){
    const {object:{material,geometry,isInstancedMesh,batch}}=entry
    entry.n??=count++
    const soon=next.has(entry)
    if(entry.pose||isInstancedMesh||batch||entry.old){out(entry);every.add(entry)}
    else if(entry.paint?.material!==material||entry.form?.geometry!==geometry){
      out(entry)
      let paint=paints.get(material),form=shapes.get(geometry)
      if(!paint)paints.set(material,paint={material,stamp:stampOf(material),on:new Set()})
      if(!form){
        shapes.set(geometry,form={geometry,on:new Set(),row:rows.length,lists:null,range:null,start:0,count:0,cut:0})
        rows.push(form)
        read(form)
      }
      paint.on.add(entry);form.on.add(entry)
      Object.assign(entry,{paint,form})
    }
    if(soon)next.add(entry)
  }
  // (One that comes back comes after all that are there.)
  return {put,leave(entry){out(entry);entry.n=undefined},soon:entry=>next.add(entry),all(){whole=true},unheard:({object})=>roll===null||roll.at(object)<0,
    other({form}){read(form);for(const entry of form.on)next.add(entry)},
    next(first,top){
      const now=rollOf(scene)
      if(now!==roll){roll?.unwatch(stirred);roll=now;stirred=now?.watch()??null;whole=true}
      told=roll!==null&&roll.turn!==turn&&top.matrixWorldAutoUpdate===true&&top.onBeforeRender===nothing
      const all=whole||!told
      if(roll)turn=roll.turn
      // What the roll call has not seen it cannot say is over.
      whole=!told
      due.clear()
      if(!all)for(const o of stirred){const entry=entryOf(o);if(entry)due.add(entry)}
      stirred?.clear()
      for(const paint of paints.values()){
        const stamp=stampOf(paint.material)
        if(stamp===paint.stamp)continue
        paint.stamp=stamp
        for(const entry of paint.on)due.add(entry)
      }
      if(first){
        for(const shape of edited){
          read(shape)
          for(const entry of shape.on)due.add(entry)
        }
        edited.clear()
        slice=(slice+1)%SLICES
        if(!all)for(let i=0;i<rows.length;i++){
          const shape=rows[i],{range}=shape
          if(range.start===shape.start&&range.count===shape.count&&(i%SLICES!==slice||range===shape.geometry.drawRange&&cutOf(shape.geometry)===shape.cut))continue
          read(shape)
          for(const entry of shape.on)due.add(entry)
        }
      }
      looked=null
      if(all){next.clear();return null}
      for(const entry of every)due.add(entry)
      for(const entry of next)due.add(entry)
      next.clear()
      looked=due.size
      return [...due].sort((a,b)=>a.n-b.n)
    },
    // Are the matrices of the roll call those of this picture?
    get told(){return told},
    // looked: at how many for the last picture, or null for all.
    stats:()=>({materials:paints.size,shapes:shapes.size,always:every.size,looked}),
    dispose(){unhear();roll?.unwatch(stirred)}}
}
