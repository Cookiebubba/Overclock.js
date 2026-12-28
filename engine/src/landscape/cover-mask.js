import {DataTexture,RedFormat,RGFormat,RGBAFormat,LinearFilter,RepeatWrapping,Vector4} from "../../node_modules/three/build/three.webgpu.js"

// A map is drawn and sent in 16 by 16 blocks.
const SIDE=16

// Join adjacent blocks into a few rectangles. If they are scattered or
// cover most of the map, use the normal texture upload.
function rectangles(rows,span){
  const parts=[]
  let blocks=0
  for(let y=0;y<SIDE;y++)for(let x=0;x<SIDE;x++){
    if(!(rows[y]&(1<<x)))continue
    let w=1,h=1
    while(x+w<SIDE&&(rows[y]&(1<<(x+w))))w++
    const bits=((1<<w)-1)<<x
    while(y+h<SIDE&&(rows[y+h]&bits)===bits){
      rows[y+h]&=~bits
      h++
    }
    blocks+=w*h
    if(blocks>128||parts.length===12)return null
    parts.push({x:x*span,y:y*span,width:w*span,height:h*span})
    x+=w-1
  }
  return parts
}

// The window of one grid. The grid is fixed to the world, and so is the
// place of each of its blocks in the map: block (u, v) lies at u and v modulo
// 16. The window moves by whole blocks. What stays in it stays where it is,
// and what comes in takes the place of what leaves.
function grid(pixels,scale,alpha=false){
  const span=pixels/SIDE,area=new Vector4(0,0,0,0)
  const blocks=Array.from({length:SIDE*SIDE},(_,k)=>({u:NaN,v:NaN,left:k%SIDE*span,top:Math.floor(k/SIDE)*span,stale:false,chosen:false}))
  const at=(u,v)=>blocks[(u&(SIDE-1))+(v&(SIDE-1))*SIDE]
  // Reaches and boxes are [left, top, right, bottom] in texels of the world's
  // grid, the last ones included. The window, and what is to be drawn now:
  const window=new Float64Array(4),now=new Float64Array(4)
  const self={
    area,scale,span,alpha,blocks,at,window,now,redrawn:0,waiting:0,
    move(x,z){
      area.set(x,z,scale,pixels/scale*.4)
      window.set([x,z,x+pixels-1,z+pixels-1])
      for(let v=z/span,j=0;j<SIDE;j++,v++)for(let u=x/span,i=0;i<SIDE;i++,u++){
        const b=at(u,v)
        if(b.u!==u||b.v!==v){b.u=u;b.v=v;b.stale=true}
      }
    },
    spoil(reach){
      if(!meet(reach,window))return
      const u1=Math.floor(Math.min(reach[2],window[2])/span),v1=Math.floor(Math.min(reach[3],window[3])/span)
      for(let v=Math.floor(Math.max(reach[1],window[1])/span);v<=v1;v++)
        for(let u=Math.floor(Math.max(reach[0],window[0])/span);u<=u1;u++)at(u,v).stale=true
    },
    // Takes the stale blocks within `radius` metres of the eye, and of the
    // others at most `share`.
    choose(eye,radius,share){
      const ex=eye.x*scale,ez=eye.z*scale,near=(radius*scale)**2
      self.redrawn=self.waiting=0
      now[0]=now[1]=Infinity;now[2]=now[3]=-Infinity
      for(const b of blocks){
        b.chosen=false
        if(!b.stale)continue
        const x=b.u*span,z=b.v*span,dx=Math.max(x-ex,ex-x-span,0),dz=Math.max(z-ez,ez-z-span,0)
        if(dx*dx+dz*dz>near&&share--<1){self.waiting++;continue}
        b.chosen=true
        b.stale=false
        self.redrawn++
        now[0]=Math.min(now[0],x);now[1]=Math.min(now[1],z)
        now[2]=Math.max(now[2],x+span-1);now[3]=Math.max(now[3],z+span-1)
      }
      return self.redrawn
    }
  }
  return self
}
const meet=(a,b)=>a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3]

// How far a stroke reaches in a grid.
const extent=new Float64Array(4)
function measured({scale},x,z,u,v,base,tip,edge){
  const reach=(base>tip?base:tip)*scale+edge*scale
  const a=x*scale-.5,b=z*scale-.5,c=a+(u-x)*scale,d=b+(v-z)*scale
  extent[0]=Math.ceil((a<c?a:c)-reach);extent[2]=Math.floor((a<c?c:a)+reach)
  extent[1]=Math.ceil((b<d?b:d)-reach);extent[3]=Math.floor((b<d?d:b)+reach)
  return extent
}

// A local map of ground already occupied by larger things. Texel (x, z) of
// the world's grid lies at x and z modulo the width. Growth falls back to its
// usual rule before the closest edge.
//
// What is painted comes in pages that never change (`stroke.page(key, emit)`)
// and in single strokes. The map only remembers which pages there are and how
// far each of them reaches. A block is drawn when it comes into the window,
// or when something that touches it came or went, and only then the pages
// that touch it are asked for their strokes. The largest stroke counts, so
// their order does not matter.
//
// Nobody reads the map farther from the eye than area.w, nor its fine grid
// farther than a quarter of that. Blocks beyond may wait: each call draws at
// most `share` of them. A block is drawn before the eye can come near it, a
// metre ahead of what a filter reaches.
export function coverMask({pixels=1024,metres=96,litter=false,canopy=false,detail=false,share=4}={}){
  if(!Number.isInteger(pixels)||pixels<16||pixels%16||pixels>4096||
    !Number.isFinite(metres)||metres<1||metres>2048)throw RangeError('Invalid cover mask dimensions')
  if(typeof canopy!=='boolean'||typeof detail!=='boolean')throw RangeError('Invalid cover mask canopy or detail')
  if(!(share>=1))throw RangeError('Invalid share of cover mask blocks')
  const channels=canopy||detail?4:litter?2:1
  const data=new Uint8Array(channels*pixels*pixels)
  const map=new DataTexture(data,pixels,pixels,channels===4?RGBAFormat:litter?RGFormat:RedFormat)
  if(litter)map.minFilter=map.magFilter=LinearFilter
  map.wrapS=map.wrapT=RepeatWrapping
  map.name='Occupied ground'
  map.needsUpdate=true
  const scale=pixels/metres,span=pixels/SIDE
  // The alpha channel holds the inner third on a grid of its own. A window
  // moves by a sixteenth of the full width, so the eye always has at least
  // 13/96 of the width to spare on every side of the fine map.
  const main=grid(pixels,scale),near=detail?grid(pixels,scale*3,true):null
  const grids=near?[main,near]:[main],{area}=main

  // What becomes of a stroke: it is noted, measured, drawn or counted.
  let use=null
  const brush=g=>{
    // R reserves ground, G marks fallen leaves. Optionally keep crown
    // shade in B so one species can tolerate more of it than another.
    const stroke=(x,z,u,v,base,tip=base,edge=0,weight=1,leaves=0,crown=false,field=null)=>use(g,x,z,u,v,base,tip,edge,weight,leaves,crown,field)
    // An immutable signed distance in world metres, negative inside. It is
    // only evaluated within the given bounding square plus the soft edge.
    stroke.field=(x,z,radius,edge,distance)=>stroke(x,z,x,z,radius,radius,edge,1,0,false,distance)
    stroke.page=(key,emit)=>page(stroke,key,emit)
    return stroke
  }
  const stroke=brush(main)
  if(near)stroke.detail=brush(near)

  // Pages and single strokes of the last painting.
  // `inside` are the pages that reach into a window.
  let pages=[],strokes=[],inside=null,turn=0,paints=0,kept=0
  const known=new WeakMap()
  const nowhere=()=>[Infinity,Infinity,-Infinity,-Infinity]
  const note=(...s)=>{strokes.push(s)}
  function page(stroke,key,emit){
    if(use!==note)return emit(key,stroke)
    let p=known.get(key)
    while(p&&(p.stroke!==stroke||p.emit!==emit))p=p.next
    if(!p){
      p={key,stroke,emit,turn:-1,reach:grids.map(nowhere),next:known.get(key)}
      known.set(key,p)
      use=(g,x,z,u,v,base,tip,edge)=>{
        const e=measured(g,x,z,u,v,base,tip,edge),r=p.reach[g===main?0:1]
        r[0]=Math.min(r[0],e[0]);r[1]=Math.min(r[1],e[1]);r[2]=Math.max(r[2],e[2]);r[3]=Math.max(r[3],e[3])
      }
      try{emit(key,stroke)}finally{use=note}
    }
    if(p.turn===turn)return
    // It was there last time, or else it is new.
    if(p.turn===turn-1)kept++;else grids.forEach((g,i)=>g.spoil(p.reach[i]))
    p.turn=turn
    pages.push(p)
  }
  const same=(a,b)=>a.every((v,i)=>v===b[i])
  function collect(paint){
    const before=pages,single=strokes
    turn++
    kept=0
    pages=[];strokes=[]
    use=note
    try{paint(stroke)}catch(error){
      pages=before;strokes=single
      throw error
    }
    inside=null
    for(const p of before)if(p.turn!==turn)grids.forEach((g,i)=>g.spoil(p.reach[i]))
    // Of the single strokes everything between the first and the last change
    // counts as new.
    let a=0,b=single.length,c=strokes.length
    while(a<b&&a<c&&same(single[a],strokes[a]))a++
    while(b>a&&c>a&&same(single[b-1],strokes[c-1])){b--;c--}
    for(const s of single.slice(a,b).concat(strokes.slice(a,c)))s[0].spoil(measured(...s))
    paints++
  }

  function clear({span,alpha},{left,top}){
    for(let j=top;j<top+span;j++){
      const k=(j*pixels+left)*channels
      if(alpha){
        for(let p=k+3;p<k+span*4;p+=4)data[p]=0
      }else if(near){
        for(let p=k;p<k+span*4;p+=4)data[p]=data[p+1]=data[p+2]=0
      }else data.fill(0,k,k+span*channels)
    }
  }
  function draw(g,x,z,u,v,base,tip,edge,weight,leaves,crown,field){
    const {scale,span,alpha,now}=g
    if(!meet(measured(g,x,z,u,v,base,tip,edge),now))return
    const channel=alpha?3:canopy&&crown?2:0
    const dx=(u-x)*scale,dz=(v-z)*scale,length=dx*dx+dz*dz,inv=length?1/length:0
    const radius=base*scale,slope=(tip-base)*scale,width=edge*scale
    const [x0,z0,x1,z1]=[extent[0],extent[1],extent[2],extent[3]]
    const u0=Math.floor(Math.max(x0,now[0])/span),u1=Math.floor(Math.min(x1,now[2])/span)
    const v0=Math.floor(Math.max(z0,now[1])/span),v1=Math.floor(Math.min(z1,now[3])/span)
    for(let q=v0;q<=v1;q++)for(let p=u0;p<=u1;p++){
      const block=g.at(p,q)
      if(!block.chosen)continue
      // Texel (i, j) of the map is texel (i + ox, j + oz) of the world's grid here.
      const ox=p*span-block.left,oz=q*span-block.top,a=x*scale-ox-.5,b=z*scale-oz-.5
      const left=Math.max(block.left,x0-ox),right=Math.min(block.left+span-1,x1-ox)
      const top=Math.max(block.top,z0-oz),bottom=Math.min(block.top+span-1,z1-oz)
      if(field?.values){
        if(field.scale!==scale)throw Error('Footprint grid does not match cover mask')
        const origin=field.start+ox-field.left+(oz-field.top)*field.width
        for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
          const k=(i+j*pixels)*channels+channel
          data[k]=Math.max(data[k],field.values[origin+j*field.width+i])
        }
        continue
      }
      for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
        const t=length?Math.max(0,Math.min(1,((i-a)*dx+(j-b)*dz)*inv)):0
        const d=field?field((ox+i+.5)/scale,(oz+j+.5)/scale)*scale:
          Math.sqrt((i-a-t*dx)**2+(j-b-t*dz)**2)-radius-slope*t
        if(d>width)continue
        const q=d<=0?1:1-d/width,k=(i+j*pixels)*channels
        const value=255*q*q*(3-2*q)
        data[k+channel]=Math.max(data[k+channel],Math.round(value*weight))
        if(litter&&leaves&&!alpha)data[k+1]=Math.max(data[k+1],Math.round(value*leaves))
      }
    }
  }
  // The map's version in which each block of it was drawn last.
  const drawn=new Uint32Array(SIDE*SIDE)
  let edits=0,uploads=0
  function refresh(eye){
    main.choose(eye,area.w+1,share)
    near?.choose(eye,area.w/4+1,share)
    if(!grids.some(g=>g.redrawn))return
    map.needsUpdate=true
    edits++
    uploads++
    for(const g of grids)g.blocks.forEach((b,k)=>{
      if(!b.chosen)return
      clear(g,b)
      drawn[k]=map.version
    })
    use=draw
    inside??=pages.filter(p=>grids.some((g,i)=>meet(p.reach[i],g.window)))
    for(const p of inside)if(meet(p.reach[0],main.now)||near&&meet(p.reach[1],near.now))p.emit(p.key,p.stroke)
    for(const s of strokes)draw(...s)
  }

  const rows=new Uint16Array(SIDE),uploaded=new WeakMap()
  let partial=0,bytes=0
  // Sends the blocks that changed since this renderer was here last. The
  // whole map goes if it has another texture or somebody else changed it.
  function upload(renderer){
    const {backend}=renderer,prior=uploaded.get(renderer)
    const texture=backend.get(map).texture,own=prior&&texture&&texture===prior.texture
    if(own&&map.version===prior.version)return
    let parts=null
    if(own&&map.version-prior.version===edits-prior.edits&&!map.onUpdate&&map.source.dataReady){
      rows.fill(0)
      for(let k=0;k<drawn.length;k++)if(drawn[k]>prior.version)rows[Math.floor(k/SIDE)]|=1<<k%SIDE
      parts=rectangles(rows,span)
    }
    if(parts){
      map.source.dataReady=false
      try{renderer.initTexture(map)}finally{map.source.dataReady=true}
      const bytesPerRow=pixels*channels
      for(const {x,y,width,height} of parts){
        const offset=(x+y*pixels)*channels
        backend.device.queue.writeTexture({texture,origin:[x,y,0]},data,
          {offset,bytesPerRow},[width,height,1])
        bytes+=width*height*channels
      }
      partial++
    }else{
      renderer.initTexture(map)
      bytes+=data.byteLength
    }
    uploaded.set(renderer,{texture:backend.get(map).texture,version:map.version,edits})
  }

  // Returns whether anything moved, was painted or was drawn.
  let last
  function update(eye,revision,paint){
    const corner=c=>Math.round(c*scale/span)*span-pixels/2
    const x=corner(eye.x),z=corner(eye.z)
    const moved=!area.w||x!==area.x||z!==area.y,painted=!paints||last!==revision
    if(moved){
      inside=null
      main.move(x,z)
      near?.move(3*x+pixels,3*z+pixels)
    }
    if(painted){
      collect(paint)
      last=revision
    }
    if(!moved&&!painted&&!grids.some(g=>g.waiting))return false
    refresh(eye)
    return true
  }
  // How many strokes reach into each window.
  function counts(){
    const n=grids.map(()=>0)
    use=(g,...s)=>{if(meet(measured(g,...s),g.window))n[g===main?0:1]++}
    for(const p of pages)if(grids.some((g,i)=>meet(p.reach[i],g.window)))p.emit(p.key,p.stroke)
    for(const s of strokes)use(...s)
    return n
  }
  return {map,area,detail,update,upload,
    stats(){
      const [count,fine]=counts(),of=({redrawn,waiting})=>({redrawn,waiting})
      return {metres,pixels,channels,count,...of(main),pages:pages.length,kept,paints,uploads,partial,bytes,
        ...(near?{detail:{metres:metres/3,count:fine,...of(near)}}:{})}
    },
    dispose:()=>map.dispose()}
}
