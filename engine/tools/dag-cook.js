import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {deflateSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {resolve,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readGlb} from '../src/scene/glb.js'
import {packMesh,readDag,readField,splitDag,pageLayout,sceneCore,sceneModule,CLUSTER_WORDS} from '../src/scene/dag.js'
import {cookMesh} from './engine/scene-host.js'
import {cookLiquids} from '../src/liquid-cook.js'
import {liquidModule} from '../src/liquid-sim.js'

// Static triangles and flat material factors from a GLB. Use cookSkins
// for images and rigs. openScene reads this package at runtime.
// Use an empty output directory for publishing. Re-cooking replaces the
// hierarchy and manifest but leaves older content-addressed files alone.
//   scene.json   manifest: materials, meshes, pages, instances
//   scene.hier   every mesh's cluster records, always resident
//   pages/*.bin  one deflated, plane-filtered page each, named by content
export function cookScene(file,dir,mode,{voxel=0.25,fieldMax=160,liquids=null,liquidTable:table=null}={}){
  const start=performance.now()
  const bytes=readFileSync(file)
  const glb=readGlb(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))
  const core=sceneCore(readFileSync(sceneModule(true)))
  const hier=[],meshes=[],files=new Map()
  let offset=0,coreMs=0,plainBytes=0,packedBytes=0,fieldMs=0,fieldBytes=0,fieldPacked=0
  for(const m of glb.meshes){
    if(!m.indices.length){meshes.push(null);continue}
    const t=performance.now()
    const words=cookMesh(m,mode)
    const {hierarchy,pages}=splitDag(words)
    const packed=pages.map(p=>core.encodePage(p))
    coreMs+=performance.now()-t
    const dag=readDag(hierarchy),{blocks}=pageLayout(dag)
    let leaves=0,all=0
    for(let i=0;i<dag.count;i++){
      const b=i*CLUSTER_WORDS,n=dag.clusters[b+21]
      all+=n
      if(dag.clusters[b+19]===0xffffffff)leaves+=n
    }
    const list=pages.map((p,i)=>{
      const plain=Buffer.from(p.buffer,p.byteOffset,p.byteLength)
      const body=deflateSync(Buffer.from(packed[i].buffer,packed[i].byteOffset,packed[i].byteLength),{level:9})
      const hash=createHash('sha256').update(plain).digest('hex')
      const name='pages/'+hash.slice(0,20)+'.bin'
      files.set(name,body)
      plainBytes+=plain.length;packedBytes+=body.length
      return {file:name,bytes:plain.length,packed:body.length,blocks:blocks[i],hash}
    })
    // The distance field of the same triangles (field.rs), one file.
    const t1=performance.now()
    const fieldWords=core.field(packMesh(m),voxel,fieldMax),fd=readField(fieldWords)
    fieldMs+=performance.now()-t1
    const fieldPlain=Buffer.from(fieldWords.buffer,fieldWords.byteOffset,fieldWords.byteLength),fieldBody=deflateSync(fieldPlain,{level:9})
    const fieldHash=createHash('sha256').update(fieldPlain).digest('hex')
    files.set('fields/'+fieldHash.slice(0,20)+'.bin',fieldBody)
    fieldBytes+=fieldPlain.length;fieldPacked+=fieldBody.length
    const field={file:'fields/'+fieldHash.slice(0,20)+'.bin',bytes:fieldPlain.length,packed:fieldBody.length,hash:fieldHash,
      dims:fd.dims,voxel:fd.voxel,origin:fd.origin,range:fd.range,unsigned:fd.unsigned}
    meshes.push({name:m.name,slots:m.materials?[...new Set(m.materials)].sort((a,b)=>a-b):[0],field,hier:[offset,hierarchy.length],clusters:dag.count,groups:dag.groupErr.length,levels:dag.levels,pages:list,
      triangles:m.indices.length/3,leaves,stored:all,step:dag.step})
    hier.push(Buffer.from(hierarchy.buffer,hierarchy.byteOffset,hierarchy.byteLength))
    offset+=hierarchy.length
  }
  const blob=Buffer.concat(hier)
  const live=glb.instances.filter(i=>meshes[i.mesh])
  const sum=k=>live.reduce((s,i)=>s+meshes[i.mesh][k],0)
  // Liquids (src/liquid-cook.js): the bed from these meshes as placed, each
  // region run to rest, one deflated file each.
  let liquidMs=0
  const pools=[]
  if(liquids?.length){
    const t2=performance.now()
    const cooked=cookLiquids(liquids,{meshes:glb.meshes,instances:live,table,core:(({memory,alloc,step})=>({memory,alloc,step}))(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(fileURLToPath(liquidModule)))).exports)})
    liquidMs=performance.now()-t2
    for(const c of cooked){
      const plain=Buffer.from(c.bytes.buffer,c.bytes.byteOffset,c.bytes.byteLength),body=deflateSync(plain,{level:9})
      const hash=createHash('sha256').update(plain).digest('hex'),name='liquids/'+hash.slice(0,20)+'.bin'
      files.set(name,body)
      pools.push({name:c.name,file:name,bytes:plain.length,packed:body.length,hash,grid:c.grid,live:c.live,report:c.report})
    }
  }
  const manifest={version:2,source:{file:basename(file),bytes:bytes.length},
    hierarchy:{file:'scene.hier',words:offset,sha256:createHash('sha256').update(blob).digest('hex')},
    bytes:{hierarchy:blob.length,pages:plainBytes,packed:packedBytes,fields:fieldBytes,fieldsPacked:fieldPacked},
    placed:{triangles:sum('triangles'),clusters:sum('clusters')},
    unique:{triangles:meshes.reduce((s,m)=>s+(m?.triangles??0),0),stored:meshes.reduce((s,m)=>s+(m?.stored??0),0),
      pages:meshes.reduce((s,m)=>s+(m?.pages.length??0),0)},
    coreMs:Math.round(coreMs),fieldMs:Math.round(fieldMs),fieldVoxel:voxel,cookMs:Math.round(performance.now()-start),
    ...(pools.length?{liquids:pools,liquidMs:Math.round(liquidMs)}:{}),
    materials:glb.materials,meshes,instances:live.map(i=>({mesh:i.mesh,name:i.name,matrix:i.matrix.map(Math.fround)}))}
  if(dir){
    for(const sub of ['/pages','/fields','/liquids'])mkdirSync(dir+sub,{recursive:true})
    for(const [name,body] of files)writeFileSync(dir+'/'+name,body)
    writeFileSync(dir+'/scene.hier',blob)
    writeFileSync(dir+'/scene.json',JSON.stringify(manifest))
  }
  return manifest
}
if(resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){
  // node tools/dag-cook.js <glb> <dir> [liquids.json]: the third names a JSON list of liquid regions (src/liquid-cook.js cookLiquids).
  if(!process.argv[2]||!process.argv[3])throw Error('Usage: node tools/dag-cook.js model.glb output-directory [liquids.json]')
  const m=cookScene(process.argv[2],process.argv[3],undefined,
    process.argv[4]?{liquids:JSON.parse(readFileSync(process.argv[4],'utf8'))}:{})
  const {meshes,instances,materials,...rest}=m
  console.log(rest,meshes.length+' meshes',instances.length+' instances',materials.length+' materials')
}
