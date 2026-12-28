// Sine, cosine and turns that come out the same to the last bit in every
// browser. The browser's own Math.sin does not promise that, so nothing that
// goes into the world may use it: rules of a game that run on several
// machines take these.
const RAD=Math.PI/180

// Of an angle in degrees: [sine, cosine]. Exact at every quarter turn.
export function sinCosDegrees(degrees){
  const d=degrees%360,quarter=Math.round(d/90),r=(d-quarter*90)*RAD,s=r*r
  const sin=r*(1+s*(-1/6+s*(1/120+s*(-1/5040+s*(1/362880+s*(-1/39916800+s/6227020800))))))
  const cos=1+s*(-1/2+s*(1/24+s*(-1/720+s*(1/40320+s*(-1/3628800+s*(1/479001600-s/87178291200))))))
  switch(((quarter%4)+4)%4){
    case 0:return [sin,cos]
    case 1:return [cos,-sin]
    case 2:return [-sin,-cos]
    default:return [-cos,sin]
  }
}
export const sin=radians=>sinCosDegrees(radians/RAD)[0]
export const cos=radians=>sinCosDegrees(radians/RAD)[1]

// The way back: the angle in degrees of the point x, y, seen from 0, 0.
export function degreesOf(y,x){
  const wide=Math.abs(x),high=Math.abs(y),most=Math.max(wide,high)
  if(!(most>0))return 0
  // Good to a tenth of a degree, and twice made better by what it misses.
  const t=Math.min(wide,high)/most
  let a=t*(45+(1-t)*(14.02+3.799*t))
  if(high>wide)a=90-a
  if(x<0)a=180-a
  if(y<0)a=-a
  for(let i=0;i<2;i++){const [s,c]=sinCosDegrees(a),miss=(y*c-x*s)/(x*c+y*s);a+=(miss-miss*miss*miss/3)/RAD}
  return a
}

// A size in steps: what is worked out for one is good for all that are about
// as large.
export function about(size,step){
  const near=(1+step)/2
  let unit=1
  while(unit*near<size)unit*=step
  while(unit>size*near)unit/=step
  return unit
}
export const component=(v,i)=>v[i]??v['xyzw'[i]]

// No number that goes into the world is larger than this. It is kept with 32
// bits there, and its square must still be a number.
export const MOST=1e12

// One number, from `least` to `most`. What is none is told in plain words: in
// the world it would spread from thing to thing.
export function number(v,name,least=-MOST,most=MOST){
  const n=v==null||v===''?NaN:+v
  if(!(n>=least&&n<=most))throw RangeError(`${name} must be a number${least>-MOST?most<MOST?` from ${least} to ${most}`:` from ${least} up`:''}${n>MOST||n<-MOST?` and no larger than ${MOST}`:''}, not ${show(v)}`)
  return n
}
export function whole(v,name,least=0,most=0xffffffff){
  if(!(Number.isInteger(v)&&v>=least&&v<=most))throw RangeError(`${name} must be a whole number from ${least} to ${most}, not ${show(v)}`)
  return v
}

// No thing is larger than this, m: neither its shape nor how far its pieces
// lie from its middle.
export const LARGEST=1e6

// Three numbers from an array or anything with x, y and z.
export function vector(v,name='vector',most=MOST){
  const x=+component(v,0),y=+component(v,1),z=+component(v,2)
  if(!(Math.abs(x)<=most&&Math.abs(y)<=most&&Math.abs(z)<=most))throw RangeError(`${name} must be three numbers${[x,y,z].some(n=>Math.abs(n)>most)?` no larger than ${most}`:''}, not ${show(v)}`)
  return [x,y,z]
}

// A place in the world, to a millionth of a metre. Places are kept with all
// the digits there are, and what a game works out with Math.sin and the like
// differs in the last of them from browser to browser. Rounded it is the same
// everywhere. (All else is kept with half as many digits, which does it.)
export const spot=(v,name)=>vector(v,name).map(c=>Math.round(c*1e6)/1e6)

// A turn as x, y, z, w. Given as that, or as degrees around x, y and z in the
// order three.js turns them, or as nothing.
export function turned(v,name='turn'){
  if(v==null)return [0,0,0,1]
  if(component(v,3)===undefined){
    // three's Euler counts in radians and says so by its order.
    const k=v.isEuler?1/RAD:1,[x,y,z]=vector(v,name)
    const [s1,c1]=sinCosDegrees(x*k/2),[s2,c2]=sinCosDegrees(y*k/2),[s3,c3]=sinCosDegrees(z*k/2)
    return [s1*c2*c3+c1*s2*s3,c1*s2*c3-s1*c2*s3,c1*c2*s3+s1*s2*c3,c1*c2*c3-s1*s2*s3]
  }
  const q=[+component(v,0),+component(v,1),+component(v,2),+component(v,3)],l=Math.sqrt(q[0]*q[0]+q[1]*q[1]+q[2]*q[2]+q[3]*q[3])
  if(!(l>1e-6&&l<=MOST))throw RangeError(`${name} must be a turn: x, y, z, w or degrees around x, y, z, not ${show(v)}`)
  return q
}

// The same turn with a length of exactly one.
export function unit([x,y,z,w]){const l=Math.sqrt(x*x+y*y+z*z+w*w);return [x/l,y/l,z/l,w/l]}

// A direction or a place turned by a turn.
export function turnVector(q,v){
  const [x,y,z,w]=q,[a,b,c]=v
  const tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a)
  return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx]
}

// First b, then a.
export function turnTurn(a,b){
  return [a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
    a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]]
}

// Numbers as text can carry them: of those with 32 bits the shortest that give
// the same ones back. Every list is looked through once.
const written=new WeakMap()
export function numbers(list){
  let out=written.get(list)
  if(!out)written.set(list,out=list instanceof Float32Array?Array.from(list,short):Array.from(list))
  return out
}
function short(v){
  for(let digits=4;digits<=9;digits++){const s=+v.toPrecision(digits);if(Math.fround(s)===v)return s}
  return v
}
// The same for all that is in a description, so that JSON has it whole.
export function plain(v){
  if(ArrayBuffer.isView(v))return numbers(v)
  if(Array.isArray(v))return v[0]&&typeof v[0]==='object'?v.map(plain):v
  return v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,plain(x)])):v
}

// (JSON would say null of what is no number.)
const show=v=>{try{return typeof v==='number'?String(v):JSON.stringify(v,(k,n)=>typeof n==='number'&&!Number.isFinite(n)?String(n):n)??String(v)}catch{return String(v)}}
