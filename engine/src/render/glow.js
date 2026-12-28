import {HalfFloatType,QuadMesh,RendererUtils,StorageTexture,Vector2} from "../../node_modules/three/build/three.webgpu.js"
import {passTexture} from "../../node_modules/three/build/three.tsl.js"
import {pipelineAhead} from './pipeline-ahead.js'

const RADII=[6,10,14,18,22],SHARES=[1,.8,.6,.4,.2],GROUP=8,STRIDE=256
const number=x=>Number.isInteger(x)?x+'.0':String(x)

// Three's weights. Two texels beside each other are one read between them.
export function glowTaps(radius){
  const sigma=radius/3,weight=i=>i<radius?.39894*Math.exp(-.5*i*i/(sigma*sigma))/sigma:0,taps=[]
  for(let i=1;i<radius;i+=2){
    const a=weight(i),b=weight(i+1)
    taps.push({offset:(i*a+(i+1)*b)/(a+b),weight:a+b})
  }
  return {middle:weight(0),taps}
}

export const glowBlur=radius=>{
  const {middle,taps}=glowTaps(radius),read=at=>`textureSampleLevel(source,between,${at},0.0).rgb`
  return `
struct Way { size: vec2f, step: vec2f }
@group(0) @binding(0) var<uniform> way: Way;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var between: sampler;
@group(0) @binding(3) var made: texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(${GROUP},${GROUP}) fn blur(@builtin(global_invocation_id) id: vec3u) {
  let at = (vec2f(id.xy)+0.5)/way.size;
  var sum = ${read('at')}*${number(middle)};
${taps.map(({offset,weight})=>`  sum += (${read(`at+way.step*${number(offset)}`)}+${read(`at-way.step*${number(offset)}`)})*${number(weight)};`).join('\n')}
  textureStore(made,id.xy,vec4f(sum,1.0));
}`
}

const LEVELS=RADII.map((r,i)=>i)
export const glowSum=`
@group(0) @binding(0) var<uniform> shares: array<vec4f,${RADII.length}>;
@group(0) @binding(1) var between: sampler;
@group(0) @binding(2) var made: texture_storage_2d<rgba16float,write>;
${LEVELS.map(i=>`@group(0) @binding(${3+i}) var level${i}: texture_2d<f32>;`).join('\n')}
@compute @workgroup_size(${GROUP},${GROUP}) fn gather(@builtin(global_invocation_id) id: vec3u) {
  let at = (vec2f(id.xy)+0.5)/vec2f(textureDimensions(made));
  textureStore(made,id.xy,${LEVELS.map(i=>`textureSampleLevel(level${i},between,at,0.0)*shares[${i}]`).join('+')});
}`

// What each size counts for, as three has it: `radius` turns the row round.
export function glowShares(strength,radius,tints){
  const out=new Float32Array(4*RADII.length)
  SHARES.forEach((share,i)=>{
    const all=(share+(1.2-share-share)*radius)*strength,{x,y,z}=tints[i]
    out.set([all*x,all*y,all*z,all],4*i)
  })
  return out
}

function glowSteps(renderer){
  const {backend}=renderer,{device}=backend
  const step=(name,entryPoint,code)=>pipelineAhead(device,name,d=>({layout:'auto',compute:{module:d.createShaderModule({label:name,code}),entryPoint}}))
  const blurs=RADII.map(r=>step('Bloom blur '+r,'blur',glowBlur(r))),sum=step('Bloom sum','gather',glowSum)
  let own=[],list=null,seen=null,into=null,shares=null,ways=null,said=''
  function forget(){
    for(const one of own)one.destroy()
    own=[];list=seen=into=shares=ways=null;said=''
  }
  // bright: the card's texture. picture: the one the sum goes to. It is also
  // where the first blur across leaves what the one down reads.
  function build(bright,picture){
    forget()
    seen=bright;into=picture
    const sizes=RADII.map((r,i)=>[bright.width>>i,bright.height>>i]),smooth=device.createSampler({label:'Bloom',magFilter:'linear',minFilter:'linear'})
    const texture=(name,size)=>{const t=device.createTexture({label:'Bloom '+name,size,format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING});own.push(t);return t}
    const buffer=(name,size)=>{const b=device.createBuffer({label:'Bloom '+name,size,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});own.push(b);return b}
    const across=sizes.map((s,i)=>i?texture('across '+i,s):picture),down=sizes.map((s,i)=>texture('down '+i,s))
    ways=buffer('ways',2*RADII.length*STRIDE)
    shares=buffer('shares',16*RADII.length)
    const numbers=new Float32Array(2*RADII.length*STRIDE/4)
    list=[]
    const add=(pipeline,size,entries)=>list.push({pipeline,x:Math.ceil(size[0]/GROUP),y:Math.ceil(size[1]/GROUP),
      group:device.createBindGroup({label:'Bloom',layout:pipeline.getBindGroupLayout(0),entries})})
    sizes.forEach((size,i)=>{
      const blur=(from,to,turn)=>{
        const at=(2*i+turn)*STRIDE
        numbers.set([...size,turn?0:1/size[0],turn?1/size[1]:0],at/4)
        add(blurs[i].pipeline,size,[{binding:0,resource:{buffer:ways,offset:at,size:16}},{binding:1,resource:from.createView()},{binding:2,resource:smooth},{binding:3,resource:to.createView()}])
      }
      blur(i?down[i-1]:bright,across[i],0)
      blur(across[i],down[i],1)
    })
    add(sum.pipeline,sizes[0],[{binding:0,resource:{buffer:shares}},{binding:1,resource:smooth},{binding:2,resource:picture.createView()},
      ...down.map((t,i)=>({binding:3+i,resource:t.createView()}))])
    device.queue.writeBuffer(ways,0,numbers)
  }
  return {
    run(bright,picture,strength,radius,tints){
      const source=backend.get(bright).texture
      // Nothing has been drawn yet: a picture that is only gone through.
      if(!source)return
      if(!backend.get(picture).texture)renderer.initTexture(picture)
      const target=backend.get(picture).texture
      if(seen!==source||into!==target)build(source,target)
      let now=strength+' '+radius
      for(const {x,y,z} of tints)now+=` ${x} ${y} ${z}`
      if(now!==said){device.queue.writeBuffer(shares,0,glowShares(strength,radius,tints));said=now}
      const encoder=device.createCommandEncoder({label:'Bloom'}),pass=encoder.beginComputePass({label:'Bloom'})
      for(const {pipeline,group,x,y} of list){
        pass.setPipeline(pipeline)
        pass.setBindGroup(0,group)
        pass.dispatchWorkgroups(x,y)
      }
      pass.end()
      device.queue.submit([encoder.finish()])
    },
    dispose:forget
  }
}

const quad=new QuadMesh(),extent=new Vector2()
let state

// Three's node in this form. Bloom: BloomNode or what is made from it.
export const steppedGlow=Bloom=>class extends Bloom{
  constructor(...given){
    super(...given)
    this.steps=null
    this.picture=new StorageTexture(1,1)
    this.picture.name='Bloom'
    this.picture.type=HalfFloatType
    this.picture.generateMipmaps=false
    this.threes=this._textureOutput
    this._textureOutput=passTexture(this,this.picture)
  }
  setup(builder){
    if(builder.renderer.backend?.isWebGPUBackend)this.steps??=glowSteps(builder.renderer)
    // Cards that only know WebGL draw it as three does.
    else this._textureOutput=this.threes
    return super.setup(builder)
  }
  updateBefore(frame){
    if(!this.steps)return super.updateBefore(frame)
    const {renderer}=frame,{width,height}=renderer.getDrawingBufferSize(extent)
    this.setSize(width,height)
    const bright=this._renderTargetBright
    this.picture.setSize(bright.width,bright.height)
    state=RendererUtils.resetRendererState(renderer,state)
    renderer.setRenderTarget(bright)
    quad.material=this._highPassFilterMaterial
    quad.name='Bloom [ High Pass ]'
    quad.render(renderer)
    RendererUtils.restoreRendererState(renderer,state)
    this.steps.run(bright.texture,this.picture,this.strength.value,this.radius.value,this.bloomTintColors)
  }
  dispose(){
    this.steps?.dispose()
    this.steps=null
    this.picture.dispose()
    super.dispose()
  }
}
