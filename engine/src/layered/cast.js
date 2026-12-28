// The shadows relief throws on itself that are finer than the sun's shadow map
// can hold: of a lifted flake of paint, a pebble, a crumb of snow.
//
// From every pixel the way to the sun is followed for a few centimetres across
// what is known of the picture (once.js): how far away each pixel is, put right
// by the layers. What lies in front of that way there, as the eye sees it, and
// rises above it, takes the light. Between two rows of pixels both are asked, or
// every slanting edge would throw a comb. It ends softly, over the width of a
// pixel and as wide as the sun is, so nothing of it has to be blurred. What
// stands further off is the shadow map's business. Nor is it followed further
// than to where it is above all that the material's relief can hold (the pixel
// brings that along): most of what one sees lies near the top, and is done after
// a few steps.
//
// Where light comes at a flat angle a thing made of flat triangles would throw
// shadows on itself that the smooth thing it stands for does not: whole
// triangles would be dark, with their corners as teeth. Every pixel brings along
// how far its triangle is turned away from the smooth shape, and what rises by
// less than that takes no light from it. Nor does what rises by less than light
// gets around in what lets it through, like snow.
//
// The same picture says how open each place is: a groove, the foot of a step, a
// footprint see less of the sky than what lies around them. Along four lines
// across the picture it is looked up on both sides how high what is near rises,
// and how much that leaves of the sky (after Jimenez and others, 2016: ground
// truth ambient occlusion). It goes a few centimetres far. The engine's own light
// knows what is larger, and nothing of what is smaller.
// Every pixel looks along one of the four lines only, two by two pixels along all
// of them: what is read is the mean of the pixels around, in which each line has
// the same share (once.js). The lines go across, down and both ways aslant, from
// the middle of one pixel to that of another: at a flat angle half a pixel beside
// the line is a long way towards the eye, and the ground would stand in its own way.
import {MORE,SMALL,UNFOLD} from './words.js'

const STEPS=32,FARTHEST=96 // looks, and pixels they go over
// How often each of the lines is looked up on both sides, from where on, in shares
// of all of it, how many times as far off every time, and over how many pixels at
// most. On each line a little further on, so that no edge shows twice.
const LOOKS=5,FROM=.026,FURTHER=2.3,BROAD=150
const shader=`
struct Cast {
  lens: vec4f,       // a pixel looks along (at*lens.xy+lens.zw, 1)
  sun: vec4f,        // the way to it as the eye sees it, and how far it is followed
  size: vec2f,
  near: f32          // how far around a place it is asked how open that is
};
@group(0) @binding(0) var<uniform> its: Cast;
@group(0) @binding(1) var own: texture_2d<u32>;
@group(0) @binding(2) var far: texture_2d<f32>;
@group(0) @binding(3) var said: texture_2d<u32>;
${UNFOLD}
${SMALL}
${MORE}
@vertex fn all(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u)*4.0-1.0,f32(i >> 1u)*4.0-1.0,0,1);
}
// How much what is seen at a pixel stands in the way from P. up: square to the
// way and out of the surface. eye: square to it and towards the eye. slack: rises
// by no more than that for each metre are nothing.
fn stands(there: vec2i, P: vec3f, up: vec3f, eye: vec3f, pixel: f32, reach: f32, slack: f32) -> f32 {
  if(any(there<vec2i(0)) || any(there>=vec2i(its.size))) {return 0.0;}
  let z=textureLoad(far,there,0).x;
  if(z>=0.0) {return 0.0;}
  let v=vec3f((vec2f(there)+.5)*its.lens.xy+its.lens.zw,1)*z-P;
  let away=length(v);
  let front=dot(v,eye);
  let gone=max(0.0,dot(v,its.sun.xyz))+4.0*pixel;
  // Something far in front of the way has nothing to do with it.
  let least=slack*away;
  return smoothstep(least-.2*pixel,least+.8*pixel+.01*away,min(dot(v,up),front))*(1.0-smoothstep(2.0,3.0,front/gone))*(1.0-smoothstep(.6,1.0,away/reach));
}
// The highest that what is near rises that way, as the cosine of how far from
// the eye's own way that is.
fn highest(p: vec2i, P: vec3f, V: vec3f, go: vec2i, broad: f32, reach: f32) -> f32 {
  var high=-1.0;
  var step=broad*${FROM};
  for(var i=1;i<=${LOOKS};i++) {
    let there=p+go*i32(max(round(step),f32(i)));
    step*=${FURTHER};
    if(any(there<vec2i(0)) || any(there>=vec2i(its.size))) {break;}
    let z=textureLoad(far,there,0).x;
    if(z>=0.0) {continue;}
    let v=vec3f((vec2f(there)+.5)*its.lens.xy+its.lens.zw,1)*z-P;
    let away=length(v);
    let less=min(away/reach,1.0);
    high=max(high,mix(dot(v,V)/max(away,1e-6),-1.0,less*less));
  }
  return high;
}
fn opens(p: vec2i, P: vec3f, n: vec3f, pixel: f32) -> f32 {
  let broad=min(its.near/pixel,${BROAD}.0);
  let V=normalize(-P);
  // Of what is seen almost edge-on a hair's breadth is a long way as the eye goes,
  // and the place beside it would look like a pit.
  let much=smoothstep(2.0,6.0,broad)*smoothstep(0.0,.25,dot(n,V));
  if(much<=0.0) {return 1.0;}
  let reach=broad*pixel;
  let line=(p.x & 1)+2*(p.y & 1);
  let go=vec2i(select(1,2-line,line>1),select(0,1,line>0));
  // What lies in this line's own plane: the way out as seen there.
  let D=normalize(vec3f(f32(go.x),-f32(go.y),0));
  let axis=normalize(cross(D,V));
  let flat=n-axis*dot(n,axis);
  let side=D-V*dot(D,V);
  let tilt=sign(dot(side,flat))*acos(clamp(dot(flat,V)/max(length(flat),1e-4),-1.0,1.0));
  let long=broad*(1.0+.09*f32(line))/length(vec2f(go));
  let a=tilt+max(-acos(highest(p,P,V,-go,long,reach))-tilt,-1.570796);
  let b=tilt+min(acos(highest(p,P,V,go,long,reach))-tilt,1.570796);
  // Of what there would be if nothing stood there at all.
  let all=.25*(2.0*cos(tilt)+2.0*(a+b)*sin(tilt)-cos(2.0*a-tilt)-cos(2.0*b-tilt))/(cos(tilt)+tilt*sin(tilt));
  return mix(1.0,clamp(all,0.0,1.0),much);
}
@fragment fn both(@builtin(position) at: vec4f) -> @location(0) vec2f {
  let p=vec2i(at.xy);
  let me=textureLoad(own,p,0).xy;
  if((me.x >> 24u)==0u) {return vec2f(1);}
  let z=textureLoad(far,p,0).x;
  // As the layers say it faces: that is smooth from one triangle to the next.
  let faces=layeredUnfold(textureLoad(said,p,0).y);
  var open=1.0;
  if(its.near>0.0) {open=opens(p,vec3f(at.xy*its.lens.xy+its.lens.zw,1)*z,faces,abs(z*its.lens.y));}
  return vec2f(shadow(at,me,z,faces),open);
}
fn shadow(at: vec4f, me: vec2u, z: f32, faces: vec3f) -> f32 {
  let p=vec2i(at.xy);
  if(its.sun.w<=0.0) {return 1.0;}
  let sun=its.sun.xyz;
  let n=layeredUnfold(me.y);
  let facing=dot(n,sun);
  // The sun does not get there anyway.
  if(facing<=-.5 || dot(faces,sun)<=-.25) {return 1.0;}
  let slack=layeredSmall(z);
  let P=vec3f(at.xy*its.lens.xy+its.lens.zw,1)*z;
  let pixel=abs(z*its.lens.y);
  // Not further than to where it passes the eye.
  let reach=min(min(its.sun.w,pixel*${FARTHEST}.0),-z*.5/max(sun.z,1e-4));
  let E=P+sun*min(reach,max(layeredMore(z)*its.sun.w,6.0*pixel));
  let to=(E.xy/E.z-its.lens.zw)/its.lens.xy-at.xy;
  let long=max(abs(to.x),abs(to.y));
  if(long<1.0) {return 1.0;}
  let up=normalize(n-sun*facing+vec3f(0,0,1e-6));
  let e=normalize(-P);
  let eye=normalize(e-sun*dot(e,sun)+up*1e-6);
  let across=abs(to.x)>=abs(to.y);
  let next=select(vec2i(1,0),vec2i(0,1),across);
  // Every look goes a little further on than the last: what is as high as the way
  // to the sun is out there is about as wide as that as well. Under a low sun it is
  // not, and all looks lie as far apart.
  let wider=.35*facing;
  let every=select(1.0,max(1.0,long/${STEPS}.0),wider<.11);
  var dark=0.0;
  var step=0.0;
  for(var i=1;i<=${STEPS};i++) {
    step+=max(every,step*wider);
    if(step>long+.5 || dark>.99) {break;}
    let q=to*(min(step,long)/long);
    let aside=select(q.x,q.y,across);
    let low=floor(aside);
    let a=p+select(vec2i(i32(low),i32(round(q.y))),vec2i(i32(round(q.x)),i32(low)),across);
    var here=stands(a,P,up,eye,pixel,reach,slack);
    if(aside-low>.02) {here=mix(here,stands(a+next,P,up,eye,pixel,reach,slack),aside-low);}
    dark=max(dark,here);
  }
  return 1.0-dark;
}`

export function reliefShadows(device,{name='layered'}={}){
  const settings=new Float32Array(12),uniforms=device.createBuffer({label:name+' cast',size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),module=device.createShaderModule({label:name+' cast',code:shader})
  let group=null,pipe=null
  return {
    // To be awaited before anything else.
    ready:device.createRenderPipelineAsync({label:name+' cast',layout:'auto',vertex:{module,entryPoint:'all'},fragment:{module,entryPoint:'both',targets:[{format:'rg8unorm'}]},primitive:{topology:'triangle-list'}}).then(p=>{pipe=p}),
    // The pictures it reads, whenever they are new ones.
    bind(...pictures){group=device.createBindGroup({label:name+' cast',layout:pipe.getBindGroupLayout(0),entries:[{buffer:uniforms},...pictures].map((resource,binding)=>({binding,resource}))})},
    // sun: the way to it as the eye sees it, reach: metres, 0 for no shadow. near:
    // metres, how far around a place it counts how open that is, 0 for not at all.
    draw(encoder,into,{lens,sun,reach,near,width,height}){
      settings.set(lens,0);settings.set(sun,4);settings.set([reach,width,height,near],7);device.queue.writeBuffer(uniforms,0,settings)
      const pass=encoder.beginRenderPass({label:name+' cast',colorAttachments:[{view:into,clearValue:[1,1,1,1],loadOp:'clear',storeOp:'store'}]})
      pass.setViewport(0,0,width,height,0,1);pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.draw(3);pass.end()
    },
    dispose(){uniforms.destroy()},
  }
}
