import {element,readShader,vector,width} from './wgsl-tree.js'

// A shader with the same meaning and less arithmetic.
//
// Where a browser hands shaders to Direct3D it asks for strict arithmetic:
// every product and every sum rounded by itself, in the order it is written.
// The driver may then neither join a product and a sum into the one step the
// card has for both, nor leave out what is multiplied by zero, nor share the
// slow half of three divisions by the same number. On Metal none of this is
// asked for, so there the same engine runs with less work.
//
// What the driver may not do is done here, in the text of the shader, before
// it is compiled. Values may differ from before in their last bit, as they do
// from one card to the next. So nothing that a vertex stage reaches is
// touched: two draws that have to fall on the very same place still do.
//
//   leanWgsl(code) → {code, …how many of each}
//
// - constants are worked out, also through variables and branches, and what
//   can only come to nothing goes with all that was worked out for it
// - a * b + c in one step, and everything that has this form in disguise:
//   mix, smoothstep between constants, a point through a matrix
// - one over a number once for all parts of a vector, one over a root or a
//   length in the step the card has for it
// - whole powers and halves of them without a logarithm
const FLOAT=new Set(['f32','vec2f','vec3f','vec4f']),f32=Math.fround
const AT={x:0,y:1,z:2,w:3,r:0,g:1,b:2,a:3},LETTERS='xyzw'
const bare=e=>{while(e.k==='group')e=e.a;return e}
const loose=t=>t==='af'||t==='ai',counted=t=>/^(ai|i32|u32)$/.test(element(t))

// The next number a card can tell from v, away from zero or towards it.
const word=new Float32Array(1),bits=new Int32Array(word.buffer)
const next=(v,up)=>{word[0]=v;bits[0]+=up===v>0?1:-1;return word[0]}
// saturate( x * k + c ) runs from 0 at a to 1 at b. Both ends are reached:
// a weight that was nothing stays nothing, and work left out stays out.
export function ramp(a,b){
  a=f32(a);b=f32(b)
  let k=f32(1/(b-a))
  if(!Number.isFinite(k)||a===b)return null
  // The further from nothing the two lie, the coarser c is, and the more
  // steps of k it takes: two hundred are one part in a hundred thousand.
  for(let n=0;n<200;n++,k=next(k,k>0)){
    // The product is exact in 64 bits, the sum is rounded once.
    let c=f32(-a*k)
    while(f32(a*k+c)>0)c=next(c,false)
    if(f32(b*k+c)>=1)return [k,c]
  }
  return null
}
// One over a number, never less than it: what is a whole multiple of the
// number stays one, and is not taken for a hair less.
export function over(v){const k=f32(1/v);return Math.abs(f32(k*f32(v)))<1?next(k,k>0):k}

// ---- constants
const constant=e=>{e=bare(e);return e.k==='const'?e:e.k==='number'?{t:e.t,v:[e.value]}:null}
// The one number a constant is in all its parts, or undefined.
function same(e){
  const c=constant(e)
  return c&&element(c.t)!=='bool'&&c.v.every(v=>v===c.v[0])?c.v[0]:undefined
}
const round={f32,i32:v=>v|0,u32:v=>v>>>0,bool:v=>v?1:0,af:v=>v,ai:v=>v,f16:()=>NaN}
function make(t,v){
  const r=round[element(t)]
  if(!r)return null
  v=v.map(r)
  return v.every(Number.isFinite)?{k:'const',t,v}:null
}
function digits(v){
  const s=String(v)
  if(s.length<10)return s
  const short=String(+v.toPrecision(9))
  return f32(+short)===v?short:s
}
function literal(v,s){
  if(s==='bool')return v?'true':'false'
  if(s==='u32')return v+'u'
  if(s==='i32')return v<0?`i32( ${v} )`:v+'i'
  if(s==='ai')return String(v)
  const d=Object.is(v,-0)?'0.0':digits(v)
  return /[.e]/.test(d)?d:d+'.0'
}
function written({t,v}){
  const s=element(t),n=v.length
  if(n===1)return literal(v[0],s)
  const type=s==='bool'?`vec${n}<bool>`:loose(s)?'vec'+n:vector(n,s)
  return `${type}( ${(v.every(x=>x===v[0])?v.slice(0,1):v).map(x=>literal(x,s)).join(', ')} )`
}
const clamped=(x,a,b)=>Math.min(Math.max(x,a),b)
const EACH={abs:Math.abs,floor:Math.floor,ceil:Math.ceil,trunc:Math.trunc,sqrt:Math.sqrt,inverseSqrt:x=>1/Math.sqrt(x),exp:Math.exp,exp2:x=>2**x,log:Math.log,log2:Math.log2,
  sin:Math.sin,cos:Math.cos,tan:Math.tan,sign:Math.sign,fract:x=>x-Math.floor(x),saturate:x=>clamped(x,0,1),min:Math.min,max:Math.max,pow:(a,b)=>a**b,step:(a,b)=>b>=a?1:0,
  clamp:clamped,mix:(a,b,w)=>a*(1-w)+b*w,fma:(a,b,c)=>a*b+c,smoothstep:(a,b,x)=>{const t=clamped((x-a)/(b-a),0,1);return t*t*(3-2*t)}}
const BUILD=/^(f32|i32|u32|bool|vec[234][fiu]?)$/
function worked(name,t,args){
  if(BUILD.test(name)){
    const n=width(t),all=args.flatMap(a=>a.v)
    // A fraction becomes a whole number towards zero.
    if(counted(t)&&args.some(a=>!counted(a.t))&&all.some(v=>!(v>=0&&v<2**31)))return null
    const v=counted(t)?all.map(Math.trunc):all
    return v.length===1?make(t,Array(n).fill(v[0])):v.length===n?make(t,v):null
  }
  if(!FLOAT.has(t)&&t!=='af'&&!(loose(element(t))&&t.startsWith('vec')))return counted(t)&&/^(min|max|abs|clamp)$/.test(name)?make(t,Array.from({length:width(t)},(_,i)=>EACH[name](...args.map(a=>a.v[a.v.length===1?0:i])))):null
  if(Object.hasOwn(EACH,name))return make(t,Array.from({length:width(t)},(_,i)=>EACH[name](...args.map(a=>f32(a.v[a.v.length===1?0:i])))))
  const [a,b]=args,dot=(p,q)=>p.v.reduce((s,x,i)=>s+x*q.v[i],0)
  if(name==='dot')return make(t,[dot(a,b)])
  if(name==='length')return make(t,[Math.sqrt(dot(a,a))])
  if(name==='normalize'){const l=Math.sqrt(dot(a,a));return l>0?make(t,a.v.map(x=>x/l)):null}
  return null
}
const SUM={'+':(a,b)=>a+b,'-':(a,b)=>a-b,'*':(a,b)=>a*b,'/':(a,b)=>a/b,'<':(a,b)=>+(a<b),'>':(a,b)=>+(a>b),'<=':(a,b)=>+(a<=b),'>=':(a,b)=>+(a>=b),'==':(a,b)=>+(a===b),'!=':(a,b)=>+(a!==b),
  '&&':(a,b)=>a&&b,'||':(a,b)=>a||b,'|':(a,b)=>a|b,'&':(a,b)=>a&b}
function folded(op,t,a,b){
  const s=element(a.t)
  if(!SUM[op]||s==='f16')return null
  const n=width(t)
  if(!n)return null
  if(s==='i32'||s==='u32'||s==='ai'){
    if(op==='/')return null
    if(op==='*'&&s!=='ai')return make(t,Array.from({length:n},(_,i)=>Math.imul(a.v[a.v.length===1?0:i],b.v[b.v.length===1?0:i])))
  }
  return make(t,Array.from({length:n},(_,i)=>SUM[op](a.v[a.v.length===1?0:i],b.v[b.v.length===1?0:i])))
}

// ---- what a function does besides giving a value back
function effects(tree){
  const found=new Map()
  function of(name){
    if(found.has(name))return found.get(name)
    const f=tree.functions.get(name),e={any:false,writes:new Set()}
    found.set(name,e)
    if(!f)return e
    const own=new Set(f.params.map(p=>p.name)),root=x=>{x=bare(x);while(x.k==='member'||x.k==='item'||x.k==='unary')x=bare(x.a);return x}
    const wrote=x=>{const r=root(x);if(r.k==='name'&&!own.has(r.name)){e.any=true;e.writes.add(r.name)}else if(r.k==='name'&&f.params.some(p=>p.name===r.name&&p.t.startsWith('ptr')))e.any=true}
    const look=x=>{
      if(!x)return
      if(x.k==='call'){
        if(tree.functions.has(x.name)){const o=of(x.name);if(o.any)e.any=true;for(const w of o.writes)e.writes.add(w)}
        if(/^(atomic|textureStore|workgroupBarrier|storageBarrier|textureBarrier)/.test(x.name))e.any=true
        for(const a of x.args){if(a.k==='unary'&&a.op==='&')wrote(a.a);look(a)}
      }else{look(x.a);look(x.b);look(x.at)}
    }
    const go=s=>{
      if(!s)return
      if(s.k==='let'||s.k==='var'||s.k==='const')own.add(s.name)
      if(s.k==='discard')e.any=true
      if(s.k==='set'&&s.a||s.k==='step')wrote(s.a)
      if(s.k==='block')s.list.forEach(go)
      else if(s.k==='if'){look(s.test);go(s.then);go(s.other)}
      else if(s.k==='for'){go(s.first);look(s.test);go(s.step);go(s.body)}
      else if(s.k==='switch'){look(s.e);for(const c of s.cases)go(c.body)}
      else{look(s.test);look(s.e);if(s.a&&s.k!=='set'&&s.k!=='step')look(s.a);go(s.body)}
    }
    go(f.body)
    return e
  }
  for(const name of tree.functions.keys())of(name)
  return found
}

export function leanWgsl(code,{keep=()=>false}={}){
  const tree=readShader(code),edits=[],used=new Set()
  const n={folded:0,dropped:0,fused:0,over:0,mix:0,step:0,pow:0,root:0,unit:0,grouped:0}
  // Corners of two passes have to fall on the very same place: leave them.
  const still=new Set()
  function mark(name){
    const f=tree.functions.get(name)
    if(!f||still.has(name))return
    still.add(name)
    for(const m of code.slice(f.body.from,f.body.to).matchAll(/(\w+)\s*\(/g))mark(m[1])
  }
  for(const f of tree.functions.values())if(f.stage==='vertex')mark(f.name)
  const does=effects(tree)
  // Whether it only gives a value: it may be left out, and what it reads may
  // be read before or after it.
  const clean=new Map()
  function pure(e){
    if(!e||e.k==='name'||e.k==='const'||e.k==='number')return true
    let is=clean.get(e)
    if(is===undefined)clean.set(e,is=e.k==='call'?!does.get(e.name)?.any&&!/^(atomic|textureStore)/.test(e.name)&&e.args.every(pure):pure(e.a)&&pure(e.b)&&pure(e.at))
    return is
  }

  // ---- what is known about names. Fixed ones (let) keep what they are,
  // variables lose it when they are written, or in one branch of two.
  let fixed=new Map(),vars=new Map(),declared=[],uses=new Map(),depth=0
  const known=name=>fixed.get(name)??vars.get(name)
  // twice: names that stand for more than one thing in a function.
  const isVar=new Set(),twice=new Set()
  function learn(name,fact,variable){
    if(variable){if(fact)vars.set(name,fact);else vars.delete(name);return}
    if(fact)fixed.set(name,fact);else fixed.delete(name)
  }
  function declare(name,fact,variable){
    declared.push([name,fixed.get(name),vars.get(name),isVar.has(name)])
    fixed.delete(name);vars.delete(name)
    if(variable)isVar.add(name);else isVar.delete(name)
    learn(name,fact,variable)
  }
  function leave(mark){
    while(declared.length>mark){
      const [name,a,b,v]=declared.pop()
      if(a)fixed.set(name,a);else fixed.delete(name)
      if(b)vars.set(name,b);else vars.delete(name)
      if(v)isVar.add(name);else isVar.delete(name)
    }
  }
  const alike=(a,b)=>a===b||!!a?.c&&!!b?.c&&a.c.t===b.c.t&&a.c.v.every((v,i)=>v===b.c.v[i])||!!a?.unit&&!!b?.unit
  const both=(a,b)=>{const m=new Map();for(const [k,f] of a)if(alike(f,b.get(k)))m.set(k,f);return m}
  // A value that is the same wherever it is written, as long as its names are in reach.
  function stable(e){
    if(!e)return true
    switch(e.k){
      case 'number':case 'const':return true
      case 'name':return !twice.has(e.name)&&!isVar.has(e.name)&&!/^(private|storage|workgroup)$/.test(tree.spaces.get(e.name)??'')
      case 'call':return !tree.functions.has(e.name)&&!/^(texture|atomic|dpd|fwidth)/.test(e.name)&&e.args.every(stable)
      case 'unary':return e.op!=='*'&&e.op!=='&'&&stable(e.a)
    }
    return stable(e.a)&&stable(e.b)&&stable(e.at)
  }
  function unit(e){
    e=bare(e)
    if(e.k==='call')return e.name==='normalize'||e.name==='reflect'&&e.args.every(unit)||e.name==='select'&&unit(e.args[0])&&unit(e.args[1])
    return e.k==='unary'&&e.op==='-'?unit(e.a):e.k==='name'&&!!known(e.name)?.unit
  }
  function factOf(e,t){
    const c=constant(e)
    if(c){
      // A number without a kind becomes what the name is.
      const own=t&&width(t)===c.v.length&&t!==c.t?make(t,c.v):{k:'const',t:c.t,v:c.v}
      return own?{c:own}:undefined
    }
    if(unit(e))return {unit:true}
    const p=bare(e)
    if(p.k==='binary'&&p.op==='*'&&FLOAT.has(p.t)&&stable(p))return {product:p,depth}
  }

  // ---- the same value said shorter
  const splat=(e,t)=>width(e.t)===width(t)?e:{k:'call',t,name:t,args:[e]}
  const nothing=(t,...lost)=>lost.every(pure)?(n.dropped++,make(t,Array(width(t)).fill(0))):null
  function short(e){
    switch(e.k){
      case 'name':return known(e.name)?.c??e
      case 'group':{const a=short(e.a);return a===e.a?e:a.k==='binary'||a.k==='unary'?{k:'group',t:a.t,a}:a}
      case 'item':{const a=short(e.a),at=short(e.at);return a===e.a&&at===e.at?e:{k:'item',t:e.t,a,at}}
      case 'member':return part(e,short(e.a))
      case 'unary':{
        const a=e.op==='&'?e.a:short(e.a),c=constant(a)
        if(c&&e.op==='-'&&!/u32/.test(element(c.t))){const m=make(c.t,c.v.map(v=>-v));if(m)return m}
        if(c&&e.op==='!')return make(c.t,c.v.map(v=>v?0:1))
        const b=bare(a)
        if(e.op==='-'&&b.k==='unary'&&b.op==='-')return b.a
        return a===e.a?e:{k:'unary',t:e.t,op:e.op,a}
      }
      case 'call':return called(e)
      case 'binary':return joined(e)
    }
    return e
  }
  // Some letters of a vector.
  function part(e,a){
    const c=constant(a),names=e.name
    if(!width(a.t)||element(a.t)===a.t||!e.t)return a===e.a?e:{k:'member',t:e.t,a,name:names}
    if(c)return make(e.t,[...names].map(l=>c.v[AT[l]]))??e
    const b=bare(a)
    if(b.k==='member'&&width(b.a.t)>1)return {k:'member',t:e.t,a:b.a,name:[...names].map(l=>b.name[AT[l]]).join('')}
    if(b.k==='call'&&/^vec[234][fiu]?$/.test(b.name)&&b.args.length>1&&b.args.every(x=>element(x.t)===element(b.t))){
      const from=b.args.flatMap(x=>Array.from({length:width(x.t)},(_,i)=>[x,i])),want=[...names].map(l=>from[AT[l]])
      const [x]=want[0]
      if(want.every(([y],i)=>y===x&&want[i][1]===i)&&width(x.t)===names.length&&b.args.every(y=>y===x||pure(y))){n.dropped++;return x}
      if(names.length===1&&width(x.t)>1&&b.args.every(y=>y===x||pure(y)))n.dropped++
      if(names.length===1&&width(x.t)>1&&b.args.every(y=>y===x||pure(y)))return {k:'member',t:e.t,a:x,name:LETTERS[want[0][1]]}
    }
    return a===e.a?e:{k:'member',t:e.t,a,name:names}
  }
  function called(e){
    const args=e.args.map(short),t=e.t,name=e.name
    const again=()=>args.every((a,i)=>a===e.args[i])?e:{k:'call',t,name,head:head(e),args}
    if(tree.functions.has(name)||tree.structs.has(name)||!width(t))return again()
    if(args.length&&args.every(constant)){
      const c=worked(name,t,args.map(constant))
      if(c){n.folded++;return c}
    }
    if(name==='select'){
      const c=same(args[2])??(constant(args[2])?.v.length===1?constant(args[2]).v[0]:undefined)
      if(c!==undefined&&args.every(pure)){n.dropped++;return splat(args[c?1:0],t)}
    }
    if(!FLOAT.has(t))return again()
    if(name==='mix'){
      const w=same(args[2])
      if(w===0&&pure(args[1])){n.dropped++;return splat(args[0],t)}
      if(w===1&&pure(args[0])){n.dropped++;return splat(args[1],t)}
      if(same(args[0])===0)return joined({k:'binary',op:'*',t,a:args[1],b:args[2]},args[1],args[2])
    }
    if(name==='pow'&&same(args[1])===1)return args[0]
    if(name==='normalize'&&unit(args[0])){n.unit++;return args[0]}
    if(/^vec[234]/.test(name)&&args.length===1&&args[0].t===t)return args[0]
    if((name==='dot')&&(same(args[0])===0||same(args[1])===0))return nothing(t,...args)??again()
    return again()
  }
  function joined(e,a=short(e.a),b=short(e.b)){
    const {op,t}=e,again=()=>a===e.a&&b===e.b?e:{k:'binary',t,op,a,b}
    const c=constant(a),d=constant(b)
    if(c&&d){const v=folded(op,t,c,d);if(v){n.folded++;return v}}
    if(op==='&&'||op==='||'){
      const stop=op==='||'?1:0
      if(c){n.dropped++;return c.v[0]===stop?a:b}
      if(d&&d.v[0]!==stop)return a
      if(d&&pure(a)){n.dropped++;return b}
      return again()
    }
    if(!FLOAT.has(t)||!FLOAT.has(a.t)&&!loose(element(a.t))||!FLOAT.has(b.t)&&!loose(element(b.t)))return again()
    const x=same(a),y=same(b)
    if(op==='*'){
      if(x===0||y===0){const v=nothing(t,a,b);if(v)return v}
      if(x===1)return splat(b,t)
      if(y===1)return splat(a,t)
      if(x===-1)return {k:'unary',t,op:'-',a:splat(b,t)}
      if(y===-1)return {k:'unary',t,op:'-',a:splat(a,t)}
    }else if(op==='/'){
      if(y===1)return splat(a,t)
      if(x===0){const v=nothing(t,b);if(v)return v}
      return given(a)&&given(b)?again():quotient(t,a,b)??again()
    }else if(op==='+'){
      if(x===0)return splat(b,t)
      if(y===0)return splat(a,t)
    }else if(op==='-'){
      if(y===0)return splat(a,t)
      if(x===0)return {k:'unary',t,op:'-',a:splat(b,t)}
    }
    if(op==='*'&&width(t)>1&&!(given(a)&&given(b))){const g=gathered({k:'binary',t,op,a,b});if(g)return g}
    // Two constants in a row are one: ( x * 2 ) * 3, ( x + 1 ) - 2.
    const inner=d?bare(a):c?bare(b):null,outer=d??c
    if(inner?.k==='binary'&&FLOAT.has(inner.t)&&/^[-+*]$/.test(op)){
      const p=constant(inner.a),q=constant(inner.b),own=p??q,rest=p?inner.b:inner.a
      if(own&&FLOAT.has(rest.t)){
        const typed=v=>({t:vector(v.v.length,'f32'),v:v.v}),wide=vector(Math.max(own.v.length,outer.v.length),'f32')
        const value=(o,l,r)=>folded(o,wide,typed(l),typed(r))
        if(op==='*'&&inner.op==='*'){const v=value('*',own,outer);if(v){n.folded++;return joined({k:'binary',op:'*',t},rest,v)}}
        // Not large ones: to add one and to take it away again rounds.
        if(op!=='*'&&/^[-+]$/.test(inner.op)&&[...own.v,...outer.v].every(v=>Math.abs(v)<65536)){
          // sign of what is left, and what the constants come to
          const turned=op==='-'&&c?-1:1,left=(inner.op==='-'&&p?-1:1)*turned
          const first=folded('*',wide,typed(own),{t:'f32',v:[(inner.op==='-'&&!p?-1:1)*turned]})
          const v=first&&value(op==='-'&&d?'-':'+',first,outer)
          if(v){n.folded++;return left>0?joined({k:'binary',op:'+',t},rest,v):joined({k:'binary',op:'-',t},v,rest)}
        }
      }
    }
    return again()
  }
  // Over something is times one over it: once for all parts of a vector, one
  // step with a sum that follows, and nothing at all over a number.
  function quotient(t,a,b){
    const d=bare(b),above=same(a),times=x=>joined({k:'binary',t,op:'*'},a,x)
    // One over a root or a length is one step of the card.
    const root=!FLOAT.has(d.t)||d.k!=='call'?0:d.name==='sqrt'?1:d.name==='length'&&width(d.args[0].t)>1?2:d.name==='pow'&&same(d.args[1])===1.5?3:0
    if(root){
      n.root++
      const [of]=d.args,name=root===1?'inverseSqrt':root===2?'leanUnit'+width(of.t):'leanFall'+width(d.t)
      if(root>1)used.add(name)
      const r={k:'call',t:d.t,name,args:[of]}
      return above===1?splat(r,t):times(r)
    }
    if(!FLOAT.has(a.t)||above!==undefined)return null
    const v=same(b),exact=v!==undefined&&Number.isInteger(Math.log2(Math.abs(v)))
    if(!exact&&whole(a)||given(a))return null
    if(v!==undefined){
      const r=v&&make('f32',[exact?1/v:over(v)])
      if(!r)return null
      n.over++
      return times(width(a.t)<width(t)?make(t,Array(width(t)).fill(r.v[0])):r)
    }
    const one=lone(b)
    if(!one)return null
    n.over++
    return times(splat({k:'group',t:'f32',a:{k:'binary',t:'f32',op:'/',a:make('f32',[1]),b:one}},width(a.t)<width(t)?t:'f32'))
  }
  // The one number a vector is made of, if it is made of one.
  function lone(e){
    const b=bare(e)
    return width(b.t)===1?b:b.k==='call'&&b.args.length===1&&/^vec[234]/.test(b.name)&&width(b.args[0].t)===1?b.args[0]:null
  }
  // A vector times two numbers: first the numbers with each other.
  function gathered(e){
    const {t}=e,ones=[],many=[]
    ;(function look(x){
      const b=bare(x)
      if(b.k==='binary'&&b.op==='*'&&FLOAT.has(b.t)&&FLOAT.has(b.a.t)&&FLOAT.has(b.b.t)){look(b.a);look(b.b);return}
      const l=constant(x)?null:lone(x)
      if(l)ones.push(l);else many.push(x)
    })(e)
    if(ones.length<2||!many.length||!pure(e))return null
    const flat=bare(e.a),kept=ones.length===2&&(lone(e.b)&&bare(lone(e.b)).k==='binary'&&many.length===1||lone(flat)&&many.length===1)
    // Already together.
    if(kept)return null
    n.grouped++
    const one=ones.reduce((a,b)=>({k:'binary',t:'f32',op:'*',a:{k:'group',t:'f32',a},b:{k:'group',t:'f32',a:b}}))
    let all=many.reduce((a,b)=>({k:'binary',t,op:'*',a:{k:'group',t:a.t,a},b:{k:'group',t:b.t,a:b}}))
    return {k:'binary',t,op:'*',a:{k:'group',t:all.t,a:all},b:splat({k:'group',t:'f32',a:one},t)}
  }
  // The same for every pixel: cards work it out once for all.
  function given(e){
    e=bare(e)
    switch(e.k){
      case 'number':case 'const':return true
      case 'name':return tree.spaces.get(e.name)==='uniform'
      case 'member':case 'unary':return given(e.a)
      case 'item':return given(e.a)&&given(e.at)
      case 'binary':return given(e.a)&&given(e.b)
      case 'call':return !tree.functions.has(e.name)&&!/^(texture|atomic)/.test(e.name)&&e.args.length>0&&e.args.every(given)
    }
    return false
  }

  // ---- which values are whole numbers by the way they come about. Over
  // another whole number the division has to be exact, or a cell would slip.
  const wholes=new Set()
  let where=''
  function whole(e){
    e=bare(e)
    switch(e.k){
      case 'const':return e.v.every(Number.isInteger)
      case 'number':return Number.isInteger(e.value)
      case 'name':return wholes.has(where+' '+e.name)||wholes.has(' '+e.name)
      case 'member':case 'item':case 'unary':return whole(e.a)
      case 'binary':return /^[-+*]$/.test(e.op)&&whole(e.a)&&whole(e.b)
      case 'call':
        if(/^(f32|vec[234]f?)$/.test(e.name))return e.args.length>0&&e.args.every(a=>counted(a.t)||whole(a))
        if(/^(floor|ceil|round|trunc)$/.test(e.name))return true
        if(/^(abs|min|max|clamp|sign)$/.test(e.name))return e.args.every(whole)
        if(e.name==='select')return whole(e.args[0])||whole(e.args[1])
    }
    return false
  }
  function findWholes(){
    for(let again=true,turn=0;again&&turn<4;turn++){
      again=false
      const put=(k,e)=>{if(!wholes.has(k)&&!constant(e)&&whole(e)){wholes.add(k);again=true}}
      for(const f of tree.functions.values()){
        where=f.name
        const look=e=>{
          if(!e)return
          if(e.k!=='call'){look(e.a);look(e.b);look(e.at);return}
          const to=tree.functions.get(e.name)
          if(to)e.args.forEach((a,i)=>FLOAT.has(to.params[i]?.t)&&put(to.name+' '+to.params[i].name,a))
          e.args.forEach(look)
        }
        const go=s=>{
          if(!s)return
          if(s.k==='block')s.list.forEach(go)
          else if(s.k==='if'){look(s.test);go(s.then);go(s.other)}
          else if(s.k==='for'){go(s.first);look(s.test);go(s.step);go(s.body)}
          else if(s.k==='switch'){look(s.e);for(const c of s.cases)go(c.body)}
          else if(s.body){look(s.test);go(s.body)}
          else{
            look(s.e)
            if(!s.e)return
            if(s.name&&FLOAT.has(s.t))put(where+' '+s.name,s.e)
            if(s.k==='set'&&s.a){let b=bare(s.a);while(b.k==='member'||b.k==='item')b=bare(b.a);if(b.k==='name'&&FLOAT.has(b.t))put((tree.globals.has(b.name)?'':where)+' '+b.name,s.e)}
          }
        }
        go(f.body)
      }
    }
  }
  findWholes()

  // ---- writing it down. `alter` gives null where the text stays as it is.
  const say=e=>alter(e)??code.slice(e.from,e.to)
  const wide=(e,t)=>width(e.t)===width(t)?say(e):`${t}( ${say(e)} )`
  const wrapped=e=>{const s=say(e);return e.k==='binary'||e.k==='unary'||s[0]==='-'?`( ${s} )`:s}
  const number=(v,t)=>width(t)===1?literal(v,'f32'):`${t}( ${literal(v,'f32')} )`
  function head(e){
    if(e.from===undefined)return e.head??e.name
    let j=e.from+e.name.length
    if(code[j]==='<'){let d=0;do{if(code[j]==='<')d++;else if(code[j]==='>')d--;j++}while(d)}
    return code.slice(e.from,j)
  }
  const closes=(s,at)=>{let d=0;do{if(s[at]==='(')d++;else if(s[at]===')')d--;at++}while(d&&at<s.length);return at}
  // With a minus in front, which costs nothing on a number and on what is added.
  function minus(e,t){
    const c=constant(e),b=bare(e)
    if(c){const v=Array.from({length:width(t)},(_,i)=>-c.v[c.v.length===1?0:i]);return written({t,v})}
    if(b.k==='unary'&&b.op==='-')return wide(b.a,t)
    const s=say(b),flat=width(e.t)===width(t)
    if(/^-fma\(/.test(s)&&closes(s,4)===s.length)return flat?s.slice(1):`${t}( ${s.slice(1)} )`
    const u=b.k==='binary'||s[0]==='-'?`( ${s} )`:s
    return flat?`-${u}`:`${t}( -${u} )`
  }
  // A product of numbers without a matrix in it, maybe with a minus in front.
  function product(e){
    let sign=1;e=bare(e)
    while(e.k==='unary'&&e.op==='-'){sign=-sign;e=bare(e.a)}
    if(e.k==='name'){
      const f=fixed.get(e.name)
      if(!f?.product||uses.get(e.name)!==1||f.depth!==depth)return null
      e=f.product
    }
    if(e.k!=='binary'||e.op!=='*'||!FLOAT.has(e.t))return null
    for(const x of [e.a,e.b])if(!FLOAT.has(x.t)&&!loose(x.t))return null
    return {a:e.a,b:e.b,sign}
  }
  const POWERS={'0.5':'sqrt( x )','1.5':'x * sqrt( x )','2':'x * x','2.5':'x * x * sqrt( x )','3':'x * x * x','4':'( x * x ) * ( x * x )','5':'( x * x ) * ( x * x ) * x'}
  // Each part once, however often it is asked for.
  const said=new Map()
  function alter(e){
    let s=said.get(e)
    if(s===undefined)said.set(e,s=altered(e))
    return s
  }
  function altered(e){
    switch(e.k){
      case 'const':return written(e)
      case 'number':case 'name':return e.from===undefined?e.name:null
      case 'group':{const s=alter(e.a);return s===null&&e.from!==undefined?null:`( ${s??code.slice(e.a.from,e.a.to)} )`}
      case 'member':{const s=alter(e.a);return s===null&&e.from!==undefined?null:`${wrapped(e.a)}.${e.name}`}
      case 'item':{const a=alter(e.a),b=alter(e.at);return a===null&&b===null&&e.from!==undefined?null:`${wrapped(e.a)}[ ${b??say(e.at)} ]`}
      case 'unary':{const s=alter(e.a);return s===null&&e.from!==undefined?null:`${e.op}${wrapped(e.a)}`}
      case 'call':return FLOAT.has(e.t)&&!given(e)?rewritten(e):listed(e)
      case 'binary':return FLOAT.has(e.t)&&!given(e)&&summed(e)||infix(e)
    }
    throw Error('Unknown part '+e.k)
  }
  function listed(e){
    const list=e.args.map(alter)
    return e.from!==undefined&&list.every(s=>s===null)?null:`${head(e)}( ${list.map((s,i)=>s??code.slice(e.args[i].from,e.args[i].to)).join(', ')} )`
  }
  function infix(e){
    const a=alter(e.a),b=alter(e.b)
    if(a===null&&b===null&&e.from!==undefined)return null
    return `${wrapped(e.a)} ${e.op} ${wrapped(e.b)}`
  }
  function rewritten(e){
    const {t,name,args}=e,w=width(t)
    if(name==='mix'&&args.every(a=>FLOAT.has(a.t)||loose(a.t))){
      n.mix++
      // To or from nothing it is one product with a sum.
      if(same(args[1])===0){used.add('leanLess'+w);return `leanLess${w}( ${wide(args[0],t)}, ${wide(args[2],t)} )`}
      used.add('leanMix'+w)
      return `leanMix${w}( ${args.map(a=>wide(a,t)).join(', ')} )`
    }
    if(name==='sign')return `clamp( ${wrapped(args[0])} * 1e38, ${number(-1,t)}, ${number(1,t)} )`
    if(name==='pow'){
      const p=same(args[1]),by=POWERS[p]
      if(by){const f=`leanPow${String(p).replace('.','')}_${w}`;used.add(`${f} ${w} ${by}`);n.pow++;return `${f}( ${say(args[0])} )`}
    }
    if(name==='smoothstep'&&FLOAT.has(args[2].t)){
      const a=same(args[0]),b=same(args[1]),[k,c]=a!==undefined&&b!==undefined&&ramp(a,b)||[]
      if(k!==undefined){
        used.add('leanStep'+w);n.step++
        return c===0?`leanStep${w}( ${wrapped(args[2])} * ${literal(k,'f32')} )`:`leanStep${w}( fma( ${wide(args[2],t)}, ${number(k,t)}, ${number(c,t)} ) )`
      }
    }
    return listed(e)
  }
  // The parts of a sum, each with its sign, in the order they are written.
  function terms(e,sign,t,list){
    const b=bare(e)
    if(b.k==='binary'&&(b.op==='+'||b.op==='-')&&FLOAT.has(b.t)&&width(b.t)===width(t)&&(FLOAT.has(b.a.t)||loose(b.a.t))&&(FLOAT.has(b.b.t)||loose(b.b.t))){terms(b.a,sign,t,list);terms(b.b,b.op==='-'?-sign:sign,t,list)}
    else list.push({e,sign,p:product(b)})
    return list
  }
  // a*b+c, a*b-c, c+a*b, c-a*b. A minus is free on a number, on what is
  // added and on a whole result, but not on a factor.
  function onto(p,negative,rest,t){
    n.fused++
    if(!negative)return `fma( ${wide(p.a,t)}, ${wide(p.b,t)}, ${rest.plus()} )`
    if(same(p.b)!==undefined)return `fma( ${wide(p.a,t)}, ${minus(p.b,t)}, ${rest.plus()} )`
    if(same(p.a)!==undefined)return `fma( ${minus(p.a,t)}, ${wide(p.b,t)}, ${rest.plus()} )`
    return `-fma( ${wide(p.a,t)}, ${wide(p.b,t)}, ${rest.minus()} )`
  }
  const turn=s=>/^-fma\(/.test(s)&&closes(s,4)===s.length?s.slice(1):/^[\w.]+$/.test(s)||/^fma\(/.test(s)&&closes(s,3)===s.length?'-'+s:`-( ${s} )`
  function summed(e){
    if(e.op!=='+'&&e.op!=='-')return null
    const {t}=e,list=terms(e,1,t,[])
    if(!list.some(x=>x.p)||!pure(e))return null
    // What is no product first, in its own order. Then the products onto it.
    const plain=list.filter(x=>!x.p),products=list.filter(x=>x.p)
    let rest
    if(plain.length){
      const [first,...more]=plain
      if(!more.length)rest={plus:()=>first.sign<0?minus(first.e,t):wide(first.e,t),minus:()=>first.sign<0?wide(first.e,t):minus(first.e,t)}
      else{
        let s=first.sign<0?minus(first.e,t):wide(first.e,t)
        for(const x of more)s+=` ${x.sign<0?'-':'+'} ${width(x.e.t)===width(t)?wrapped(x.e):wide(x.e,t)}`
        rest={plus:()=>s,minus:()=>`-( ${s} )`}
      }
    }else{
      const q=products.pop(),negative=q.sign*q.p.sign<0,s=`${width(q.p.a.t)===width(t)?wrapped(q.p.a):wide(q.p.a,t)} * ${width(q.p.b.t)===width(t)?wrapped(q.p.b):wide(q.p.b,t)}`
      rest={plus:()=>negative?`-( ${s} )`:s,minus:()=>negative?s:`-( ${s} )`}
    }
    let s=null
    for(const x of products.reverse()){
      s=onto(x.p,x.sign*x.p.sign<0,s===null?rest:{plus:()=>s,minus:()=>turn(s)},t)
    }
    return s
  }
  // ---- statement by statement
  function value(e){
    if(!e)return e
    // A call may write what stands behind it in the same line.
    touched(e)
    said.clear()
    const s=short(e),text=alter(s)
    if(s!==e||text!==null){const now=text??code.slice(s.from,s.to);if(now!==code.slice(e.from,e.to))edits.push([e.from,e.to,now])}
    return s
  }
  const root=e=>{e=bare(e);while(e.k==='member'||e.k==='item'||e.k==='unary')e=bare(e.a);return e.k==='name'?e.name:null}
  // What a call may write.
  function touched(e){
    if(!e)return
    if(e.k==='call'){
      for(const name of does.get(e.name)?.writes??[])vars.delete(name)
      for(const a of e.args)if(a.k==='unary'&&a.op==='&')vars.delete(root(a.a))
      e.args.forEach(touched)
    }else{touched(e.a);touched(e.b);touched(e.at)}
  }
  function written_(s,names=new Set()){
    if(!s)return names
    if(s.k==='set'&&s.a||s.k==='step')names.add(root(s.a))
    const calls=e=>{if(!e)return;if(e.k==='call'){for(const w of does.get(e.name)?.writes??[])names.add(w);for(const a of e.args){if(a.k==='unary'&&a.op==='&')names.add(root(a.a));calls(a)}}else{calls(e.a);calls(e.b);calls(e.at)}}
    calls(s.e);calls(s.test)
    if(s.k==='block')s.list.forEach(x=>written_(x,names))
    else if(s.k==='if'){written_(s.then,names);written_(s.other,names)}
    else if(s.k==='for'){written_(s.first,names);written_(s.step,names);written_(s.body,names)}
    else if(s.k==='switch')s.cases.forEach(c=>written_(c.body,names))
    else if(s.body)written_(s.body,names)
    return names
  }
  // Whether what follows is left out after it. Not after a discard: the
  // pixel goes on for the slopes of its neighbours.
  const ends=s=>!!s&&(/^(return|continue)$/.test(s.k)||s.k==='break'&&!s.e||s.k==='block'&&s.list.some(ends)||s.k==='if'&&!!s.other&&ends(s.then)&&ends(s.other))
  const around=[]
  function loop(s){
    const mark=declared.length
    if(s.k==='for'&&s.first)step(s.first)
    const lost=written_(s)
    // What follows the body is reached from every continue in it.
    if(s.k==='continuing')for(const name of around.at(-1)??[])lost.add(name)
    for(const name of lost)vars.delete(name)
    around.push(lost)
    depth++
    if(s.k==='for'||s.k==='while')value(s.test)
    if(s.k==='for'&&s.step)step(s.step)
    for(const name of lost)vars.delete(name)
    step(s.body)
    depth--
    around.pop()
    for(const name of lost)vars.delete(name)
    leave(mark)
  }
  function step(s){
    if(!s)return
    switch(s.k){
      case 'block':{const mark=declared.length;for(const x of s.list)step(x);leave(mark);return}
      case 'if':{
        const test=value(s.test),c=constant(test)
        if(c){
          const gone=(from,to)=>edits.push([from,to,''])
          // The test itself is no longer asked.
          if(edits.at(-1)?.[0]===s.test.from)edits.pop()
          n.dropped++
          if(c.v[0]){gone(s.from,s.then.from);step(s.then);if(s.other)gone(s.then.to,s.to)}
          else if(s.other){gone(s.from,s.other.from);step(s.other)}
          else edits.push([s.from,s.to,'{}'])
          return
        }
        const before=vars
        vars=new Map(before);step(s.then);const one=vars
        vars=new Map(before);step(s.other);const two=vars
        vars=ends(s.then)?two:ends(s.other)?one:both(one,two)
        return
      }
      case 'for':case 'while':case 'loop':case 'continuing':loop(s);return
      case 'switch':{
        value(s.e)
        const before=vars
        let after=null
        for(const c of s.cases){vars=new Map(before);step(c.body);after=after?both(after,vars):vars}
        vars=after?both(after,before):before
        for(const name of written_(s))vars.delete(name)
        return
      }
      case 'const':declare(s.name,factOf(s.e,s.t),false);return
      case 'let':{const e=value(s.e);declare(s.name,s.e?.k==='unary'&&s.e.op==='&'?undefined:factOf(e,s.t),false);if(s.e?.k==='unary'&&s.e.op==='&'){const r=root(s.e.a);vars.delete(r);if(r)shared.add(r)}return}
      case 'var':{const e=value(s.e);const f=e&&factOf(e,s.t);declare(s.name,f?.product?undefined:f,true);return}
      case 'set':{
        const e=value(s.e)
        if(!s.a)return
        const a=bare(s.a),name=root(s.a)
        if(s.a.k==='item'||s.a.k==='member')places(s.a)
        if(!name)return
        const f=s.op==='='&&a.k==='name'&&!shared.has(name)&&(isVar.has(name)||tree.spaces.get(name)==='private')?factOf(e,a.t):undefined
        if(f&&!f.product)vars.set(name,f);else vars.delete(name)
        return
      }
      case 'step':vars.delete(root(s.a));return
      default:value(s.e)
    }
  }
  // Which item is written may be worked out as well.
  function places(e){if(e.k==='item'){value(e.at);places(e.a)}else if(e.k==='member'||e.k==='group')places(e.a)}
  // Variables somebody holds a pointer to.
  const shared=new Set()

  for(const f of tree.functions.values()){
    if(still.has(f.name)||keep(f.name))continue
    where=f.name;fixed=new Map();vars=new Map();declared=[];uses=new Map();depth=0;isVar.clear();shared.clear();twice.clear()
    const names=new Set([...f.params.map(p=>p.name),...tree.globals.keys()])
    const count=e=>{if(!e)return;if(e.k==='name')uses.set(e.name,(uses.get(e.name)??0)+1);else if(e.k==='call')e.args.forEach(count);else{count(e.a);count(e.b);count(e.at)}}
    const go=s=>{if(!s)return;if(/^(let|var|const)$/.test(s.k)){if(names.has(s.name))twice.add(s.name);names.add(s.name)}count(s.e);count(s.test);if(s.a)count(s.a);if(s.k==='block')s.list.forEach(go);else if(s.k==='if'){go(s.then);go(s.other)}else if(s.k==='for'){go(s.first);go(s.step);go(s.body)}else if(s.k==='switch')s.cases.forEach(c=>go(c.body));else if(s.body)go(s.body)}
    go(f.body)
    for(const c of tree.values)if(c.k==='const')learn(c.name,factOf(c.e,c.t),false)
    step(f.body)
  }
  if(!edits.length)return {code,...n}
  // `if(any(x))` and `return(x)` may lose their brackets: two words must not run together.
  let out='',at=0
  const add=s=>{if(s)out+=(/\w$/.test(out.slice(-1))&&/^\w/.test(s)?' ':'')+s}
  for(const [from,to,s] of edits.sort((a,b)=>a[0]-b[0]||a[1]-b[1])){if(from<at)throw Error('Two changes in one place');add(code.slice(at,from));add(s);at=to}
  add(code.slice(at))
  for(const u of used){
    const [name,wide,...by]=u.split(' '),w=+(wide??name.at(-1)),t=w===1?'f32':`vec${w}f`,of=v=>w===1?v:`${t}( ${v} )`
    if(wide)out+=`\nfn ${name}( x: ${t} ) -> ${t} { return ${by.join(' ')}; }`
    else if(name.startsWith('leanMix'))out+=`\nfn ${name}( a: ${t}, b: ${t}, w: ${t} ) -> ${t} { return fma( w, b - a, a ); }`
    else if(name.startsWith('leanLess'))out+=`\nfn ${name}( a: ${t}, w: ${t} ) -> ${t} { return -fma( a, w, -a ); }`
    else if(name.startsWith('leanStep'))out+=`\nfn ${name}( x: ${t} ) -> ${t} { let w = saturate( x ); return w * w * fma( w, ${of('-2.0')}, ${of('3.0')} ); }`
    else if(name.startsWith('leanUnit'))out+=`\nfn ${name}( v: ${t} ) -> f32 { return inverseSqrt( dot( v, v ) ); }`
    else if(name.startsWith('leanFall'))out+=`\nfn ${name}( x: ${t} ) -> ${t} { let r = inverseSqrt( x ); return r * r * r; }`
  }
  return {code:out+'\n',...n}
}
