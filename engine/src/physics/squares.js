// Ground that a function knows, in squares for sim.pages() and physics.pages()
// (pages.js): a landscape made from a recipe, a map of heights, a game's own
// terrain. Runs anywhere, so a server and every page have the same ground.
//
//   sim.pages(groundSquares({height:(x,z)=>land.height(x,z),matter:'grass'}))
//
//   size    m, how long a square is
//   cell    m between two heights. The two triangles of a cell meet along the
//           line from its low x and high z to its high x and low z
//   height  height(x,z): metres
//   window  in place of that: window(x,z,size) gives such a function for one
//           square, for ground that is asked faster in one go
//   matter  the name of a material, or matter(x,z) that gives one
//   grain   m between two places at which that is asked
//   within  [x,z,x,z]: outside of these two corners there is no ground
//   stands  stands(i,j,low,ready): what else stands in square (i,j), now or as
//           a promise. Things as sim.add takes them, that all stand still, seen
//           from the corner [i*size, low, j*size] of the square. `low` is a
//           whole number of metres just below its lowest ground: that near,
//           numbers of 32 bits are exact to thousandths of a millimetre.
//           ready(shape) does beforehand what takes long (ready.js)
//   over    m, how far these may reach out of their square
//   maker   what makes the forms beforehand, for whoever has one already
//
// What takes long to work out belongs into threads of their own, so that neither
// the picture nor the world waits for it. In the file of such a thread:
//
//   answerSquares(self,recipe=>groundSquares({..}))
//
// and on the page:
//
//   physics.pages(squaresFrom(()=>new Worker(new URL('./my-ground.js',
//     import.meta.url),{type:'module'}),recipe,{size:32,over:2}))
//
// What it makes goes straight to the thread of the world: the page does not see
// it. A shape in the list `of` of many (shapes.js) goes over once, however often
// it comes again, if it is the same object each time.
import {createMaker} from './ready.js'
import {number,vector,whole} from './turns.js'

export const SQUARES={size:32,cell:.5,height:null,window:null,matter:'soil',grain:2,within:null,stands:null,over:0,maker:null}

export function groundSquares(given={}){
  for(const key in given)if(!(key in SQUARES))throw RangeError(`Squares of ground have no setting "${key}". Known: ${Object.keys(SQUARES).join(', ')}`)
  const {size,cell,height,window,matter,grain,within,stands,over,maker}={...SQUARES,...given}
  number(size,'size',1,1e5);number(cell,'cell',.001,size);number(grain,'grain',0,1e5);number(over,'over',0,size)
  if(typeof (window??height)!=='function')throw RangeError('Squares of ground need height(x,z), or window(x,z,size) that gives such a function')
  if(typeof matter!=='string'&&typeof matter!=='function')throw RangeError('matter must be the name of a material, or a function that gives one')
  if(stands!==null&&typeof stands!=='function')throw RangeError('stands must be a function that gives what stands in a square')
  if(within)whole(within.length,'the numbers in within',4,4)
  const n=Math.round(size/cell),each=Math.min(n,Math.max(1,Math.round(grain/cell)))
  if(!(n<=1024)||Math.abs(n*cell-size)>1e-9*size)throw RangeError(`A square of ${size} m cannot be cut into at most 1024 cells of ${cell} m`)
  let making=maker&&Promise.resolve(maker)

  // What the ground is made of, as the name of all of it or cell by cell.
  function made(x0,z0){
    if(typeof matter==='string')return {matter}
    const matters=[],cells=new Uint8Array(n*n)
    for(let b=0;b<n;b+=each)for(let a=0;a<n;a+=each){
      const wide=Math.min(each,n-a),deep=Math.min(each,n-b),name=matter(x0+(a+wide/2)*cell,z0+(b+deep/2)*cell)
      let k=matters.indexOf(name)
      if(k<0)k=matters.push(name)-1
      for(let j=b;k&&j<b+deep;j++)cells.fill(k,j*n+a,j*n+a+wide)
    }
    return matters.length>1?{cells,matters}:{matter:matters[0]}
  }
  async function load(i,j){
    const x0=i*size,z0=j*size
    if(within&&!(x0>=within[0]&&z0>=within[1]&&x0+size<=within[2]&&z0+size<=within[3]))return []
    const {ready,tidy}=await(making??=createMaker().catch(e=>{making=null;throw e}))
    const at=window?window(x0,z0,size):height,row=n+1,all=new Float64Array(row*row)
    let least=Infinity
    for(let b=0,k=0;b<row;b++)for(let a=0;a<row;a++,k++){const y=at(x0+a*cell,z0+b*cell);all[k]=y;if(!(y>=least))least=y}
    if(!Number.isFinite(least))throw RangeError(`The ground of square ${i}, ${j} has a height that is no number`)
    const low=Math.floor(least),{matter:one,cells,matters}=made(x0,z0)
    const ground={at:[0,low,0],shape:ready({type:'heights',heights:Float32Array.from(all,y=>y-low),nx:row,nz:row,cell,...cells&&{matter:cells,matters}}),...one&&{matter:one}}
    // Nothing in the place of one keeps the numbers of those behind it.
    const more=await stands?.(i,j,low,ready)??[]
    await tidy()
    return [ground,...more.map(t=>{if(!t)return null;const [x,y,z]=vector(t.at??[0,0,0],'at');return {...t,at:[x,y+low,z]}})]
  }
  return {size,over,load}
}

// Shapes that a helper has told are kept at both ends of a line, but not more
// than so many bytes: then those that were not used for the longest time go.
const HELD=64*2**20
function bytesOf(shape){
  let n=0
  for(const v of Object.values(shape))if(v&&typeof v==='object')n+=v.byteLength??bytesOf(v)
  return n
}

// In a helper thread: make(recipe) gives {load(i,j)}, now or as a promise.
export function answerSquares(port,make){
  let squares=null
  port.onmessage=({data})=>{
    if('recipe' in data){squares=(async()=>make(data.recipe))();squares.catch(()=>{})}
    // A new line to a world that knows nothing yet.
    if(data.line)serve(data.line)
  }
  function serve(line){
    const known=new Map()
    let next=0,held=0
    line.onmessage=async({data:{ask,i,j}})=>{
      try{
        const things=await(await squares).load(i,j),shapes=[],gone=[],now=new Set()
        const number=shape=>{
          let k=known.get(shape)
          if(k)known.delete(shape)
          else{k={n:next++,bytes:bytesOf(shape)};held+=k.bytes;shapes.push([k.n,shape])}
          known.set(shape,k);now.add(shape)
          return k.n
        }
        const told=things.map(t=>t?.shape?.of?{...t,shape:{...t.shape,of:t.shape.of.map(number)}}:t)
        for(const [shape,{n,bytes}] of known){
          if(held<=HELD||now.has(shape))break
          known.delete(shape);held-=bytes;gone.push(n)
        }
        line.postMessage({ask,things:told,shapes,gone})
      }catch(e){line.postMessage({ask,error:e?.message??String(e)})}
    }
  }
}

// Where the world is: load(i,j) by the lines that lead to such helpers.
export function squaresThrough(ports){
  const lines=ports.map(port=>{
    const shapes=new Map(),asked=new Map()
    port.onmessage=({data:{ask,things,shapes:more=[],gone=[],error}})=>{
      const a=asked.get(ask)
      asked.delete(ask)
      for(const [n,shape] of more)shapes.set(n,shape)
      if(error!==undefined)a?.no(Error(error))
      else a?.yes(things.map(t=>t?.shape?.of?{...t,shape:{...t.shape,of:t.shape.of.map(n=>shapes.get(n))}}:t))
      for(const n of gone)shapes.delete(n)
    }
    return {port,asked}
  })
  let next=1,over=null
  return {
    load(i,j){
      if(over)return Promise.reject(Error(over))
      // Whoever has least to do.
      const {port,asked}=lines.reduce((a,b)=>b.asked.size<a.asked.size?b:a),ask=next++
      return new Promise((yes,no)=>{asked.set(ask,{yes,no});port.postMessage({ask,i,j})})
    },
    end(why='Nobody makes this ground any more'){
      over=why
      for(const {port,asked} of lines){port.close?.();for(const a of asked.values())a.no(Error(why));asked.clear()}
    }
  }
}

// On the page: what physics.pages() takes. start() makes such a thread, and
// as many as `helpers` says are at work. They end with the pages.
export function squaresFrom(start,recipe,{size=SQUARES.size,over=SQUARES.over,helpers=1}={}){
  whole(helpers,'helpers',1,16)
  const hands=Array.from({length:helpers},()=>null)
  let told=()=>{},through=null
  const squares={size,over,
    // New lines to all of them. lost(why): is told when one of them is gone. It
    // is there again with the next lines.
    connect(lost=()=>{}){
      told=lost
      return hands.map((_,k)=>{
        if(!hands[k]){
          const hand=hands[k]=start(),gone=e=>{if(hands[k]!==hand)return;hands[k]=null;hand.terminate?.();told(`The thread that makes the ground is gone: ${e?.message??'nobody says why'}`)}
          hand.onerror=gone;hand.onmessageerror=gone
          hand.postMessage({recipe})
        }
        const {port1,port2}=new MessageChannel()
        hands[k].postMessage({line:port2},[port2])
        return port1
      })
    },
    // For a world in this thread: sim.pages().
    load(i,j){
      through??=squaresThrough(squares.connect(why=>{through?.end(why);through=null}))
      return through.load(i,j)
    },
    end(){through?.end();through=null;hands.forEach((h,k)=>{hands[k]=null;h?.terminate?.()})}
  }
  return squares
}
