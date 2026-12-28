import {BufferAttribute,BufferGeometry,Vector3} from "../../node_modules/three/build/three.webgpu.js"

// Crossed sheets with the same foot and tip describe one shoot. Look
// only at those that would grow straight out of the trunk. A single
// sheet off to one side of a limb is often just its outer foliage.
export function pairedShoots(shoots,settings){
  const {gap,radius}=settings??{}
  if(!Number.isFinite(gap)||!Number.isFinite(radius)||radius<=0||gap<=4*radius)
    throw RangeError('Expected a spray gap greater than four twig radii')
  const groups=[]
  for(const {joint,base,end} of shoots){
    if(base.distanceTo(joint)<gap)continue
    const match=groups.find(g=>g.base.distanceTo(base)<.3*gap&&
      g.end.distanceTo(end)<.55*gap&&g.joint.distanceTo(joint)<.4*gap)
    if(match){
      match.count++
      const t=1/match.count
      match.base.lerp(base,t)
      match.end.lerp(end,t)
    }else groups.push({joint,base:base.clone(),end:end.clone(),radius,count:1})
  }
  // Don't fold the tube back on itself for shoots pointing inward.
  return groups.filter(({joint,base,end,count})=>count>1&&
    end.distanceTo(base)>4*radius&&base.clone().sub(joint).dot(end.clone().sub(base))>=0)
}

// Carry the woody axis into the first needles. Keep the host's draw
// call, material and texture. Three rings follow the bend at the join.
export function extendBranches(source,twigs){
  const {start,count}=source.drawRange
  if(start||count<(source.index?.count??source.attributes.position.count))
    throw RangeError('Spray twigs require the whole branch mesh')
  const g=new BufferGeometry()
  g.name=source.name
  const first=source.attributes.position.count
  const indices=source.index?Array.from(source.index.array):Array.from({length:first},(_,i)=>i)
  const sides=4,stride=sides+1
  for(const [name,a] of Object.entries(source.attributes)){
    const attr=new BufferAttribute(new Float32Array((first+twigs.length*3*stride)*a.itemSize),a.itemSize)
    if(a.array instanceof Float32Array&&!a.isInterleavedBufferAttribute)attr.array.set(a.array)
    else for(let i=0;i<first;i++)for(let j=0;j<a.itemSize;j++)attr.setComponent(i,j,a.getComponent(i,j))
    g.setAttribute(name,attr)
  }
  const {position,normal,uv,color}=g.attributes
  let i=first
  for(const {joint,base,end,radius} of twigs){
    const low=base.clone().sub(joint).normalize(),high=end.clone().sub(base).normalize()
    const start=joint.clone().addScaledVector(low,-radius)
    const tip=base.clone().lerp(end,.78)
    const side=new Vector3().crossVectors(low,high)
    if(side.lengthSq()<1e-6)side.crossVectors(low,Math.abs(low.y)<.9?new Vector3(0,1,0):new Vector3(1,0,0))
    side.normalize()
    function ring(p,axis,r,v){
      const across=new Vector3().crossVectors(axis,side).normalize()
      for(let k=0;k<=sides;k++,i++){
        const a=2*Math.PI*k/sides
        const n=side.clone().multiplyScalar(Math.cos(a)).addScaledVector(across,Math.sin(a))
        const q=p.clone().addScaledVector(n,r)
        position.setXYZ(i,q.x,q.y,q.z)
        normal?.setXYZ(i,n.x,n.y,n.z)
        uv?.setXY(i,k/sides,v)
        if(color?.itemSize===4)color.setXYZW(i,1,1,1,1)
        else color?.setXYZ(i,1,1,1)
        if(k<sides&&p!==start)indices.push(i-stride,i-stride+1,i,i,i-stride+1,i+1)
      }
    }
    ring(start,low,radius,0)
    ring(base,low.clone().add(high).normalize(),radius*.89,.6)
    ring(tip,high,radius*.61,1)
  }
  return g.setIndex(indices)
}
