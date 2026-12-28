import { DataTexture, Vector3, NearestFilter, StorageBufferAttribute } from "../node_modules/three/build/three.webgpu.js"
import { If, Loop, int, float, ivec2, vec3, positionWorld, textureLoad, uniform, storage, uint } from "../node_modules/three/build/three.tsl.js"

// The first byte is the count. Leave room for a volley in a lamp-lit street.
// Counts above the limit switch to the full list, so a pile-up never drops a light.
// The outermost cells extend to infinity to cover scenery beyond playable bounds.
const nx=32,ny=12,nz=24, stride=96, limit=stride-1
const clamp=(x,n)=>Math.min(n-1,Math.max(0,Math.floor(x)))
// Squared minimum distance to an interval with unbounded outer cells.
function gap(p,i,n,s) {
  if(i>0 && p<i)return ((i-p)/s)**2
  if(i<n-1 && p>i+1)return ((p-i-1)/s)**2
  return 0
}
export function clusters() {
  const data=new Uint8Array(nx*ny*nz*stride)
  const tex=new DataTexture(data,nx*stride/4,ny*nz)
  tex.minFilter=tex.magFilter=NearestFilter
  tex.generateMipmaps=false
  // Budget a sampled texture for dusk shadows even at the WebGPU minimum.
  // Each u32 stores four consecutive bytes in the same layout as the fallback.
  let backend,attribute,packed
  function attach(renderer){
    if(packed||!renderer?.backend.isWebGPUBackend)return
    backend=renderer.backend
    attribute=new StorageBufferAttribute(new Uint32Array(data.buffer),1)
    packed=storage(attribute,'uint',attribute.count).toReadOnly()
  }
  const origin=uniform(new Vector3()),inverse=uniform(new Vector3())
  const enabled=uniform(0)
  const previous=new Float64Array(192*4)
  let lastCount=-1
  function reset(bounds=[-50,50,-50,50]){
    const [xmin,xmax,zmin,zmax]=bounds
    origin.value.set(xmin-4,-5,zmin-4)
    inverse.value.set(nx/(xmax-xmin+8),ny/33,nz/(zmax-zmin+8))
    lastCount=-1
  }
  reset()
  function update(positions,count,active){
    enabled.value=+active
    if(!active && lastCount!==-1) return
    const o=origin.value,s=inverse.value
    let dirty=lastCount!==count
    for(let i=0;i<count;i++) {
      const p=positions[i],j=i*4
      if(previous[j]!==p.x || previous[j+1]!==p.y || previous[j+2]!==p.z || previous[j+3]!==p.w) {
        dirty=true
        p.toArray(previous,j)
      }
    }
    if(!dirty) return
    lastCount=count
    data.fill(0)
    for(let i=0;i<count;i++){
      const p=positions[i],r=1/Math.sqrt(p.w)+.001
      const xl=clamp((p.x-r-o.x)*s.x,nx), xh=clamp((p.x+r-o.x)*s.x,nx)
      const yl=clamp((p.y-r-o.y)*s.y,ny), yh=clamp((p.y+r-o.y)*s.y,ny)
      const zl=clamp((p.z-r-o.z)*s.z,nz), zh=clamp((p.z+r-o.z)*s.z,nz)
      const cx=(p.x-o.x)*s.x,cy=(p.y-o.y)*s.y,cz=(p.z-o.z)*s.z
      for(let z=zl;z<=zh;z++) for(let y=yl;y<=yh;y++) {
        const d2=gap(cz,z,nz,s.z)+gap(cy,y,ny,s.y)
        if(d2>r*r)continue
        for(let x=xl;x<=xh;x++) {
          if(d2+gap(cx,x,nx,s.x)>r*r)continue
          const base=((z*ny+y)*nx+x)*stride
          const n=++data[base]
          if(n<=limit) data[base+n]=i
        }
      }
    }
    if(packed)attribute.needsUpdate=true
    else tex.needsUpdate=true
  }
  function each(count,visit,point=positionWorld){
    const cell=point.sub(origin).mul(inverse).floor().clamp(vec3(0),vec3(nx-1,ny-1,nz-1)).toVar()
    const coord=ivec2(cell.x.mul(stride/4),cell.z.mul(ny).add(cell.y)).toVar()
    const fetch=dx=>textureLoad(tex,coord.add(ivec2(dx,0))).mul(255).round().toVar()
    const address=coord.y.mul(nx*stride/4).add(coord.x).toVar()
    function read(k){
      const word=k.div(4).toInt()
      if(!packed)return fetch(word).element(k.mod(4).toInt()).toInt()
      const bits=packed.element(address.add(word))
      return bits.shiftRight(k.toUint().bitAnd(uint(3)).mul(uint(8))).bitAnd(uint(255)).toInt()
    }
    const size=int(count).toVar()
    const local=float(0).toVar()
    If(enabled.greaterThan(0),()=>{
      const n=read(int(0))
      If(n.lessThanEqual(limit),()=>{
        local.assign(1)
        size.assign(n)
      })
    })
    Loop({start:0,end:size,type:'int',condition:'<'},({i})=>{
      const index=int(i).toVar()
      If(local.greaterThan(0),()=>{
        index.assign(read(i.add(1)))
      })
      visit(index)
    })
  }
  function candidates(pos) {
    const o=origin.value,s=inverse.value
    const base=stride*(clamp((pos.x-o.x)*s.x,nx)+nx*(clamp((pos.y-o.y)*s.y,ny)+ny*clamp((pos.z-o.z)*s.z,nz)))
    return data[base]>limit?Array.from({length:lastCount},(_,i)=>i):Array.from(data.subarray(base+1,base+1+data[base]))
  }
  return {reset,attach,update,each,candidates,dispose(){
    tex.dispose()
    if(attribute&&backend.has(attribute))backend.destroyAttribute(attribute)
  }}
}
