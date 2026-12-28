import {COVER_FLOATS} from './cover-wgsl.js'

// A compact list is valid for one exact pair of observer poses,
// terrain contents, exclusion mask and ordered selection of cells.
// The wind pass can handle any change to the wind, words 8 to 14 now
// and 24 to 30 in the previous pose. A paused view can skip both
// passes, including the upload of the cell records.
const blows=i=>i<32&&(i&15)>7&&(i&15)<15
// The strongest gust. A retained selection (flag 1024) encloses the
// gusts of the wind it was grown in. Only a stronger one regrows it.
const gale=frame=>frame[15]&1024?frame[10]*(1+frame[11]):0

export function coverReuse(out,counts){
  const source=out.map(a=>new Uint32Array(a.buffer,a.byteOffset,a.length))
  const active=source.map(()=>new Uint32Array(0))
  const lengths=new Uint32Array(source.length)
  const last=new Uint32Array(48)
  let ready=false,terrain,mask,most=0
  function matches(input){
    for(let i=0;i<last.length;i++){
      if(!blows(i)&&last[i]!==input[i])return false
    }
    for(let i=0;i<source.length;i++){
      if(lengths[i]!==counts[i])return false
      const a=source[i],b=active[i]
      for(let j=0,n=counts[i]*COVER_FLOATS;j<n;j++)if(a[j]!==b[j])return false
    }
    return true
  }
  function update(frame,revision,stamp){
    // Raw byte uploads to an atlas need an explicit revision. A
    // texture version alone does not cover writes to existing slots.
    if(revision==null){ready=false;return 'grow'}
    const input=new Uint32Array(frame.buffer,frame.byteOffset,frame.length)
    // Do not copy the cells while moving. On the first still draw
    // after a move either shape can still need the older silhouette.
    for(let i=0;i<8;i++)if(input[i]!==input[16+i]){ready=false;return 'grow'}
    if(ready&&terrain===revision&&mask===stamp&&gale(frame)<=most&&matches(input)){
      if(last.every((word,i)=>word===input[i]))return 'hold'
      last.set(input)
      return 'wind'
    }
    for(let i=0;i<source.length;i++){
      const n=counts[i]*COVER_FLOATS
      if(active[i].length<n){
        const room=Math.ceil(counts[i]/64)*64*COVER_FLOATS
        active[i]=new Uint32Array(Math.min(room,source[i].length))
      }
      if(n)active[i].set(source[i].subarray(0,n))
    }
    lengths.set(counts)
    last.set(input)
    most=gale(frame)
    terrain=revision
    mask=stamp
    ready=true
    return 'grow'
  }
  return {update,reset(){ready=false}}
}

