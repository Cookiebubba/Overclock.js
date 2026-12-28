import { Vector3,Vector4 } from "../node_modules/three/build/three.webgpu.js"
import { Fn, Loop, uniformArray, uint, vec2, wgslFn } from "../node_modules/three/build/three.tsl.js"

const width=32,height=18
const trailing=wgslFn('fn firstEvent( bits: u32 ) -> u32 { return countTrailingZeros(bits); }')
const lowest=Fn(([bits],builder)=>{
  if(builder.renderer.backend.isWebGPUBackend) return trailing(bits)
  return bits.bitAnd(uint(0).sub(bits)).toFloat().log2().round().toUint()
})

// Conservative membership, exact shading. Each tile stores two independent
// masks so that even an ultra pile-up needs no overflow or fallback buffer.
export function effectTiles(){
  const tiles=Array.from({length:width*height},()=>new Vector4())
  const packed=uniformArray(tiles,'uvec4')
  const view=new Vector3()
  const xRay=new Float64Array(width+1),yRay=new Float64Array(height+1)
  function update(camera,marks,impacts,distortion,enabled) {
    const e=camera.projectionMatrix.elements
    const spread=enabled && camera.isPerspectiveCamera
    const full=n=>n===32?0xffffffff:2**n-1
    if(!spread){
      for(const tile of tiles)tile.set(full(marks.length),distortion?full(impacts.length):0,0,0)
      return
    }
    for(const t of tiles)t.set(0,0,0,0)
    if(!marks.length && !impacts.length) return
    for(let i=0;i<=width;i++)xRay[i]=(2*i/width-1+e[8])/e[0]
    for(let i=0;i<=height;i++)yRay[i]=(1-2*i/height+e[9])/e[5]
    for(let i=0;i<marks.length;i++){
      const m=marks[i]
      view.copy(m.position).applyMatrix4(camera.matrixWorldInverse)
      const d=-view.z,r=Math.max(.001,m.scale.x)*1.026
      if(d+r<0) continue
      // Project the eight corners of a containing view-space box. If it
      // crosses the eye plane, conservatively visit all screen tiles.
      const close=d<=r
      const left=(view.x-r)/(view.x<r?d-r:d+r),right=(view.x+r)/(view.x>-r?d-r:d+r)
      const bottom=(view.y-r)/(view.y<r?d-r:d+r),top=(view.y+r)/(view.y>-r?d-r:d+r)
      for(let y=0;y<height;y++) {
        if(!close && (yRay[y]<bottom || yRay[y+1]>top)) continue
        for(let x=0;x<width;x++) if(close || (xRay[x+1]>=left && xRay[x]<=right)) tiles[x+y*width].x|=1<<i
      }
    }
    if(!distortion) return
    for(let i=0;i<impacts.length;i++){
      const m=impacts[i],state=m.userData
      if(!state.def.distortion) continue
      view.copy(m.position).applyMatrix4(camera.matrixWorldInverse)
      const d=-view.z
      if(d<.349) continue
      const center=state.time*2.12+.18
      const s=Math.abs(state.scale)
      const inner=Math.max(0,center-.13)*s,outer=(center+.13)*s,core=.69*s
      // Reject the interior of an expanding annulus too. Only its thin
      // moving edge and the noisy plume near the origin displace pixels.
      for(let y=0;y<height;y++) {
        const top=yRay[y]*d-view.y,bottom=yRay[y+1]*d-view.y
        const nearY=Math.max(bottom,-top,0),farY=Math.max(-bottom,top)
        if(nearY>Math.max(outer,core)) continue
        for(let x=0;x<width;x++) {
          const left=xRay[x]*d-view.x,right=xRay[x+1]*d-view.x
          const nearX=Math.max(left,-right,0),farX=Math.max(right,-left)
          const a=nearX**2+nearY**2,b=farX**2+farY**2
          if(a<=core**2 || (a<=outer**2 && b>=inner**2)) tiles[x+y*width].y|=1<<i
        }
      }
    }
  }
  function lookup(st){
    const cell=st.mul(vec2(width,height)).floor().min(vec2(width-1,height-1))
    return packed.element(cell.x.add(cell.y.mul(width)).toInt()).toVar()
  }
  function each(mask,visit){
    const bits=mask.toVar()
    Loop(bits.greaterThan(uint(0)),()=>{
      const id=lowest(bits).toInt().toVar()
      visit(id)
      bits.assign(bits.bitAnd(bits.sub(uint(1))))
    })
  }
  return {tiles,update,lookup,each}
}
