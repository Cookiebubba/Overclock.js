// meshoptimizer built from its source to one Wasm module with SIMD128
// (tools/engine/meshopt-core, a pinned copy; `node
// tools/engine/meshopt-core/build.js` writes ./meshopt.wasm, which is
// committed). What the cluster DAG builder needs of it, and the one call
// the npm package does not carry: partitionClusters.
// Positions are three floats a vertex everywhere.
export const meshoptModule=()=>new URL('./meshopt.wasm',import.meta.url)
export const SIMPLIFY={LockBorder:1,Sparse:2,ErrorAbsolute:4,Prune:8,Regularize:16,Permissive:32,RegularizeLight:64,PreserveFolds:128,ErrorClamped:256}

export function meshoptCore(bytes){
  const x=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
  x.__wasm_call_ctors()
  // The module's heap is a stack (sbrk up, sbrk back): a call takes its
  // room above the mark and gives all of it back.
  const mark=()=>x.sbrk(0),back=to=>{x.sbrk(to-x.sbrk(0))}
  const room=bytes=>{
    const p=x.sbrk(bytes)
    if(p===-1)throw Error('meshoptimizer is out of memory')
    return p
  }
  const put=a=>{
    const p=room(a.byteLength)
    new Uint8Array(x.memory.buffer,p,a.byteLength).set(new Uint8Array(a.buffer,a.byteOffset,a.byteLength))
    return p
  }
  const words=(p,n)=>new Uint32Array(x.memory.buffer,p,n).slice()
  return {
    // For each vertex, the first vertex at its position.
    remap(positions){
      const m=mark(),n=positions.length/3,out=room(n*4)
      x.meshopt_generatePositionRemap(out,put(positions),n,12)
      const result=words(out,n)
      back(m)
      return result
    },
    // Clusters of at most maxVertices and maxTriangles; minTriangles <
    // maxTriangles lets one end early at a better boundary. records holds
    // four words a cluster: where its vertices start, where its triangles
    // start (bytes of local indices), and the count of each.
    meshlets(indices,positions,maxVertices,maxTriangles,minTriangles=maxTriangles,split=2){
      const m=mark(),bound=x.meshopt_buildMeshletsBound(indices.length,maxVertices,minTriangles)
      const records=room(bound*16),vertices=room(indices.length*4),triangles=room(indices.length)
      const count=x.meshopt_buildMeshletsFlex(records,vertices,triangles,put(indices),indices.length,put(positions),positions.length/3,12,maxVertices,minTriangles,maxTriangles,0,split)
      const r=words(records,count*4),last=count?(count-1)*4:0
      const result={count,records:r,vertices:words(vertices,count?r[last]+r[last+2]:0),
        triangles:new Uint8Array(x.memory.buffer,triangles,count?r[last+1]+r[last+3]*3:0).slice()}
      back(m)
      return result
    },
    // Groups of about `target` clusters that share the most vertices
    // (`indices` holds each cluster's vertex indices one after another,
    // `counts` how many each has); with positions, clusters that share
    // none still group with what is near. Returns each cluster's group.
    partition(indices,counts,positions,vertexCount,target){
      const m=mark(),out=room(counts.length*4)
      const groups=x.meshopt_partitionClusters(out,put(indices),indices.length,put(counts),counts.length,positions?put(positions):0,vertexCount,positions?12:0,target)
      const result={groups,of:words(out,counts.length)}
      back(m)
      return result
    },
    // attributes: `attributeCount` floats a vertex, each with a weight;
    // lock: a byte a vertex. Returns the new indices, the error, and the
    // positional part of it (no attribute terms).
    simplify(indices,positions,attributes,attributeCount,weights,lock,target,targetError,options){
      const m=mark(),out=room(indices.length*4),error=room(4)
      const n=x.meshopt_simplifyWithAttributes(out,put(indices),indices.length,put(positions),positions.length/3,12,
        attributeCount?put(attributes):0,attributeCount*4,attributeCount?put(Float32Array.from(weights)):0,attributeCount,lock?put(lock):0,target,targetError,options,error)
      const result=[words(out,n),new Float32Array(x.memory.buffer,error,1)[0],x.meshopt_simplifyPositionError()]
      back(m)
      return result
    },
    // The sphere around points, or around spheres when radii are given.
    sphere(positions,radii=null){
      const m=mark(),out=room(48)
      x.meshopt_computeSphereBounds(out,put(positions),positions.length/3,12,radii?put(radii):0,radii?4:0)
      const result=Array.from(new Float32Array(x.memory.buffer,out,4))
      back(m)
      return result
    },
  }
}

let pending
export const browserMeshoptCore=()=>pending??=fetch(meshoptModule()).then(async r=>{
  if(!r.ok)throw Error('Missing meshoptimizer module')
  return meshoptCore(await r.arrayBuffer())
})
