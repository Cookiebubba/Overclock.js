// Shapes as plain data, and how they are put on a body.
//
//   {type:'box',size:[w,h,d]}                  or one number for a cube
//   {type:'ball',radius}
//   {type:'capsule',radius,height}             upright, height from end to end
//   {type:'cylinder',radius,height,sides:24}   upright; a many-sided block
//   {type:'cone',radius,top:0,height,sides:24} top: the radius up there
//   {type:'hull',points,most:32}               the tightest skin around points
//   {type:'pieces',pieces:[shape,..]}          several, each with its own at and turn
//   {type:'mesh',points,triangles,matter}
//       What moves is cut into convex pieces: most and close say how finely
//       (carve.js). What stands still is felt triangle by triangle:
//       sides: 'front' stops things only from where the triangles face,
//       'both' from behind too, 'auto' both unless the mesh is closed.
//       coarse: by so many metres at most it may be off, for fewer triangles.
//       twigs: parts of it that are thinner than so many metres give way.
//       cards: it is cut out, and what of it is leaves is not to be felt.
//   {type:'mesh',ready}                        a mesh, heights or a hull whose
//       form was made beforehand, see ready.js
// and only for what stands still:
//   {type:'heights',heights,nx,nz,cell,matter} ground; the first corner at the
//       body's place, matter: a list for each cell, null for a hole
//   {type:'many',items:[shape,..]}             thousands as one: a wood, a town
//   {type:'many',of:[shape,..],rows}           the same few again and again:
//       stones, trunks, posts. rows is one flat list with eleven numbers for
//       each: which of them, where (x, y, z), its turn (x, y, z, w) and how many
//       times as large it is in its own x, y and z
//
// A list of materials, one for each triangle or cell, may also be numbers, with
// `matters` naming what each of them means (255: a hole).
//
// Every piece or item can say what it is made of (matter, friction, bounce,
// roll, density), and `part`: a number that comes back with every hit.
// Lists of numbers are flat: [x,y,z, x,y,z, ..]. A list that has been given
// must not be changed afterwards: make a new one.
import {coarser,withoutLeaves,withoutTwigs} from './coarse.js'
import {nameOf} from './matter.js'
import {about,LARGEST,MOST as HIGHEST,number,sinCosDegrees,turned,turnTurn,turnVector,vector} from './turns.js'

const HULL_MOST=32,SIDES=24,FORMS=['hull','mesh','heights','many']
// So many numbers has a row of `many`.
export const ROW=11
// Before the bytes of a form that was made beforehand come so many that say what
// it is (Made in forms.c).
export const MADE=48

// A length of a shape, m.
const metres=(v,name,least=1e-6)=>{if(!(v>0))throw RangeError(`${name} must be a number above 0, not ${v}`);return number(v,name,least,LARGEST)}
const floats=(list,name)=>{
  const f=list instanceof Float32Array?list:Float32Array.from(list?.[0]?.length||list?.[0]?.isVector3?[...list].flatMap(p=>vector(p,name)):list??[])
  if(!f.length||f.length%3)throw RangeError(`${name} must be a list of x, y, z`)
  for(let i=0;i<f.length;i++)if(!(f[i]>=-HIGHEST&&f[i]<=HIGHEST))throw RangeError(`${name}: ${f[i]} at place ${i} of the list is no number, or too large`)
  return f
}

// One number for all three ways, or three.
export const threeOf=(v,name)=>vector(typeof v==='number'?[v,v,v]:v??[],name)

// matter(name): its number in the world.
export function shapeKit(core,matter){
  const {x}=core,flaws=[]
  let key=null
  // What each triangle or cell is made of, as numbers of this world.
  function matterList(s,holes){
    if(!s.matter||typeof s.matter==='string')return null
    const own=s.matters?.map(name=>matter(name)),of=m=>typeof m==='string'?matter(m):m
    if(!own)return Uint8Array.from(s.matter,holes?m=>m==null?255:of(m):of)
    return Uint8Array.from(s.matter,(m,i)=>{
      const made=own[m]??(holes&&m===255?255:null)
      if(made===null)throw RangeError(`matter ${m} at place ${i} of the list is none of the ${own.length} matters`)
      return made
    })
  }
  // The form made from `lists` and `numbers`: found again if there is one.
  function form(type,numbers,lists,make){
    const head=Float32Array.from([FORMS.indexOf(type),...numbers,...lists.map(l=>l?l.length:-1)])
    return core.lend([head,...lists],(first,...rest)=>{
      let at=x.px_key(first,head.byteLength,0,0),u=core.u32,low=u[at>>2],high=u[(at>>2)+1]
      lists.forEach((l,i)=>{if(l){at=x.px_key(rest[i],l.byteLength,low,high);u=core.u32;low=u[at>>2];high=u[(at>>2)+1]}})
      key=[low,high]
      const known=x.px_find(low,high)
      if(known)return known
      const index=make(...rest)
      if(!index&&type==='mesh')return 0
      if(!index)throw RangeError(`This ${type} cannot be made: ${type==='hull'?'its points lie in a plane or on one spot':'it is empty'}`)
      x.px_name(index,low,high)
      return index
    })
  }
  // One that was made beforehand (ready.js). Its matters are numbers of its own
  // list of names.
  function ready(s){
    const {ready:bytes,matters}=s
    if(!(bytes instanceof Uint8Array)||bytes.length<=MADE)throw RangeError('ready must be what a maker gave, see ready.js')
    if(!lists.has(bytes))lists.set(bytes,[])
    const seen=lists.get(bytes),before=seen.find(e=>e.matters===matters),known=before&&x.px_find(before.low,before.high)
    if(known)return known
    const [build,kind,own,also,,,,count]=new Uint32Array(bytes.slice(0,MADE).buffer)
    if(build!==x.px_build()>>>0)throw RangeError('This shape was made ready by another version of the physics module: it has to be made anew')
    if(FORMS[kind-1]!==s.type)throw RangeError(`What was made ready is a ${FORMS[kind-1]}, not a ${s.type}`)
    const palette=Uint8Array.from(bytes.subarray(MADE,MADE+count),k=>{const name=matters?.[k];if(name===undefined)throw RangeError(`Matter ${k} of what was made ready is none of its matters`);return matter(name)})
    let low=own,high=also
    if(count)core.lend([palette],p=>{const at=x.px_key(p,count,own,also),u=core.u32;low=u[at>>2];high=u[(at>>2)+1]})
    const index=x.px_find(low,high)||core.lend([bytes,palette],(b,p)=>x.px_keep(b,bytes.length,p,low,high))
    if(!index)throw RangeError('What was made ready is damaged: it has to be made anew')
    if(!before)seen.push({matters,low,high})
    return index
  }
  // What a mesh that was made beforehand looks like, for who has to cut it:
  // {points, matter}, three corners for each triangle.
  const looks=new WeakMap()
  function drawn(s){
    let look=looks.get(s.ready)
    if(look&&look.matters===s.matters)return look
    const index=ready(s),count=x.px_drawn(index,0),points=new Float32Array(count*9),matter=new Uint8Array(count),AT=x.px_answer()>>2
    for(let i=0;i<count;){
      if(i)x.px_drawn(index,i)
      const {f32,u32}=core
      for(let o=AT;i<count&&o+10<=AT+16384;o+=10,i++){points.set(f32.subarray(o,o+9),i*9);matter[i]=u32[o+9]}
    }
    look={points,matters:s.matters,...s.matters&&{matter}};looks.set(s.ready,look)
    return look
  }
  const hull=s=>{
    if(s.ready)return ready(s)
    const points=floats(s.points,'points'),most=Math.min(128,Math.max(4,number(s.most??HULL_MOST,'most')))
    return form('hull',[most],[points],p=>x.px_hull(p,points.length/3,most))
  }
  // Round ones are made once at size 1 and stretched.
  const round=s=>hull({points:corners({type:s.type,radius:1,height:1,top:(s.top??0)/s.radius,sides:s.sides}),most:128})
  // A list that was looked through before need not be again: a wood of a
  // thousand trees has one trunk.
  const lists=new WeakMap()
  function mesh(s){
    if(s.ready)return ready(s)
    const sides=s.sides??'auto',flags=(s.grid?1:0)|({front:0,both:2,auto:4}[sides]??bad('sides',sides,'front, both, auto')),coarse=s.coarse??0,size=sizeOf(s.stretch??1,s.wide&&coarse>=.01)
    if(!s.points)throw RangeError('points must be a list of x, y, z')
    if(!(coarse>=0&&coarse<1e3))throw RangeError(`coarse must be a number of metres from 0 up, not ${coarse}`)
    if(!lists.has(s.points))lists.set(s.points,[])
    const cards=s.cards?1:0,twigs=number(s.twigs??0,'twigs',0,1e3),seen=lists.get(s.points),before=seen.find(e=>e.triangles===s.triangles&&e.matter===s.matter&&e.matters===s.matters&&e.flags===flags&&e.size.every((v,i)=>v===size[i])&&e.coarse===coarse&&e.cards===cards&&e.twigs===twigs),known=before&&!before.empty&&x.px_find(before.low,before.high)
    if(known)return known
    if(before?.empty)return 0
    const points=floats(s.points,'points'),count=points.length/3
    const triangles=s.triangles?Int32Array.from(s.triangles):Int32Array.from({length:count},(_,i)=>i),n=triangles.length/3
    if(!Number.isInteger(n)||n<1)throw RangeError('triangles must be a list of three corners each')
    for(let t=0;t<triangles.length;t++)if(!(triangles[t]>=0&&triangles[t]<count)||s.triangles&&triangles[t]!==s.triangles[t])throw RangeError(`A triangle has corner ${s.triangles?.[t]??t} and there are ${count}`)
    const list=matterList(s)
    if(list&&list.length!==n)throw RangeError(`matter has ${list.length} entries for ${n} triangles`)
    const told={triangles:s.triangles,matter:s.matter,matters:s.matters,flags,size,coarse,cards,twigs},even=size.every(v=>v===1),large=even?points:times(points,size),whole=cards?withoutLeaves(large,triangles,list):{triangles,matter:list},left=whole&&twigs?withoutTwigs(large,whole.triangles,whole.matter,twigs):whole
    if(!left){seen.push({...told,empty:true});return 0}
    const index=form('mesh',[flags,...size,coarse,cards,...twigs?[twigs]:[]],[points,triangles,list],(p,t,m)=>{
      const less=coarser(large,left.triangles,left.matter,coarse)??(cards||twigs||!even?{points:large,...left}:null)
      return less?core.lend([less.points,less.triangles,less.matter],(p,t,m)=>x.px_mesh(p,less.points.length/3,t,less.triangles.length/3,m,flags,...size)):x.px_mesh(p,count,t,n,m,flags,...size)
    })
    if(!before)seen.push(index?{...told,low:key[0],high:key[1]}:{...told,empty:true})
    return index
  }
  function heights(s){
    if(s.ready)return ready(s)
    const nx=s.nx,nz=s.nz??nx,h=s.heights instanceof Float32Array?s.heights:Float32Array.from(s.heights??[]),[cx,cz]=Array.isArray(s.cell)?s.cell:[s.cell,s.cell]
    if(!(nx>1&&nz>1&&h.length===nx*nz))throw RangeError(`heights has ${h.length} numbers for ${nx} by ${nz} points`)
    for(const v of h)if(!(v>=-HIGHEST&&v<=HIGHEST))throw RangeError('heights must all be numbers')
    const cells=(nx-1)*(nz-1),list=matterList(s,true)
    if(list&&list.length!==cells)throw RangeError(`matter has ${list.length} entries for ${cells} cells`)
    metres(cx,'cell',1e-3);metres(cz,'cell',1e-3)
    return form('heights',[nx,nz,cx,cz],[h,list],(p,m)=>x.px_heights(p,nx,nz,cx,cz,m))
  }
  // One shape of those that come again and again, taken apart: what of it can
  // be put into a pack, and where that lies in it.
  function partsOf(shape,own){
    const parts=[]
    const add=(piece,at,turn)=>{
      const p=turnVector(turn,vector(piece.at??ORIGIN,'at',LARGEST)),place=[at[0]+p[0],at[1]+p[1],at[2]+p[2]],q=turnTurn(turn,turned(piece.turn))
      if(piece.of)throw RangeError('of: one that has rows of its own cannot come again and again')
      for(const c of piece.pieces??piece.items??[])add({matter:piece.matter,...c},place,q)
      if(!piece.pieces&&!piece.items)parts.push({piece,place,q,isTurned:Math.abs(q[3])<1-1e-12,isAside:place.some(v=>v!==0),made:matter(nameOf(piece.matter)??nameOf(own)),stretch:threeOf(piece.stretch??1,'stretch'),forms:new Map()})
    }
    add(shape,ORIGIN,[0,0,0,1])
    return parts
  }
  // Its form at a size, found again without looking at its points.
  function formOf(part,name,make){
    const known=part.forms.get(name)
    if(known!==undefined)return known
    const made=make();part.forms.set(name,made)
    return made
  }
  // One part of a row as px_pack wants it: 14 numbers from `o` on. Gives false
  // for what cannot be felt. There can be ten thousand of them in a tick.
  function rowPart(part,x,y,z,turn,k,i,f,u,o){
    const {piece,place}=part,even=k[0]===k[1]&&k[1]===k[2]
    let q=turn,kind=0,index=0,a=1,b=1,c=1
    if(part.isTurned)q=turnTurn(turn,part.q)
    if(part.isAside){const p=turnVector(turn,[place[0]*k[0],place[1]*k[1],place[2]*k[2]]);x+=p[0];y+=p[1];z+=p[2]}
    if(piece.type==='ball'){kind=1;a=metres(piece.radius,'radius')*(k[0]+k[1]+k[2])/3;b=c=0}
    else if(piece.type==='capsule'){
      // Its ends go where they get to. It is as thick as what lies across it
      // becomes, on average.
      const w=turnVector(part.q,[0,1,0]),v=[w[0]*k[0],w[1]*k[1],w[2]*k[2]],l=Math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]),r=metres(piece.radius,'radius')
      kind=2;a=r*(k[0]*(1-w[0]*w[0])+k[1]*(1-w[1]*w[1])+k[2]*(1-w[2]*w[2]))/2;b=Math.max(0,metres(piece.height,'height')/2-r)*l;c=0
      const m=Math.sqrt(2+2*v[1]/l)
      q=turnTurn(turn,m>1e-6?[v[2]/l/m,0,-v[0]/l/m,m/2]:[1,0,0,0])
    }else{
      if(part.isTurned&&!even)throw RangeError(`many: the ${piece.type} of row ${i} lies askew in what it is part of, and can only be made larger in all three ways alike`)
      const own=[part.stretch[0]*k[0],part.stretch[1]*k[1],part.stretch[2]*k[2]]
      if(piece.type==='mesh'){
        const wide=piece.coarse>=.01,size=sizeOf(own,wide)
        index=formOf(part,piece.ready?'ready':wide?size[0]:size.join(),()=>mesh({...piece,stretch:own,wide:true}))
        if(!index)return false;
        [a,b,c]=own
      }else index=formOf(part,own.join(),()=>hull({points:corners({...piece,stretch:1}).map((v,j)=>v*own[j%3]),most:128}))
    }
    f[o]=x;f[o+1]=y;f[o+2]=z;f[o+3]=q[0];f[o+4]=q[1];f[o+5]=q[2];f[o+6]=q[3];f[o+7]=a;f[o+8]=b;f[o+9]=c
    u[o+10]=kind;u[o+11]=index;u[o+12]=part.made;u[o+13]=i
    return true
  }
  function rowsOf(s){
    const rows=s.rows instanceof Float32Array?s.rows:Float32Array.from(s.rows??[]),count=rows.length/ROW
    if(!s.of?.length||!count||!Number.isInteger(count))throw RangeError(`many: \`of\` has to be a list of shapes, and \`rows\` ${ROW} numbers for each time one of them comes`)
    const parts=s.of.map(shape=>partsOf(shape,s.matter)),turn=[0,0,0,1],k=[1,1,1]
    let most=0,n=0
    for(let o=0;o<rows.length;o+=ROW)most+=parts[rows[o]]?.length??0
    const data=new ArrayBuffer(most*56),f=new Float32Array(data),u=new Uint32Array(data)
    for(let i=0,o=0;i<count;i++,o+=ROW){
      const mine=parts[rows[o]],[x,y,z]=[rows[o+1],rows[o+2],rows[o+3]],q=[rows[o+4],rows[o+5],rows[o+6],rows[o+7]],long=Math.sqrt(q[0]*q[0]+q[1]*q[1]+q[2]*q[2]+q[3]*q[3]),first=n
      try{
        if(!mine)throw RangeError(`many: row ${i} names shape ${rows[o]} and there are ${parts.length}`)
        if(!(long>.5&&long<2))throw RangeError(`many: the turn of row ${i} is none: ${q}`)
        if(!(Math.abs(x)<=LARGEST&&Math.abs(y)<=LARGEST&&Math.abs(z)<=LARGEST))throw RangeError(`many: the place of row ${i} is none: ${[x,y,z]}`)
        for(let j=0;j<4;j++)turn[j]=q[j]/long
        for(let j=0;j<3;j++)k[j]=metres(rows[o+8+j],'many: the size of a row')
        for(const part of mine)if(rowPart(part,x,y,z,turn,k,i,f,u,n*14))n++
      }catch(e){if(!(e instanceof RangeError))throw e;n=first;flaws.push({item:i,message:e.message})}
    }
    return {data:n===most?f:f.slice(0,n*14),count:n}
  }
  // All of it into one form.
  function pack({data,count}){
    if(!count)throw RangeError(flaws.splice(0)[0]?.message??'many: nothing in it can be felt')
    return form('many',[],[data],p=>x.px_pack(p,count))
  }
  // index: what all of it says that it is, if it is no pack for who made it.
  function many(s,index=null){
    if(s.of)return pack(rowsOf(s))
    const items=[]
    const add=(piece,at,turn,index)=>{
      const own=turned(piece.turn),p=turnVector(turn,vector(piece.at??ORIGIN,'at',LARGEST)),place=[at[0]+p[0],at[1]+p[1],at[2]+p[2]],q=turnTurn(turn,own)
      if(piece.of)throw RangeError('many: what has rows is a thing of its own')
      if(piece.type==='pieces'||piece.type==='many'){for(const c of piece.pieces??piece.items)add({matter:piece.matter,...c},place,q,index);return}
      const e={place,q,size:[1,1,1],kind:0,form:0,matter:matter(nameOf(piece.matter)??nameOf(s.matter)),index}
      if(piece.type==='ball'){e.kind=1;e.size=[metres(piece.radius,'radius'),0,0]}
      else if(piece.type==='capsule'){e.kind=2;e.size=[metres(piece.radius,'radius'),Math.max(0,metres(piece.height,'height')/2-piece.radius),0]}
      else if(piece.type==='mesh'){
        // Nothing of it but leaves, or no surface at all.
        if(!(e.form=mesh(piece)))return
        e.size=threeOf(piece.stretch??1,'stretch')
      }
      // Hulls have no stretch in a pack: one is made at the right size.
      else e.form=hull(piece.ready&&(piece.stretch??1)===1?piece:{points:corners(piece),most:128})
      items.push(e)
    }
    // One bad mesh in a level does not take the ground from under everybody.
    s.items.forEach((item,i)=>{try{add(item,[0,0,0],[0,0,0,1],index??i)}catch(e){if(!(e instanceof RangeError))throw e;flaws.push({item:i,message:e.message})}})
    const data=new ArrayBuffer(items.length*56),f=new Float32Array(data),u=new Uint32Array(data)
    items.forEach((e,i)=>{const o=i*14;f.set(e.place,o);f.set(e.q,o+3);f.set(e.size,o+7);u[o+10]=e.kind;u[o+11]=e.form;u[o+12]=e.matter;u[o+13]=e.index})
    return pack({data:f,count:items.length})
  }

  // Puts a shape on a body. pen(piece): sets what the pieces are to be.
  // own: what the whole thing is made of.
  function put(ref,shape,pen,still,own){
    let count=0
    const place=(s,at,turn)=>{
      const p=turnVector(turn,vector(s.at??ORIGIN,'at',LARGEST)),where=[at[0]+p[0],at[1]+p[1],at[2]+p[2]],q=turnTurn(turn,turned(s.turn))
      let done=0
      if(s.type==='pieces'){
        if(!s.pieces?.length)throw RangeError('pieces: none given')
        for(const c of s.pieces){const {type,pieces,at:a,turn:t,...rest}=s;place({...rest,...c},where,q)}
        return
      }
      if(++count>MOST)throw RangeError(`A thing can have ${MOST} pieces at most. For scenery take a mesh, or 'many' items in one`)
      pen(s,where,q)
      switch(s.type){
        case 'box':{const [w,h,d]=threeOf(s.size,'size');done=x.px_box(ref,metres(w,'size')/2,metres(h,'size')/2,metres(d,'size')/2);break}
        case 'ball':done=x.px_ball(ref,metres(s.radius,'radius'));break
        case 'capsule':done=x.px_capsule(ref,metres(s.radius,'radius'),Math.max(1e-4,metres(s.height,'height')/2-s.radius));break
        case 'cylinder':case 'cone':metres(s.radius,'radius');metres(s.height,'height');done=x.px_form(ref,round(s),s.radius,s.height,s.radius);break
        case 'hull':{const [a,b,c]=threeOf(s.stretch??1,'stretch');done=x.px_form(ref,hull(s),a,b,c);break}
        case 'mesh':case 'heights':case 'many':{
          if(!still)throw RangeError(`A ${s.type} can only stand still. For something that moves take a mesh, or pieces of several`)
          // A mesh has no place of its own on a body. In a pack it has one.
          const isAside=where.some(v=>v)||q[3]!==1,inPack=isAside&&s.type==='mesh'
          if(isAside&&!inPack)throw RangeError(`A ${s.type} lies where its body is: move the body`)
          const [a,b,c]=threeOf(s.type==='mesh'&&!inPack?s.stretch??1:1,'stretch'),made=inPack?many({matter:own,items:[{...s,at:where,turn:{x:q[0],y:q[1],z:q[2],w:q[3]}}]},-1):s.type==='mesh'?mesh(s):s.type==='heights'?heights(s):many({matter:own,...s})
          if(!made)throw RangeError('Nothing of this mesh can be felt: it has no surface, or is thinner than a thread, or all leaves')
          done=x.px_form(ref,made,a,b,c);break
        }
        default:bad('shape type',s.type,TYPES.join(', '))
      }
      if(!done)throw RangeError(`The ${s.type} could not be put on: is it too small or too flat?`)
    }
    place(shape,ORIGIN,[0,0,0,1])
  }
  // flaws: what of `many` could not be made since somebody last looked. made: the
  // form of a mesh, of heights or of a hull, or 0 when nothing of it can be felt.
  return {put,flaws,drawn,made:s=>s.type==='mesh'?mesh(s):s.type==='heights'?heights(s):hull(s)}
}

// A model may be drawn in centimetres, or in pieces of 100 metres. What is felt
// is made in metres, at about the size at which it is used: in steps, so that
// one form does for all that are nearly as large, and one size for all three
// ways unless it is stretched a good deal more one way than another. Thirteen
// steps are ten times as large, so millimetres and centimetres are hit exactly.
//
// wide: of many stones that may be a centimetre off anyway each form does for
// all sizes from there down to a quarter. The small ones have a few triangles
// more than they need then.
const STEP=1.1937766417144369,WIDE=4
function sizeOf(stretch,wide=false){
  const k=threeOf(stretch,'stretch').map(Math.abs),most=Math.max(...k)
  if(!(k.every(v=>v>0)&&most<1e6))throw RangeError(`stretch must be how many times as large it is, not ${stretch}`)
  if(wide){
    let all=1
    while(all<most)all*=WIDE
    while(all>=most*WIDE)all/=WIDE
    return [all,all,all]
  }
  const all=about(most,STEP)
  return k.map(v=>v*1.6>most?all:about(v,STEP))
}
function times(points,[a,b,c]){
  const out=new Float32Array(points.length)
  for(let i=0;i<out.length;i+=3){out[i]=points[i]*a;out[i+1]=points[i+1]*b;out[i+2]=points[i+2]*c}
  return out
}
const MOST=256,ORIGIN=[0,0,0],TYPES=['box','ball','capsule','cylinder','cone','hull','pieces','mesh','heights','many']
function bad(what,given,known){throw RangeError(`Unknown ${what} "${given}". Known: ${known}`)}

// The corners of a box, a hull or a many-sided round, as x, y, z.
export function corners(s){
  if(s.type==='hull'){
    if(s.ready)throw RangeError('Of a hull that was made ready the corners are not known here: give its points')
    const p=floats(s.points,'points'),k=s.stretch??1
    if(k===1)return p
    const [a,b,c]=threeOf(k,'stretch')
    return p.map((v,i)=>v*[a,b,c][i%3])
  }
  if(s.type==='box'){
    const [w,h,d]=threeOf(s.size,'size')
    return Float32Array.from({length:24},(_,i)=>{const c=Math.floor(i/3);return [c&4?w:-w,c&2?h:-h,c&1?d:-d][i%3]/2})
  }
  if(s.type==='cylinder'||s.type==='cone'){
    // The corners lie where three.js has them.
    const n=Math.min(32,Math.max(3,number(s.sides??SIDES,'sides'))),top=s.type==='cone'?number(s.top??0,'top',0):s.radius,out=[]
    number(s.radius,'radius',0);number(s.height,'height',0)
    for(let i=0;i<n;i++){const [sn,cs]=sinCosDegrees(360*i/n);out.push(s.radius*sn,-s.height/2,s.radius*cs);if(top>0)out.push(top*sn,s.height/2,top*cs)}
    if(!(top>0))out.push(0,s.height/2,0)
    return Float32Array.from(out)
  }
  if(!TYPES.includes(s.type))bad('shape type',s.type,TYPES.join(', '))
  throw RangeError(`This needs one solid shape, a box, ball, capsule, cylinder, cone or hull, not "${s.type}"`)
}

// No more than `most` of some points, those that reach furthest in as many
// directions: enough for asking what a shape would meet.
export function reach(points,most=128){
  const n=points.length/3
  if(n<=most)return points
  const chosen=new Set()
  for(let i=0;i<most;i++){
    const y=1-(2*i+1)/most,r=Math.sqrt(1-y*y),[sn,cs]=sinCosDegrees(i*137.50776405003785)
    let best=-Infinity,which=0
    for(let j=0;j<n;j++){const d=points[3*j]*r*cs+points[3*j+1]*y+points[3*j+2]*r*sn;if(d>best){best=d;which=j}}
    chosen.add(which)
  }
  return Float32Array.from([...chosen].flatMap(j=>[points[3*j],points[3*j+1],points[3*j+2]]))
}
