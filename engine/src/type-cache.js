// r180 expression types can depend on the shader stage, flow cache and
// context. Only cache resolved, output-independent queries during WGSL
// generation. Never share answers between builders or modify prototypes.
export function collectTypes(builder,stats){
  const changed=[]
  let hits=0,misses=0
  for(const node of builder.nodes){
    if(!(node.isOperatorNode||node.isMathNode||node.isSplitNode)||
       Object.hasOwn(node,'getNodeType')||!Object.isExtensible(node))continue
    const original=node.getNodeType
    let stage,context,cache,type
    const infer=function(b,output){
      if(b!==builder||b.buildStage!=='generate'||output!=null)return original.apply(this,arguments)
      if(type&&stage===b.shaderStage&&cache===b.cache&&context===b.context){
        hits++
        return type
      }
      const value=original.apply(this,arguments)
      if(value&&value!=='void'){
        misses++
        stage=b.shaderStage
        cache=b.cache
        context=b.context
        type=value
      }
      return value
    }
    Object.defineProperty(node,'getNodeType',{configurable:true,writable:true,value:infer})
    changed.push(node)
  }
  return ()=>{
    for(const node of changed)delete node.getNodeType
    stats.typeHits+=hits
    stats.typeMisses+=misses
  }
}

// WGSLNodeBuilder r180 names anonymous matrix buffers after a process-wide
// node ID. Use a local name for each distinct matrix node in this builder.
// Only our fixed imported copies opt in. Shader sharing never aliases the
// underlying arrays, changes their binding slots or visits custom uniforms.
export function nameTierMatrices(builder){
  const array=builder.object?.instanceMatrix?.array
  if(!array||!builder.object.userData.sharedTierLayout||!builder.getUniformFromNode)return
  const get=builder.getUniformFromNode,names=new Map()
  builder.getUniformFromNode=function(node,type,stage,name){
    if(type==='buffer'&&node.value===array&&!name){
      if(!names.has(node))names.set(node,'wardTierMatrix'+names.size)
      name=names.get(node)
    }
    return get.call(this,node,type,stage,name)
  }
}

export function typeCache(renderer,settings,stats){
  const b=renderer.backend,create=b.createNodeBuilder
  stats.typeHits=stats.typeMisses=0
  if(!b.isWebGPUBackend||!create)return
  b.createNodeBuilder=function(...args){
    const builder=create.apply(this,args)
    if(settings.sharedTierLayout)nameTierMatrices(builder)
    if(!settings.typeCache||!builder.material)return builder
    const build=builder.build,stage=builder.setBuildStage
    builder.build=function(...args){
      let release
      this.setBuildStage=function(value){
        if(value==='generate'&&!release)release=collectTypes(this,stats)
        return stage.call(this,value)
      }
      try{return build.apply(this,args)}
      finally{
        this.setBuildStage=stage
        release?.()
      }
    }
    return builder
  }
}
