import {Vector2,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,float,int,vec2,ivec2,uniform,uniformArray,textureLoad,smoothstep} from "../../node_modules/three/build/three.tsl.js"
import {perRender,perRenderArray} from '../render/per-render.js'

// A small index into the terrain atlas around the viewer. Each cell
// covers one finest tile and can address an ancestor while streaming.
// Only use pages already held by the current selection. A loose slot
// might be evicted between selection and drawing a transparent surface.
export function heightIndex(pyramid,radius){
  const {origin,rootLevel,levels}=pyramid
  const span=pyramid.size(0),half=Math.ceil(radius/span)
  if(!Number.isFinite(radius)||radius<=0||half>8)throw RangeError('Height lookups need a radius of up to eight tiles')
  const side=half*2+1
  const data=Array.from({length:2*side*side},()=>new Vector4(0,0,0,0))
  const start=new Vector2()
  function update(stream,eye){
    const ix=Math.floor((eye[0]-origin[0])/span)-half
    const iz=Math.floor((eye[2]-origin[1])/span)-half
    start.set(origin[0]+ix*span,origin[1]+iz*span)
    let n=0
    for(let z=iz;z<iz+side;z++)for(let x=ix;x<ix+side;x++){
      const page=data[n++],plane=data[n++]
      page.set(0,0,0,0)
      for(let level=0;level<=rootLevel;level++){
        const size=pyramid.size(level)
        const tx=Math.floor(x/2**level),tz=Math.floor(z/2**level)
        const entry=pyramid.entry(level,tx,tz)
        if(!entry)continue
        const slot=stream.frameSlot(level,tx,tz)
        if(slot<0)continue
        const q=levels[level].quantum
        page.set(slot,1/pyramid.step(level),q,entry[2]*q)
        plane.set(origin[0]+tx*size,origin[1]+tz*size,(entry[5]?.[0]??0)*q,(entry[5]?.[1]??0)*q)
        break
      }
    }
  }
  return {tile:pyramid.tile,span,side,start,data,radius,update}
}

// Return (height in metres, coverage). Use the same diagonal as the
// landscape grid. A wet bank is often only a few centimetres high.
export function heightLookup(index,atlas,cols,eye,curve){
  const {tile,start,data,span,side,radius,update}=index
  // Every material reads the same table until the landscape updates.
  // A compute dispatch can precede the first render, so keep ordinary
  // bindings for that case. Leave a caller's own eye node untouched.
  const inputs=(one,many)=>({pages:many(data,'vec4'),corner:one(start),centre:eye.isNode?eye:one(eye)})
  const render=inputs(perRender,perRenderArray),compute=inputs(uniform,uniformArray)
  const sample=Fn(([p],builder)=>{
    const {pages,corner,centre}=builder.shaderStage==='compute'?compute:render
    const cell=p.sub(corner).div(span).floor().clamp(0,side-1)
    const index=int(cell.x.add(cell.y.mul(side)).mul(2))
    const page=pages.element(index).toVar(),plane=pages.element(index.add(1)).toVar()
    const uv=p.sub(plane.xy).mul(page.y).clamp(0,tile)
    const i=uv.floor().min(tile-1),f=uv.sub(i)
    const row=page.x.div(cols).floor()
    const t=ivec2(vec2(page.x.sub(row.mul(cols)),row).mul(tile+1).add(i))
    const read=d=>{
      const s=textureLoad(atlas,t.add(d)).xy.mul(255).round()
      return s.x.add(s.y.mul(256))
    }
    const other=f.x.add(f.y).greaterThan(1)
    const b=read(ivec2(1,0)),c=read(ivec2(0,1)),a=read(other.select(ivec2(1),ivec2(0)))
    const weight=other.select(f.yx.oneMinus(),f)
    const h=a.add(b.sub(a).mul(weight.x)).add(c.sub(a).mul(weight.y))
    const base=plane.zw.dot(uv).add(page.w)
    const delta=p.sub(centre.xz)
    const cover=smoothstep(radius*.75,radius,delta.length()).oneMinus()
    return vec2(h.mul(page.z).add(base).sub(curve.mul(delta.dot(delta))),page.y.greaterThan(0).select(cover,float(0)))
  })
  return {sample,update}
}
