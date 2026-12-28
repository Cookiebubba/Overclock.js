// Pictures that say where something is: masks painted by hand, and marks that
// are pressed in while a game runs. The shaders read them as they are. What
// one holds between two corners of a triangle would be missed, though: a
// footprint in the middle of a large flat field. So the least and the most in
// every piece of it are kept on the card, for pieces of two texels up to all of
// it (rangeOf), and how steep it gets there (steepestOf). Plain code has a copy to
// ask (pictureIn).
import {DataTexture,DataUtils,HalfFloatType,FloatType,LinearFilter,LinearMipmapLinearFilter,NearestFilter,NearestMipmapNearestFilter,NoColorSpace,RGFormat,RepeatWrapping,MirroredRepeatWrapping} from "../../node_modules/three/build/three.webgpu.js"
import {reserveTexture} from '../render/three-adapter.js'

export const repeats=map=>[RepeatWrapping,MirroredRepeatWrapping].includes(map.wrapS)
export const sizeOf=map=>[map.image?.width??1,map.image?.height??1]
// From afar many of its texels lie in a pixel, so it needs smaller copies of
// itself. What the card draws on has to be made with them.
export function forMask(map){
  if(!map.isTexture)return map
  if(map.type===FloatType)throw Error(`The mask picture "${map.name}" holds full floats, which are not blended between texels: give half floats or bytes`)
  if(map.generateMipmaps||map.mipmaps?.length>1)return map
  if(map.isRenderTargetTexture||map.isStorageTexture){console.warn(`The mask picture "${map.name}" has no smaller copies of itself (generateMipmaps) and will flicker from afar`);return map}
  map.dispose();Object.assign(map,{generateMipmaps:true,minFilter:LinearMipmapLinearFilter,magFilter:LinearFilter,needsUpdate:true})
  return map
}

const WGSL=`
override channel: u32=0;
override first: bool=true;
override steps: bool=false;
override wraps: bool=false;
override shrink: u32=2;
@group(0) @binding(0) var above: texture_2d<f32>;
fn value(x: i32, y: i32, size: vec2i) -> f32 {
  let p=select(clamp(vec2i(x,y),vec2i(0),size-1),(vec2i(x,y)+size)%size,wraps);
  let v=textureLoad(above,p,0);
  return v[channel];
}
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u)*4.0-1.0,f32(i >> 1u)*4.0-1.0,0.0,1.0); }
@fragment fn both(@builtin(position) at: vec4f) -> @location(0) vec2f {
  // Of an odd number of texels some lie in two pieces.
  let size=textureDimensions(above); let to=max(size/shrink,vec2u(1u)); let p=vec2u(at.xy);
  let a=p*size/to; let b=min(((p+1u)*size+to-1u)/to,size);
  if(steps){
    // The largest step from one texel to the next, across and down.
    var most=vec2f(0);
    for(var y=a.y;y<b.y;y++){for(var x=a.x;x<b.x;x++){
      if(first){
        let i=i32(x); let j=i32(y); let s=vec2i(size); let v=value(i,j,s);
        most=max(most,vec2f(max(abs(value(i+1,j,s)-v),abs(value(i-1,j,s)-v)),max(abs(value(i,j+1,s)-v),abs(value(i,j-1,s)-v))));
      }else{most=max(most,textureLoad(above,vec2u(x,y),0).xy);}
    }}
    return most;
  }
  var out=vec2f(1e30,-1e30);
  for(var y=a.y;y<b.y;y++){for(var x=a.x;x<b.x;x++){
    let v=textureLoad(above,vec2u(x,y),0);
    if(first){out=vec2f(min(out.x,v[channel]),max(out.y,v[channel]));}else{out=vec2f(min(out.x,v.x),max(out.y,v.y));}
  }}
  return out;
}`
const makers=new WeakMap()
function pipeline(device,constants){
  const made=makers.get(device)??makers.set(device,{module:device.createShaderModule({label:'layered pictures',code:WGSL}),all:new Map()}).get(device),key=JSON.stringify(constants)
  if(!made.all.has(key))made.all.set(key,device.createRenderPipeline({label:'layered pictures',layout:'auto',vertex:{module:made.module,entryPoint:'corner'},fragment:{module:made.module,entryPoint:'both',constants,targets:[{format:'rg16float'}]}}))
  return made.all.get(key)
}

// The least and the most of one channel. Its finest level has half as many
// texels each way as the picture. refresh(): when the picture is another.
export const rangeOf=(renderer,picture,channel=0)=>piecesOf(renderer,picture,{name:'layered least and most',shrink:2,first:{channel},rest:{first:0}})
// The largest step from any texel to the next one, across and down. Its finest
// level has a quarter as many texels each way.
export const steepestOf=(renderer,picture,channel=0)=>piecesOf(renderer,picture,{name:'layered steepest',shrink:4,first:{channel,steps:1,shrink:4,wraps:picture.wrapS===RepeatWrapping?1:0},rest:{first:0,steps:1}})
function piecesOf(renderer,picture,{name,shrink,first,rest}){
  const {device}=renderer.backend
  let map=null,size=null,made=null
  function refresh(){
    renderer.initTexture(picture)
    const source=renderer.backend.get(picture).texture,[w,h]=[source.width,source.height]
    if(!map||size[0]!==w||size[1]!==h){
      if(map)throw Error('A picture that says where a layer is keeps its size')
      size=[w,h]
      Object.assign(map=new DataTexture(null,Math.max(1,Math.floor(w/shrink)),Math.max(1,Math.floor(h/shrink)),RGFormat,HalfFloatType),{name,colorSpace:NoColorSpace,wrapS:picture.wrapS,wrapT:picture.wrapT,minFilter:NearestMipmapNearestFilter,magFilter:NearestFilter,generateMipmaps:true,needsUpdate:true})
      made=reserveTexture(renderer,map)
    }
    const commands=device.createCommandEncoder({label:'layered pictures'})
    for(let level=0;level<made.mipLevelCount;level++){
      const p=pipeline(device,level?rest:first),view=level?made.createView({baseMipLevel:level-1,mipLevelCount:1}):source.createView({baseMipLevel:0,mipLevelCount:1})
      const pass=commands.beginRenderPass({colorAttachments:[{view:made.createView({baseMipLevel:level,mipLevelCount:1}),loadOp:'clear',storeOp:'store'}]})
      pass.setPipeline(p);pass.setBindGroup(0,device.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:view}]}));pass.draw(3);pass.end()
    }
    device.queue.submit([commands.finish()])
  }
  refresh()
  return {map,refresh,dispose(){map.dispose()}}
}

// The numbers of a picture for plain code: {width,height,channels,at(i)}, or
// null where they are only on the card. What is drawn on a canvas is read when it
// has changed.
const known=new WeakMap()
export function pictureIn(map){
  const image=map?.image
  if(!image)return null
  if(!map.isTexture)return {width:map.width,height:map.height,channels:4,at:i=>map.data[i]/255} // plain bytes
  const last=known.get(map)
  if(last?.version===map.version&&last.data===image.data)return last.its
  let its=null
  if(image.data){
    const {data,width,height}=image,scale=data instanceof Uint8Array||data instanceof Uint8ClampedArray?1/255:data instanceof Uint16Array&&map.type!==HalfFloatType?1/65535:1
    its={width,height,channels:data.length/(width*height),at:map.type===HalfFloatType?i=>DataUtils.fromHalfFloat(data[i]):map.type===FloatType?i=>data[i]:i=>data[i]*scale}
  }else if(!map.isRenderTargetTexture&&!map.isStorageTexture&&image.width&&typeof OffscreenCanvas!=='undefined'){
    const {width,height}=image,pen=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true})
    // As the card has it: the first row is the lower one if it is turned over.
    if(map.flipY){pen.translate(0,height);pen.scale(1,-1)}
    pen.drawImage(image,0,0)
    const {data}=pen.getImageData(0,0,width,height);its={width,height,channels:4,at:i=>data[i]/255}
  }
  known.set(map,{version:map.version,data:image.data,its})
  return its
}
