import {finishIndexedSurface} from '../indexed-surface.js'
import {Vector3,Box3,BufferAttribute,BufferGeometry} from "../../node_modules/three/build/three.webgpu.js"

export const v=(x,y,z)=>new Vector3(x,y,z)
export const tau=Math.PI*2
export const mix=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t)
export const tint=(a,t)=>a.map(x=>x*t)
export const shift=(p,a,x,b,y,c,z)=>{
  const q=p.clone().addScaledVector(a,x)
  if(b)q.addScaledVector(b,y)
  if(c)q.addScaledVector(c,z)
  return q
}

// A right-handed frame around a stalk or the face of a head.
export function radial(axis){
  const a=v().crossVectors(axis,Math.abs(axis.z)<.9?v(0,0,1):v(1,0,0)).normalize()
  const b=v().crossVectors(axis,a)
  return angle=>a.clone().multiplyScalar(Math.cos(angle)).addScaledVector(b,Math.sin(angle))
}

// Small indexed surfaces with linear pigments. A sheet can keep a
// folded midrib. A closed ring welds its last edge to its first for
// continuous normals, even on the coarsest stem.
export function plantShape({mapped=false,thin=false}={}){
  let vertices=0,length=0
  let points=new Float32Array(384),colours=new Float32Array(384)
  let uv=mapped?new Float32Array(256):null,indices=new Uint32Array(384)
  // Thin sheets can carry a relative light transmission and a stable
  // per-sheet phase (0..15). Unmarked stems and leaves are opaque.
  let sheetLight=thin?new Float32Array(256):null
  function grow(a){
    const b=new a.constructor(2*a.length)
    b.set(a)
    return b
  }
  function put(p,c,st,light){
    const i=vertices++,j=3*i
    if(j===points.length){
      points=grow(points)
      colours=grow(colours)
      if(uv)uv=grow(uv)
      if(sheetLight)sheetLight=grow(sheetLight)
    }
    points[j]=p.x;points[j+1]=p.y;points[j+2]=p.z
    colours[j]=c[0];colours[j+1]=c[1];colours[j+2]=c[2]
    if(uv){uv[2*i]=st?.[0]??0;uv[2*i+1]=st?.[1]??0}
    if(sheetLight&&light){sheetLight[i*2]=light[0];sheetLight[i*2+1]=light[1]}
    return i
  }
  function triangle(a,b,c){
    if(length===indices.length)indices=grow(indices)
    indices[length++]=a;indices[length++]=b;indices[length++]=c
  }
  function sheet(rows,columns,sample,closed=false){
    const start=vertices,width=closed?columns:columns+1
    for(let i=0;i<=rows;i++)for(let j=0;j<width;j++){
      const [p,c,st,light]=sample(i/rows,closed?tau*j/width:2*j/columns-1)
      const k=put(p,c,st,light)
      if(i&&j<columns){
        const b=j===width-1?k+1-width:k+1
        triangle(k-width,b-width,k)
        triangle(b-width,b,k)
      }
    }
    return start
  }
  function stalk(path,steps,sides,radius,pigment,coordinates){
    const centres=[]
    let p,ring
    sheet(steps,sides,(t,a)=>{
      if(a===0){
        p=path(t)
        centres.push(p)
        ring=radial(path(Math.min(1,t+.005)).sub(path(Math.max(0,t-.005))).normalize())
      }
      return [shift(p,ring(a),radius(t)),pigment(t,a),coordinates?.(t,a)]
    },true)
    // Attach a leaf or a side shoot to the segments we actually drew.
    // A curved path between the rings can miss a thin stem entirely.
    return t=>{
      const f=t*steps,i=Math.min(steps-1,Math.floor(f))
      return centres[i].clone().lerp(centres[i+1],f-i)
    }
  }
  function fan(centre,colour,start,count,st){
    const k=put(centre,colour,st)
    for(let j=0;j<count;j++)triangle(start+j,start+(j+1)%count,k)
  }
  const edge=v()
  function point(base,end,side,width,root,tip){
    const a=put(edge.copy(base).addScaledVector(side,-width),root)
    put(edge.copy(base).addScaledVector(side,width),root)
    put(end,tip)
    triangle(a,a+1,a+2)
  }
  function geometry(){
    const g=new BufferGeometry()
    // Transfer exact-sized, independent buffers. Three reserves 65535
    // for restart, even for non-strip geometry.
    g.setAttribute('position',new BufferAttribute(points.slice(0,vertices*3),3))
    g.setAttribute('color',new BufferAttribute(colours.slice(0,vertices*3),3))
    if(uv)g.setAttribute('uv',new BufferAttribute(uv.slice(0,vertices*2),2))
    if(sheetLight)g.setAttribute('sheetLight',new BufferAttribute(sheetLight.slice(0,vertices*2),2))
    const used=indices.subarray(0,length)
    const wide=vertices>65535&&used.some(i=>i>=65535)
    g.setIndex(new BufferAttribute(wide?used.slice():new Uint16Array(used),1))
    finishIndexedSurface(g,{bounds:true})
    return g
  }
  return {sheet,stalk,point,put,triangle,fan,geometry,get indexCount(){return length}}
}

export function packPlant(g){
  const {position,color,normal,uv,sheetLight}=g.attributes,{min,max}=g.boundingBox
  return {min:min.toArray(),max:max.toArray(),index:g.index.array,
    position:position.array,color:color.array,normal:normal.array,...(uv?{uv:uv.array}:{}),
    ...(sheetLight?{sheetLight:sheetLight.array}:{})}
}

export function unpackPlant({min,max,index,position,color,normal,uv,sheetLight}){
  const g=new BufferGeometry()
  g.setIndex(new BufferAttribute(index,1))
  g.setAttribute('position',new BufferAttribute(position,3))
  g.setAttribute('color',new BufferAttribute(color,3))
  if(uv)g.setAttribute('uv',new BufferAttribute(uv,2))
  if(sheetLight)g.setAttribute('sheetLight',new BufferAttribute(sheetLight,2))
  g.setAttribute('normal',new BufferAttribute(normal,3))
  const box=g.boundingBox=new Box3()
  box.min.fromArray(min)
  box.max.fromArray(max)
  return g
}

// The renderer wraps these arrays directly. Build each shape on the
// sending side and only transfer arrays that the sender no longer owns.
export function plantBuffers(models){
  const buffers=[]
  for(const {levels} of models)for(const {index,position,normal,color,uv,sheetLight} of levels){
    buffers.push(index.buffer,position.buffer,normal.buffer,color.buffer)
    if(uv)buffers.push(uv.buffer)
    if(sheetLight)buffers.push(sheetLight.buffer)
  }
  return buffers
}
