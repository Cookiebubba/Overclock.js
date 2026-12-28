import {FloatType,NearestFilter,NoColorSpace,RedFormat,StorageTexture} from "../../node_modules/three/build/three.webgpu.js"
import {THINNED} from './contact-integral.js'
import {pipelineAhead} from './pipeline-ahead.js'

const {first,levels}=THINNED,GROUP=8,BLOCK=GROUP<<first
export const thinCode=`
@group(0) @binding(0) var depth: texture_depth_2d;
${Array.from({length:levels},(_,i)=>`@group(0) @binding(${1+i}) var thin${i}: texture_storage_2d<r32float,write>;`).join('\n')}
fn middle(block: vec2u, size: u32) -> vec4f {
  let last = vec2u(textureDimensions(depth))-1u;
  return vec4f(textureLoad(depth,min(block*size+size/2u,last),0));
}
@compute @workgroup_size(${GROUP},${GROUP}) fn thin(@builtin(global_invocation_id) id: vec3u) {
${Array.from({length:levels},(_,i)=>`  if (all((id.xy & vec2u(${(1<<i)-1}u)) == vec2u(0u))) { textureStore(thin${i},id.xy >> vec2u(${i}u),middle(id.xy >> vec2u(${i}u),${1<<first+i}u)); }`).join('\n')}
}`

const describe=device=>({layout:'auto',compute:{module:device.createShaderModule({label:'Contact depth',code:thinCode}),entryPoint:'thin'}})
export const thinSize=(width,height)=>[Math.ceil(width/BLOCK)*GROUP,Math.ceil(height/BLOCK)*GROUP]

export function contactDepth(renderer){
  const {backend}=renderer,{device}=backend,step=pipelineAhead(device,'Contact depth',describe)
  function picture(width,height){
    const t=new StorageTexture(width,height)
    t.name='Contact depth';t.type=FloatType;t.format=RedFormat;t.colorSpace=NoColorSpace
    t.magFilter=t.minFilter=NearestFilter
    t.generateMipmaps=false;t.mipmapsAutoUpdate=false
    // Three takes the number of levels from this list. Nothing is uploaded.
    t.mipmaps=Array.from({length:levels},(_,i)=>({width:width>>i,height:height>>i}))
    return t
  }
  let map=picture(GROUP,GROUP),group=null,seen=null
  return {
    get map(){return map},
    // depth: a texture of the scene's depth. Returns whether `map` is a new one.
    update(depth){
      const source=backend.get(depth).texture
      if(!source)return false
      const [width,height]=thinSize(source.width,source.height),grown=map.image.width!==width||map.image.height!==height
      if(grown){map.dispose();map=picture(width,height)}
      if(seen!==source||grown){
        renderer.initTexture(map)
        const target=backend.get(map).texture
        group=device.createBindGroup({label:'Contact depth',layout:step.pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:source.createView({aspect:'depth-only'})},
          ...Array.from({length:levels},(_,i)=>({binding:1+i,resource:target.createView({baseMipLevel:i,mipLevelCount:1})}))]})
        seen=source
      }
      const encoder=device.createCommandEncoder({label:'Contact depth'}),pass=encoder.beginComputePass({label:'Contact depth'})
      pass.setPipeline(step.pipeline)
      pass.setBindGroup(0,group)
      pass.dispatchWorkgroups(width/GROUP,height/GROUP)
      pass.end()
      device.queue.submit([encoder.finish()])
      return grown
    },
    dispose(){map.dispose();group=seen=null}
  }
}
