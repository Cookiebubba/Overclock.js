import {pipelineAhead,pipelineNow} from './pipeline-ahead.js'

// Shadow matrices map world points to [0,1]. Texture rows run down.
// Only a lateral, whole-texel translation preserves cached depths.
export function shadowShift(previous,current,width,height){
  const a=previous.elements,b=current.elements
  for(let i=0;i<16;i++)if(i!==12&&i!==13&&!(Math.abs(a[i]-b[i])<=1e-13))return null
  const u=(b[12]-a[12])*width,v=(a[13]-b[13])*height
  const dx=Math.round(u),dy=Math.round(v)
  if(!(Math.abs(u-dx)<1e-6&&Math.abs(v-dy)<1e-6)||(!dx&&!dy))return null
  const w=width-Math.abs(dx),h=height-Math.abs(dy)
  if(w<=0||h<=0||w*h<width*height*.65)return null
  // In clip coordinates, inset by two pixels for raster rounding and
  // casters touching the old frustum boundary.
  const x=2/width,y=2/height
  return {dx,dy,pixels:w*h,left:-1+(Math.max(dx,0)+2)*x,right:1+(Math.min(dx,0)-2)*x,
    bottom:-1+(Math.max(-dy,0)+2)*y,top:1+(Math.min(-dy,0)-2)*y}
}

// An instance list may omit a caster only during the static refill and
// only if the retained region contains its entire projected footprint.
const regions=new WeakMap()
export const shadowRegion=camera=>regions.get(camera)
export function refillShadow(camera,region,draw){
  regions.set(camera,region)
  try{return draw()}finally{regions.delete(camera)}
}

// Which casters a kept map is drawing right now, 'static' or 'moving', by
// its camera. A draw list can leave out the others.
export const shadowPass=new WeakMap()
// Those of them whose map is drawn whole and then stays until something in
// it changes: it neither follows the eye nor is brought up to date piece by
// piece. Its price is paid once, so it can hold more.
export const shadowStays=new WeakSet()
// Those whose map is brought up to date piece by piece.
// A draw into one is of another piece than the draw before it.
export const shadowPieces=new WeakSet()
// The tile of them that is being drawn right now. One with `fine` set does not
// give way to how much there is in it.
export const shadowTiles=new WeakMap()
// A map in which nothing moves but what sways in the wind is not drawn anew in
// every frame (shadow-rest.js). By its camera, the last frame in which it was
// asked for and did as it was, and while it is drawn what says for how many frames
// from now: of a wind and the like, by what it says of how far it has come (`sways`
// in wind.js).
export const shadowResting=new WeakMap()
export const shadowLead=new WeakMap()
export const leadOf=(camera,sways)=>shadowLead.get(camera)?.(sways)??0
// By the camera of the eye, how many times coarser than asked for everything
// in its picture is, because there is so much in it (src/virtual). Its
// shadows are no finer.
export const shownCoarser=new WeakMap()
// By the camera of a map, what it will look at when it is drawn next:
// (renderer, visit) sets the camera as each pass will find it, calls
// visit(width, height) and puts it back. For whoever has to get ready for all
// views of a frame at once (src/virtual). A guess: the draw decides anew.
export const shadowAhead=new WeakMap()

export function retainedSphere(region,clip){
  const m=clip.elements
  const sx=Math.hypot(m[0],m[4],m[8]),sy=Math.hypot(m[1],m[5],m[9])
  return ({center:p,radius:r})=>{
    const x=m[0]*p.x+m[4]*p.y+m[8]*p.z+m[12],y=m[1]*p.x+m[5]*p.y+m[9]*p.z+m[13]
    return x-r*sx>=region.left&&x+r*sx<=region.right&&y-r*sy>=region.bottom&&y+r*sy<=region.top
  }
}

// WebGPU depth copies cover a complete subresource. Shift the saved
// static depth in one render pass and clear the newly exposed
// strips. The source never contains a mover from an earlier frame.
const scrolling=format=>['Translate static shadow, '+format,device=>{
  const module=device.createShaderModule({label:'Translate static shadow',code:`
    @group(0) @binding(0) var depth:texture_depth_2d;
    @group(0) @binding(1) var<uniform> shift:vec2i;
    @vertex fn triangle(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
      let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
      return vec4f(uv*2.-1.,0.,1.);
    }
    @fragment fn shiftShadow(@builtin(position) p:vec4f)->@builtin(frag_depth) f32{
      let q=vec2i(p.xy)-shift;
      if(any(q<vec2i(0))||any(q>=vec2i(textureDimensions(depth)))){return 1.;}
      return textureLoad(depth,q,0);
    }`})
  return {layout:'auto',vertex:{module,entryPoint:'triangle'},fragment:{module,entryPoint:'shiftShadow',targets:[]},
    depthStencil:{format,depthWriteEnabled:true,depthCompare:'always'}}
},'Render']
export const scrollerAhead=(device,format)=>pipelineAhead(device,...scrolling(format))
export function shadowScroller(device,{live,saved}){
  const pipeline=pipelineNow(device,...scrolling(live[1].format))
  const shift=device.createBuffer({size:8,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
    {binding:0,resource:saved[1].createView()},{binding:1,resource:{buffer:shift}}]})
  const target={label:'Translate static shadow',
    colorAttachments:[],
    depthStencilAttachment:{view:live[1].createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}}
  return {
    translate({dx,dy}){
      device.queue.writeBuffer(shift,0,new Int32Array([dx,dy]))
      const encoder=device.createCommandEncoder()
      const pass=encoder.beginRenderPass(target)
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,group)
      pass.draw(3)
      pass.end()
      device.queue.submit([encoder.finish()])
    },
    dispose(){shift.destroy()}
  }
}
