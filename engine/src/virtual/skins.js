// What the card needs of a skeleton: for each of its bones where that takes what is
// bound to it, as three rows of four numbers in the world.
//
// A character has some two hundred bones, and all of them have moved for every picture.
// The roll call of the scene (scene/roll-call.js) works out where they are. Later in
// the frame, when a view is about to be drawn, all of that is in main memory again, and
// so is what each skeleton was bound with. Two things are done about it here:
//
// - what a skeleton was bound with is there once for all characters that are copies of
//   the same one;
// - the rows for the card are made during the roll call, each time it is done with a
//   character. They are only taken for a picture if nobody has laid a hand on its bones
//   since. Those that somebody still has in hand are made once more then.
//
//   take({skeleton,bind,own,bones,lead})  from now on this one. bind: the matrix of the
//                  mesh as it was bound, own: the mesh, if its bones move by themselves
//                  (DetachedBindMode). bones: its room on the card, of which `lead`
//                  numbers belong to something else. Returns what stands for it here
//   leave(skin)    and not any more
//   struck(skin)   it is used for this picture. Is all of it there already, where the
//                  next rows belong?
//   into(skin,out,told)  if not: makes it now. told: the matrices are from the last roll
//                  call, and it is for the picture after that
//   next()         another picture begins
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {rollOf} from '../scene/roll-call.js'
import {limbOf,worldOf,rowNumber,touches,TOUCH,TOGETHER,LIMB,WORLD} from '../scene/limbs.js'

const matrix=new T.Matrix4(),turned=new T.Matrix4(),IDENTITY=new T.Matrix4().elements

// Where a bone is (w, from j on) after the mesh as it was bound to it (rest, from i
// on), into `out` from o on.
function bound(out,o,w,j,rest,i){
  for(let r=0;r<3;r++,o+=4){
    const x=w[j+r],y=w[j+4+r],z=w[j+8+r]
    out[o]=x*rest[i]+y*rest[i+1]+z*rest[i+2]
    out[o+1]=x*rest[i+4]+y*rest[i+5]+z*rest[i+6]
    out[o+2]=x*rest[i+8]+y*rest[i+9]+z*rest[i+10]
    out[o+3]=x*rest[i+12]+y*rest[i+13]+z*rest[i+14]+w[j+12+r]
  }
}
// The same for all bones of a character that stand in rows. The first is the `first`
// one in blocks[0], and each of them stands `steps` after that.
function all(out,o,blocks,first,steps,rest){
  for(let b=0,i=0;b<steps.length;b++,i+=16,o+=12){
    const n=first+steps[b],w=blocks[n>>SHIFT],j=(n&TOGETHER-1)*LIMB+WORLD
    const a0=w[j],a1=w[j+1],a2=w[j+2],a4=w[j+4],a5=w[j+5],a6=w[j+6],a8=w[j+8],a9=w[j+9],a10=w[j+10],a12=w[j+12],a13=w[j+13],a14=w[j+14]
    const r0=rest[i],r1=rest[i+1],r2=rest[i+2],r4=rest[i+4],r5=rest[i+5],r6=rest[i+6],r8=rest[i+8],r9=rest[i+9],r10=rest[i+10],r12=rest[i+12],r13=rest[i+13],r14=rest[i+14]
    out[o]=a0*r0+a4*r1+a8*r2;out[o+1]=a0*r4+a4*r5+a8*r6;out[o+2]=a0*r8+a4*r9+a8*r10;out[o+3]=a0*r12+a4*r13+a8*r14+a12
    out[o+4]=a1*r0+a5*r1+a9*r2;out[o+5]=a1*r4+a5*r5+a9*r6;out[o+6]=a1*r8+a5*r9+a9*r10;out[o+7]=a1*r12+a5*r13+a9*r14+a13
    out[o+8]=a2*r0+a6*r1+a10*r2;out[o+9]=a2*r4+a6*r5+a10*r6;out[o+10]=a2*r8+a6*r9+a10*r10;out[o+11]=a2*r12+a6*r13+a10*r14+a14
  }
}
// MOST: with more of its bones in somebody's hand all of them are made when they are asked for.
const SHIFT=Math.log2(TOGETHER),MOST=24

// Lists of numbers that are the same for all that are alike.
function library(){
  const lists=new Map(),alike=(a,b)=>{if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true}
  return {
    borrow(list){
      let key=list.length
      for(let i=0;i<list.length;i++)key=Math.imul(key,31)+(list[i]*4096|0)|0
      const like=lists.get(key)??[]
      let one=like.find(l=>alike(l.list,list))
      if(!one){like.push(one={key,list,users:0});lists.set(key,like)}
      one.users++
      return one
    },
    back(one){
      if(!one||--one.users)return
      const like=lists.get(one.key).filter(l=>l!==one)
      if(like.length)lists.set(one.key,like);else lists.delete(one.key)
    },
    get size(){return lists.size}
  }
}

// rooms: where the rows belong. list(): the numbers of all bones, coming(bones): from
// which bone on the next rows of these stand there. begun(): has a picture of this frame
// been looked at already?
export function skins(scene,rooms){
  const rests=library(),orders=library()
  let pictures=0,count=0,asked=0,there=0
  // Where its bones stand in the roll call. That is asked for again when some bone
  // somewhere has another place, and once in sixteen pictures, for a game may have put
  // another one into the skeleton by hand.
  function rowsOf(skin,roll){
    const {bones}=skin.skeleton,{list,edition}=roll,n=bones.length,known=skin.rows
    if(known!==null&&skin.roll===roll&&skin.edition===edition&&known.length===n&&(roll.turn+skin.number)%16!==0)return known
    const rows=known?.length===n?known:new Int32Array(n).fill(-1)
    let same=rows===known&&skin.roll===roll&&skin.edition===edition
    skin.rows=null
    for(let b=0;b<n;b++)if(rows[b]<0||list[rows[b]]!==bones[b]){
      same=false
      rows[b]=bones[b]?roll.at(bones[b]):-1
      if(rows[b]<0)return null
    }
    skin.rows=rows;skin.roll=roll;skin.edition=edition
    if(!same)stand(skin,roll)
    return rows
  }
  // And where in the rows of their own (limbs.js), if all of them stand there, were made
  // in one go and are below that one of them.
  function stand(skin,{stores,within}){
    const {rows,skeleton:{bones},root}=skin,n=bones.length,at=new Array(n)
    let from=Infinity,to=-Infinity
    orders.back(skin.order)
    skin.order=skin.blocks=null
    // (With more or fewer of them than it was taken with there is no room, or no `rest`.)
    if(root===null||n*16!==skin.rest.list.length||!within(root,rows))return
    for(let b=0;b<n;b++){
      const limb=limbOf(bones[b])
      if(limb===null||stores[rows[b]]!==limb.rows)return
      at[b]=rowNumber(limb)
      from=Math.min(from,at[b]);to=Math.max(to,at[b])
    }
    const begins=from>>SHIFT,blocks=new Array((to>>SHIFT)-begins+1).fill(null)
    if(blocks.length>4+n/8)return
    for(let b=0;b<n;b++)blocks[(at[b]>>SHIFT)-begins]=stores[rows[b]]
    skin.order=orders.borrow(Int32Array.from(at,x=>x-from));skin.blocks=blocks;skin.first=from&TOGETHER-1
  }
  // The roll call is done with it. held: the rows of those that somebody has in hand.
  function ahead(skin,held){
    skin.turn=-1;skin.held=null
    // (Nobody has asked for it in the last picture, or somebody already has in this one.)
    if(skin.used!==pictures||rooms.begun())return
    const roll=rollOf(scene),rows=roll&&rowsOf(skin,roll)
    if(!rows||skin.blocks===null)return
    if(held!==null){
      if(held.length>MOST)return
      skin.held=[]
      for(let b=0;b<rows.length;b++)if(held.includes(rows[b]))skin.held.push(b)
    }
    all(rooms.list(),rooms.coming(skin.bones)*12+skin.lead,skin.blocks,skin.first,skin.order.list,skin.rest.list)
    skin.turn=roll.turn;skin.touches=touches.n
  }
  const rootOf=({bones})=>{let root=bones[0]??null;while(root?.parent?.isBone)root=root.parent;return root}
  return {
    take({skeleton,bind,own,bones,lead}){
      const n=skeleton.bones.length,rest=new Float32Array(n*16)
      turned.fromArray(bind)
      skeleton.boneInverses.forEach((m,b)=>{if(b<n)matrix.multiplyMatrices(m,turned).toArray(rest,b*16)})
      return {skeleton,own,bones,lead,rest:rests.borrow(rest),root:own?null:rootOf(skeleton),number:count++,stop:null,rows:null,roll:null,edition:-1,order:null,blocks:null,held:null,first:0,used:-1,turn:-1,touches:0}
    },
    leave(skin){
      skin.stop?.()
      rests.back(skin.rest);orders.back(skin.order)
      skin.stop=skin.order=skin.blocks=null
    },
    next(){pictures++;asked=there=0},
    struck(skin){
      const {turn,root}=skin,roll=root&&rollOf(scene)
      skin.used=pictures
      asked++
      if(!roll)return false
      if(skin.stop===null)skin.stop=roll.after(root,held=>ahead(skin,held))
      if(turn<0||turn!==roll.turn||skin.touches!==touches.n&&!skin.blocks.every(b=>b===null||!(b[TOUCH]>skin.touches)))return false
      if(skin.held!==null){
        const {rows}=skin,list=rooms.list(),at=rooms.coming(skin.bones)*12+skin.lead
        for(const b of skin.held)bound(list,at+b*12,roll.stores[rows[b]],roll.ats[rows[b]],skin.rest.list,b*16)
      }
      there++
      return true
    },
    into(skin,out,told){
      const {skeleton:{bones},own,lead}=skin,rest=skin.rest.list,roll=own||!told?null:rollOf(scene),rows=roll&&rowsOf(skin,roll)
      if(rows){
        const {stores,ats}=roll
        for(let b=0;b<bones.length;b++)bound(out,lead+b*12,stores[rows[b]],ats[rows[b]],rest,b*16)
        return
      }
      if(own)turned.multiplyMatrices(own.matrixWorld,own.bindMatrixInverse)
      for(let b=0;b<bones.length;b++){
        const o=lead+b*12
        if(!bones[b])bound(out,o,IDENTITY,0,rest,b*16)
        else if(own)bound(out,o,matrix.multiplyMatrices(turned,bones[b].matrixWorld).elements,0,rest,b*16)
        else{const {rows,at}=worldOf(bones[b]);bound(out,o,rows,at,rest,b*16)}
      }
    },
    // For the last picture: how many were asked for, and how many were there already.
    // bound: how many ways of being bound there are.
    stats:()=>({bound:rests.size,asked,ahead:there})
  }
}
