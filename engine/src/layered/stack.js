// What a layered material is made of, as plain data: a list of layers from
// the bottom up. Each has a surface, a way it lies on what is below it and
// a place where it is. Checked here, and filled in with what was left out. The
// shaders (evaluate.js) and plain code (ask.js) work it out by the same rules.
//
//   {layers:[
//     {surface:'stone',project:'ground'},
//     {surface:'soil',rule:'fill',cover:.45},
//     {surface:'snow',rule:'coat',thickness:.03,where:{up:[.5,.8]}},
//   ]}
//
// Rules, for a layer over a surface that is H high:
//   base     the first layer, always
//   replace  takes the place of what is below where its mask says so. At the
//            border the higher of the two stays, so stones keep their shape
//   fill     lies at a level of its own and fills what is lower. What is
//            higher keeps its height and sticks out: soil between stones
//   coat     lies on top everywhere, as thick as it is told, and smooths what
//            it covers the thicker it is: snow, paint, dust, moss
//   bank     gathers where the thing comes out of the ground it stands on and
//            leads from one to the other: soil at the foot of a wall, a drift
//            against a stone. Needs to know the ground: {on:'its name',layers}
//   pool     clear liquid up to a level
//   soak     nothing of its own: makes what is below it wet
//   tone     nothing of its own: tints, colours or roughens what is below it. A
//            colour works like a thin film of paint: a little of it takes out
//            the light it does not have itself, much of it covers
//   press    nothing of its own: pushes what is below it in or out, and flattens
//            it: footprints, wheel tracks, dents, scratches, holes, rivets
//
// Lengths are metres, heights above the middle of the surface.
import {recognise} from './maps.js'

export const RULES=['base','replace','fill','coat','bank','pool','soak','tone','press']
const BARE=['pool','soak','tone','press'] // need no surface
// What any layer can be told, and what holds when it is not:
//   project  how its pictures lie: 'ground' from above, 'box' from six sides,
//            'uv' by the mesh's own texture places
//   size     metres of one repeat, instead of what the surface says, or 'uv'
//   turn     radians. relief: how deep, 1 as it is. tint, rough: to change it.
//            plain: 0 to 1, takes the spots of the picture out of its colour
//   repeat   'hide': three shifted copies, so that no pattern shows
//   vary     {size,colour,rough,tint}: larger stains, metres across
//   detail   a surface, or {surface,size,strength,colour}: finer relief from
//            close. colour: how much of its light and dark comes with it. Or
//            {grain,relief,colour,kind}: relief of no picture at all, that size
//            and that many metres high. kind: 'soft' waves, 'grains' as in rust,
//            sand and snow, or 'pits' with pale rims. dark, light: what the
//            darkest and the lightest of it are tinted, instead of colour. where:
//            a mask, for what is there in patches. A list of several adds them
//            up. What lies on it fills it the more the thicker that is
//   soften   metres: relief of its own that is finer is left out, for a scan
//            that was rough where the thing is smooth
//   glint    {amount,size}: grains that flash in the sun, as in snow and sand
//   through  0 to 1: how far light gets in (snow, wax, skin)
//   solid    metres: how thick it is, for light that comes out on the other side,
//            as of a leaf, an ear, ice. With a map of that, times what it says
//   flow     {speed,way,far}: it runs along the thing, so many metres a second.
//            way: 'down' as water would, or [right,down] along its picture, or by
//            its own flow map if it has one. far: how many metres a piece of the
//            picture goes before another takes over from it
//   glow     how many times as strongly it glows as its map says
//   sides    what shows on steep relief: 'auto', true or false
const COMMON={surface:null,rule:null,name:null,where:null,project:'ground',size:null,turn:0,relief:1,tint:[1,1,1],rough:0,plain:0,repeat:'plain',vary:null,detail:null,soften:0,glint:null,through:null,solid:null,glow:null,flow:null,sides:'auto',on:true}
// fillet: over how much height two materials round into each other. grain: how
// sharp the border is. scatter: how far loose grains lie beyond it.
const OF={
  base:{},
  replace:{border:.01,raise:0,grain:.0004},
  fill:{cover:null,level:null,fillet:.004,grain:.0004,scatter:1.5,stain:0,reach:.02},
  // up: [bare below, covered above] of how level the ground is. drape: over how
  // many metres it evens out the shape of the thing itself. curl: [lift,width] or
  // [lift,width,share], its torn edges have come up, by so many metres at most,
  // from so far in, and so much of them (.6). damp: how far what lies beside it is
  // wet, metres, as where snow melts.
  coat:{thickness:.02,smooth:1,fillet:.002,grain:.0004,scatter:null,up:null,drape:null,curl:null,damp:0,weather:false},
  // reach: how far it comes out from the thing. tall: how far it climbs up it,
  // a third of that if nothing is said, which is about as steep as loose soil lies.
  // stain: how much of its colour the ground takes on near it. damp: as for a coat.
  // over: 0 to 1, how far it takes on the shape of what it runs out onto, and where
  // it is thin the light on that, as snow does on snow: then no border is seen
  // between them. With 0 it lies level between what stands out there, as soil does
  // between stones. Only where a material has one bank and no more.
  bank:{project:'box',reach:.08,tall:null,fillet:.004,grain:.0004,scatter:.5,stain:0,drape:null,damp:0,over:0},
  // weather: how much there is of it is for the weather to say (weather.js): how
  // high a pool stands, how wet a soak is, how thick a coat of snow lies, which
  // is never thicker than told here
  pool:{cover:null,level:null,colour:[.02,.05,.045],clear:.35,damp:.02,weather:false},
  // only: the name of a layer below, and nothing else is changed
  soak:{amount:1,only:null,weather:false},
  tone:{amount:1,colour:null,only:null},
  // by: metres, less than 0 in, more than 0 out, where its mask is 1. A picture
  // that holds numbers below 0 goes the other way there. flat: 0 to 1, how much
  // of the relief is pressed flat. only: the name of a coat or a filling below,
  // and it goes no deeper than that is thick. way: [x,y,z], for a sheet: all of it
  // is pushed that way, so what goes in on this side comes out on the other. Without
  // it every side goes in by itself. The way is one of the world for what stands
  // still, and one of the thing's own for what moves
  press:{by:-.02,flat:0,only:null,way:null},
}
export const PROJECTIONS=['ground','box','uv'],KINDS=['soft','grains','pits']
// For how much of the time both copies of what flows are seen, on either side
// of the middle.
export const BOTH=.12
// Whether the pieces a blend begins with that number only fray the edge that what
// is smooth beside them makes: they weigh less than half of it. Who looks at the
// blend from some way off takes them for the .5 they are in the mean, for pieces
// are by far the dearest thing to ask for on some cards.
export const frays=(m,i)=>{
  const weight=j=>Math.abs(m.weights[j]),smooth=m.of.map((x,j)=>['noise','map','paint','up','facing'].includes(x.kind)?weight(j):0)
  return m.of[i].kind==='flakes'&&!('from' in m.of[i])&&weight(i)<Math.max(...smooth)/2
}
// How a mask's picture can lie: seen from above, from the front (z) or the side
// (x) of the thing, or by its own texture places. Of the first three, which way
// its right and its down go: [along,along,sign,sign].
export const VIEWS={ground:['x','z',1,1],front:['x','y',1,-1],side:['z','y',-1,-1],uv:null}
const MASKS={
  // value 0 to 1 over a distance: from the first number to the second.
  noise:'size in metres, or {size,from,to,seed,rough}',up:'[from,to] of how level the ground is, 1 flat, 0 a wall',
  facing:'{way:[x,y,z],from,to} of how much it faces that way in the world, or in the thing\'s own frame if it moves: 1 all of it, 0 across, less than 0 away from it',
  flakes:'size in metres, or {size,from,to,seed,rough}: pieces that are there or gone as a whole. rough: how ragged their sides are',
  cracks:'{size,width,seed,rough}: along the sides of such pieces, that wide',
  spots:'{size,radius,share,soft,seed,rough}: round, one in each piece that size or in a share of them, no larger than radius',
  height:'[from,to] in metres, of what is below',hollow:'[from,to], .5 level, 1 a pit, 0 a peak',
  paint:'r, g, b or a: a colour painted on the mesh',altitude:'[from,to] in metres',
  map:'{file,channel,size,at,turn,project}: a picture. project: laid over the ground (so many metres wide, its middle at [x,z]), \'front\' or \'side\' as seen from there (its middle at [x,y] or [z,y]), or \'uv\' by the mesh\'s own texture places. It may change while the game runs',
  foot:'[from,to] in metres above the ground it stands on',
  edge:'[from,to] in metres from a sharp edge of the shape that sticks out',crease:'[from,to] in metres from one that points in',
  rim:'{of:mask,from,to} in metres from the edge of another mask, less than 0 outside of it',
  below:'{of:mask,reach,width,seed}: what runs down the thing from there, so far and in streaks that wide. Flakes that only fray the edge of a blend are left out of that',
  all:'a list: all of them together',any:'a list: whichever is most',not:'what is left of it',
  blend:'{of:[[weight,mask],..],from,to}: added up first, and then from the first number to the second',
}

const names=o=>Object.keys(o).join(', ')
function closest(word,list){
  const near=(a,b)=>{const d=Array.from({length:b.length+1},(_,j)=>j);for(let i=1;i<=a.length;i++){let p=d[0];d[0]=i;for(let j=1;j<=b.length;j++){const t=d[j];d[j]=Math.min(d[j]+1,d[j-1]+1,p+(a[i-1]!==b[j-1]));p=t}}return d[b.length]}
  const best=list.map(w=>[near(word.toLowerCase(),w.toLowerCase()),w]).sort((a,b)=>a[0]-b[0])[0]
  return best&&best[0]<=2?` Did you mean "${best[1]}"?`:''
}

// raw: inside a blend, where a mask without from and to is its plain value.
function mask(m,where,raw=false){
  if(m==null)return null
  if(typeof m==='number'){if(!(m>=0&&m<=1))throw RangeError(`${where}: a mask is 0 to 1`);return {kind:'value',value:m}}
  if(typeof m==='string')return {kind:'paint',channel:'rgba'.indexOf(m)<0||m.length!==1?fail(`${where}: "${m}" is no painted colour, use r, g, b or a`):'rgba'.indexOf(m)}
  if(Array.isArray(m)&&!(raw&&typeof m[0]==='number'))return mask({all:m},where)
  const list=Object.entries(m)
  if(list.length>1)return {kind:'all',of:list.map(([k,v])=>mask({[k]:v},where))}
  if(!list.length)return null
  const [[kind,v]]=list
  if(!MASKS[kind])fail(`${where}: unknown mask "${kind}".${closest(kind,Object.keys(MASKS))} Known: ${names(MASKS)}`)
  if(kind==='all'||kind==='any')return {kind,of:[v].flat().map(x=>mask(x,where)).filter(Boolean)}
  if(kind==='not')return {kind,of:[mask(v,where)]}
  if(kind==='paint')return mask(String(v),where)
  if(kind==='blend'){
    const {of,from,to}=v
    if(!Array.isArray(of)||!of.length||!of.every(t=>Array.isArray(t)&&t.length===2&&Number.isFinite(t[0])))fail(`${where}: "blend" takes ${MASKS.blend}`)
    if(!raw&&(!Number.isFinite(from)||!Number.isFinite(to)||from===to))fail(`${where}: a blend goes from one value to another`)
    return {kind,of:of.map(([,x])=>mask(x,where,true)),weights:of.map(([w])=>w),...(raw?{}:{from,to})}
  }
  if(kind==='noise'||kind==='flakes'||kind==='cracks'){
    const n=typeof v==='object'&&!Array.isArray(v)?{...v}:{size:v},{size=1,seed=0,rough=.35}=n
    if(![size].flat().every(x=>x>0))fail(`${where}: ${kind} needs a size in metres`)
    // A crack goes by how many metres the side of a piece is away.
    const {width=[size].flat()[0]*.03}=n,[a,b]=kind==='cracks'?[width*.6,width*.4]:raw?[null,null]:[.45,.55],{from=a,to=b}=n
    if(kind==='cracks'&&!(width>0))fail(`${where}: cracks are so many metres wide`)
    if(from===to&&from!=null)fail(`${where}: ${kind} goes from one value to another`)
    return {kind,size:[size].flat().length===3?size:[0,1,2].map(()=>[size].flat()[0]),seed,rough,...(from==null?{}:{from,to})}
  }
  if(kind==='spots'){
    const n=typeof v==='object'?v:{size:v},{size=.05,radius=size*.3,share=.5,soft=radius*.2,seed=0,rough=.35}=n
    if(!(size>0&&radius>0&&share>=0&&soft>=0))fail(`${where}: spots need a size and a radius in metres`)
    return {kind,size:[size,size,size],radius,share,seed,rough,reach:0,...(raw?{}:{from:-Math.max(soft,1e-5)/2,to:Math.max(soft,1e-5)/2})}
  }
  if(kind==='rim'||kind==='below'){
    const of=mask(v?.of,where)
    if(!of)fail(`${where}: "${kind}" takes ${MASKS[kind]}`)
    if(kind==='below'){const {reach=.3,width=.01,seed=0}=v;if(!(reach>0&&width>0))fail(`${where}: "below" goes down so many metres, in streaks so many metres wide`);return {kind,of:[of],reach,width,seed}}
    if(!raw&&(!Number.isFinite(v.from)||!Number.isFinite(v.to)||v.from===v.to))fail(`${where}: "rim" takes ${MASKS.rim}`)
    return {kind,of:[of],...(raw?{}:{from:v.from,to:v.to})}
  }
  if(kind==='map'){
    const {file,channel='r',size=1,turn=0,project='ground',from,to}=typeof v==='string'?{file:v}:v,[w,h=w]=[size].flat(),{at=[w/2,h/2]}=v
    if(!file)fail(`${where}: a map mask needs a file`)
    if(!(project in VIEWS))fail(`${where}: a map mask lies ${names(VIEWS)}.${closest(String(project),Object.keys(VIEWS))}`)
    if(!(w>0&&h>0))fail(`${where}: the size of a map mask is metres`)
    if('rgba'.indexOf(channel)<0)fail(`${where}: the channel of a map mask is r, g, b or a`)
    if((from==null)!==(to==null)||from!=null&&from===to)fail(`${where}: a map mask goes from one value to another`)
    return {kind,file,channel:'rgba'.indexOf(channel),size:[w,h],at:[...at],turn,project,...(from==null?{}:{from,to})}
  }
  if(kind==='facing'){
    const {way,from,to}=v??{},far=Array.isArray(way)&&way.length===3?Math.hypot(...way):0
    if(!(far>0)||!raw&&(!Number.isFinite(from)||!Number.isFinite(to)||from===to))fail(`${where}: "facing" takes ${MASKS.facing}`)
    return {kind,way:way.map(c=>c/far),...(raw?{}:{from,to})}
  }
  if(raw&&!Array.isArray(v))return {kind}
  const [from,to]=Array.isArray(v)?v:[NaN]
  if(!Number.isFinite(from)||!Number.isFinite(to)||from===to)fail(`${where}: "${kind}" takes ${MASKS[kind]}`)
  return {kind,from,to}
}
const fail=message=>{throw Error(message)}

// How far outside of spots somebody asks for them, as for a dent about a hole:
// so far they go on beyond the sides of their pieces. Whoever means the same spots
// has to see them alike, or the hole would not lie in the middle of its dent.
function reachOf(masks){
  const all=[],far=new Map()
  // low, high: the metres from the edge that are asked for. What is added up in a
  // blend does not say how far, and gets as much again as the spot is large.
  const go=(m,low=0,high=0)=>{
    if(!m)return
    if(m.kind==='spots'){
      const {reach,from,to,...what}=m,key=JSON.stringify(what);all.push([m,key]);far.set(key,Math.max(far.get(key)??0,low===-Infinity?m.radius:Math.min(-low,m.radius*4)))
    }else if(m.kind==='rim'){const {from=-Infinity,to=Infinity}=m;go(m.of[0],low+Math.min(from,to),high+Math.max(from,to))}
    else m.of?.forEach(x=>m.kind==='not'?go(x,-high,-low):go(x,low,high))
  }
  masks.forEach(m=>go(m));for(const [m,key] of all)m.reach=far.get(key)
}

// Check a description and fill in what was left out. Nothing given is
// changed. Returns {layers:[..],reach} with every value in its place.
export function stackOf(given,surfaces=null){
  const list=Array.isArray(given)?given:given?.layers
  if(!Array.isArray(list)||!list.length)fail('A layered material needs layers: {layers:[{surface:\'stone\'}]}')
  const used=new Set()
  const layers=list.filter(l=>l.on!==false).map((l,i)=>{
    const rule=l.rule??(i?'replace':'base'),called=l.name??l.surface??rule,where=`Layer ${i+1} (${called})`
    if(!RULES.includes(rule))fail(`${where}: unknown rule "${rule}".${closest(rule,RULES)} Known: ${RULES.join(', ')}`)
    if((rule==='base')!==(i===0))fail(`${where}: the first layer is the base, and only that one`)
    const known={...COMMON,...OF[rule]}
    for(const key of Object.keys(l))if(!(key in known))fail(`${where}: "${key}" means nothing to a ${rule} layer.${closest(key,Object.keys(known))} Known: ${names(known)}`)
    const out={...known,...l,rule}
    if(!BARE.includes(rule)){
      if(!l.surface)fail(`${where}: needs a surface`)
      if(surfaces&&!surfaces[l.surface])fail(`${where}: no surface "${l.surface}".${closest(l.surface,Object.keys(surfaces))} Known: ${names(surfaces)}`)
    }
    if(!PROJECTIONS.includes(out.project))fail(`${where}: project is one of ${PROJECTIONS.join(', ')}`)
    if(!['plain','hide'].includes(out.repeat))fail(`${where}: repeat is plain or hide`)
    if(out.only!=null&&!used.has(out.only))fail(`${where}: only: there is no layer "${out.only}" below it.${closest(String(out.only),[...used])} Known: ${[...used].join(', ')}`)
    out.name=called
    for(let n=2;used.has(out.name);n++)out.name=called+n
    used.add(out.name)
    // Rain runs off wherever it can.
    if(rule==='pool'&&out.weather){
      if(out.cover!=null||out.level!=null)fail(`${where}: how high it stands is for the weather to say, so give no cover or level`)
      out.level=-1;out.where??={up:[.975,.996]}
    }
    out.where=mask(out.where,where)
    if(out.size==='uv'){if(out.project!=='uv')fail(`${where}: size 'uv', one picture for each step of the mesh's own texture places, goes with project 'uv'`)}
    else out.size=out.size==null?null:[out.size].flat()
    if(rule==='fill'||rule==='pool'){
      if(out.cover!=null&&out.level!=null)fail(`${where}: give cover (how much of the ground, 0 to 1) or level (metres), not both`)
      if(out.cover==null&&out.level==null)out.cover=.5
      if(out.cover!=null&&!(out.cover>=0&&out.cover<=1))fail(`${where}: cover is 0 to 1`)
    }
    if(rule==='bank'){
      out.tall??=out.reach*.35
      if(!(out.over>=0&&out.over<=1))fail(`${where}: over is 0 to 1, how far it takes on the shape of what it runs out onto`)
    }
    for(const key of ['fillet','grain','thickness','border','reach','tall','clear','soften','damp','solid'])if(out[key]!=null&&!(out[key]>=0))fail(`${where}: ${key} is metres, 0 or more`)
    if(rule==='press'){
      if(!(Number.isFinite(out.by)&&out.flat>=0&&out.flat<=1))fail(`${where}: by is metres, flat is 0 to 1`)
      const far=out.way&&Math.hypot(...out.way)
      if(out.way&&!(out.way.length===3&&far>0))fail(`${where}: way is [x,y,z], which way the thing is pushed`)
      out.way&&=out.way.map(c=>c/far)
    }
    if(out.flow!=null){
      const f=typeof out.flow==='number'?{speed:out.flow}:out.flow,{speed=.05,way=null,far=null}=f
      for(const key of Object.keys(f))if(!['speed','way','far'].includes(key))fail(`${where}: "${key}" means nothing to a flow.${closest(key,['speed','way','far'])} Known: speed, way, far`)
      if(!(speed>=0)||far!=null&&!(far>0))fail(`${where}: a flow has a speed in metres a second, and goes so many metres far`)
      if(way!=null&&way!=='down'&&!(Array.isArray(way)&&way.length===2&&way.every(Number.isFinite)))fail(`${where}: a flow goes 'down' or [right,down] along its picture`)
      if(BARE.includes(rule)||surfaces?.[l.surface]?.index<0)fail(`${where}: it has no picture that could flow`)
      out.flow={speed,way:way??(surfaces?.[l.surface]?.has?.flow==='map'?'map':'down'),far}
    }
    if(out.up){const [a,b]=out.up;if(!(a<b))fail(`${where}: up is [bare below this, covered above that]`)}
    if(out.curl){
      if(!([2,3].includes(out.curl.length)&&out.curl[0]>=0&&out.curl[1]>0))fail(`${where}: curl is [how many metres its edges have come up, from how far in, how much of them]`)
      out.curl=[...out.curl.slice(0,2),out.curl[2]??.6]
    }
    if(out.vary)out.vary={size:3,colour:.12,rough:.06,tint:null,...out.vary}
    if(out.glint)out.glint={amount:1,size:.0008,...typeof out.glint==='number'?{amount:out.glint}:out.glint}
    // Only what is thick evens out the thing it lies on, and not further than
    // that what stands out of the evened shape is still covered.
    if(rule==='coat')out.drape??=out.thickness>=.01?out.thickness*1.5:0
    if(rule==='bank')out.drape??=out.reach>=.02?out.reach*.5:0
    // Snow and dust are grains, paint is a skin.
    if(rule==='coat')out.scatter??=out.thickness>=.003?1:0
    if(out.detail?.length===0)out.detail=null
    if(out.detail)out.detail=[out.detail].flat().map(given=>{
      const d=typeof given==='string'?{surface:given}:given
      if(!d.surface===!d.grain)fail(`${where}: detail is a surface, {surface,size,strength,colour}, or grains, {grain,relief,colour}`)
      if(surfaces?.[d.surface]?.index<0)fail(`${where}: "${d.surface}" has no picture to take its detail from`)
      if(d.surface&&surfaces&&!surfaces[d.surface])fail(`${where}: no surface "${d.surface}" for its detail.${closest(d.surface,Object.keys(surfaces))} Known: ${names(surfaces)}`)
      if(d.grain&&!(d.grain>0))fail(`${where}: grain is metres, how large its grains are`)
      if(d.kind&&!KINDS.includes(d.kind))fail(`${where}: the kind of a detail is one of ${KINDS.join(', ')}.${closest(d.kind,KINDS)}`)
      const {colour=.1}=d,place=mask(d.where,where+' (detail)')
      return d.grain?{relief:d.grain*.2,colour,kind:'soft',dark:[1-colour,1-colour,1-colour],light:[1+colour,1+colour,1+colour],...d,where:place}:{size:.25,strength:.6,colour:1,...d,where:place}
    })
    return out
  })
  reachOf(layers.flatMap(l=>[l.where,...(l.detail??[]).map(d=>d.where)]))
  return {layers}
}
export {recognise}

// ---- three sums the rules are made of, in plain code (ask.js)

const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t
export const ease=(a,b,v)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t)}

// Two heights as one without a corner between them. Returns the height and
// how much of the slope is b's. k: over how many metres they grow together.
export function join(a,b,k){
  if(!(k>0))return b>a?{h:b,t:1}:{h:a,t:0}
  const t=clamp(.5+.5*(b-a)/k)
  return {h:mix(a,b,t)+k*t*(1-t),t}
}
// How far a surface goes down below its middle at most, for each step of relief.
export const dipOf=surface=>Math.max(0,-(surface?.range?.[0]??0)/(surface?.relief||1))
// The height below which `share` of a surface lies (maps.js, quantiles).
// margin: how far beyond both ends, so that 0 is none of it and 1 all.
export function levelFor(below,share,margin=.008){
  const n=below.length-1,s=clamp(share)*(n+2)-1
  if(s<=0)return mix(below[0]-margin,below[0],s+1)
  if(s>=n)return mix(below[n],below[n]+margin,s-n)
  const i=Math.floor(s)
  return mix(below[i],below[i+1],s-i)
}
