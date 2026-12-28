import {Box3,BufferGeometry,Quaternion,Triangle,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {islands} from '../plant-crown.js'

// Build once per shaped crown. The middle of a cutout's lower edge can
// be tens of centimetres beyond the modelled wood. Grow from the actual
// surface, even where several sprays share the end of the same limb.
function supports(parts){
  const wood=[]
  for(const {branch,stem,geometry:g} of parts)if(branch||stem){
    const p=g.attributes.position
    const points=Array.from({length:p.count},(_,i)=>new Vector3().fromBufferAttribute(p,i))
    const point=i=>points[g.index?g.index.getX(i):i]
    for(let i=0,n=g.index?.count??p.count;i<n;i+=3){
      const tri=new Triangle(point(i),point(i+1),point(i+2))
      if(tri.getArea()>0)wood.push({tri,stem,centre:tri.getMidpoint(new Vector3())})
    }
  }
  if(!wood.length)throw Error('Sprays need a stem or branches')
  function split(list){
    const box=new Box3()
    for(const {tri} of list)box.expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c)
    if(list.length<=8)return {box,list}
    const {x,y,z}=box.getSize(new Vector3()),key=x>=Math.max(y,z)?'x':y>=z?'y':'z'
    list.sort((a,b)=>a.centre[key]-b.centre[key])
    const mid=list.length>>1
    return {box,a:split(list.slice(0,mid)),b:split(list.slice(mid))}
  }
  const root=split(wood),q=new Vector3(),p=new Vector3()
  let d,joint,onStem
  function visit({list,a,b}){
    if(list){
      for(const {tri,stem} of list){
        tri.closestPointToPoint(p,q)
        const s=q.distanceToSquared(p)
        if(s<d){d=s;joint.copy(q);onStem=stem}
      }
      return
    }
    const left=a.box.clampPoint(p,q).distanceToSquared(p),right=b.box.clampPoint(p,q).distanceToSquared(p)
    if(left<right){
      if(left<d)visit(a)
      if(right<d)visit(b)
    }else{
      if(right<d)visit(b)
      if(left<d)visit(a)
    }
  }
  return origin=>{
    d=Infinity
    p.copy(origin)
    joint=new Vector3()
    visit(root)
    return {joint,onStem}
  }
}

export function sprayGrid({tiles,pendant=[]}){
  const h=tiles?.length,w=tiles?.[0]?.length
  if(!Array.isArray(tiles)||!w||!Array.isArray(pendant)||
    !Array.from(tiles).every(row=>Array.isArray(row)&&row.length===w&&
      Array.from(row).every(s=>typeof s==='string'&&s.length))||
    !Array.from(pendant).every(s=>tiles.some(row=>row.includes(s))))
    throw RangeError('Invalid spray tiles')
  return {w,h}
}

// Removing the middle row or column of a bent sheet leaves a chord.
// Centre that chord on the original surface. On a regular grid each
// subrectangle contributes its four corners equally. A vertex shared
// by two or four rectangles therefore has two or four times the weight.
function flatten(flat,position,ids,u,v){
  if(ids.length!==6&&ids.length!==9)return
  const delta=new Vector3(),point=new Vector3()
  let grid=0
  for(const i of ids){
    const x=u(i),y=v(i),a=Math.round(2*x),b=Math.round(2*y)
    if(Math.abs(2*x-a)>.1||Math.abs(2*y-b)>.1)return
    const bit=1<<(a+3*b)
    if(grid&bit)return
    grid|=bit
    const weight=(a===1?2:1)*(b===1?2:1)/(ids.length===6?8:16)
    delta.addScaledVector(point.fromBufferAttribute(position,i),weight-(a!==1&&b!==1 ? .25 : 0))
  }
  // Only complete 2 by 3, 3 by 2 or 3 by 3 sheets have this weighting.
  if(grid!==0b101101101&&grid!==0b111000111&&grid!==0b111111111)return
  // Don't change the culling bounds or the projected sizes that select
  // a level. Leave an extreme sheet alone if it would cross the box.
  const bounds=flat.bounds??=new Box3().setFromBufferAttribute(position)
  for(let j=flat.corners.length-4;j<flat.corners.length;j++)
    if(!bounds.containsPoint(point.fromBufferAttribute(position,flat.corners[j]).add(delta)))return
  const result=flat.position??=position.clone()
  for(let j=flat.corners.length-4;j<flat.corners.length;j++){
    const i=flat.corners[j]
    point.fromBufferAttribute(position,i).add(delta)
    result.setXYZ(i,point.x,point.y,point.z)
  }
}

// A regular atlas grid, top row first. Each disconnected patch covers
// one tile. Locate the two ends by UV even on bent, subdivided sheets.
// Fit after the tree has been pruned and tapered, before instancing.
export function sprayAnchors(parts,plan,flat,shoots,leaders){
  const {tiles,pendant=[]}=plan
  const {w,h}=sprayGrid({tiles,pendant})
  const sheets=parts.filter(p=>p.material.alphaTest>0)
  if(sheets.length!==1)throw Error('Expected one cutout sheet for sprays')
  const g=sheets[0].geometry,{position,uv}=g.attributes
  if(!g.index||!uv)throw Error('Sprays need indexed, mapped cutouts')
  const anchors=[],attach=supports(parts)
  const point=i=>new Vector3().fromBufferAttribute(position,i)
  for(const {ids} of islands(g)){
    const u=i=>uv.getX(i)*w,v=i=>uv.getY(i)*h
    // Tile borders can be shared. Use the interior to name the tile.
    const tile=f=>Math.floor(ids.reduce((n,i)=>n+f(i),0)/ids.length)
    const x=tile(u),y=tile(v),style=tiles[y]?.[x]
    if(!style||ids.some(i=>u(i)<x-1e-5||u(i)>x+1.00001||v(i)<y-1e-5||v(i)>y+1.00001))
      throw Error('A spray must fit its atlas tile')
    function edge(t){
      let l,r,m
      for(const i of ids)if(Math.abs(v(i)-y-t)<.05){
        const s=u(i)-x
        if(s<.05)l=i
        if(s>.95)r=i
        if(Math.abs(s-.5)<.05)m=point(i)
      }
      if(l===undefined||r===undefined)throw Error('Missing spray corners')
      const a=point(l),b=point(r)
      return {mid:m??a.clone().lerp(b,.5),span:b.sub(a),l,r}
    }
    const down=pendant.includes(style)
    const top=edge(0),bottom=edge(1)
    // Keep joined tips out of both flattening and interior pruning.
    // Their few triangles share the close mesh at every bend.
    if(flat&&leaders&&plan.keepLeaders&&style==='leader'){
      const exact=flat.exact??=new Set()
      for(const i of ids)exact.add(i)
    }else if(flat){
      flat.corners.push(top.l,top.r,bottom.l,bottom.r)
      flatten(flat,position,ids,i=>u(i)-x,i=>v(i)-y)
    }
    const base=down?top:bottom,tip=down?bottom:top
    const {joint,onStem}=attach(base.mid),end=tip.mid,across=base.span.lerp(tip.span,.5)
    if(shoots&&onStem)shoots.push({joint,base:base.mid,end})
    const length=joint.distanceTo(end),width=across.length()
    if(!(Math.min(length,width)>1e-6))throw Error('Collapsed spray')
    // Also bound the original sheet. Its tips may extend past the
    // generated mesh and the two representations share a fade band.
    let extent=0
    for(const i of ids)extent=Math.max(extent,point(i).distanceTo(joint))
    const anchor={style,joint,end,across,extent}
    anchors.push(anchor)
    if(leaders&&style==='leader')leaders.push({anchor,base:base.mid,ids})
  }
  return anchors
}

// Crossed sheets can each carry a copy of the same leading shoot.
// Turn each sheet about its own foot towards their common tip. Keep
// its length, the joint on the trunk and the bend within the sheet.
export function joinLeaders(source,leaders){
  if(leaders.length<2)throw RangeError('Expected crossed leader sheets')
  const centre=new Vector3()
  for(const {anchor} of leaders)centre.add(anchor.end)
  centre.divideScalar(leaders.length)
  for(const {base,anchor} of leaders){
    if(anchor.end.distanceTo(centre)>.25*anchor.end.distanceTo(base))
      throw RangeError('Leader tips are too far apart')
  }
  const g=source.clone(),{position,normal,tangent}=g.attributes
  const q=new Quaternion(),v=new Vector3()
  for(const {base,anchor,ids} of leaders){
    const {end,joint,across}=anchor
    q.setFromUnitVectors(end.clone().sub(base).normalize(),centre.clone().sub(base).normalize())
    end.sub(base).applyQuaternion(q).add(base)
    across.applyQuaternion(q)
    for(const i of ids){
      v.fromBufferAttribute(position,i).sub(base).applyQuaternion(q).add(base)
      position.setXYZ(i,v.x,v.y,v.z)
      anchor.extent=Math.max(anchor.extent,v.distanceTo(joint))
      for(const a of [normal,tangent])if(a){
        v.fromBufferAttribute(a,i).applyQuaternion(q)
        a.setXYZ(i,v.x,v.y,v.z)
      }
    }
  }
  g.boundingBox=g.boundingSphere=null
  return g
}

// Straighten the subdivisions within each spray. Keep the four corners
// including their UV inset, tint and normals. The sheets can
// be mirrored independently even within a single tile.
export function sprayQuads(source,{corners,position,bounds,exact},kept=corners){
  const {index,attributes:{uv}}=source
  const flip=new Uint8Array(uv.count),ids=[]
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2)
    if(exact?.has(a)){ids.push(a,b,c);continue}
    const u=uv.getX(a),v=uv.getY(a)
    if((uv.getX(b)-u)*(uv.getY(c)-v)<(uv.getY(b)-v)*(uv.getX(c)-u))
      flip[a]=flip[b]=flip[c]=1
  }
  const g=new BufferGeometry()
  for(let i=0;i<kept.length;i+=4){
    const a=kept[i],b=kept[i+1],c=kept[i+2],d=kept[i+3]
    if(flip[a])ids.push(a,c,b,b,c,d)
    else ids.push(a,b,c,b,d,c)
  }
  for(const [key,attr] of Object.entries(source.attributes))g.setAttribute(key,attr)
  if(position){
    // The fitted positions predate the rotation of the leaders.
    if(exact){
      // Preserve the size used for selection unless a tip grew outside it.
      const point=new Vector3()
      bounds=bounds.clone()
      for(const i of exact){
        position.copyAt(i,source.attributes.position,i)
        bounds.expandByPoint(point.fromBufferAttribute(position,i))
      }
    }
    g.setAttribute('position',position)
    g.boundingBox=bounds
  }
  return g.setIndex(ids)
}
