// A shader's text as a tree that knows what kind of value each part of it is.
// Every node carries where it stands in the text (`from`, `to`), so whoever
// changes one replaces just that piece. A kind that cannot be told is ''.
// Kinds: f32 i32 u32 bool f16, 'af' and 'ai' for numbers without one yet,
// vec3f vec2u vec4b, mat4x4f, array(…), ptr(…), atomic(…), texture_2d(f32),
// and the names of structures.
const TOKEN=/\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|([A-Za-z_]\w*)|(0[xX][\da-fA-F]+[iu]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[iufh]?)|->|&&|\|\||<<=|>>=|[<>=!+\-*/%&|^]=|<<|>>|\+\+|--|[\s\S]/gy
const LEVEL={'||':1,'&&':2,'|':3,'^':4,'&':5,'==':6,'!=':6,'<':7,'>':7,'<=':7,'>=':7,'<<':8,'>>':8,'+':9,'-':9,'*':10,'/':10,'%':10}
const SHORT={f32:'f',i32:'i',u32:'u',bool:'b',f16:'h'},LONG={f:'f32',i:'i32',u:'u32',b:'bool',h:'f16'}
const VECTOR=/^vec([234])([fiubh]|af|ai)$/,MATRIX=/^mat([234])x([234])([fh])$/
const SCALAR=new Set(['f32','i32','u32','bool','f16','af','ai'])
const LISTED=/^(vec[234]|mat[234]x[234]|array|bitcast|ptr|atomic|texture_\w+)$/

export const width=t=>SCALAR.has(t)?1:+(VECTOR.exec(t)?.[1]??0)
export const element=t=>{const v=VECTOR.exec(t);return SCALAR.has(t)?t:v?LONG[v[2]]??v[2]:''}
export const vector=(n,s)=>n===1?s:`vec${n}${SHORT[s]??s}`
const isFloat=s=>s==='f32'||s==='af'||s==='f16'
// The kind of two values that have to be of one kind. '' if they cannot be.
function joined(a,b){
  if(a===b)return a
  const x=element(a),y=element(b)
  if(!x||!y)return ''
  const n=Math.max(width(a),width(b))
  const s=x===y?x:x==='ai'&&y!=='bool'?y:y==='ai'&&x!=='bool'?x:x==='af'&&isFloat(y)?y:y==='af'&&isFloat(x)?x:''
  return s&&vector(n,s)
}
function sum(op,a,b){
  if(op==='=='||op==='!='||op==='<'||op==='>'||op==='<='||op==='>='){const j=joined(a,b);return j&&vector(width(j),'bool')}
  if(op==='&&'||op==='||')return 'bool'
  if(op==='<<'||op==='>>')return a
  const m=MATRIX.exec(a),n=MATRIX.exec(b)
  if(m||n){
    if(op!=='*')return m&&n?a:''
    if(m&&n)return `mat${n[1]}x${m[2]}${m[3]}`
    if(m)return width(b)>1?`vec${m[2]}${m[3]}`:a
    return width(a)>1?`vec${n[1]}${n[3]}`:b
  }
  return joined(a,b)
}
const SAME=new Set(`abs acos acosh asin asinh atan atanh ceil cos cosh countLeadingZeros countOneBits countTrailingZeros degrees exp exp2 firstLeadingBit
firstTrailingBit floor fract inverseSqrt log log2 normalize quantizeToF16 radians reverseBits round saturate sign sin sinh sqrt tan tanh trunc
dpdx dpdxCoarse dpdxFine dpdy dpdyCoarse dpdyFine fwidth fwidthCoarse fwidthFine`.split(/\s+/))
const ALL=new Set('atan2 clamp cross faceForward fma max min mix pow reflect smoothstep step'.split(' '))
const FIXED={all:'bool',any:'bool',arrayLength:'u32',pack4x8snorm:'u32',pack4x8unorm:'u32',pack2x16snorm:'u32',pack2x16unorm:'u32',pack2x16float:'u32',pack4xU8:'u32',pack4xI8:'u32',
  unpack4x8snorm:'vec4f',unpack4x8unorm:'vec4f',unpack2x16snorm:'vec2f',unpack2x16unorm:'vec2f',unpack2x16float:'vec2f',unpack4xU8:'vec4u',unpack4xI8:'vec4i',dot4U8Packed:'u32',dot4I8Packed:'i32',
  textureNumLayers:'u32',textureNumLevels:'u32',textureNumSamples:'u32',textureSampleCompare:'f32',textureSampleCompareLevel:'f32',textureGatherCompare:'vec4f',subgroupBallot:'vec4u',workgroupUniformLoad:''}
function answer(name,types){
  const first=types[0]??''
  if(SAME.has(name))return element(first)==='ai'?vector(width(first),'af'):first
  if(name==='refract')return joined(first,types[1]??'')
  if(ALL.has(name)){
    // mix takes one weight for all, the others want equals.
    const t=(name==='mix'?types.slice(0,2):types).reduce(joined)
    return name==='mix'&&element(t)==='af'?vector(width(t),element(types[2]??'')||'af'):t
  }
  if(name==='select')return joined(first,types[1]??'')
  if(name==='dot'||name==='length'||name==='distance'||name==='determinant'){
    const t=element(types.length>1?joined(first,types[1]):first);return MATRIX.test(first)?'f32':t==='ai'&&name!=='dot'?'af':t
  }
  if(name==='transpose'){const m=MATRIX.exec(first);return m?`mat${m[2]}x${m[1]}${m[3]}`:''}
  if(name==='ldexp')return first
  if(name in FIXED)return FIXED[name]
  if(/^texture(Sample|Load|Gather)/.test(name)){
    const t=name==='textureGather'&&!first.startsWith('texture_')?types[1]??'':first
    if(t.startsWith('texture_depth'))return name==='textureGather'?'vec4f':'f32'
    if(t==='texture_external')return 'vec4f'
    const [,of]=/\(([^,)]*)/.exec(t)??[];if(!of)return ''
    if(t.startsWith('texture_storage'))return /uint$/.test(of)?'vec4u':/sint$/.test(of)?'vec4i':'vec4f'
    return vector(4,of)
  }
  if(name==='textureDimensions')return /_1d/.test(first)?'u32':/_3d/.test(first)?'vec3u':'vec2u'
  if(/^atomic/.test(name))return name==='atomicStore'?'':/^ptr\(atomic\((\w+)\)\)$/.exec(first)?.[1]??''
  if(/^subgroup|^quad/.test(name))return first
  return ''
}

export function readShader(code){
  const T=[],S=[],E=[],K=[]
  TOKEN.lastIndex=0
  for(let m,at=0;(m=TOKEN.exec(code));at=TOKEN.lastIndex){
    const c=code.charCodeAt(at)
    if(m[1]===undefined&&m[2]===undefined&&(c<=32||c===0xfeff||c===47&&m[0].length>1&&m[0]!=='/='))continue
    T.push(m[0]);S.push(at);E.push(TOKEN.lastIndex);K.push(m[1]!==undefined?1:m[2]!==undefined?2:0)
  }
  T.push('');S.push(code.length);E.push(code.length);K.push(0)
  let i=0
  const fail=why=>{throw SyntaxError(`${why} at '${T.slice(Math.max(0,i-4),i+4).join(' ')}' (${code.slice(0,S[i]).split('\n').length})`)}
  const want=t=>{if(T[i]!==t)fail(`Expected ${t}`);i++}
  const has=t=>T[i]===t?(i++,true):false
  // Two closing angles may have been read as one sign.
  function closed(){
    const t=T[i]
    if(t==='>')i++
    else if(t[0]==='>'){T[i]=t.slice(1);S[i]++}
    else fail('Expected >')
  }
  const alias=new Map(),structs=new Map(),globals=new Map(),functions=new Map(),scopes=[]
  const known=t=>alias.get(t)??t
  const kindOf=(name,args)=>{
    if(!args)return known(name)
    const first=args[0]??''
    if(/^(vec|mat)/.test(name))return name+(SHORT[first]??'?')
    if(name==='array'||name==='atomic')return `${name}(${first})`
    if(name==='ptr')return `ptr(${args[1]??''})`
    return `${name}(${args.join(',')})`
  }
  function angles(){
    const args=[];i++
    while(T[i]!=='>'&&T[i][0]!=='>'){
      const next=T[i+1]
      if(K[i]===1&&(next==='<'||next===','||next[0]==='>'))args.push(type())
      else args.push(code.slice(S[i],(expression(8,true),E[i-1])))
      if(!has(','))break
    }
    closed()
    return args
  }
  function type(){
    if(K[i]!==1)fail('Expected a type')
    const name=T[i++]
    return kindOf(name,T[i]==='<'?angles():null)
  }
  const find=name=>{for(let s=scopes.length-1;s>=0;s--){const t=scopes[s].get(name);if(t!==undefined)return t}return globals.get(name)??''}
  const node=(k,from,t,more)=>({k,from,to:E[i-1],t,...more})
  function list(){
    const args=[];want('(')
    while(T[i]!==')'){args.push(expression(1));if(!has(','))break}
    want(')')
    return args
  }
  function primary(){
    const from=S[i],t=T[i]
    if(K[i]===2){
      i++
      const last=t[t.length-1],hex=/^0[xX]/.test(t)
      const kind=last==='u'?'u32':last==='i'?'i32':!hex&&last==='f'?'f32':last==='h'?'f16':!hex&&/[.eE]/.test(t)?'af':'ai'
      return node('number',from,kind,{value:parseFloat(hex?Number(t.replace(/[iu]$/,'')):t)})
    }
    if(t==='('){i++;const a=expression(1);want(')');return node('group',from,a.t,{a})}
    if(K[i]!==1)fail('Expected a value')
    i++
    if(t==='true'||t==='false')return node('number',from,'bool',{value:t==='true'?1:0})
    const targs=T[i]==='<'&&LISTED.test(t)?angles():null
    if(T[i]!=='(')return node('name',from,find(t),{name:t})
    const args=list()
    let kind
    if(functions.has(t))kind=functions.get(t).returns
    else if(targs)kind=t==='bitcast'?targs[0]:kindOf(t,targs)
    else if(SCALAR.has(t)||VECTOR.test(t)||MATRIX.test(t)||structs.has(t)||alias.has(t))kind=known(t)
    else if(/^vec[234]$/.test(t)){const s=args.length?element(args.reduce((s,a)=>joined(s,element(a.t)),element(args[0].t))):'';kind=s?vector(+t[3],s):''}
    else if(/^mat[234]x[234]$/.test(t))kind=t+(element(args[0]?.t??'')==='f16'?'h':'f')
    else if(t==='array')kind=`array(${args[0]?.t??''})`
    else kind=answer(t,args.map(a=>a.t))
    return node('call',from,kind,{name:t,args})
  }
  function postfix(){
    const from=S[i];let a=primary()
    for(;;){
      if(T[i]==='.'){
        i++;const name=T[i++]
        let of=a.t;if(of.startsWith('ptr('))of=of.slice(4,-1)
        const v=VECTOR.exec(of)
        a=node('member',from,v?vector(name.length,LONG[v[2]]??v[2]):structs.get(of)?.get(name)??'',{a,name})
      }else if(T[i]==='['){
        i++;const at=expression(1);want(']')
        let of=a.t;if(of.startsWith('ptr('))of=of.slice(4,-1)
        const v=VECTOR.exec(of),m=MATRIX.exec(of)
        a=node('item',from,v?LONG[v[2]]??v[2]:m?`vec${m[2]}${m[3]}`:of.startsWith('array(')?of.slice(6,-1).replace(/,[^,()]*$/,''):'',{a,at})
      }else return a
    }
  }
  function unary(){
    const from=S[i],t=T[i]
    if(t==='-'||t==='!'||t==='~'||t==='&'||t==='*'){
      i++;const a=unary()
      return node('unary',from,t==='&'?`ptr(${a.t})`:t==='*'?a.t.startsWith('ptr(')?a.t.slice(4,-1):'':a.t,{op:t,a})
    }
    if(t==='--'){i++;const a=unary();return node('unary',from,a.t,{op:'-',a:{...a,k:'unary',op:'-',a}})}
    return postfix()
  }
  // listed: between the angles of a type, where >> closes two of them.
  function expression(least,listed=false){
    const from=S[i];let a=unary()
    for(;;){
      const op=T[i],level=LEVEL[op]
      if(!level||level<least||listed&&op==='>>')return a
      i++;const b=expression(level+1)
      a=node('binary',from,sum(op,a.t,b.t),{op,a,b})
    }
  }
  function block(){
    const from=S[i];want('{');scopes.push(new Map())
    const list=[]
    while(T[i]!=='}'){if(i>=T.length-1)fail('Unfinished block');const s=statement();if(s)list.push(s)}
    i++;scopes.pop()
    return {k:'block',from,to:E[i-1],list}
  }
  function declared(from,end=true){
    const what=T[i++],space=T[i]==='<'?angles()[0]:''
    const name=T[i++];let t=has(':')?type():''
    const e=has('=')?expression(1):null
    if(end)want(';')
    if(!t&&e){t=e.t;const s=element(t);if(what!=='const'&&(s==='af'||s==='ai'))t=vector(width(t),s==='af'?'f32':'i32')}
    scopes.at(-1).set(name,t)
    return {k:what,from,to:E[i-1],name,t,e,space}
  }
  function simple(end){
    const from=S[i]
    if(T[i]==='let'||T[i]==='var'||T[i]==='const')return declared(from,end)
    if(T[i]==='_'&&T[i+1]==='='){i+=2;const e=expression(1);if(end)want(';');return {k:'set',from,to:E[i-1],op:'=',a:null,e}}
    const a=unary(),op=T[i]
    if(op==='++'||op==='--'){i++;if(end)want(';');return {k:'step',from,to:E[i-1],a}}
    if(op==='='||/^(<<|>>|[-+*/%&|^])=$/.test(op)){i++;const e=expression(1);if(end)want(';');return {k:'set',from,to:E[i-1],op,a,e}}
    if(end)want(';')
    return {k:'do',from,to:E[i-1],e:a}
  }
  function statement(){
    const from=S[i],t=T[i]
    if(t==='{')return block()
    if(t===';'){i++;return null}
    if(t==='@'){i+=2;if(T[i]==='(')list();return statement()}
    if(t==='if'){
      i++;const test=expression(1),then=block()
      const other=has('else')?T[i]==='if'?statement():block():null
      return {k:'if',from,to:E[i-1],test,then,other}
    }
    if(t==='for'){
      i++;want('(');scopes.push(new Map())
      const first=T[i]===';'?null:simple(false);want(';')
      const test=T[i]===';'?null:expression(1);want(';')
      const step=T[i]===')'?null:simple(false);want(')')
      const body=block();scopes.pop()
      return {k:'for',from,to:E[i-1],first,test,step,body}
    }
    if(t==='while'){i++;const test=expression(1),body=block();return {k:'while',from,to:E[i-1],test,body}}
    if(t==='loop'||t==='continuing'){i++;const body=block();return {k:t,from,to:E[i-1],body}}
    if(t==='switch'){
      i++;const e=expression(1),cases=[];want('{')
      while(!has('}')){
        const word=T[i++],values=[]
        if(word!=='case'&&word!=='default')fail('Expected a case')
        if(word==='case')while(T[i]!==':'&&T[i]!=='{'){if(has('default'))values.push(null);else values.push(expression(1));if(!has(','))break}
        has(':');cases.push({values,body:block()})
      }
      return {k:'switch',from,to:E[i-1],e,cases}
    }
    if(t==='return'){i++;const e=T[i]===';'?null:expression(1);want(';');return {k:'return',from,to:E[i-1],e}}
    if(t==='break'){i++;const e=has('if')?expression(1):null;want(';');return {k:'break',from,to:E[i-1],e}}
    if(t==='discard'||t==='continue'){i++;want(';');return {k:t,from,to:E[i-1]}}
    return simple(true)
  }
  const attributes=()=>{const found=[];while(T[i]==='@'){i++;const name=T[i++];found.push(name);if(T[i]==='('){let d=0;do{if(T[i]==='(')d++;else if(T[i]===')')d--;i++}while(d)}}return found}
  // First what things are called and what they are, in any order, then what the functions do.
  const later=[]
  const skip=(open,close)=>{let d=0;do{const t=T[i];if(t==='')fail('Unfinished');if(t===open)d++;else if(t===close)d--;i++}while(d)}
  const marks=[]
  for(let pass=0;pass<2;pass++){
    i=0
    while(T[i]!==''){
      if(has(';'))continue
      const from=S[i],with_=attributes(),t=T[i]
      if(t==='enable'||t==='requires'||t==='diagnostic'){while(!has(';'))i++;continue}
      if(t==='struct'){
        i++;const name=T[i++]
        if(!pass){structs.set(name,new Map());skip('{','}');continue}
        const members=structs.get(name);want('{')
        while(!has('}')){attributes();const m=T[i++];want(':');members.set(m,type());has(',')}
        continue
      }
      if(t==='alias'){i++;const name=T[i++];want('=');const k=type();if(!pass)alias.set(name,k);want(';');continue}
      if(t==='fn'){
        i++;const name=T[i++]
        if(!pass){functions.set(name,{name,from,returns:'',params:[],stage:with_.find(a=>/^(vertex|fragment|compute)$/.test(a))??null});skip('(',')');while(T[i]!=='{')i++;skip('{','}');continue}
        const f=functions.get(name);want('(')
        while(T[i]!==')'){attributes();const p=T[i++];want(':');f.params.push({name:p,t:type()});if(!has(','))break}
        want(')')
        if(has('->')){attributes();f.returns=type()}
        marks.push([f,i]);skip('{','}')
        continue
      }
      if(t==='var'||t==='const'||t==='override'||t==='let'){
        if(!pass){while(T[i]!==';')i++;i++;continue}
        later.push(i);while(T[i]!==';')i++;i++
        continue
      }
      if(t==='const_assert'){while(!has(';'))i++;continue}
      fail('Unknown declaration')
    }
  }
  const values=[],spaces=new Map()
  for(const at of later){i=at;scopes.push(globals);const d=declared(S[i]);scopes.pop();if(d.k==='var')spaces.set(d.name,d.space||'handle');if(d.e)values.push(d)}
  for(const [f,at] of marks){
    i=at;scopes.push(new Map(f.params.map(p=>[p.name,p.t])))
    f.body=block();f.to=E[i-1];scopes.pop()
  }
  // spaces: where each global lives (uniform, private, storage, workgroup, handle).
  return {code,functions,structs,globals,spaces,values}
}

// Every value in the order of the text, the outer before what it is made of.
export function eachValue(tree,visit){
  const go=e=>{
    if(!e||visit(e)===false)return
    if(e.k==='call')for(const a of e.args)go(a)
    else if(e.k==='binary'){go(e.a);go(e.b)}
    else if(e.k==='item'){go(e.a);go(e.at)}
    else if(e.a)go(e.a)
  }
  const step=s=>{
    if(!s)return
    if(s.k==='block'){for(const x of s.list)step(x)}
    else if(s.k==='if'){go(s.test);step(s.then);step(s.other)}
    else if(s.k==='for'){step(s.first);go(s.test);step(s.step);step(s.body)}
    else if(s.k==='while'){go(s.test);step(s.body)}
    else if(s.k==='loop'||s.k==='continuing')step(s.body)
    else if(s.k==='switch'){go(s.e);for(const c of s.cases){c.values.forEach(go);step(c.body)}}
    else{if(s.a&&s.k!=='step')go(s.a);go(s.e)}
  }
  for(const f of tree.functions?.values()??[])step(f.body)
}
