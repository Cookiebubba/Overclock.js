import {plantShape,v,shift} from './plant-shape.js'

// Fit one small plane per twig. Use the area-weighted centre,
// colour and transmission of its leaves, plus the strongest leaf's
// direction. Crossed triangles keep the bare stems visible edge on.
export function spraySheets(source,ranges,stems){
  const {position,color,sheetLight}=source.attributes
  const elements=source.index.array
  const {min,max}=source.boundingBox
  const mesh=plantShape({mapped:true,thin:true})
  const a=v(),b=v(),c=v(),n=v(),e=v(),anchor=v(),axis=v(),tone=v()
  for(const [first,end] of ranges){
    anchor.set(0,0,0)
    tone.set(0,0,0)
    let weight=0,pass=0,largest=0,phase
    for(let j=first;j<end;j+=3){
      const i=elements[j]
      a.fromBufferAttribute(position,i)
      b.fromBufferAttribute(position,elements[j+1])
      c.fromBufferAttribute(position,elements[j+2])
      n.subVectors(b,a).cross(e.subVectors(c,a))
      const area=.5*n.length()
      if(area>largest){
        largest=area
        axis.copy(n)
        phase=sheetLight.getY(i)
      }
      anchor.addScaledVector(a.add(b).add(c),area/3)
      // Preserve integrated pigment across each triangle. Tips and
      // roots can have very different colours even on one plane.
      a.fromBufferAttribute(color,i)
      b.fromBufferAttribute(color,elements[j+1])
      c.fromBufferAttribute(color,elements[j+2])
      tone.addScaledVector(a.add(b).add(c),area/3)
      pass+=sheetLight.getX(i)*area
      weight+=area
    }
    if(!weight)continue
    const pigment=tone.multiplyScalar(1/weight).toArray()
    const light=[pass/weight,phase]
    anchor.multiplyScalar(1/weight)
    // With a single plane, the broadest leaf biases a side view
    // toward too little shade. Spread out the tilts (new slope =
    // 5 times slope squared) and allow a little overlap. Fit to
    // covered area across eight willow forms, from horizon to noon.
    const projected=weight*.96
    const slope=5*Math.hypot(axis.x,axis.z)
    axis.set(axis.x*slope,axis.y*Math.abs(axis.y),axis.z*slope).normalize()
    const along=a.fromBufferAttribute(position,elements[end-1])
      .sub(b.fromBufferAttribute(position,elements[first]))
    const side=b.crossVectors(axis,along)
    if(side.lengthSq()<1e-12)side.crossVectors(axis,Math.abs(axis.z)<.9?c.set(0,0,1):c.set(1,0,0))
    side.normalize()
    const half=.5*Math.sqrt(projected)
    along.crossVectors(side,axis)
    mesh.sheet(1,1,(t,u)=>[shift(anchor,side,u*half*.88,along,(2*t-1)*half/.88).clamp(min,max),
      pigment,null,light])
  }
  for(const {root,tip,a,b,wood} of stems){
    mesh.point(root,tip,a,.009,wood,wood)
    mesh.point(root,tip,b,.009,wood,wood)
  }
  return mesh.geometry()
}
