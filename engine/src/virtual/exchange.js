// What a game puts in the place of something else.
//
// Something new is not there for a moment, until its clusters are (adopt.js).
// Where nothing has been, nobody misses it for a tenth of a second. But a wall
// that breaks, a tile of the ground that becomes four finer ones, or a piece of
// a world of blocks that is built anew with each block would leave a gap. So what
// goes stays until all that comes to its place is there, and all of it changes
// over in one picture. So does what touches it and is changed in the same frame:
// where two pieces of a world of blocks meet, each has the faces that the other
// one uncovers.
//
//   place(x)    about where it is: its least x, y and z and its greatest, or null
//   awaited(x)  it is to be seen, and is not there yet
//   parts(x)    what is there of it by now
//   about(x)    a ball around what has gone, as x, y, z and r, or null. Thousands
//               of things may go in one picture that have nothing to do with it
//   can(x)      can what has gone be drawn any longer?
//   tie(x)      what `stay` wants to know of one that has just gone
//   stay(x,tie) before the first picture of each frame for which it stays
//   set(x,on)   show it from now on, or not. Null: it has just gone, and stays not
//   seen(x)     is it to be seen?
//   ready(x,bare) nobody waits for the others any more. bare: and there is nothing
//               in its place, so it has to be drawn now, whatever that takes
//
// What goes may be one of many that are drawn together (`takenAway`): a crate of a
// hundred that breaks. It is an x of its own then. So is what stays of a thing that
// is somewhere else all of a sudden, as one that a game takes from a store again.
//
// Only what goes since the last picture is looked at, so all of this costs nothing
// while nothing goes.

// For how long at most, in milliseconds.
const LONGEST=2000
// If most of all there is goes at once, and it is more than this, the game shows
// another scene. The old one would be seen from where the new one is looked at.
export const MANY=64
// How many pairs are looked at for one picture.
const PAIRS=2**18
// If more than this many of one list go a little way in one picture, it is not because
// one of them was taken out.
const PLACES=2**12
// How much of the smaller one the other has in it, if one is in place of the
// other: tiles that lie side by side have next to nothing in common.
const SHARE=.25
// What is there already waits for the others only if it is about as large as what
// stays, or both would be seen in one place. A shot in front of a hill need not.
const LARGE=1/8

// What part of the smaller of two boxes is in the other one as well. Along each
// side by itself, so that a door and the same door open, which have only their
// hinge in common, are in one place, and so are two sheets without thickness.
const long=x=>Math.max(x[3]-x[0],x[4]-x[1],x[5]-x[2])
export function common(a,b){
  const least=.01*Math.min(long(a),long(b))+1e-9
  let share=1
  for(let k=0;k<3;k++){
    const both=Math.min(a[k+3],b[k+3])-Math.max(a[k],b[k]),side=Math.min(a[k+3]-a[k],b[k+3]-b[k])
    share*=Math.max(0,Math.min(1,(both+least)/(side+least)))
  }
  return share
}
// Is one in the place of the other? And could it be the same thing with another
// shape? One of four tiles is not, although the large one was where it is.
export const inPlaceOf=(a,b)=>!!a&&!!b&&common(a,b)>SHARE
export const sameThing=(a,b)=>!!a&&!!b&&common(a,b)>.5&&Math.min(long(a),long(b))>.6*Math.max(long(a),long(b))
const beside=(ball,b)=>[0,1,2].reduce((d,k)=>d+Math.max(0,b[k]-ball[k],ball[k]-b[k+3])**2,0)>ball[3]**2
// Do they touch, or nearly?
const touch=(a,b)=>{
  const least=.01*Math.min(long(a),long(b))+1e-9
  return [0,1,2].every(k=>Math.min(a[k+3],b[k+3])-Math.max(a[k],b[k])>=-least)
}
const large=(a,b)=>long(a)>=LARGE*long(b)

// Of many that are drawn with one list: which of them are taken away from where they
// are by the places that they are about to get? Those that are no more (the first
// `left` of them stay), what has no size from now on, and what is somewhere else all
// of a sudden or gets the place of one that stood next to it, unless another one comes
// to where it was, as when a game puts its list in another order. Only what is near
// `box` counts. Their numbers, or none if they are more than `most`: then it is not
// one crate that breaks.
//   reals, at, step, words   their records: `words` numbers each and `step` records
//             for an object, from the `at`th on. The three rows of its matrix in the
//             world come first, and the sixteenth is how much it is enlarged. paired:
//             the record behind it has the matrix of the picture before
//   sphere    around what they all are, in its own space
//   matrices  sixteen numbers for each, column by column, in the space of `w`
// (Written out, for there can be a hundred thousand of them.)
export function takenAway({reals,at,step,words,paired,sphere:[sx,sy,sz,sr]},shown,left,matrices,w,box,most=MANY){
  const found=[],near=[],[ax,ay,az,bx,by,bz]=box,square=(a,b,c)=>a*a+b*b+c*c
  const wide=Math.max(square(w[0],w[1],w[2]),square(w[4],w[5],w[6]),square(w[8],w[9],w[10]))
  left=Math.min(left,matrices.length/16)
  const fewer=shown-left
  // How far the i-th will be from there, and how much it will be enlarged, both squared.
  const far=(m,x,y,z)=>{
    const X=matrices[m+12],Y=matrices[m+13],Z=matrices[m+14]
    return square(w[0]*X+w[4]*Y+w[8]*Z+w[12]-x,w[1]*X+w[5]*Y+w[9]*Z+w[13]-y,w[2]*X+w[6]*Y+w[10]*Z+w[14]-z)
  }
  const size=m=>wide*Math.max(square(matrices[m],matrices[m+1],matrices[m+2]),square(matrices[m+4],matrices[m+5],matrices[m+6]),square(matrices[m+8],matrices[m+9],matrices[m+10]))
  for(let i=0,b=at*words;i<shown;i++,b+=step*words){
    const s=reals[b+15],r=sr*s,X=reals[b+3],Y=reals[b+7],Z=reals[b+11]
    const x=reals[b]*sx+reals[b+1]*sy+reals[b+2]*sz+X
    if(!(r>0)||x+r<ax||x-r>bx)continue
    const y=reals[b+4]*sx+reals[b+5]*sy+reals[b+6]*sz+Y,z=reals[b+8]*sx+reals[b+9]*sy+reals[b+10]*sz+Z
    if(y+r<ay||y-r>by||z+r<az||z-r>bz)continue
    if(i<left&&size(i*16)>1e-4*s*s){
      // (What flies goes far in every picture.)
      const now=far(i*16,X,Y,Z),c=b+words
      if(now<=4*r*r||paired&&now<=16*square(X-reals[c+3],Y-reals[c+7],Z-reals[c+11])){if(fewer>0&&now>r*r/1e4&&near.length<=PLACES)near.push(i);continue}
    }
    if(found.length===most)return []
    found.push([i,X,Y,Z,r,s])
  }
  // A game takes one out of the middle by putting the last one in its place, or all
  // that come after it further down. What it puts there may have stood next to it.
  const put=(i,j)=>{const b=(at+j*step)*words,r=sr*reals[(at+i*step)*words+15];return far(i*16,reals[b+3],reals[b+7],reals[b+11])<r*r/1e4}
  if(near.length<=PLACES&&near.length*fewer<=PAIRS)for(const i of near)for(let k=1;k<=fewer;k++)if(i+k<shown&&put(i,i+k)||put(i,shown-k)){
    if(found.length===most)return []
    const b=(at+i*step)*words,s=reals[b+15]
    found.push([i,reals[b+3],reals[b+7],reals[b+11],sr*s,s])
    break
  }
  // Will fewer be at its place than there are now? (One that stands close beside it
  // all along does not come there.)
  const missed=([,x,y,z,r,s])=>{
    let n=0
    for(let i=0,b=at*words;i<shown;i++,b+=step*words)if(square(reals[b+3]-x,reals[b+7]-y,reals[b+11]-z)<r*r/16&&Math.abs(reals[b+15]-s)<.2*s)n++
    for(let m=0;m<left*16;m+=16)if(far(m,x,y,z)<r*r/16&&Math.abs(Math.sqrt(size(m))-s)<.2*s&&!--n)return false
    return true
  }
  return found.filter(one=>found.length*shown>PAIRS||missed(one)).map(([i])=>i)
}

export function exchanges({place,awaited,parts,about,can,tie,stay,set,seen,ready}){
  // An exchange: old, what stays, with what ties it; fresh, what all wait for;
  // held, what is there already and is not shown before the others. Each belongs
  // to one of them at most.
  const of=new Map(),open=new Set()
  let went=[],asked=[],came=[],frames=0
  function put(x,one,kind,how=true){one[kind].set(x,how);of.set(x,one)}
  function join(g,how,n,now){
    const a=of.get(g),b=of.get(n)
    let one=a??b
    if(!one)open.add(one={old:new Map(),fresh:new Map(),held:new Map(),since:now})
    // Both are one from now on.
    if(a&&b&&a!==b){
      for(const kind of ['old','fresh','held'])for(const [x,y] of b[kind])put(x,a,kind,y)
      a.since=Math.min(a.since,b.since)
      open.delete(b)
    }
    put(g,one,'old',how);put(n,one,'fresh')
  }
  function hold(x,one){
    if(one.held.has(x))return
    put(x,one,'held')
    set(x,false)
  }
  function end(one,bare=false){
    const {old,fresh,held}=one
    open.delete(one)
    for(const all of [old,fresh,held])for(const x of all.keys())of.delete(x)
    for(const x of fresh.keys())ready(x,bare)
    // (What has only just come may be hidden again by now.)
    for(const all of [old,held,fresh])for(const x of all.keys())set(x,seen(x))
  }
  return {
    get size(){return open.size},
    has:x=>of.has(x),
    // Is it in the picture for now, whatever the game wants? Undefined if none of
    // this is about it.
    shows(x){const one=of.get(x);return one?.old.has(x)?true:one?.held.has(x)?false:undefined},
    // It is to be seen from now on, or not any more, in the first picture of a
    // frame or a later one. True: it stays as it is for now. What is shown only in
    // some of the pictures of each frame, as a body in a mirror, is no exchange:
    // such a thing came late in the last frame and goes at the start of this one.
    turns(x,on,first){
      if(of.has(x))return true
      if(on){x.late=first?-1:frames;if(first)came.push(x);return false}
      if(!first||x.late===frames)return false
      went.push(x)
      return true
    },
    // Something has gone of which only this is left.
    goes(x){went.push(x)},
    // Something new that all have to wait for, and something that is there.
    asks(x){asked.push(x)},
    comes(x){came.push(x)},
    // What has gone since the last picture.
    get gone(){return went},
    get news(){return asked},
    // Before the first picture of a frame, once all that has gone and come is known.
    // total: how many there are. waiting: all that is new and not there yet.
    // saw(box): did the eye see this in the last frame from about where it is now?
    // Something that it has never seen from here is not kept for it.
    decide(total,waiting,{saw=()=>true,now=performance.now()}={}){
      const gone=went,news=asked,here=came
      went=[];asked=[];came=[];frames++
      if(!gone.length&&!open.size)return
      // What the game has put back, or shows again, is a thing like any other.
      for(const one of open)for(const g of [...one.old.keys()])if(seen(g)){one.old.delete(g);of.delete(g)}
      const boxes=new Map(),box=x=>{if(!boxes.has(x))boxes.set(x,place(x));return boxes.get(x)}
      const near=(a,b)=>{const p=box(a),q=box(b);return !!p&&!!q&&touch(p,q)},meet=(a,b)=>inPlaceOf(box(a),box(b))
      const each=(list,others,f)=>{if(list.length*others.length<=PAIRS)for(const a of list)for(const b of others)f(a,b)}
      // What comes to the place of something that stays already is part of it.
      each([...open].flatMap(one=>[...one.old]),news.filter(awaited),([g,how],n)=>{if(meet(g,n))join(g,how,n,now)})
      const wait=gone.length?[...waiting].filter(awaited):[],begun=[],bare=new Set()
      // (Some games hide thousands of things in a frame, by culling of their own.)
      if(wait.length&&(gone.length<=MANY||gone.length<=total/2)){
        const balls=new Map(gone.map(g=>[g,about(g)]))
        each(gone,wait,(g,n)=>{
          const at=box(n),ball=balls.get(g)
          if(!at||ball&&beside(ball,at)||!meet(g,n)||!saw(at))return
          if(!of.has(g)&&!can(g)){bare.add(n);return}
          if(!of.has(g))begun.push([g,n])
          join(g,of.has(g)?of.get(g).old.get(g):tie(g),n,now)
        })
      }
      each(begun,begun,([g,n],[h,m])=>{if(of.get(g)!==of.get(h)&&(near(g,h)||near(n,m)||near(g,m)))join(g,of.get(g).old.get(g),m,now)})
      for(const g of gone)if(!of.has(g))set(g,null)
      for(const n of bare)if(of.has(n))end(of.get(n),true)
      else ready(n,true)
      each(here,[...open].flatMap(one=>[...one.old.keys()].map(g=>[g,one])),(x,[g,one])=>{if(!of.has(x)&&meet(x,g)&&large(box(x),box(g)))hold(x,one)})
      for(const one of [...open]){
        if(!one.old.size||![...one.fresh.keys()].some(awaited)){end(one);continue}
        if(now-one.since>LONGEST||![...one.old.keys()].every(can)){end(one,true);continue}
        for(const n of one.fresh.keys())for(const x of parts(n))hold(x,one)
        for(const [x,how] of one.old)stay(x,how)
      }
    }}
}
