import {Compatibility,PCFShadowMap,PCFSoftShadowMap} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,PCFShadowFilter,cross,float,mix,reference,renderGroup,
  lightShadowMatrix,samplerComparison,texture,vec2,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {stipple} from './stipple.js'

// Weights of the three adjacent texels with the sample at x in
// [0,1) inside the middle one. Blend linear and quadratic kernels.
function weights(x,radius){
  const pair=[x.oneMinus(),x].map(u=>{
    const round=u.mul(u).mul(.5)
    return radius===1?round:mix(u.sub(.5).max(0),round,radius)
  })
  return [pair[0],pair[0].add(pair[1]).oneMinus(),pair[1]]
}

// Directional maps have only level zero. Unlike an implicit texture
// sample, this comparison is defined inside a per-pixel branch.
const compare=wgslFn(`
fn sunTap(map: texture_depth_2d, pc: sampler_comparison, uv: vec2<f32>, z: f32) -> f32 {
  return textureSampleCompareLevel(map,pc,uv,z);
}
`)

// Same taps, scale and weights as Three's PCFShadowFilter, and its disk. They keep
// their places on it, so one turn serves all five: one sine and one cosine a
// pixel instead of five of each.
// Its noise turns the disk another way in every pixel. Five taps are few,
// so close to the eye that noise stands in a soft rim as dots. Scene checker:
// while a view keeps a history of its last pictures the noise goes on from one
// to the next, and the history shows their mean. Otherwise it is Three's.
const TAPS=5,disk=Array.from({length:TAPS},(_,i)=>{
  const far=Math.sqrt((i+.5)/TAPS),turn=i*2.399963229728653
  return [Math.cos(turn)*far,Math.sin(turn)*far]
})
const turned=wgslFn(`
fn sunDisk(map: texture_depth_2d, pc: sampler_comparison, p: vec3<f32>, reach: vec2<f32>, angle: f32) -> f32 {
  let c=reach*cos(angle);
  let s=reach*sin(angle);
  return .2*(${disk.map(([x,y])=>`sunTap(map,pc,p.xy+c*vec2<f32>(${x},${y})+s*vec2<f32>(${-y},${x}),p.z)`).join('\n    +')});
}
`,[compare])
function diskSamples({shadow},p,map){
  const size=reference('mapSize','vec2',shadow).setGroup(renderGroup)
  const radius=reference('radius','float',shadow).setGroup(renderGroup)
  return turned({map,pc:samplerComparison(map),p,reach:vec2(radius).div(size),angle:stipple().mul(6.28318530718)})
}

// Take the derivatives in uniform control flow, before any test.
// Compare at texel centres. Hardware filtering at an arbitrary UV
// would reuse one depth for four different points.
function planeSamples({size,step,maxSlope,radius},p,tap,normal,light){
  const q=vec3(p.xy.mul(size),p.z.div(step))
  // A reconstructed surface can supply its own triangle normal.
  // In texel units all three rows share the same scale.
  const direction=normal&&lightShadowMatrix(light).mul(vec4(normal,0))
  const n=normal?vec3(direction.xy.mul(vec2(size,-size)),direction.z.div(step)):cross(q.dFdx(),q.dFdy())
  const slope=n.xy.negate().mul(n.z.sign()).div(n.z.abs().max(1e-10))
    .clamp(-maxSlope,maxSlope).mul(step).toVar()
  // Three columns and three rows, and the plane rises by the same step from
  // one to the next: each is worked out once for the nine taps.
  return ()=>{
    const f=q.xy.fract(),centre=q.xy.floor().add(.5)
    const u=weights(f.x,radius),v=weights(f.y,radius)
    const [across,down]=[centre.x,centre.y].map(c=>[-1,0,1].map(k=>(k?c.add(k):c).div(size)))
    const beside=(z,step)=>[z.sub(step),z,z.add(step)]
    const sum=(values,by)=>values.map((a,i)=>a.mul(by[i])).reduce((a,b)=>a.add(b))
    const middle=p.z.add(centre.sub(q.xy).dot(slope))
    return sum(beside(middle,slope.y).map((row,y)=>sum(beside(row,slope.x).map((z,x)=>tap(vec2(across[x],down[y]),z)),u)),v)
  }
}

// Keep the existing map, blend, intensity and shadow material. Only
// specialize ordinary WebGPU depth comparisons. Leave custom filters,
// array maps and adapters emulating comparisons on their original path.
export function sunFilter(map,plane,active){
  if(!plane&&!active)return
  const setup=map.setupShadowFilter,own=Object.hasOwn(map,'setupShadowFilter')
  map.setupShadowFilter=function(builder,inputs){
    const {renderer}=builder,{type}=renderer.shadowMap
    const {shadowCoord:p,depthTexture,depthLayer,filterFn}=inputs
    if(plane&&type!==PCFShadowMap&&type!==PCFSoftShadowMap)
      throw Error('Receiver plane filtering needs PCF sun shadows')
    const branch=active&&filterFn===PCFShadowFilter&&type===PCFShadowMap&&!depthTexture.isArrayTexture&&
      renderer.backend.isWebGPUBackend&&renderer.hasCompatibility(Compatibility.TEXTURE_COMPARE)
    if(!branch&&!plane)return setup.call(this,builder,inputs)
    // ShadowNode caches its filter graph. Query the current material
    // when building each shader, including after the first material.
    return Fn(current=>{
      const t=texture(depthTexture),normal=current.material?.receiverNormal
      const tap=branch?(uv,z)=>compare({map:t,pc:samplerComparison(t),uv,z}):(uv,z)=>{
        let d=texture(depthTexture,uv)
        if(depthTexture.isArrayTexture)d=d.depth(depthLayer)
        return d.compare(z)
      }
      const filter=at=>plane?planeSamples(plane,at,tap,normal,map.light):()=>diskSamples(inputs,at,t)
      // Derivatives have to be taken outside of any branch.
      const early=plane&&!normal?filter(p):null
      if(!branch)return setup.call(this,current,{...inputs,filterFn:early??filter(p)})
      const light=float(1).toVar()
      // Most of what is seen lies in one of the maps alone. Its place in
      // the others is not worked out.
      If(active,()=>{
        const at=early?p:p.toVar()
        // ShadowNode's frustum permits negative Z. A projected sample
        // behind the far plane or outside the image has weight zero.
        const valid=at.x.greaterThanEqual(0).and(at.x.lessThanEqual(1))
          .and(at.y.greaterThanEqual(0)).and(at.y.lessThanEqual(1)).and(at.z.lessThanEqual(1))
        If(valid,()=>{light.assign((early??filter(at))())})
      })
      return light
    })()
  }
  return ()=>{
    if(own)map.setupShadowFilter=setup
    else delete map.setupShadowFilter
  }
}
