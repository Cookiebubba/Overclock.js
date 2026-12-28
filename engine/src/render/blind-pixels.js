// A draw that writes nothing but its depth goes through its pixel program all
// the same, and the compiler goes through it first: for the ground of a
// landscape in a shadow map that is 270,000 letters of colours nobody will see.
//
// Such a program matters only if it decides that a pixel is left out, or how
// deep it lies. One that does neither is not handed on here. Pipelines without
// any colour get none, and those that sit in a pass with colours they must not
// touch get an empty one. What stands in the maps and in the depth is the same.
const DECIDES=/\bdiscard\b|\b(frag_depth|sample_mask|textureStore|read_write)\b|\batomic/

export function blindPixels(device){
  const texts=new WeakMap(),idle=new WeakMap(),undo=[],stats={left:0}
  let make=null,empty=null
  function wrap(name,change){
    const was=device[name]
    if(!was)return
    const own=Object.hasOwn(device,name),put=change(was.bind(device))
    device[name]=put
    undo.push(()=>{if(device[name]===put){if(own)device[name]=was;else delete device[name]}})
  }
  wrap('createShaderModule',call=>{
    make=call
    return d=>{const module=call(d);texts.set(module,d?.code);return module}
  })
  function decidesNothing(module){
    if(!idle.has(module)){
      const code=texts.get(module)
      idle.set(module,typeof code==='string'&&!DECIDES.test(code))
    }
    return idle.get(module)
  }
  // (With layout 'auto' the bind groups follow from the program.)
  const blind=d=>d.fragment&&d.depthStencil&&d.layout!=='auto'&&!d.multisample?.alphaToCoverageEnabled&&
    [...d.fragment.targets??[]].every(t=>!t||t.writeMask===0)&&decidesNothing(d.fragment.module)
  function less(d){
    if(!blind(d))return d
    stats.left++
    const {fragment,...rest}=d,targets=[...fragment.targets??[]].map(t=>t&&{format:t.format,writeMask:0})
    if(!targets.length)return rest
    empty??=make({label:'nothing',code:'@fragment fn main() {}'})
    return {...rest,fragment:{module:empty,entryPoint:'main',targets}}
  }
  for(const name of ['createRenderPipeline','createRenderPipelineAsync'])wrap(name,call=>d=>call(less(d)))
  return {stats,dispose(){for(const f of undo.splice(0).reverse())f()}}
}
