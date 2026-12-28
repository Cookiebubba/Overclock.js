import {block,units,makeBed,workBed,surface,writeCell} from './bed.js'
import {range} from './materials.js'
import {surfaceAt} from '../terrain/collision.js'

export const key=(i,j)=>i+','+j
export const tile=i=>Math.floor(i/block)
const local=i=>i-tile(i)*block
function heights(input,cell,name,min,max){
  const convert=n=>Math.round(range(n,name,min,max)*units)
  if(typeof input==='function')return (i,j)=>convert(input(i*cell,j*cell))
  const fixed=convert(input)
  return ()=>fixed
}

// A persistent page contains ONLY changed samples. Each row is the sample
// number followed by loose-amount deltas and packed quantities for the
// two materials. Records are sorted so height queries need no decoding
// scratch or cache. The store can be backed by the game's save system.
export function findRow(records,k){
  if(!records)return -1
  let lo=0,hi=records.length/5
  while(lo<hi){
    const mid=(lo+hi)>>1,index=records[mid*5]
    if(index===k)return mid*5
    if(index<k)lo=mid+1
    else hi=mid
  }
  return -1
}

export function sparsePages(options,store){
  const {bed=0,depth=.16}=options
  const model=makeBed({...options,cells:[2,2],centre:[0,0],bed:0,depth:0})
  const {cell,seed}=model
  const snowy=model.primary===model.snow
  const baseline=heights(depth,cell,'depth',0,1000)
  const floor=heights(bed,cell,'bed',-1e7,1e7)
  const empty={net:0,fresh:0}
  let climate=empty,count=0
  // Thaw and snow-only wind need not even open a page of dry tracks.
  const snowPages=new Set()
  function indexSnow(id,rows){
    for(let k=0;k<rows.length;k+=5)if(rows[k+3]||rows[k+4]){
      snowPages.add(id)
      return
    }
    snowPages.delete(id)
  }
  for(const [id,rows] of store){count+=rows.length/5;indexSnow(id,rows)}

  function fill(b,k,x,z,records,r,sky){
    const start=baseline(x,z)
    const soil=snowy?0:start
    const snow=Math.max(sky.fresh,(snowy?start:0)+sky.net)
    b.floor[k]=floor(x,z)
    b.base.amount[k]=soil+(r<0?0:records[r+1])
    b.base.packed[k]=r<0?0:records[r+2]
    b.snow.amount[k]=snow+(r<0?0:records[r+3])
    b.snow.packed[k]=r<0?0:records[r+4]
    b.heights[k]=surface(b,k)
    if(b.initial){
      const o=4*k
      b.initial[o]=b.base.amount[k]
      b.initial[o+1]=b.base.packed[k]
      b.initial[o+2]=b.snow.amount[k]
      b.initial[o+3]=b.snow.packed[k]
    }
  }
  // One sample at a time, or fill just a visible window for a renderer.
  // Reading a billion metres away never activates a page.
  function read(i,j,out,at){
    const records=store.get(key(tile(i),tile(j)))
    fill(model,0,i,j,records,findRow(records,local(i)+block*local(j)),climate)
    if(!out)return Math.fround(model.heights[0]/units)
    writeCell(model,0,model.front)
    for(let c=0;c<4;c++)out[at+c]=model.front[c]
  }
  function query(x,z,heightOnly){
    const u=range(x,'x',-1e7,1e7)/cell,v=range(z,'z',-1e7,1e7)/cell
    const i=Math.floor(u),j=Math.floor(v),a=u-i,d=v-j
    // A collision sample on an existing vertex needs only one column.
    // Match the float32 values used by the full surface query.
    if(heightOnly){
      if(!a&&!d)return read(i,j)
      return surfaceAt(read(i,j),read(i+1,j),read(i,j+1),read(i+1,j+1),a,d)
    }
    const data=new Float32Array(16)
    read(i,j,data,0);read(i+1,j,data,4);read(i,j+1,data,8);read(i+1,j+1,data,12)
    const get=k=>surfaceAt(data[k],data[k+4],data[k+8],data[k+12],a,d)
    return {height:get(0),packed:get(1),snow:get(2),depth:get(3)}
  }

  // Transactions last one tick. Only changed pages are copied. All
  // readers still see the old records until the whole tick has finished.
  function transaction(){
    const edits=new Map(),sky={...climate}
    const current=id=>edits.has(id)?edits.get(id):store.get(id)
    let area
    function scratch(nx,nz){
      // Contacts are sequential. load() overwrites every column, the
      // previous-area snapshot and both activity arrays between brushes.
      if(area?.nx!==nx||area.nz!==nz){
        area=workBed(nx,nz,cell,seed,model.primary.m,model.snow.m)
        area.initial=new Float64Array(nx*nz*4)
      }
      return area
    }
    // Rows in each archive page are sorted. A brush visits each page
    // once in row order, so only isolated height queries need a search.
    const columns=[],cursor=[]
    function* load(b,x,z){
      b.x0=x*cell;b.z0=z*cell
      b.ix=x;b.iz=z
      b.awake.fill(0);b.dirty.fill(0)
      const left=tile(x),right=tile(x+b.nx-1)
      for(let j=0;j<b.nz;j++){
        const offset=local(z+j)*block
        if(!j||!offset){
          const row=tile(z+j)
          for(let u=left;u<=right;u++){
            columns[u-left]=current(key(u,row))
            cursor[u-left]=0
          }
        }
        for(let i=0;i<b.nx;i++){
          const u=tile(x+i),c=u-left,records=columns[c],index=x+i-u*block+offset
          let r=-1
          if(records){
            let p=cursor[c]
            while(p<records.length&&records[p]<index)p+=5
            if(records[p]===index){r=p;p+=5}
            cursor[c]=p
          }
          fill(b,i+b.nx*j,x+i,z+j,records,r,sky)
        }
        if((j&7)===7)yield
      }
    }

    // Merge changed columns directly into the saved sorted stream. The
    // same staging buffer serves every page in a tick. A solver update
    // wakes each affected edge owner at most once per page.
    let staged
    function* flush(b,wake,priority=2){
      const {ix,iz,nx,nz,base,snow,initial}=b
      for(let j=tile(iz);j<=tile(iz+nz-1);j++)for(let i=tile(ix);i<=tile(ix+nx-1);i++){
        const id=key(i,j),prior=current(id)
        const x0=i*block-ix,z0=j*block-iz
        let n=0,read=0,dirty=false,left=false,above=false,corner=false
        const end=prior?.length??0
        for(let z=Math.max(z0,0);z<Math.min(nz,z0+block);z++){
          for(let x=Math.max(x0,0);x<Math.min(nx,x0+block);x++){
            const k=x+z*nx,o=4*k
            if(initial[o]===base.amount[k]&&initial[o+1]===base.packed[k]&&
               initial[o+2]===snow.amount[k]&&initial[o+3]===snow.packed[k])continue
            staged??=new Float64Array(block*block*5)
            dirty=true
            const index=x-x0+(z-z0)*block
            while(read<end&&prior[read]<index){
              for(let q=0;q<5;q++)staged[n++]=prior[read++]
            }
            const known=read<end&&prior[read]===index
            const soil=base.amount[k]-initial[o]+(known?prior[read+1]:0)
            const frost=snow.amount[k]-initial[o+2]+(known?prior[read+3]:0)
            if(known)read+=5
            if(soil||frost||base.packed[k]||snow.packed[k]){
              staged[n++]=index;staged[n++]=soil;staged[n++]=base.packed[k]
              staged[n++]=frost;staged[n++]=snow.packed[k]
            }
            left||=x===x0
            above||=z===z0
            corner||=x===x0&&z===z0
          }
        }
        if(dirty){
          while(read<end)staged[n++]=prior[read++]
          edits.set(id,staged.slice(0,n))
          wake(i,j,priority)
          if(left)wake(i-1,j,priority)
          if(above)wake(i,j-1,priority)
          if(corner)wake(i-1,j-1,priority)
        }
        yield
      }
    }
    function publish(){
      climate=sky
      for(const [id,records] of edits){
        count+=(records.length-(store.get(id)?.length??0))/5
        indexSnow(id,records)
        if(records.length)store.set(id,records)
        else store.delete(id)
      }
    }
    return {edits,sky,current,scratch,load,flush,publish}
  }
  function rise(i,j){
    if(!snowy||climate.net===climate.fresh)return climate.fresh/units
    return Math.max(climate.fresh-baseline(i,j),climate.net)/units
  }
  const rest=(i,j)=>(floor(i,j)+baseline(i,j))/units
  function uniformRise(){
    if(!snowy||climate.fresh===climate.net)return climate.fresh/units
    return typeof depth==='function'?null:rise(0,0)
  }
  return {transaction,sample:(x,z)=>query(x,z,false),heightAt:(x,z)=>query(x,z,true),
    model,baseline,snowy,rise,rest,uniformRise,snowPages,
    uniformDepth:typeof depth==='number'?depth:null,get count(){return count}}
}
