// Where things are shown. The world knows places at ticks; a picture is made
// at any moment between two of them. This keeps for every thing where it was
// at the tick before and where it is at the next, works out what lies in
// between and writes it into the objects of three.js. Whatever rests costs
// nothing.
import {Matrix4,Quaternion,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {turnTurn,turnVector,unit} from './turns.js'

const PLACES=['a','b','s'],TURNS=['qa','qb','qs']
const back=q=>[-q[0],-q[1],-q[2],q[3]]
const point=new Vector3(),turning=new Quaternion(),size=new Vector3(),matrix=new Matrix4(),spare=new Vector3()

// What is put right on what is shown (follow.js) glides there: so much of the
// way is left after a second as e to the minus this. What was off by more than
// so many metres is there at once.
const GLIDE=10,TOO_FAR=2

export function createShown(rate){
  // a: at the tick before, b: at the next, s: as shown. Every thing has a slot.
  let room=256,slots=0,round=0,stamp=0
  // By slot: how far what is shown is still from where it is.
  const gliding=new Map()
  const arrays=()=>({a:new Float64Array(room*3),b:new Float64Array(room*3),s:new Float64Array(room*3),qa:new Float32Array(room*4),qb:new Float32Array(room*4),qs:new Float32Array(room*4),
    moves:new Uint8Array(room),mark:new Uint32Array(room)})
  let S=arrays()
  const free=[],things=[],moving=[],changed=new Set(),frames=new WeakMap()

  function put(i,at,turn){
    for(const k of PLACES)for(let j=0;j<3;j++)S[k][i*3+j]=at[j]
    for(const k of TURNS)for(let j=0;j<4;j++)S[k][i*4+j]=turn[j]
  }

  // How the world looks from inside an object, or null when that is no
  // different. Worked out once for a picture.
  function inside(o){
    let f=frames.get(o)
    if(!f)frames.set(o,f={stamp:-1,level:true,inverse:new Matrix4(),turn:new Quaternion()})
    if(f.stamp!==stamp){
      f.stamp=stamp;o.updateWorldMatrix(true,false)
      const e=o.matrixWorld.elements
      f.level=e[0]===1&&e[5]===1&&e[10]===1&&!e[12]&&!e[13]&&!e[14]&&!e[1]&&!e[2]&&!e[4]&&!e[6]&&!e[8]&&!e[9]
      if(!f.level){f.inverse.copy(o.matrixWorld).invert();f.inverse.decompose(spare,f.turn,size)}
    }
    return f.level?null:f
  }

  function draw(t){
    const {s,qs}=S,i=t.slot,o=t.object,p=i*3,q=i*4
    let x=s[p],y=s[p+1],z=s[p+2],qx=qs[q],qy=qs[q+1],qz=qs[q+2],qw=qs[q+3]
    // What is drawn has its origin somewhere else.
    if(t.origin){
      const a=turnVector([qx,qy,qz,qw],t.origin.at)
      x+=a[0];y+=a[1];z+=a[2];if(t.origin.turn)[qx,qy,qz,qw]=turnTurn([qx,qy,qz,qw],t.origin.turn)
    }
    if(t.index>=0){
      // One of many instances: its matrix, at the size it had.
      const m=o.instanceMatrix.array,n=t.index*16,[sx,sy,sz]=t.scale,frame=inside(o)
      changed.add(o)
      if(frame){matrix.compose(point.set(x,y,z),turning.set(qx,qy,qz,qw),size.set(sx,sy,sz)).premultiply(frame.inverse).toArray(m,n);return}
      const x2=qx+qx,y2=qy+qy,z2=qz+qz,xx=qx*x2,xy=qx*y2,xz=qx*z2,yy=qy*y2,yz=qy*z2,zz=qz*z2,wx=qw*x2,wy=qw*y2,wz=qw*z2
      m[n]=(1-yy-zz)*sx;m[n+1]=(xy+wz)*sx;m[n+2]=(xz-wy)*sx;m[n+4]=(xy-wz)*sy;m[n+5]=(1-xx-zz)*sy;m[n+6]=(yz+wx)*sy
      m[n+8]=(xz+wy)*sz;m[n+9]=(yz-wx)*sz;m[n+10]=(1-xx-yy)*sz;m[n+12]=x;m[n+13]=y;m[n+14]=z
      return
    }
    const frame=o.parent&&inside(o.parent)
    o.position.set(x,y,z)
    if(frame)o.position.applyMatrix4(frame.inverse)
    // A person turns as the game likes.
    if(!t.walks){o.quaternion.set(qx,qy,qz,qw);if(frame)o.quaternion.premultiply(frame.turn)}
    if(!o.matrixAutoUpdate){o.updateMatrix();o.matrixWorldNeedsUpdate=true}
  }
  function flush(){for(const o of changed)o.instanceMatrix.needsUpdate=true;changed.clear()}
  const redraw=t=>{if(t.object){stamp++;draw(t);flush()}}

  const shown={
    draw:redraw,
    // What nothing moves any more is drawn once at a place.
    stand(what,at,turn){const t={...what,walks:false};shown.add(t,at,turn);redraw(t);t.object=null;shown.drop(t)},
    add(t,at,turn){
      let i=free.pop()
      if(i===undefined){
        i=slots++
        if(i>=room){const old=S;room*=2;S=arrays();for(const k in S)S[k].set(old[k])}
      }
      things[i]=t;t.slot=i;S.moves[i]=0;put(i,at,turn)
    },
    drop(t){
      const i=t.slot
      if(S.moves[i]){S.moves[i]=0;const k=moving.indexOf(i);moving[k]=moving[moving.length-1];moving.pop()}
      // A mesh stays where it is until the game takes it away. An instance
      // cannot be taken away alone, so it shrinks to nothing.
      if(t.index>=0&&t.object){t.object.instanceMatrix.array.fill(0,t.index*16,t.index*16+15);t.object.instanceMatrix.needsUpdate=true}
      things[i]=undefined;t.slot=-1;free.push(i);gliding.delete(i)
    },
    // At once, with nothing in between.
    put(t,at,turn){gliding.delete(t.slot);put(t.slot,at,turn);redraw(t)},
    at(t){const {s}=S,i=t.slot*3;return i<0?null:[s[i],s[i+1],s[i+2]]},
    height:t=>S.s[t.slot*3+1],
    turn(t){const {qs}=S,i=t.slot*4;return i<0?null:[qs[i],qs[i+1],qs[i+2],qs[i+3]]},
    speed(t){const {a,b}=S,i=t.slot*3;return i<0?null:[(b[i]-a[i])*rate,(b[i+1]-a[i+1])*rate,(b[i+2]-a[i+2])*rate]},
    // rad/s, as far as two pictures can tell: less than half a turn in a tick.
    spin(t){
      const {qa,qb}=S,i=t.slot*4
      if(i<0)return null
      const [x,y,z,w]=turnTurn([qb[i],qb[i+1],qb[i+2],qb[i+3]],back([qa[i],qa[i+1],qa[i+2],qa[i+3]])),s=Math.hypot(x,y,z),k=(w<0?-1:1)*(s>1e-6?2*Math.atan2(s,Math.abs(w))/s:2)*rate
      return [x*k,y*k,z*k]
    },

    // One tick more: what was next is now behind. The records are those of
    // px_moves (world.c); find(ref) gives the thing or null.
    tick({f64,f32,u32},start,count,find){
      const {a,b,qa,qb,moves,mark}=S
      round++
      for(const i of moving){for(let j=0;j<3;j++)a[i*3+j]=b[i*3+j];for(let j=0;j<4;j++)qa[i*4+j]=qb[i*4+j]}
      for(let n=0;n<count;n++){
        const d=(start>>3)+n*6,p=d*2,t=find(u32[p+10])
        if(!t)continue
        const i=t.slot,how=u32[p+11]
        b[i*3]=f64[d];b[i*3+1]=f64[d+1];b[i*3+2]=f64[d+2]
        qb[i*4]=f32[p+6];qb[i*4+1]=f32[p+7];qb[i*4+2]=f32[p+8];qb[i*4+3]=f32[p+9]
        t.asleep=(how&1)!==0
        // Put there, not moved there: nothing lies in between.
        if(how&2){for(let j=0;j<3;j++)a[i*3+j]=b[i*3+j];for(let j=0;j<4;j++)qa[i*4+j]=qb[i*4+j]}
        mark[i]=round
        if(!moves[i]){moves[i]=1;moving.push(i)}
      }
    },
    // What was put right in that tick: see righted in host.js. The world has
    // been so all along; only the picture was somewhere else, and glides.
    right({f64,f32,u32},start,count,find){
      const {a,b,qa,qb,moves,mark}=S
      for(let n=0,o=start;n<count;n++,o+=80){
        const d=o>>3,p=o>>2,t=find(u32[p+17])
        if(!t)continue
        const i=t.slot,at=[f32[p+10],f32[p+11],f32[p+12]],turn=[f32[p+13],f32[p+14],f32[p+15],f32[p+16]],old=gliding.get(i)
        // Where it was at the tick before is as far off as it was now, so
        // that it moves on from there as it does in truth.
        const comes=moves[i]&&mark[i]===round,was=turnTurn(back(turn),[qa[i*4],qa[i*4+1],qa[i*4+2],qa[i*4+3]])
        for(let j=0;j<3;j++){b[i*3+j]=f64[d+j];a[i*3+j]=comes?a[i*3+j]-at[j]:b[i*3+j]}
        for(let j=0;j<4;j++){qb[i*4+j]=f32[p+6+j];qa[i*4+j]=comes?was[j]:qb[i*4+j]}
        if(u32[p+18])t.asleep=true
        const off=old?old.at.map((v,j)=>v+at[j]):at,bent=old?turnTurn(old.turn,turn):turn
        if(Math.hypot(...off)>TOO_FAR)gliding.delete(i);else gliding.set(i,{at:off,turn:bent})
        // What rests there does not move by itself: the next picture has to
        // look at it all the same.
        if(!moves[i]){moves[i]=1;moving.push(i)}
      }
    },

    // Shows everything between the tick before (0) and the next (1), so many
    // seconds after the last time.
    show(k,seconds=0){
      const {a,b,s,qa,qb,qs,moves,mark}=S,e=1-k
      stamp++
      for(let n=moving.length;n--;){
        const i=moving[n],p=i*3,q=i*4
        if(mark[i]!==round){
          // The last tick did not move it: it is where it was, and at rest.
          moves[i]=0;moving[n]=moving[moving.length-1];moving.pop()
          for(let j=0;j<3;j++)a[p+j]=s[p+j]=b[p+j]
          for(let j=0;j<4;j++)qa[q+j]=qs[q+j]=qb[q+j]
        }else{
          for(let j=0;j<3;j++)s[p+j]=a[p+j]+(b[p+j]-a[p+j])*k
          const f=qa[q]*qb[q]+qa[q+1]*qb[q+1]+qa[q+2]*qb[q+2]+qa[q+3]*qb[q+3]<0?-k:k
          const x=qa[q]*e+qb[q]*f,y=qa[q+1]*e+qb[q+1]*f,z=qa[q+2]*e+qb[q+2]*f,w=qa[q+3]*e+qb[q+3]*f,l=1/Math.sqrt(x*x+y*y+z*z+w*w)
          qs[q]=x*l;qs[q+1]=y*l;qs[q+2]=z*l;qs[q+3]=w*l
        }
        if(things[i].object&&!gliding.has(i))draw(things[i])
      }
      if(gliding.size){
        const left=Math.exp(-GLIDE*Math.max(0,seconds))
        for(const [i,g] of gliding){
          const p=i*3,q=i*4
          if(!moves[i]){for(let j=0;j<3;j++)s[p+j]=b[p+j];for(let j=0;j<4;j++)qs[q+j]=qb[q+j]}
          g.at=g.at.map(v=>v*left);g.turn=unit(g.turn.map((v,j)=>j<3?v*left*(g.turn[3]<0?-1:1):1-left+left*Math.abs(v)))
          if(Math.hypot(...g.at)<.0005&&g.turn[3]>.999999)gliding.delete(i)
          else{
            const turn=turnTurn(g.turn,[qs[q],qs[q+1],qs[q+2],qs[q+3]])
            for(let j=0;j<3;j++)s[p+j]+=g.at[j]
            for(let j=0;j<4;j++)qs[q+j]=turn[j]
          }
          if(things[i].object)draw(things[i])
        }
      }
      flush()
    },
    get gliding(){return gliding.size},
    get moving(){return moving.length},
    get things(){return things.filter(Boolean)}
  }
  return shown
}

// How large an instance is in the world.
export function instanceSize(object,index){
  object.updateWorldMatrix(true,false)
  object.getMatrixAt(index,matrix)
  const e=matrix.premultiply(object.matrixWorld).elements
  return [Math.hypot(e[0],e[1],e[2]),Math.hypot(e[4],e[5],e[6]),Math.hypot(e[8],e[9],e[10])]
}
