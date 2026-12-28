import {Fn,If,struct,hash,bvec2,ivec2,uint,vec2,vec3,vec4,normalWorldGeometry,cameraViewMatrix} from "../../node_modules/three/build/three.tsl.js"
import {bare,complete} from './slope-map.js'

// least: a shifted copy that makes up less than this share of a layer is not
// read. It fades out before it goes, so no edge shows, and what is missing is
// less than one step of an eight-bit picture. Zero reads every copy everywhere.
// together: all copies of a layer are asked for before anything is made of
// them, so that a group of pixels waits once for the way from memory and not
// once for each. false: one after the other, for a comparison.
// share: like `least`, for what a copy makes up of the whole pixel. Only for
// those who put several layers together and know how much of each there is
// (rock-sides.js). Zero reads every copy that has a part in its layer.
export const tiling={least:1/256,together:true,share:1/512}

// What counts of the parts of a whole: nothing of one below `least`, all of
// one from twice as much on, and a straight line in between.
export const noticed=(parts,least)=>least?parts.min(parts.sub(least).mul(2).max(0)):parts

// Stochastic tiling on an equilateral lattice. Every vertex chooses one
// translation. Both triangles at a common edge see the same two copies
// and weights. Share a pattern between colour and tangent-space maps.
// No rotations, so a normal still points in its original direction.
export function tilePattern(position,spacing,options){
  if(!Number.isFinite(spacing)||spacing<=0)throw RangeError('Expected a positive tile spacing')
  return latticePattern(position.div(spacing),options)
}
// The same for a place given in spacings, where a shader chooses the spacing.
export function latticePattern(p,{sharp=false}={}){
  const y=p.y.mul(1/Math.sqrt(3))
  const grid=vec2(p.x.sub(y),y.mul(2))
  const base=grid.floor(),f=grid.sub(base),h=f.x.add(f.y).oneMinus()
  // Select both components together. Both triangles keep the same
  // diagonal and offsets without branching per material sample.
  const upper=bvec2(h.lessThan(0))
  const side=upper.select(f.yx.oneMinus(),f)
  // Sharpen the weights so that stones in adjacent copies do not
  // dissolve into one another across the whole triangle.
  // For distinct cracks, narrow the overlap again. Leave the wider
  // transition on fine, more uniform surfaces.
  const edge=vec3(h.abs(),side).pow2().pow2()
  let w=sharp?edge.pow2():edge
  if(tiling.least)w=w.sub(w.x.add(w.y).add(w.z).mul(tiling.least)).max(0)
  const weights=w.div(w.x.add(w.y).add(w.z))
  function offset(vertex){
    const i=ivec2(vertex)
    const seed=i.x.toUint().add(i.y.toUint().mul(uint(1597334677)))
    const u=hash(seed)
    return vec2(u,u.mul(4096).fract())
  }
  return {weights,offsets:[offset(upper.select(base.add(1),base)),
    offset(base.add(vec2(1,0))),offset(base.add(vec2(0,1)))]}
}

// Derive the footprint from the continuous UVs before translation or
// a divergent branch. The random offsets jump at cell boundaries.
function footprint(coord,pattern){
  const st=coord.toVar()
  const dx=vec2(0).toVar(),dy=vec2(0).toVar()
  dx.assign(st.dFdx())
  dy.assign(st.dFdy())
  return copyReads(st,dx,dy,pattern)
}

// Reads pictures at the shifted copies of one place. For a place whose
// footprint is known, so also in a loop or a branch.
export function copyReads(st,dx,dy,pattern){
  return (...maps)=>{
    if(!pattern)return maps.map(map=>map.sample(st).grad(dx,dy))
    const {offsets,weights}=pattern
    if(tiling.together&&tiling.least){
      // Where the copies lie is known before the first branch. In the branches
      // there is nothing but the reads.
      const at=offsets.map(offset=>st.add(offset).toVar())
      const taken=at.map(()=>maps.map(()=>vec4(0).toVar()))
      at.forEach((place,i)=>If(weights.element(i).greaterThan(0),()=>{
        maps.forEach((map,k)=>taken[i][k].assign(bare(map.sample(place).grad(dx,dy))))
      }))
      return maps.map((map,k)=>taken.map((copy,i)=>complete(map,copy[k]).mul(weights.element(i)))
        .reduce((a,b)=>a.add(b)).toVar())
    }
    const sums=maps.map(()=>vec4(0).toVar())
    for(let i=0;i<3;i++){
      const share=weights.element(i)
      const tap=()=>{
        const at=st.add(offsets[i])
        maps.forEach((map,k)=>sums[k].addAssign(map.sample(at).grad(dx,dy).mul(share)))
      }
      if(tiling.least)If(share.greaterThan(0),tap)
      else tap()
    }
    return sums
  }
}

// Only for a layer whose caller can prove it has zero final influence.
export function layerSample(map,coord,needed,pattern=null){
  if(!needed&&!pattern)return map.sample(coord)
  return Fn(()=>{
    const read=footprint(coord,pattern)
    if(!needed)return read(map)[0]
    const sample=vec4(0).toVar()
    If(needed,()=>{sample.assign(read(map)[0])})
    return sample
  })()
}

// Co-located colour and normal maps use one decision, one footprint
// and the same random translations. The texture formats stay distinct.
const Samples=struct({diffuse:'vec4',normal:'vec4'})
export function layerPair({diffuse,normal},coord,needed,pattern=null,paired=true){
  if(!paired)return {diffuse:layerSample(diffuse,coord,needed,pattern),normal:layerSample(normal,coord,needed,pattern)}
  if(!needed&&!pattern)return {diffuse:diffuse.sample(coord),normal:normal.sample(coord)}
  return pairedSamples(diffuse,normal,needed,()=>footprint(coord,pattern))
}

// In an enclosing Fn, take gradients for all projections before a
// shared branch. Only the translated texture reads need that branch.
export function preparedLayerPair({diffuse,normal},coord,needed,pattern=null){
  const read=footprint(coord,pattern)
  return pairedSamples(diffuse,normal,needed,()=>read)
}

function pairedSamples(diffuse,normal,needed,prepare){
  const pair=Fn(()=>{
    const read=prepare()
    if(!needed)return Samples(...read(diffuse,normal))
    const c=vec4(0).toVar(),n=vec4(0).toVar()
    If(needed,()=>{
      const [colour,direction]=read(diffuse,normal)
      c.assign(colour)
      n.assign(direction)
    })
    return Samples(c,n)
  })()
  return {diffuse:pair.get('diffuse'),normal:pair.get('normal')}
}

// Given successive mix weights, identify the base and every overlay
// that can reach the result. Use exact endpoints: even a trace of the
// lower material needs its original samples and derivatives.
export function layerMasks(weights){
  const masks=new Array(weights.length+1)
  let remaining=null
  for(let i=weights.length-1;i>=0;i--){
    const present=weights[i].notEqual(0),passes=weights[i].notEqual(1)
    masks[i+1]=remaining?present.and(remaining):present
    remaining=remaining?passes.and(remaining):passes
  }
  masks[0]=remaining
  return masks
}

// A normal map projected along two world-space texture axes. Rotate
// the lateral components into the same space before mixing layers or
// projections. Keep the height component separate until the last mix.
export function projectedSlope(sample,u,v){
  const n=sample.rgb.mul(2).sub(1)
  return vec4(u.mul(n.x).add(v.mul(n.y)),n.z)
}

// Project the perturbation onto the geometric tangent plane. Unlike a
// fixed mesh tangent this stays defined where a wall turns vertical.
// A neutral texel contributes the original face normal on every axis.
export function projectedNormal(layer,face=normalWorldGeometry){
  const lateral=layer.xyz.sub(face.mul(layer.xyz.dot(face)))
  const world=face.mul(layer.w.max(.001)).add(lateral)
  return cameraViewMatrix.transformDirection(world)
}
