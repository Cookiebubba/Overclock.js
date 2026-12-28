// How high the layers are, in plain code: for feet and wheels, for what rolls
// and for where water stops. The same rules and the same numbers as in the
// shaders (evaluate.js), from a small copy of every height, so that it can be
// asked anywhere at once and nothing has to be read back from the card. What
// has gathered at the foot of a thing (bank) is left out.
import {DataUtils} from "../../node_modules/three/build/three.webgpu.js"
import {BOTH,VIEWS,dipOf,ease,frays,join,levelFor} from './stack.js'
import {ballAt,pieceAt,sideAt} from './pieces.js'
import {askew,noiseVolume,straight} from './volumes.js'
import {pictureIn,repeats} from './pictures.js'

const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t,SKIN=.004,LEAST=.35,ROUNDED=.3,FEW=.003,DIPS=4 // as in evaluate.js
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],unit=v=>{const l=Math.hypot(...v)||1;return v.map(c=>c/l)},wrap=(i,n)=>((i%n)+n)%n
const list=v=>typeof v==='number'?[v,v,v]:v.isVector2?[v.x,v.y]:[v.x,v.y,v.z]

// A block that repeats, between its cells: its value, or its slope as well.
// p: 1 is once through all of it.
export function blockReader({map}){
  const {data,width:n}=map.image,values=Float32Array.from(data,DataUtils.fromHalfFloat)
  return (p,from=0,to=1)=>{
    // Map baking also visits every texel. Keep the eight corners and
    // weights in registers, in the same order as a point query.
    const x=p[0]*n-.5,y=p[1]*n-.5,z=p[2]*n-.5
    const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z),u=x-i,v=y-j,w=z-k
    const x0=wrap(i,n),y0=wrap(j,n),z0=wrap(k,n)
    const x1=(x0+1)%n,y1=(y0+1)%n,z1=(z0+1)%n
    const sum=Array(to-from).fill(0)
    for(let c=0;c<8;c++){
      const weight=(c&1?u:1-u)*(c&2?v:1-v)*(c&4?w:1-w)
      const at=(((c&4?z1:z0)*n+(c&2?y1:y0))*n+(c&1?x1:x0))*4
      if(weight)for(let a=from;a<to;a++)sum[a-from]+=weight*values[at+a]
    }
    return to-from===1?sum[0]:sum
  }
}
// The heights of a surface, each level half as fine as the one before.
const pyramids=new WeakMap()
function levelsOf(surface){
  let out=pyramids.get(surface)
  if(out)return out
  out=[surface.low]
  for(let l=out[0];l.w>1&&l.h>1;){
    const w=l.w>>1,h=l.h>>1,values=new Float32Array(w*h)
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)values[y*w+x]=(l.values[2*y*l.w+2*x]+l.values[2*y*l.w+2*x+1]+l.values[(2*y+1)*l.w+2*x]+l.values[(2*y+1)*l.w+2*x+1])/4
    out.push(l={w,h,values})
  }
  pyramids.set(surface,out)
  return out
}
function look({w,h,values},s,t){
  const x=s*w-.5,y=t*h-.5,i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,a=wrap(i,w),b=wrap(i+1,w),c=wrap(j,h)*w,d=wrap(j+1,h)*w
  return mix(mix(values[c+a],values[c+b],u),mix(values[d+a],values[d+b],u),v)
}

// stack: from stackOf. set: from loadSurfaces. knobs: the evaluator's, whose
// numbers may change at any time. masks: the pictures of its masks, textures or
// {width,height,data} of bytes. What is only on the card counts as nothing there.
// clock: seconds, for what flows; by a flow map of its own it stands still here.
export function asker(stack,set,knobs,{masks={},clock={value:0}}={}){
  const {layers}=stack,surfaces=layers.map(l=>l.surface?set.surfaces[l.surface]:null),wide=set.size[0]
  const block=noiseVolume(),noise=blockReader(block),cells=block.cells
  const missed=new Set()
  const n=(i,k)=>knobs[i][k].value,repeat=(i,at)=>layers[i].size==='uv'?at.perUV:n(i,'size').x
  // Where on its picture a layer is looked up, as in the shaders.
  function places(i,at){
    const l=layers[i],{x:w,y:h}=n(i,'size'),per=l.size==='uv'?1:at.perUV,turn=l.turn?n(i,'turn'):0,c=Math.cos(turn),z=Math.sin(turn),out=[]
    const {place:p,normal:N}=at
    // R, D: the picture's right and down, for what flows down.
    const put=(s,t,R,D,weight=1)=>{
      if(!(weight>0))return
      const its={s:(s*c+t*z)/w,t:(t*c-s*z)/h}
      if(!l.flow){out.push({...its,weight});return}
      const far=n(i,'flowFar'),unit=l.size==='uv'?[at.perUV,at.perUV]:[w,h],fall=dot(N,at.up),down=at.up.map((v,j)=>N[j]*fall-v),way=l.flow.way==='down'?[dot(down,R),dot(down,D)]:l.flow.way==='map'?[0,0]:list(n(i,'flowWay'))
      const go=[(way[0]*c+way[1]*z)/unit[0]*far,(way[1]*c-way[0]*z)/unit[1]*far],turns=clock.value*n(i,'flow')/far+noise(askew(p.map(v=>v/(unit[0]*1.5*cells)))),flows=ease(.02,.12,Math.hypot(...way))
      if(Array.isArray(l.flow.way)){const on=clock.value*n(i,'flow')/far;out.push({s:its.s-go[0]*on,t:its.t-go[1]*on,weight});return}
      if(flows<1)out.push({...its,weight:weight*(1-flows)})
      if(flows)for(const late of [0,.5]){const v=turns+late,f=v-Math.floor(v),jump=k=>((Math.floor(v)*k)%1+1)%1;out.push({s:its.s+go[0]*(.5-f)+jump(.37),t:its.t+go[1]*(.5-f)+jump(.71),weight:weight*flows*ease(.5-BOTH,.5+BOTH,1-Math.abs(2*f-1))})}
    }
    if(l.project==='uv')put(at.uv[0]*per,at.uv[1]*per,at.right??[1,0,0],at.down??[0,0,1])
    else if(l.project==='ground')put(p[0],p[2],[1,0,0],[0,0,1])
    else{
      const c=N.map(v=>Math.max(0,Math.abs(v)-.35)**3),least=Math.min(...c)+(c[0]+c[1]+c[2])*.004,a=c.map(v=>Math.max(0,v-least)),some=a[0]+a[1]+a[2],all=some||1,s=N.map(v=>v<0?-1:1)
      if(!some)a[c.indexOf(Math.max(...c))]=1
      put(-p[2]*s[0],-p[1],[0,0,-s[0]],[0,-1,0],a[0]/all);put(p[0],p[2]*s[1],[1,0,0],[0,0,s[1]],a[1]/all);put(p[0]*s[2],-p[1],[s[2],0,0],[0,-1,0],a[2]/all)
    }
    return out
  }
  // blur: a level of the full picture, 0 the finest.
  function own(i,its,blur=0){
    const all=levelsOf(surfaces[i]),level=clamp(blur-Math.log2(wide/all[0].w),0,all.length-1),a=Math.floor(level),f=level-a
    const h=its.map(p=>{const v=look(all[a],p.s,p.t);return f?mix(v,look(all[Math.min(all.length-1,a+1)],p.s,p.t),f):v})
    return h.reduce((s,v,j)=>s+v*its[j].weight,0)*n(i,'relief')
  }
  // l: the same for something soft, whose edge is round.
  const lip=s=>{const c=clamp(s);return Math.sqrt(c*(2-c))}
  // Which piece a place is in, its sides bent as in the shaders.
  function pieceOf(i,at,path){
    const k=key=>knobs[i][path+key].value,size=list(k('size')),q=askew(at.place.map((c,j)=>c/size[j])).map((c,j)=>c+k('seed')*[5.84,1.52,3.28][j])
    const turn=(per,more)=>noise(q.map(c=>c/(per*cells)+more),1,4),a=turn(.8,0),b=turn(.15,.4),bent=q.map((c,j)=>c+(a[j]+b[j]*.16)*k('rough')*.04)
    return {q:bent,size,mine:pieceAt(bent)}
  }
  function maskOf(m,i,at,now,path='where.'){
    if(!m)return {v:1,l:1}
    const k=key=>knobs[i][path+key].value,of=()=>m.of.map((x,j)=>maskOf(x,i,at,now,path+j+'.'))
    let v,d=null,jumps=[]
    if(m.kind==='value')return {v:k('value'),l:k('value'),s:k('value')}
    if(m.kind==='all')return of().reduce((a,b)=>({v:a.v*b.v,l:a.l*b.l,s:Math.min(a.s,b.s),away:Math.min(a.away??1e3,b.away??1e3),ranged:a.ranged&&b.ranged}))
    if(m.kind==='any')return of().reduce((a,b)=>({v:Math.max(a.v,b.v),l:Math.max(a.l,b.l),s:Math.max(a.s,b.s),away:Math.max(a.away??-1e3,b.away??-1e3),ranged:a.ranged&&b.ranged}))
    if(m.kind==='not'){const [a]=of();return {v:1-a.v,l:a.ranged?lip(1-a.s):1-a.l,s:1-a.s,away:a.away==null?a.away:-a.away,ranged:a.ranged}}
    if(m.kind==='blend'){
      const all=m.of.map((x,j)=>({...at.afar&&frays(m,j)?{v:.5}:maskOf(x,i,at,now,path+j+'.'),w:k(j+'.weight')}))
      v=all.reduce((s,x)=>s+x.v*x.w,0);d=[0,1,2].map(j=>all.reduce((s,x)=>s+(x.d?.[j]??0)*x.w,0));jumps=all.flatMap(x=>(x.jumps??[]).map(j=>({...j,w:j.w*x.w})))
    }else if(m.kind==='noise'){
      const size=list(k('size')),seed=k('seed'),q=askew(at.place.map((c,j)=>c/(size[j]*cells))).map((c,j)=>c+seed*[.37,.71,.13][j]),a=noise(q,0,4),b=noise(q.map(c=>c*3.71+.31),0,4),rough=k('rough')
      v=a[0]-.5+(b[0]-.5)*rough+.5;d=straight([1,2,3].map(j=>a[j]+b[j]*rough*3.71)).map((v,j)=>v/(size[j]*cells))
    }else if(m.kind==='flakes'){const p=pieceOf(i,at,path);v=p.mine.number;d=[0,0,0];jumps=[{p,w:1}]}
    else if(m.kind==='cracks'){const p=pieceOf(i,at,path),side=sideAt(p.q,p.mine,p.size,at.normal);v=side.away;d=side.way}
    else if(m.kind==='spots'){
      const p=pieceOf(i,at,path),{R,away,way}=ballAt(p.q,p.mine,p.size,at.normal,{radius:k('radius'),share:k('share'),reach:m.reach>0?k('reach'):0})
      v=away;d=way
      if(!('from' in m)){v=Math.max(0,v/Math.max(1e-6,R));d=d.map(c=>c/Math.max(1e-6,R))}
    }
    else if(m.kind==='rim'){const [a]=of();v=a.away??(a.s>0?1:-1)}
    else if(m.kind==='below')v=downFrom(m,i,at,now,path)
    else if(m.kind==='up')v=dot(at.even??at.normal,at.up)
    else if(m.kind==='facing')v=dot(at.normal,list(k('way')))
    else if(m.kind==='height')v=now
    else if(m.kind==='altitude')v=at.place[1]
    else if(m.kind==='paint')v=at.paint?.[m.channel]??1
    else if(m.kind==='edge'||m.kind==='crease')v=at.edges?.[m.kind==='edge'?0:1]??4
    else if(m.kind==='map'){
      const map=masks[m.file],picture=pictureIn(map),size=list(k('size')),mid=list(k('at')),turn=k('turn'),c=Math.cos(turn),z=Math.sin(turn);if(!map)throw Error(`No mask "${m.file}" was given`)
      if(!picture&&!missed.has(m.file)){missed.add(m.file);console.warn(`"${m.file}" is only on the graphics card: heightAt knows nothing of what it says`)}
      const view=VIEWS[m.project],[a,b]=(view?view.slice(0,2).map(c=>at.place['xyz'.indexOf(c)]):at.uv).map((c,j)=>(c-mid[j])*(view?view[2+j]:1)),s=(a*c+b*z)/size[0]+.5,t=(b*c-a*z)/size[1]+.5
      v=0
      if(picture&&(!map.isTexture||repeats(map)||Math.max(Math.abs(s-.5),Math.abs(t-.5))<=.5)){
        const {width:w,height:h,channels,at:value}=picture,x=s*w-.5,y=t*h-.5,i0=Math.floor(x),j0=Math.floor(y),there=!map.isTexture||repeats(map)?wrap:(i,n)=>clamp(i,0,n-1),one=(i,j)=>m.channel<channels?value((there(j,h)*w+there(i,w))*channels+m.channel):m.channel===3?1:0
        v=mix(mix(one(i0,j0),one(i0+1,j0),x-i0),mix(one(i0,j0+1),one(i0+1,j0+1),x-i0),y-j0)
      }
    }else v=.5 // hollow: not known here
    if(!('from' in m))return {v,l:v,s:v,d,jumps}
    const {x:from,y:to}=k('range'),s=(v-from)/(to-from)
    // How far its edge is: by the way it changes, or where a piece ends.
    let away=null
    if(d){
      const out=dot(d,at.normal),l=Math.max(1e-6,Math.hypot(...d.map((c,j)=>c-at.normal[j]*out))/Math.abs(to-from));away=clamp(s/l,-1e3,1e3)
      for(const {p,w} of jumps){const e=sideAt(p.q,p.mine,p.size,at.normal,number=>s*(s+(number-p.mine.number)*w/(to-from))<=0);if(e.away<Math.abs(away))away=s>0?e.away:-e.away}
    }
    return {v:ease(from,to,v),l:lip(s),s,away,ranged:true}
  }
  // What runs down from where a mask is (evaluate.js).
  function downFrom(m,i,at,now,path){
    const k=key=>knobs[i][path+key].value,out=dot(at.up,at.normal),U=at.up.map((c,j)=>c-at.normal[j]*out),steep=Math.hypot(...U),along=U.map(c=>c/Math.max(1e-4,steep)),y=dot(at.place,along),wide=k('width')*cells,reach=k('reach')
    const q=askew(at.place.map((c,j)=>(c-along[j]*y)/wide+along[j]*y/(reach*3*cells))).map((c,j)=>c+k('seed')*[.37,.71,.13][j]),much=ease(.3,.95,noise(q)*.65+noise(q.map(c=>c*3.1+.4))*.35),far=Math.max(1e-4,reach*much*Math.min(1,steep*1.4))
    const inside=d=>maskOf(m.of[0],i,{...at,afar:at.afar||d>0,place:at.place.map((c,j)=>c+along[j]*d)},now,path+'0.').s
    let last=inside(0)
    if(last>0)return 1
    for(let n=1;n<=6;n++){
      const d=far*n/6,s=inside(d)
      if(s>0)return (1-(d-far/6*Math.min(1,s/Math.max(1e-6,s-last)))/far)*Math.min(1,much*1.6)
      last=s
    }
    return 0
  }
  const levelOf=(share,margin)=>levelFor(Array.from(knobs[0].below.array,v=>v*n(0,'relief')),share,margin)
  const thick=l=>l.rule==='coat'&&l.smooth>0&&l.thickness>=.003
  // Where a layer's picture lies there: what is thick has it on itself.
  const lies=(i,at)=>places(i,thick(layers[i])&&at.even?{...at,place:at.place.map((c,k)=>c+at.even[k]*(at.sunk+n(i,'thickness'))+(at.aside?.[k]??0)),normal:at.even}:at)
  // Which way it faces up to a layer, each picture seen from as far away as
  // `level` says, and nothing of what the masks do (evaluate.js, slopeAt).
  function facingOf(at,shares,level,e){
    const N=at.even??at.normal,a=unit(Math.abs(N[1])<.9?[-N[2],0,N[0]]:[0,N[2],-N[1]]),b=[N[1]*a[2]-N[2]*a[1],N[2]*a[0]-N[0]*a[2],N[0]*a[1]-N[1]*a[0]]
    const [ga,gb]=[a,b].map(v=>shares.reduce((G,t,i)=>{
      if(t===null||!layers[i].surface)return G
      const [up,down]=[e,-e].map(s=>own(i,lies(i,{...at,place:at.place.map((c,k)=>c+v[k]*s)}),level(i)))
      return mix(G,(up-down)/(2*e),i?t:1)
    },0))
    return unit(N.map((c,k)=>c-a[k]*ga-b[k]*gb))
  }
  function climb(at,upto=layers.length,blur=null){
    let H=0,lean=0,water=0
    const shares=[],over={}
    for(let i=0;i<upto;i++){
      const l=layers[i];shares.push(null);if(l.rule==='soak'||l.rule==='tone'||l.rule==='bank')continue
      if(l.rule==='press'){
        const {v}=maskOf(l.where,i,at,H),by=v*n(i,'by')*(l.way?-dot(at.normal,list(n(i,'way'))):1);if(l.flat)H*=1-Math.min(1,Math.abs(v))*n(i,'flat')
        H+=l.only?Math.max(by,-(over[l.only]??0)*.85):by
        continue
      }
      const its=l.surface?lies(i,at):null,mine=its?own(i,its,blur?.(i)??0):0
      if(!i){H=mine;shares[0]=1;continue}
      // What something thick covers counts as it looks at the size of its
      // thickness.
      const size=thick(l)?n(i,'thickness')+.002:0,level=size?j=>Math.max(0,Math.log2(size/repeat(j,at)*wide)):null,below=level?climb(at,i,level):null,evened=below?.height??null
      const before=H,{v:m,l:round,away}=maskOf(l.where,i,thick(l)&&at.even?{...at,place:at.place.map((c,k)=>c+at.even[k]*at.sunk+(at.aside?.[k]??0)),normal:at.even}:at,evened??H)
      if(l.rule==='replace'){
        const border=n(i,'border'),raise=n(i,'raise'),reach=knobs[i].span.value*n(i,'relief')*.7+border,t=ease(-border,border,mine+raise-before+(m*2-1)*reach)
        H=mix(before,mine+raise,t);lean*=1-t;shares[i]=t
        continue
      }
      let to,fillet,share=1,soft=0
      if(l.rule==='coat'){
        const full=n(i,'thickness'),under=evened;let T=full*(thick(l)?round:m)
        if(l.up){const {x:from,y:up}=n(i,'up'),facing=below?facingOf(at,below.shares,level,size*.5):at.even??at.normal;T*=lip((dot(facing,at.up)-from)/(up-from))}
        if(l.weather)T=Math.max(0,T-water*3)
        share=T/Math.max(full,l.weather?Math.max(FEW,n(i,'relief')*dipOf(set.surfaces[l.surface])*DIPS):1e-6);to=before+T
        if(under!==null){
          // Some of it stays on top of what sticks out.
          soft=(1-Math.exp(-T/SKIN))*n(i,'smooth')
          const over=(under+(at.even?at.sunk:0)-before)*soft+T*(1-LEAST),round=Math.max(1e-5,T*ROUNDED),q=clamp(over/round*.5+.5)
          to=before+T*LEAST+over*q+round*q*(1-q);soft*=q
        }
        to=T>(l.weather?1e-5:1e-6)?to+mine*share:before-(l.weather?1:1e-4);fillet=n(i,'fillet')*share
        if(l.curl&&away!=null&&!thick(l)&&T>1e-6){
          const {x:lift,y:width,z:much}=n(i,'curl')
          to+=lift*ease(.8,1.2,noise(askew(at.place.map(c=>c/(width*2.5*cells))).map(c=>c+.7))+much*.6)*clamp((at.edges?.[0]??1e3)/width)*(1-clamp(away/width))**2
        }
      }else{
        if(l.level!=null){const level=n(i,'level');to=mix(Math.min(before,level)-.05,level+mine,m)}
        else to=levelOf(n(i,'cover')*m,l.fillet?n(i,'fillet')*2+.004:.004)+mine
        fillet=l.rule==='pool'?0:n(i,'fillet')
      }
      const span=Math.max(1e-5,fillet)
      if(its&&l.scatter>0){
        const reach=span*5+.002,near=clamp(1-Math.abs(to-before)/reach)*n(i,'scatter')
        if(near)to+=(mine-own(i,its,Math.max(0,Math.log2(reach/repeat(i,at)*wide))))*near*share
      }
      const {h,t}=join(before,to,span);H=h;shares[i]=t;over[l.name]=Math.max(0,h-before);if(l.rule==='pool')water+=over[l.name]
      lean=l.rule!=='coat'?lean*(1-t):soft&&at.even?mix(lean,1,soft*t):lean
    }
    return {height:H,lean,shares}
  }
  // at: {place,normal}, metres, and for a material that asks for them uv and
  // perUV, right and down (the ways the picture lies), paint, edges, even and
  // sunk. Returns metres above the bare shape. upto: of so many layers only.
  return ({place,normal=[0,1,0],up=[0,1,0],perUV=1,...more},upto)=>climb({place,normal,up,perUV,...more},upto).height
}
