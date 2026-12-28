// Pieces with straight sides, each with a number of its own, every number from
// 0 to 1 as likely: how paint flakes, mud cracks and ice breaks. Every piece is
// what lies nearest to one of 512 points in a block that repeats.
//
// They are worked out at the very place that asks and not looked up in a
// picture of them, so their sides are sharp however near one looks, and it is
// known how far the next side is and what lies behind it. A table says which nine
// points can matter at all in each corner of the block, and from how near on, so
// most are never tried. Three of them are one texel with all there is to know:
// where they are, what they are called and how near they come. Cards of NVIDIA
// need twice and a half as long when the points lie in a list of their own and the
// table only names them, though it is six times smaller then. In plain code and as
// shader nodes, by the same rules.
import {Data3DTexture,NearestFilter,RepeatWrapping,RGBAIntegerFormat,UnsignedIntType} from "../../node_modules/three/build/three.webgpu.js"
import {Break,If,Loop,float,ivec3,texture3DLoad,uvec3,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {ASKEW,straight} from './volumes.js'
import {pick} from './words.js'

// PARTS: a point lies on one of so many places along each axis of its cell.
const CELLS=8,FINE=32,MANY=9,PARTS=128,CORNER=CELLS/FINE*Math.sqrt(3)/2 // from the middle of a corner of the block to its end

let made=null
export function pieceTable(){
  if(made)return made
  let seed=7654321
  const chance=()=>((seed=(seed*1664525+1013904223)>>>0)/2**32)
  // Where each point is in its cell, and its number.
  const points=Float32Array.from({length:CELLS**3*4},(_,i)=>i%4===3?chance():Math.floor(chance()*PARTS)/PARTS)
  Array.from({length:CELLS**3},(_,i)=>i).sort((a,b)=>points[a*4+3]-points[b*4+3]).forEach((c,i)=>{points[c*4+3]=(i+.5)/CELLS**3})
  // For each corner of the block the nearest point first, and then those whose
  // side is nearest: three to a texel, and three texels, FINE apart along z. A
  // point is one number: nine bits each say where it is along the axes, in parts
  // of a cell from one cell before that of the corner, and five begin its number.
  // The last number of a texel has ten bits for each of the three: four more of
  // its number, and how far its side is at least from anywhere in the corner, in
  // 64ths of a piece.
  const table=new Uint32Array(FINE**3*MANY/3*4),R=new Float32Array(81),D=new Float32Array(27),t=new Float32Array(27),per=FINE/CELLS
  for(let z=0,i=0;z<FINE;z++)for(let y=0;y<FINE;y++)for(let x=0;x<FINE;x++,i++){
    const px=(x+.5)/per,py=(y+.5)/per,pz=(z+.5)/per,bx=Math.floor(px),by=Math.floor(py),bz=Math.floor(pz),idOf=k=>((bz+(k/9|0)-1&7)*CELLS+(by+(k/3|0)%3-1&7))*CELLS+(bx+k%3-1&7)
    let a=0
    for(let k=0;k<27;k++){
      const id=idOf(k),rx=bx+k%3-1+points[id*4]-px,ry=by+(k/3|0)%3-1+points[id*4+1]-py,rz=bz+(k/9|0)-1+points[id*4+2]-pz
      R[k*3]=rx;R[k*3+1]=ry;R[k*3+2]=rz;D[k]=rx*rx+ry*ry+rz*rz;if(D[k]<D[a])a=k
    }
    for(let k=0;k<27;k++)t[k]=k===a?-1:(D[k]-D[a])/(2*Math.hypot(R[a*3]-R[k*3],R[a*3+1]-R[k*3+1],R[a*3+2]-R[k*3+2]))
    for(let c=0;c<MANY;c++){
      let best=0
      for(let k=1;k<27;k++)if(t[k]<t[best])best=k
      const id=idOf(best),at=(i+(c/3|0)*FINE**3)*4,rank=Math.floor(points[id*4+3]*CELLS**3),along=(o,j)=>(o+points[id*4+j])*PARTS
      table[at+c%3]=along(best%3,0)|along((best/3|0)%3,1)<<9|along(best/9|0,2)<<18|rank<<27
      table[at+3]|=(rank>>5|Math.min(63,Math.floor(Math.max(0,t[best]-CORNER)*64))<<4)<<c%3*10
      t[best]=9
    }
  }
  const map=Object.assign(new Data3DTexture(table,FINE,FINE,FINE*MANY/3),{name:'layered pieces',format:RGBAIntegerFormat,type:UnsignedIntType,internalFormat:null,minFilter:NearestFilter,magFilter:NearestFilter,wrapS:RepeatWrapping,wrapT:RepeatWrapping,wrapR:RepeatWrapping,unpackAlignment:1,needsUpdate:true})
  return made={points,table,cells:CELLS,map}
}

// ---- plain code. q: a place, in pieces, and askew to the axes (volumes.js).
function around(q){
  const {table}=pieceTable(),u=q.map(v=>v-Math.floor(v/CELLS)*CELLS),g=u.map(v=>Math.min(FINE-1,Math.floor(v*FINE/CELLS))),i=(g[2]*FINE+g[1])*FINE+g[0]
  return Array.from({length:MANY},(_,c)=>{
    const at=(i+(c/3|0)*FINE**3)*4,one=table[at+c%3],p=[one&511,one>>>9&511,one>>>18&511],o=p.map((v,j)=>Math.floor(u[j])+(v>>7)-1),rank=one>>>27|(table[at+3]>>>c%3*10&15)<<5
    return {id:((o[2]&7)*CELLS+(o[1]&7))*CELLS+(o[0]&7),from:p.map((v,j)=>v/PARTS-1-(u[j]-Math.floor(u[j]))),number:(rank+.5)/CELLS**3}
  })
}
const len2=v=>v[0]*v[0]+v[1]*v[1]+v[2]*v[2]
// Which piece a place is in: where its middle lies from there, and its number.
export const pieceAt=q=>around(q).reduce((a,b)=>len2(b.from)<len2(a.from)?b:a)
// The nearest side, along a surface that faces `normal`, to a piece for whose
// number `beyond` holds. size: metres of a piece, along each axis. away: how
// many metres it is, way: the way back from it, next: the number behind it.
export function sideAt(q,mine,size,normal,beyond=()=>true){
  const best={away:1e3,way:[0,0,0],next:mine.number}
  for(const b of around(q)){
    const g=mine.from.map((v,j)=>v-b.from[j])
    if(len2(g)<1e-8||!beyond(b.number))continue
    const slope=straight(g).map((v,j)=>v/size[j]),out=slope[0]*normal[0]+slope[1]*normal[1]+slope[2]*normal[2],flat=slope.map((v,j)=>v-normal[j]*out),l=Math.max(1e-6,Math.sqrt(len2(flat))),away=(len2(b.from)-len2(mine.from))/2/l
    if(away<best.away)Object.assign(best,{away,way:flat.map(v=>v/l),next:b.number})
  }
  return best
}
// The ball that a place is deepest in, or nearest to: each piece has one about its
// middle, no larger than radius and as large as its number says, and `share` of
// them are there. R: how large it is where the surface cuts through it, away: how
// many metres its rim is, less than nothing outside of it, way: to its middle.
// reach: from how far outside somebody asks. So far a ball counts beyond the sides
// of its own piece, or a dent about a hole would end in a straight line there. And
// where the surface just misses a ball R is less than nothing, or a dent would be
// there all at once.
export function ballAt(q,mine,size,normal,{radius,share,reach=0}){
  const metres=p=>straight(p.from).map((v,j)=>v*size[j]),of=p=>{
    const to=metres(p),deep=to[0]*normal[0]+to[1]*normal[1]+to[2]*normal[2],flat=to.map((v,j)=>v-normal[j]*deep),l=Math.max(1e-6,Math.sqrt(len2(flat))),r=radius*((p.number*37.7)%1*.45+.55),into=r*r-deep*deep,R=into>0?Math.sqrt(into):reach>0?-Math.sqrt(-into):0
    return {R,away:p.number<share&&R>-reach?R-l:-size[0],way:flat.map(v=>v/l)}
  },own=of(mine)
  return reach>0&&Math.sqrt(len2(metres(mine)))<radius+reach?around(q).map(of).reduce((a,b)=>b.away>a.away?b:a,own):own
}

// ---- the same as shader nodes, to be called inside a Fn. Three points are
// worked out at a time: X, Y, Z, W are the first, the second .. of all three.
export function pieceNodes(){
  const {map}=pieceTable()
  const load=({corner},i)=>texture3DLoad(map,ivec3(corner.x,corner.y,corner.z.add(i.mul?i.mul(FINE):i*FINE)))
  // corner: which one of the block, into: where in its cell, from one cell before
  // that, first: the three nearest points.
  const open=q=>{const u=q.div(CELLS).fract().mul(CELLS).toVar(),at={corner:ivec3(u.mul(FINE/CELLS)).min(ivec3(FINE-1)).toVar(),into:u.fract().add(1).toVar()};return Object.assign(at,{first:load(at,0).toVar()})}
  const least=t=>float(t.w.shiftRight(4).bitAnd(63)).div(64),last=at=>float(load(at,2).w.shiftRight(24).bitAnd(63)).div(64)
  const three=(t,{into})=>{
    const along=(n,o)=>vec3(t.xyz.shiftRight(uvec3(n)).bitAnd(uvec3(511))).div(PARTS).sub(o).toVar()
    return {X:along(0,into.x),Y:along(9,into.y),Z:along(18,into.z),W:vec3(t.xyz.shiftRight(uvec3(27)).bitOr(uvec3(t.w,t.w.shiftRight(10),t.w.shiftRight(20)).bitAnd(uvec3(15)).shiftLeft(uvec3(5)))).add(.5).div(CELLS**3).toVar()}
  }
  const lowest=v=>v.x.min(v.y).min(v.z).toVar(),which=v=>pick(v.x.lessThanEqual(v.y.min(v.z)),vec3(1,0,0),pick(v.y.lessThanEqual(v.z),vec3(0,1,0),vec3(0,0,1)))
  return {
    // mine: where its middle lies from here (xyz), and its number (w). at: what the
    // table says there, for asking more about it.
    piece(q){
      const at=open(q),out=vec4(0).toVar(),near=float(1e9).toVar(),t=at.first.toVar()
      Loop(MANY/3,({i})=>{
        If(i.greaterThan(0),()=>{t.assign(load(at,i));If(least(t).greaterThan(0),()=>{Break()})})
        const {X,Y,Z,W}=three(t,at),d=X.mul(X).add(Y.mul(Y)).add(Z.mul(Z)).toVar(),l=lowest(d)
        If(l.lessThan(near),()=>{const w=which(d);near.assign(l);out.assign(vec4(X.dot(w),Y.dot(w),Z.dot(w),W.dot(w)))})
      })
      return {mine:out,at}
    },
    // How many metres away a piece can begin that the table does not know of from
    // here.
    unseen:({at,size})=>last(at).mul(size.x.min(size.y).min(size.z)).mul(.8).toVar(),
    // worth: whether there can be one at all. limit: how many metres away nobody
    // asks any more.
    side({at,mine,size},normal,beyond=null,{worth=null,limit=null}={}){
      const away=float(1e3).toVar(),way=vec3(0).toVar(),next=mine.w.toVar(),small=size.x.min(size.y).min(size.z).mul(.8).toVar()
      const look=()=>{
        const all=[at.first,load(at,1).toVar(),load(at,2).toVar()],g=vec3(0).toVar(),per=ASKEW.map(r=>vec3(...r).div(size).toVar()),deep=mine.xyz.dot(mine.xyz).toVar()
        Loop(MANY/3,({i})=>{
          const t=pick(i.equal(0),all[0],pick(i.equal(1),all[1],all[2]))
          If(i.greaterThan(0).and(least(t).mul(small).greaterThan(limit?away.min(limit):away)),()=>{Break()})
          const {X,Y,Z,W}=three(t,at),gx=mine.x.sub(X).toVar(),gy=mine.y.sub(Y).toVar(),gz=mine.z.sub(Z).toVar()
          // How the difference between the two rises, for each metre, and that along
          // the surface.
          const rise=['x','y','z'].map(c=>gx.mul(per[0][c]).add(gy.mul(per[1][c])).add(gz.mul(per[2][c])).toVar()),out=rise[0].mul(normal.x).add(rise[1].mul(normal.y)).add(rise[2].mul(normal.z)).toVar()
          const flat=['x','y','z'].map((c,j)=>rise[j].sub(out.mul(normal[c])).toVar()),l=flat[0].mul(flat[0]).add(flat[1].mul(flat[1])).add(flat[2].mul(flat[2])).max(1e-12).inverseSqrt()
          const d=X.mul(X).add(Y.mul(Y)).add(Z.mul(Z)).sub(deep).mul(.5).mul(l),other=gx.mul(gx).add(gy.mul(gy)).add(gz.mul(gz)).greaterThan(vec3(1e-8))
          const far=pick(other,d,vec3(1e3)).toVar();if(beyond)far.assign(pick(beyond(W),far,vec3(1e3)))
          const m=lowest(far)
          If(m.lessThan(away),()=>{const w=which(far);away.assign(m);g.assign(vec3(gx.dot(w),gy.dot(w),gz.dot(w)));next.assign(W.dot(w))})
        })
        const rise=per[0].mul(g.x).add(per[1].mul(g.y)).add(per[2].mul(g.z)).toVar(),flat=rise.sub(normal.mul(rise.dot(normal))).toVar()
        way.assign(flat.div(flat.length().max(1e-6)))
      }
      if(worth)If(worth,look);else look()
      return {away,way,next}
    },
    // unseen: away is then no less than it could be of a ball the table does not
    // know of from here.
    ball({at,mine,size},normal,{radius,share,reach=null,unseen=false}){
      const axes=ASKEW.map(r=>vec3(...r).mul(size).toVar()),large=n=>radius.mul(n.mul(37.7).fract().mul(.45).add(.55)),none=size.x.negate()
      // How large it is, from how far into it the surface goes: both squared.
      const cut=reach?v=>v.abs().sqrt().mul(v.sign()):v=>v.max(0).sqrt(),there=(R,l,v0)=>pick(R.greaterThan(reach?v0(reach.negate()):v0(0)),R.sub(l),v0(none))
      const to=axes[0].mul(mine.x).add(axes[1].mul(mine.y)).add(axes[2].mul(mine.z)).toVar(),deep=to.dot(normal).toVar(),flat=to.sub(normal.mul(deep)).toVar(),r=large(mine.w).toVar(),R=cut(r.mul(r).sub(deep.mul(deep)).toVar()).toVar()
      const away=pick(mine.w.lessThan(share),there(R,flat.dot(flat).sqrt(),float),none).toVar()
      if(reach){
        // No ball comes here whose middle is further than this, and none has its
        // middle nearer than that of the place's own piece. Of what lies behind a
        // side, its middle is as far beyond that as the own one is on this side.
        const near=to.length().toVar(),most=radius.add(reach).toVar(),small=size.x.min(size.y).min(size.z).mul(.8).toVar()
        If(near.lessThan(most),()=>{
          Loop(MANY/3,({i})=>{
            const t=at.first.toVar()
            If(i.greaterThan(0),()=>{t.assign(load(at,i));If(least(t).mul(small).greaterThan(most.add(near).mul(.5)),()=>{Break()})})
            const {X,Y,Z,W}=three(t,at),[x,y,z]=['x','y','z'].map(c=>X.mul(axes[0][c]).add(Y.mul(axes[1][c])).add(Z.mul(axes[2][c])).toVar()),d=x.mul(normal.x).add(y.mul(normal.y)).add(z.mul(normal.z)).toVar()
            const l=x.mul(x).add(y.mul(y)).add(z.mul(z)).sub(d.mul(d)).max(0).sqrt(),r=large(W).toVar(),Rs=cut(r.mul(r).sub(d.mul(d)).toVar()).toVar(),out=pick(W.lessThan(vec3(share)),there(Rs,l,vec3),vec3(none)).toVar(),m=out.x.max(out.y).max(out.z).toVar()
            If(m.greaterThan(away),()=>{const w=which(out.negate().toVar());away.assign(m);R.assign(Rs.dot(w));flat.assign(vec3(x.dot(w),y.dot(w),z.dot(w)).sub(normal.mul(d.dot(w))))})
          })
          if(unseen)away.assign(away.max(radius.add(near).sub(last(at).mul(small).mul(2))))
        })
      }
      return {R,away,way:flat.mul(flat.dot(flat).max(1e-12).inverseSqrt()).toVar()}
    },
  }
}
