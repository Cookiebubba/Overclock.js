import * as T from "../node_modules/three/build/three.webgpu.js"
import { screenCoordinate, vec2, vec3, float, texture, textureLoad, ivec2, mix } from "../node_modules/three/build/three.tsl.js"

// Render a 3D field as tiles in a half-float target. Address cell centres,
// keeping bilinear footprints inside their own slice at the edge.
export function volumeGrid(nx,ny,nz,own){
  const cols=Math.ceil(Math.sqrt(nz)),rows=Math.ceil(nz/cols)
  const width=nx*cols,height=ny*rows
  const extent=vec2(nx,ny)
  function offset(z){return vec2(z.mod(cols),z.div(cols).floor()).mul(extent)}
  function cell(){
    const pixel=screenCoordinate.xy.floor()
    const tile=pixel.div(extent).floor()
    return vec3(pixel.sub(tile.mul(extent)),tile.x.add(tile.y.mul(cols)))
  }
  function load(t,xyz){
    const p=xyz.clamp(vec3(0),vec3(nx-1,ny-1,nz-1))
    return textureLoad(t,ivec2(p.xy.add(offset(p.z))))
  }
  function sample(t,xyz){
    const p=xyz.clamp(vec3(0),vec3(nx-1,ny-1,nz-1))
    const k=p.z.floor()
    const read=z=>texture(t,p.xy.add(.5).add(offset(z)).div(vec2(width,height))).level(0)
    return mix(read(k),read(k.add(1).min(float(nz-1))),p.z.fract())
  }
  function stage(node){
    const target=own(new T.RenderTarget(width,height,{depthBuffer:false,type:T.HalfFloatType}))
    const m=own(new T.NodeMaterial())
    m.fragmentNode=node
    m.depthTest=m.depthWrite=false
    const quad=new T.QuadMesh(m)
    return {texture:target.texture,draw(renderer){
      renderer.setRenderTarget(target)
      quad.render(renderer)
    }}
  }
  const index=(x,y,z)=>x+(z%cols)*nx+width*(y+Math.floor(z/cols)*ny)
  return {width,height,cell,stage,sample,load,index}
}
