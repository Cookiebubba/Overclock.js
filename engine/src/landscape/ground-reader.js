import {answersOf} from '../kept-answers.js'

// Whole grids of heights of a generated world, worked out beside the page:
// what the water needs to know of the ground under it (water/ground.js), and
// anything else that asks for a square of heights at a time.
//
//   const reader = groundReader(worldGround(settings, seed))
//   const heights = await reader.read({origin: [x, z], cell, width, height})
//
// The heights are those of ground.heightAt at the middles of the cells.
export function groundReader(ground,{workers=3,spawn=()=>new Worker(new URL('./ground-reader-worker.js',import.meta.url),{type:'module'})}={}){
  const [x0,z0]=ground.manifest.origin,pool=[],free=[],waiting=[],running=new Set(),answers=answersOf(spawn,ground.recipe)
  let failed=null,closed=false,count=0
  function pump(){
    while(waiting.length&&(free.length||pool.length<workers)&&!failed&&!closed){
      let w=free.pop()
      if(!w){w=spawn();pool.push(w);w.postMessage({terrain:ground.recipe})}
      const job=waiting.shift();running.add(job)
      w.onerror=e=>fail(Error('Ground reader failed. '+e.message))
      w.onmessage=({data})=>{
        if(closed||failed)return
        if(data.error){fail(Error(data.error));return}
        if(data.pressed)answers.add(job.area,data.pressed.bytes,data.pressed.ms)
        count++;running.delete(job);free.push(w);job.ok(data.heights);pump()
      }
      // A run before this one may have written it down.
      const kept=answers?.find(job.area)
      if(kept)w.postMessage({kept},[kept.buffer])
      else w.postMessage(answers?.record?{...job.area,keep:true}:job.area)
    }
  }
  function fail(e){
    failed??=e
    for(const j of [...running,...waiting.splice(0)])j.no(failed)
    running.clear()
  }
  return {
    height:(x,z)=>ground.heightAt(Math.min(-x0,Math.max(x0,x)),Math.min(-z0,Math.max(z0,z))),
    read({origin,cell,width,height}){
      if(failed)return Promise.reject(failed)
      return new Promise((ok,no)=>{waiting.push({area:{origin,cell,width,height},ok,no});pump()})
    },
    get reads(){return count},
    dispose(){
      if(closed)return
      closed=true
      fail(Error('Ground reader disposed'))
      for(const w of pool)w.terminate()
      pool.length=free.length=0
    }
  }
}

// The heights of one grid (the worker, and tests). Beyond the edge of the
// world the ground goes on as it is there.
export function readGround(ground,{origin:[x0,z0],cell,width:w,height:h}){
  const out=new Float32Array(w*h),[a,b]=ground.manifest.origin,most=-1e-6
  const clampX=x=>Math.min(-a+most,Math.max(a,x)),clampZ=z=>Math.min(-b+most,Math.max(b,z))
  // Close places share the corners of the ground's own triangles.
  const side=cell<=1?Math.max(1,Math.floor(200/cell)):0
  if(!side){
    for(let j=0,c=0;j<h;j++)for(let i=0;i<w;i++,c++)out[c]=ground.heightAt(clampX(x0+(i+.5)*cell),clampZ(z0+(j+.5)*cell))
    return out
  }
  for(let j0=0;j0<h;j0+=side)for(let i0=0;i0<w;i0+=side){
    const n=Math.min(side,w-i0),m=Math.min(side,h-j0),at=ground.heightWindow(x0+i0*cell,z0+j0*cell,n*cell,m*cell)
    for(let j=j0;j<j0+m;j++)for(let i=i0;i<i0+n;i++)out[j*w+i]=at(clampX(x0+(i+.5)*cell),clampZ(z0+(j+.5)*cell))
  }
  return out
}
