// Prepares surfaces on the graphics card while they load, all of them into
// the same few texture arrays, so that any number of them costs a material
// three textures:
//
//   colour  rgb as people see it, a: how open to the sky (cavity shade)
//   shape   rg how steep, b roughness, a how hollow (.5 level, 1 a pit)
//   height  metres above the middle of the surface
//   uneven  a quarter as wide: by how many metres the surface leaves a
//           straight line between two points that far apart, at most, around
//           there. A level for each length: what a triangle would miss
//   extra   whatever else some surface has (metal, glow, coats ..), if any
//   shift   where each place goes in all three directions, if one has that
//
// Steepness that a coarser level can no longer show goes into its roughness,
// so relief far away becomes a dull sheen instead of a flicker of glints.
import {DataArrayTexture,HalfFloatType,LinearFilter,LinearMipmapLinearFilter,NoColorSpace,RedFormat,RepeatWrapping,RGBAFormat,SRGBColorSpace,UnsignedByteType} from "../../node_modules/three/build/three.webgpu.js"
import {reserveTexture} from '../render/three-adapter.js'
import {CHANNELS,fitDepth,quantiles,sourcesOf} from './maps.js'

const WGSL=/* wgsl */`
struct Params {
  size:vec2u, src:vec2u,
  pick:vec4u,
  scale:vec4f, bias:vec4f,
  to:u32, count:u32, kind:u32, level:u32,
  read:u32, write:u32, row:u32, colour:u32,
  metre:vec2f, mix:f32, spare:f32,
}
@group(0) @binding(0) var<uniform> p:Params;
@group(0) @binding(1) var<storage,read_write> plane:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> field:array<f32>;
@group(0) @binding(3) var<storage,read_write> right:array<f32>;
@group(0) @binding(4) var<storage,read_write> packed:array<u32>;
@group(1) @binding(0) var src:texture_2d<f32>;
@group(1) @binding(1) var smooth_:sampler;

fn at(q:vec2i)->u32{let s=vec2i(p.size);let w=((q%s)+s)%s;return p.read+u32(w.y*s.x+w.x);}

// One texel as the number it stands for.
fn value(v:vec4f)->vec4f{
  if(p.kind==1){return vec4f(select(pow((v.rgb+.055)/1.055,vec3f(2.4)),v.rgb/12.92,v.rgb<=vec3f(.04045)),v.a);}
  if(p.kind>=2){
    // A normal map: how steep along the picture's right and its down.
    let n=v.xy*2-1;let z=sqrt(max(1-dot(n,n),.0025));
    return vec4f(-n.x/z,select(n.y,-n.y,p.kind==3)/z,0,0);
  }
  return v;
}
@compute @workgroup_size(8,8) fn put(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let ratio=vec2f(p.src)/vec2f(p.size);
  var sum=vec4f(0);
  if(all(ratio<=vec2f(1))){sum=value(textureSampleLevel(src,smooth_,(vec2f(id.xy)+.5)/vec2f(p.size),0));}
  else{
    let lo=vec2u(vec2f(id.xy)*ratio);let hi=min(p.src,max(lo+1,vec2u(ceil((vec2f(id.xy)+1)*ratio-.001))));
    for(var y=lo.y;y<hi.y;y++){for(var x=lo.x;x<hi.x;x++){sum+=value(textureLoad(src,vec2u(x,y),0));}}
    sum/=f32((hi.x-lo.x)*(hi.y-lo.y));
  }
  let i=p.write+id.y*p.size.x+id.x;
  for(var k=0u;k<p.count;k++){plane[i][p.to+k]=sum[p.pick[k]]*p.scale[k]+p.bias[k];}
}
@compute @workgroup_size(8,8) fn flat_(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=p.write+id.y*p.size.x+id.x;
  for(var k=0u;k<p.count;k++){plane[i][p.to+k]=p.bias[k];}
}

// ---- height, as steep as the normal map says
// field: 0 the height, then what is to be added to it, level by level.
@compute @workgroup_size(8,8) fn lift(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;
  field[p.write+i]=plane[i][p.to]*p.scale.x+p.bias.x;
}
@compute @workgroup_size(8,8) fn steep(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let q=vec2i(id.xy);
  let g=vec2f(field[at(q+vec2i(1,0))]-field[at(q-vec2i(1,0))],field[at(q+vec2i(0,1))]-field[at(q-vec2i(0,1))])/(2*p.metre);
  plane[id.y*p.size.x+id.x].x=g.x;plane[id.y*p.size.x+id.x].y=g.y;
}
fn ratio2()->f32{let r=p.metre.x/p.metre.y;return r*r;}
@compute @workgroup_size(8,8) fn aim(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let q=vec2i(id.xy);let c=field[at(q)];let k=ratio2();
  let bend=field[at(q+vec2i(1,0))]+field[at(q-vec2i(1,0))]-2*c+k*(field[at(q+vec2i(0,1))]+field[at(q-vec2i(0,1))]-2*c);
  let turn=(plane[at(q+vec2i(1,0))].x-plane[at(q-vec2i(1,0))].x)*.5*p.metre.x+k*(plane[at(q+vec2i(0,1))].y-plane[at(q-vec2i(0,1))].y)*.5*p.metre.y;
  right[p.write+id.y*p.size.x+id.x]=(bend-turn)*p.scale.x;
}
@compute @workgroup_size(8,8) fn clear(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  field[p.write+id.y*p.size.x+id.x]=0;
}
// One colour of the chessboard at a time, so all of it can happen at once.
@compute @workgroup_size(8,8) fn relax(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)||((id.x+id.y)&1)!=p.colour){return;}
  let q=vec2i(id.xy);let k=ratio2();
  let near=field[at(q+vec2i(1,0))]+field[at(q-vec2i(1,0))]+k*(field[at(q+vec2i(0,1))]+field[at(q-vec2i(0,1))]);
  let i=id.y*p.size.x+id.x;
  field[p.read+i]=(near+right[p.write+i])/(2+2*k+p.mix);
}
fn miss(q:vec2i)->f32{
  let k=ratio2();let c=field[at(q)];
  let near=field[at(q+vec2i(1,0))]+field[at(q-vec2i(1,0))]+k*(field[at(q+vec2i(0,1))]+field[at(q-vec2i(0,1))]);
  return right[p.level+u32(q.y)*p.size.x+u32(q.x)]-((2+2*k+p.mix)*c-near);
}
@compute @workgroup_size(8,8) fn down(@builtin(global_invocation_id) id:vec3u){
  let half=p.size/2;if(any(id.xy>=half)){return;}
  let q=vec2i(id.xy)*2;
  right[p.write+id.y*half.x+id.x]=miss(q)+miss(q+vec2i(1,0))+miss(q+vec2i(0,1))+miss(q+vec2i(1,1));
}
@compute @workgroup_size(8,8) fn up(@builtin(global_invocation_id) id:vec3u){
  let big=p.size*2;if(any(id.xy>=big)){return;}
  let q=vec2i(id.xy)/2;let d=vec2i(id.xy&vec2u(1))*2-1;
  field[p.write+id.y*big.x+id.x]+=(9*field[at(q)]+3*field[at(q+vec2i(d.x,0))]+3*field[at(q+vec2i(0,d.y))]+field[at(q+d)])/16;
}
@compute @workgroup_size(8,8) fn settle(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;
  field[i]+=field[p.read+i];
}

// ---- what the height tells: how open a place is, and how hollow
// The height at coarser levels, read softly.
fn soft(at_:vec2f,level:u32)->f32{
  var s=p.size;var o=0u;
  for(var l=0u;l<level;l++){o+=s.x*s.y;s=max(s/2,vec2u(1));}
  let q=at_*vec2f(s)-.5;let b=floor(q);let f=q-b;let n=vec2i(s);var sum=0.;
  let wx=vec4f((1-f.x)*(1-f.x)*(1-f.x),4+3*f.x*f.x*(f.x-2),4+3*(1-f.x)*(1-f.x)*(-1-f.x),f.x*f.x*f.x)/6;
  let wy=vec4f((1-f.y)*(1-f.y)*(1-f.y),4+3*f.y*f.y*(f.y-2),4+3*(1-f.y)*(1-f.y)*(-1-f.y),f.y*f.y*f.y)/6;
  for(var j=0;j<4;j++){for(var i=0;i<4;i++){
    let c=((vec2i(b)+vec2i(i-1,j-1))%n+n)%n;
    sum+=right[o+u32(c.y*n.x+c.x)]*wx[i]*wy[j];
  }}
  return sum;
}
// The same between four neighbours, for looking along many directions.
fn quick(at_:vec2f,level:u32)->f32{
  var s=p.size;var o=0u;
  for(var l=0u;l<level;l++){o+=s.x*s.y;s=max(s/2,vec2u(1));}
  let q=at_*vec2f(s)-.5;let b=floor(q);let f=q-b;let n=vec2i(s);
  let c=((vec2i(b)%n)+n)%n;let d=(c+1)%n;
  return mix(mix(right[o+u32(c.y*n.x+c.x)],right[o+u32(c.y*n.x+d.x)],f.x),mix(right[o+u32(d.y*n.x+c.x)],right[o+u32(d.y*n.x+d.x)],f.x),f.y);
}
@compute @workgroup_size(8,8) fn listen(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;let here=(vec2f(id.xy)+.5)/vec2f(p.size);let h=field[i];
  if(p.kind==0){
    // Open sky over the place: the horizon in twelve directions.
    var open=0.;let extent=vec2f(p.size)*p.metre;
    let spin=fract(sin(dot(vec2f(id.xy%vec2u(4)),vec2f(12.9898,78.233)))*43758.5453);
    for(var a=0;a<12;a++){
      let t=(f32(a)+spin)*.5235988;let dir=vec2f(cos(t),sin(t));var top=0.;var r=1.5;var l=0.;
      for(var k=0;k<11;k++){
        let far=r*p.metre.x;
        let rise=quick(here+dir*far/extent,u32(l))-h;
        top=max(top,rise/sqrt(rise*rise+far*far));
        r*=1.55;l=max(0.,log2(r)-2.);
      }
      open+=1-top*top;
    }
    plane[p.write+i][p.to]=open/12;
  }else{
    // Lower than what lies around it, near and further: a hollow.
    let near=soft(here,p.level);let wide=soft(here,p.level+2);
    plane[p.write+i][p.to]=clamp(.5+(near-h)*p.scale.x+(wide-h)*p.scale.y,0,1);
  }
}

// ---- steep sides
// A scan is taken from above, and on a steep side a pixel of it is a long
// streak down. What changes from streak to streak there is noise, and looks
// like fur. So along such a side, following its own height, a pixel becomes
// the mean of its neighbours, over as far as the streaks are long and no
// further, or there would be streaks the other way.
// way: which way is up, and how high it is, from a little further away.
@compute @workgroup_size(8,8) fn way(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;let here=(vec2f(id.xy)+.5)/vec2f(p.size);let e=f32(1u<<p.level)*.5;let s=vec2f(e)/vec2f(p.size);
  field[2*i]=(soft(here+vec2f(s.x,0),p.level)-soft(here-vec2f(s.x,0),p.level))/(2*e*p.metre.x);
  field[2*i+1]=(soft(here+vec2f(0,s.y),p.level)-soft(here-vec2f(0,s.y),p.level))/(2*e*p.metre.y);
  if(p.to<4){plane[i][p.to]=soft(here,p.level);}
}
fn held(q:vec2i)->vec4f{
  let i=at(q);
  if(p.kind==0){return vec4f(right[i]-plane[i].w,0,0,0);}
  if(p.kind==1){return vec4f(plane[i].xy,0,0);}
  return plane[i];
}
fn between(x:vec2f)->vec4f{let b=floor(x);let f=x-b;let q=vec2i(b);return mix(mix(held(q),held(q+vec2i(1,0)),f.x),mix(held(q+vec2i(0,1)),held(q+vec2i(1,1)),f.x),f.y);}
@compute @workgroup_size(8,8) fn comb(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;var sum=held(vec2i(id.xy));
  let s=min(length(vec2f(field[2*i],field[2*i+1]))*p.scale.x-.4,8.);
  if(s>.3){
    var all=1.;
    for(var side=0;side<2;side++){
      var x=vec2f(id.xy);var last=vec2f(0);
      for(var k=1;k<=i32(ceil(2*s));k++){
        let j=at(vec2i(round(x)));let g=vec2f(-field[2*j+1]*p.metre.y,field[2*j]*p.metre.x);let l=length(g);
        if(l<1e-9){break;}
        var d=g/l;
        if(k==1){d*=f32(side*2-1);}else if(dot(d,last)<0){d=-d;}
        x+=d;last=d;
        let w=exp(-f32(k*k)/(2*s*s));sum+=between(x)*w;all+=w;
      }
    }
    sum/=all;
  }
  if(p.kind==0){packed[p.write+i]=bitcast<u32>(sum.x+plane[i].w);}
  else if(p.kind==1){packed[p.write+i]=pack2x16float(sum.xy);}
  else{packed[p.write+2*i]=pack2x16float(sum.xy);packed[p.write+2*i+1]=pack2x16float(sum.zw);}
}
@compute @workgroup_size(8,8) fn combed(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;
  if(p.kind==0){let h=bitcast<f32>(packed[p.read+i]);field[i]=h;right[i]=h;}
  else if(p.kind==1){let v=unpack2x16float(packed[p.read+i]);plane[i].x=v.x;plane[i].y=v.y;}
  else{plane[i]=vec4f(unpack2x16float(packed[p.read+2*i]),unpack2x16float(packed[p.read+2*i+1]));}
}
@compute @workgroup_size(8,8) fn halve1(@builtin(global_invocation_id) id:vec3u){
  let half=max(p.size/2,vec2u(1));if(any(id.xy>=half)){return;}
  let q=vec2i(id.xy)*2;
  right[p.write+id.y*half.x+id.x]=(right[at(q)]+right[at(q+vec2i(1,0))]+right[at(q+vec2i(0,1))]+right[at(q+vec2i(1,1))])*.25;
}
// By how much the surface is off where it is only known at the places of a
// coarser level (p.level), looked at in p.count. Nothing that a shorter
// length misses is missed by less at a longer one.
@compute @workgroup_size(8,8) fn uneven(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.src)){return;}
  var most=0.;
  for(var j=0u;j<8;j++){for(var i=0u;i<8;i++){
    let q=(vec2f(id.xy)+(vec2f(vec2u(i,j))+.5)/8)/vec2f(p.src);
    most=max(most,abs(quick(q,p.count)-quick(q,p.level)));
  }}
  if(p.kind==1){
    let two=p.pick.xy;
    for(var k=0u;k<4;k++){let q=min(id.xy*2+vec2u(k&1,k>>1),two-1);most=max(most,field[p.read+q.y*two.x+q.x]);}
  }
  if(p.colour==1){most=max(most,field[p.write+id.y*p.src.x+id.x]);}
  field[p.write+id.y*p.src.x+id.x]=most;
}
// One of the three ways a place can go, as if it were a height.
@compute @workgroup_size(8,8) fn single(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;right[i]=plane[i][p.to];
}
@compute @workgroup_size(8,8) fn encodeShift(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let v=plane[p.read+id.y*p.size.x+id.x];let o=p.write+id.y*p.row+id.x*2;
  packed[o]=pack2x16float(v.xy);packed[o+1]=pack2x16float(vec2f(v.z,0));
}
@compute @workgroup_size(8,8) fn encodeUneven(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=vec2u((p.size.x+1)/2,p.size.y))){return;}
  var two=vec2f(0);
  for(var k=0;k<2;k++){for(var j=-1;j<2;j++){for(var i=-1;i<2;i++){two[k]=max(two[k],field[at(vec2i(i32(id.x)*2+k+i,i32(id.y)+j))]);}}}
  packed[p.write+id.y*p.row+id.x]=pack2x16float(two);
}
// How much of the height a level no longer shows that the one before did:
// the mean square of the difference, for every 64 places.
var<workgroup> part:array<f32,64>;
@compute @workgroup_size(8,8) fn lose(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) li:u32,@builtin(workgroup_id) g:vec3u){
  part[li]=0;
  if(all(id.xy<p.size)){
    let half=max(p.size/2,vec2u(1));let q=min(id.xy/2,half-1);
    let d=right[p.read+id.y*p.size.x+id.x]-right[p.level+q.y*half.x+q.x];part[li]=d*d;
  }
  workgroupBarrier();
  if(li==0){
    var s=0.;for(var i=0;i<64;i++){s+=part[i];}
    let n=min(p.size-g.xy*8,vec2u(8));
    packed[p.write+g.y*((p.size.x+7)/8)+g.x]=bitcast<u32>(s/f32(n.x*n.y));
  }
}
@compute @workgroup_size(8,8) fn copy1(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;right[i]=field[i];
}

// ---- levels, and the bits the textures are made of
// Steepness is averaged as what it is. What that hides stays known: the mean
// of its square, and that of the square of the shine's width.
@compute @workgroup_size(8,8) fn spread(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  let i=id.y*p.size.x+id.x;let v=plane[i];let a=v.z*v.z;
  plane[i]=vec4f(v.xy,dot(v.xy,v.xy)+a*a,v.w);
}
@compute @workgroup_size(8,8) fn halve(@builtin(global_invocation_id) id:vec3u){
  let half=max(p.size/2,vec2u(1));if(any(id.xy>=half)){return;}
  let q=vec2i(id.xy)*2;
  plane[p.write+id.y*half.x+id.x]=(plane[at(q)]+plane[at(q+vec2i(1,0))]+plane[at(q+vec2i(0,1))]+plane[at(q+vec2i(1,1))])*.25;
}
fn tone(c:vec3f)->vec3f{return select(1.055*pow(max(c,vec3f(0)),vec3f(1/2.4))-.055,c*12.92,c<=vec3f(.0031308));}
@compute @workgroup_size(8,8) fn encode(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=p.size)){return;}
  var v=plane[p.read+id.y*p.size.x+id.x];
  if(p.kind==1){v=vec4f(tone(v.rgb),v.a);}
  if(p.kind==2){
    // How wide the shine is, with all the steepness this level hides.
    let hidden=max(v.z-dot(v.xy,v.xy),0.);
    v=vec4f(v.xy/sqrt(1+dot(v.xy,v.xy))*.5+.5,pow(min(hidden,1.),.25),v.w);
  }
  packed[p.write+id.y*p.row+id.x]=pack4x8unorm(v);
}
@compute @workgroup_size(8,8) fn encodeHeight(@builtin(global_invocation_id) id:vec3u){
  let two=vec2u((p.size.x+1)/2,p.size.y);if(any(id.xy>=two)){return;}
  let i=p.read+id.y*p.size.x+id.x*2;
  packed[p.write+id.y*p.row+id.x]=pack2x16float(vec2f(right[i],right[min(i+1,p.read+id.y*p.size.x+p.size.x-1)])-p.bias.x);
}`
const BASIC=['colour','normal','height','roughness','ao'],APART=[...BASIC,'shift']
const PASSES=['put','flat_','lift','steep','aim','clear','relax','down','up','settle','listen','halve1','copy1','spread','halve','encode','encodeHeight','uneven','encodeUneven','lose','way','comb','combed','single','encodeShift']

// Asked for while the pictures are read, and made side by side. What could not be
// made is tried again by the next who asks.
const makers=new WeakMap()
function maker(device){
  if(!makers.has(device)){
    const made=make(device);makers.set(device,made)
    made.catch(()=>makers.delete(device))
  }
  return makers.get(device)
}
async function make(device){
  const module=device.createShaderModule({label:'layered surfaces',code:WGSL}),compute=GPUShaderStage.COMPUTE
  const main=device.createBindGroupLayout({entries:[{binding:0,visibility:compute,buffer:{type:'uniform',hasDynamicOffset:true}},...[1,2,3,4].map(binding=>({binding,visibility:compute,buffer:{type:'storage'}}))]})
  const picture=device.createBindGroupLayout({entries:[{binding:0,visibility:compute,texture:{}},{binding:1,visibility:compute,sampler:{}}]})
  const layout=device.createPipelineLayout({bindGroupLayouts:[main,picture]})
  const pipelines=Object.fromEntries(await Promise.all(PASSES.map(async entryPoint=>[entryPoint,await device.createComputePipelineAsync({label:'layered '+entryPoint,layout,compute:{module,entryPoint}})])))
  return {main,picture,pipelines,sampler:device.createSampler({magFilter:'linear',minFilter:'linear',addressModeU:'repeat',addressModeV:'repeat'})}
}

const levelsOf=(w,h)=>{const out=[];let at=0;for(;;){out.push({w,h,at});at+=w*h;if(w===1&&h===1)break;w=Math.max(1,w>>1);h=Math.max(1,h>>1)}out.total=at;return out}
const power=n=>2**Math.round(Math.log2(Math.max(1,n)))

async function decode(file,signal){
  if(typeof file==='string'){
    const response=await fetch(file,{signal})
    if(!response.ok)throw Error(`${file}: ${response.status}`)
    file=await response.blob()
  }
  if(file?.isTexture){
    if(file.isCompressedTexture)return {texture:file,width:file.image.width,height:file.image.height}
    return {image:file.image,width:file.image.width,height:file.image.height,flip:false,keep:true}
  }
  if(file?.pixels)return {...file,keep:true}
  const image=file instanceof Blob?await createImageBitmap(file,{colorSpaceConversion:'none',premultiplyAlpha:'none'}):file
  return {image,width:image.width,height:image.height}
}

// Load surfaces into one set of textures.
//
//   await loadSurfaces(renderer,{
//     stone:{maps:['wall_diff.jpg','wall_nor_gl.jpg','wall_disp.jpg','wall_rough.jpg'],size:2},
//     paint:{maps:{colour:[.05,.2,.4],roughness:.35},size:1},
//   },{limit:2048})
//
// size: metres one repeat covers, or [across,along]. depth: metres from the
// lowest to the highest value of the height map; left out, it is worked out
// from the normal map. relief: makes all of it that much deeper than it is.
// comb: false leaves steep sides as the pictures have them. once: the picture
// is laid out for one model, in pieces, and does not repeat: then only relief
// smaller than about a twentieth of it counts, the model has the rest.
export async function loadSurfaces(renderer,given,options){
  // What is on the card by the time something goes wrong is given back.
  const held=[]
  try{return await load(held,renderer,given,options)}catch(e){for(const free of held)free();throw e}
}
async function load(held,renderer,given,{limit=2048,anisotropy=8,parallel=3,onProgress}={}){
  const device=renderer.backend?.device
  if(!device)throw TypeError('Layered surfaces require WebGPU')
  const names=Object.keys(given)
  if(!names.length)throw Error('No surfaces given')
  const list=names.map(name=>{
    const s=given[name],size=[s.size??1].flat()
    if(!size.every(v=>v>0))throw RangeError(`Surface "${name}": size is metres, more than 0`)
    return {name,given:s,size:[size[0],size[1]??size[0]],sources:sourcesOf(s.maps??{})}
  })
  // What is the same all over is a few numbers and needs no picture.
  const drawn=list.filter(s=>Object.values(s.sources).some(v=>v?.file))
  // What some surface has a picture of beyond the first three, four numbers to
  // a texture. What is the same all over stays a number.
  const more=Object.keys(CHANNELS).filter(c=>!APART.includes(c)&&list.some(s=>s.sources[c]?.file)),moves=list.filter(s=>s.sources.shift?.file)
  const slots={};let used=0
  for(const c of more.sort((a,b)=>CHANNELS[b].size-CHANNELS[a].size)){
    const {size}=CHANNELS[c]
    if((used&3)+size>4)used=(used+3)&~3
    slots[c]={texture:used>>2,from:used&3,size};used+=size
  }
  // Each of those textures has a layer for every surface that has one of its
  // maps, and none for the others.
  const takers=Array.from({length:Math.ceil(used/4)},(_,i)=>drawn.filter(s=>Object.entries(slots).some(([c,slot])=>slot.texture===i&&s.sources[c]?.file)))

  // Read the pictures first: their sizes decide the arrays.
  const pictures=new Map(),wanted=new Map()
  for(const s of list)for(const [channel,src] of Object.entries(s.sources))if(src.file){
    if(!wanted.has(src.file))wanted.set(src.file,[]);wanted.get(src.file).push([s,channel])
  }
  const queue=[...wanted.keys()],making=maker(device),stopped=new AbortController(),closed=p=>{if(!p.keep)p.image?.close?.()}
  let done=0
  // One that is missing ends it: nothing more is fetched, nobody is told of
  // further progress, and what has been read is let go of.
  const stop=error=>{if(stopped.signal.aborted)return;stopped.abort(error);queue.length=0;for(const p of pictures.values())closed(p)}
  making.catch(stop)
  await Promise.all(Array.from({length:Math.min(parallel,queue.length)},async()=>{
    while(queue.length){
      const file=queue.shift()
      try{
        const p=await decode(file,stopped.signal)
        if(stopped.signal.aborted){closed(p);return}
        pictures.set(file,p)
      }catch(e){
        if(stopped.signal.aborted)return
        const error=Error(`Surface "${wanted.get(file)[0][0].name}": ${wanted.get(file)[0][1]} map: ${e.message}`)
        stop(error);return
      }
      onProgress?.(++done/wanted.size)
    }
  }))
  if(stopped.signal.aborted)throw stopped.signal.reason
  const cap=Math.min(limit,device.limits.maxTextureDimension2D)
  let w=4,h=4
  for(const p of pictures.values()){w=Math.max(w,p.width);h=Math.max(h,p.height)}
  w=Math.min(cap,power(w));h=Math.min(cap,power(h))
  const levels=levelsOf(w,h),texels=levels.total,{main,picture,pipelines,sampler}=await making

  const array=(name,format,type,colorSpace,[wide,high]=[w,h],deep=Math.max(1,drawn.length))=>{
    const map=new DataArrayTexture(null,wide,high,deep)
    Object.assign(map,{name:'layered '+name,format,type,colorSpace,wrapS:RepeatWrapping,wrapT:RepeatWrapping,minFilter:LinearMipmapLinearFilter,magFilter:LinearFilter,anisotropy,generateMipmaps:true,needsUpdate:true})
    held.push(()=>map.dispose())
    return {map,gpu:reserveTexture(renderer,map)}
  }
  const colour=array('colour',RGBAFormat,UnsignedByteType,SRGBColorSpace),shape=array('shape',RGBAFormat,UnsignedByteType,NoColorSpace),height=array('height',RedFormat,HalfFloatType,NoColorSpace)
  const coarse=levelsOf(Math.max(1,w>>2),Math.max(1,h>>2)),uneven=array('uneven',RedFormat,HalfFloatType,NoColorSpace,[coarse[0].w,coarse[0].h])
  const extra=takers.map((l,i)=>array('extra '+i,RGBAFormat,UnsignedByteType,NoColorSpace,[w,h],l.length))
  // Shapes that go to all sides are broad: a quarter as many places do.
  const bent=levelsOf(Math.max(1,w>>1),Math.max(1,h>>1)),shift=moves.length?array('shift',RGBAFormat,HalfFloatType,NoColorSpace,[bent[0].w,bent[0].h],moves.length):null

  // Working space for one surface at a time.
  const S=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC,rowOf=(w,bytes)=>Math.ceil(w*bytes/256)*64
  let bits=0
  for(const l of levels)l.out=bits,bits+=rowOf(l.w,4)*l.h
  for(const some of [[coarse,2],[bent,8]])some[0].reduce((at,l)=>{l.out=at;return at+rowOf(l.w,some[1])*l.h},0)
  const scratch={plane:device.createBuffer({size:texels*16,usage:S}),field:device.createBuffer({size:(w*h+texels)*4,usage:S}),right:device.createBuffer({size:texels*4,usage:S}),packed:device.createBuffer({size:Math.max(bits,w*h*2,shift?bent.reduce((s,l)=>s+rowOf(l.w,8)*l.h,0):0)*4,usage:S})}
  const STEP=256,ROOM=1024,params=device.createBuffer({size:STEP*ROOM,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  held.push(()=>{for(const b of [...Object.values(scratch),params])b.destroy();for(const f of uploaded.values())f.release()})
  const group=device.createBindGroup({layout:main,entries:[{binding:0,resource:{buffer:params,size:128}},...['plane','field','right','packed'].map((k,i)=>({binding:i+1,resource:{buffer:scratch[k]}}))]})
  const blank=device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING}),nothing=device.createBindGroup({layout:picture,entries:[{binding:0,resource:blank.createView()},{binding:1,resource:sampler}]})
  const data=new ArrayBuffer(STEP*ROOM),u32=new Uint32Array(data),f32=new Float32Array(data)
  let steps=[]
  const run=(name,{size=[w,h],over=size,src=[1,1],from=[0,1,2,3],scale=[1,1,1,1],bias=[0,0,0,0],to=0,count=1,kind=0,level=0,read=0,write=0,row=0,colour=0,metre=[1,1],mix=0,picture=nothing}={})=>{
    if(steps.length===ROOM)flush()
    const o=steps.length*STEP/4,four=v=>[0,1,2,3].map(i=>[v].flat()[i]??[v].flat()[0]??0)
    u32.set([...size,...src,...four(from)],o);f32.set([...four(scale),...four(bias)],o+8);u32.set([to,count,kind,level,read,write,row,colour],o+16);f32.set([...metre,mix,0],o+24)
    steps.push({name,over,picture})
  }
  const flush=(then)=>{
    device.queue.writeBuffer(params,0,data,0,Math.max(4,steps.length*STEP))
    const encoder=device.createCommandEncoder()
    if(steps.length){
      const pass=encoder.beginComputePass()
      steps.forEach(({name,over,picture},i)=>{
        pass.setPipeline(pipelines[name]);pass.setBindGroup(0,group,[i*STEP]);pass.setBindGroup(1,picture)
        pass.dispatchWorkgroups(Math.ceil(over[0]/8),Math.ceil(over[1]/8))
      })
      pass.end()
    }
    then?.(encoder)
    device.queue.submit([encoder.finish()]);steps=[]
  }
  const readBack=async(buffer,offset,size)=>{
    const to=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
    flush(e=>e.copyBufferToBuffer(buffer,offset,to,0,size))
    await to.mapAsync(GPUMapMode.READ)
    const out=new Float32Array(to.getMappedRange().slice(0));to.destroy()
    return out
  }

  // A picture on the card, for as long as it is read.
  const uploaded=new Map()
  const bind=file=>{
    if(uploaded.has(file))return uploaded.get(file)
    const p=pictures.get(file);let texture,own=true
    if(p.texture){renderer.initTexture(p.texture);texture=renderer.backend.get(p.texture).texture;own=false}
    else if(p.pixels){
      const n=p.pixels.length/(p.width*p.height),rgba=new Float32Array(p.width*p.height*4)
      for(let i=0;i<p.width*p.height;i++)for(let k=0;k<4;k++)rgba[i*4+k]=k<n?p.pixels[i*n+k]:k===3?1:p.pixels[i*n]
      texture=device.createTexture({size:[p.width,p.height],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
      const half=new Uint16Array(rgba.length);for(let i=0;i<half.length;i++)half[i]=toHalf(rgba[i])
      device.queue.writeTexture({texture},half,{bytesPerRow:p.width*8},[p.width,p.height])
    }else{
      texture=device.createTexture({size:[p.width,p.height],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT})
      device.queue.copyExternalImageToTexture({source:p.image},{texture,premultipliedAlpha:false},[p.width,p.height])
    }
    const made={src:[p.width,p.height],linear:/srgb/.test(texture.format),release(){if(own)texture.destroy();if(!p.keep)p.image?.close?.()},
      group:device.createBindGroup({layout:picture,entries:[{binding:0,resource:texture.createView({dimension:'2d',baseMipLevel:0,mipLevelCount:1})},{binding:1,resource:sampler}]})}
    uploaded.set(file,made)
    return made
  }
  // Put one kind of value into the working space.
  const place=(source,channel,to,write=0)=>{
    const {size,tone,base}=CHANNELS[channel]
    if(!source?.file){run('flat_',{to,count:size,bias:source?.value??base,write});return}
    const p=bind(source.file),from=[...source.from].map(c=>'rgba'.indexOf(c)),scale=[source.scale??1].flat(),flip=source.invert?-1:1,turn=i=>channel==='shift'&&i===1&&!source.down?-1:1
    run('put',{src:p.src,picture:p.group,from:channel==='normal'?[0,1]:from,to,count:size,write,kind:channel==='normal'?source.down?3:2:tone&&!p.linear?1:0,
      scale:from.map((_,i)=>flip*turn(i)*(scale[i]??scale[0]??1)),bias:from.map((_,i)=>turn(i)*((source.invert?1:0)+([source.bias??0].flat()[i]??[source.bias].flat()[0]??0)))})
  }
  const send=(target,layer,bytes,which=levels)=>flush(encoder=>{
    which.forEach((l,mipLevel)=>encoder.copyBufferToTexture({buffer:scratch.packed,offset:l.out*4,bytesPerRow:rowOf(l.w,bytes)*4,rowsPerImage:l.h},{texture:target.gpu,mipLevel,origin:[0,0,layer]},[l.w,l.h,1]))
  })
  const halves=(name,from=0)=>{for(let i=from;i<levels.length-1;i++){const a=levels[i],b=levels[i+1];run(name,{size:[a.w,a.h],over:[b.w,b.h],read:a.at,write:b.at})}}

  const surfaces={},files=new Map()
  for(const s of list)for(const src of Object.values(s.sources))if(src.file)files.set(src.file,(files.get(src.file)??0)+1)
  for(const s of list)if(!drawn.includes(s)){
    const value=c=>s.sources[c]?.value??CHANNELS[c].base,relief=s.given.relief??1
    surfaces[s.name]={name:s.name,index:-1,extra:[],size:s.size,relief,has:Object.fromEntries(Object.entries(s.sources).filter(([c])=>!APART.includes(c)).map(([c,v])=>[c,v.value])),gain:{},shift:-1,once:false,lost:[0],walls:0,depth:0,match:null,spread:0,below:new Array(17).fill(0),range:[0,0],
      colour:[...value('colour')],roughness:value('roughness')[0],ao:value('ao')[0],texel:Math.max(...s.size),low:{w:1,h:1,values:new Float32Array(1)}}
  }
  for(const [index,s] of drawn.entries()){
    const {sources,given,size}=s,metre=[size[0]/w,size[1]/h],n=w*h
    // Steepness and height from the pictures, as far as there are any.
    const steep=!!sources.normal?.file,high=!!sources.height?.file
    place(sources.normal,'normal',0)
    place(sources.height,'height',2)
    let depth=given.depth??null,match=null,weight=given.once?.004*(2048/Math.max(w,h))**2:1e-5
    if(high&&steep){
      // Compare at about a thousand pixels, where rounding decides nothing.
      const k=Math.max(0,Math.round(Math.log2(Math.max(w,h)/1024)));halves('halve')
      const l=levels[Math.min(k,levels.length-1)],small=await readBack(scratch.plane,l.at*16,l.w*l.h*16),hs=new Float32Array(l.w*l.h),gs=new Float32Array(l.w*l.h*2)
      for(let i=0;i<hs.length;i++){gs[i*2]=small[i*4];gs[i*2+1]=-small[i*4+1];hs[i]=small[i*4+2]}
      const fit=fitDepth(hs,gs,l.w,l.h,size)
      match=fit.match
      depth??=match>.3?fit.depth:null
      // The better the two agree, the more of the height map stays.
      weight=Math.max(weight,match>.3?.002+.02*Math.max(0,match-.5):1e-5)
    }
    // Where the user asks for another depth, all of it gets deeper alike.
    const use=high&&(match===null||match>.3)
    if(use)depth??=.02
    run('lift',{to:2,scale:use?depth:0})
    if(!steep)run('steep',{metre})
    else if(high||given.depth!==0){
      const L=levels.filter(l=>l.w>=4&&l.h>=4),off=n
      run('aim',{metre,write:0})
      for(const l of L)run('clear',{size:[l.w,l.h],write:off+l.at})
      for(let cycle=0;cycle<9;cycle++){
        const sweep=(l,i,times)=>{for(let k=0;k<times;k++)for(const colour of [0,1])run('relax',{size:[l.w,l.h],read:off+l.at,write:l.at,colour,metre,mix:weight*4**i})}
        L.forEach((l,i)=>{
          if(i&&cycle)run('clear',{size:[l.w,l.h],write:off+l.at})
          sweep(l,i,2)
          if(i<L.length-1)run('down',{size:[l.w,l.h],over:[l.w/2,l.h/2],read:off+l.at,level:l.at,write:L[i+1].at,metre,mix:weight*4**i})
        })
        for(let i=L.length-1;i>0;i--){
          sweep(L[i],i,i===L.length-1?8:1)
          run('up',{size:[L[i].w,L[i].h],over:[L[i-1].w,L[i-1].h],read:off+L[i].at,write:off+L[i-1].at})
          sweep(L[i-1],i-1,1)
        }
      }
      run('settle',{read:off})
    }
    // The height at every level, in 'right' from here on.
    run('copy1');halves('halve1')
    const relief=given.relief??1,comb=given.comb!==false&&(high||steep)&&w>=64&&h>=64
    if(comb){
      run('way',{to:3,level:2,metre});run('comb',{kind:0,scale:relief*.9,metre})
      if(steep)run('comb',{kind:1,scale:relief*.9,metre,write:n})
      run('combed',{kind:0});if(steep)run('combed',{kind:1,read:n})
      halves('halve1');if(!steep)run('steep',{metre})
    }
    const k=Math.max(0,Math.ceil(Math.log2(Math.max(w,h)/512))),small=levels[k],low=await readBack(scratch.right,small.at*4,small.w*small.h*4)
    let middle=0;for(const v of low)middle+=v/low.length
    for(let i=0;i<low.length;i++)low[i]-=middle
    let spread=0;for(const v of low)spread+=v*v/low.length
    spread=Math.sqrt(spread)
    const below=quantiles(low,16)
    for(const l of levels)run('encodeHeight',{size:[l.w,l.h],over:[Math.ceil(l.w/2),l.h],read:l.at,write:l.out,row:rowOf(l.w,2),bias:middle})
    send(height,index,2)
    // What each level hides of the height, as the depth of the usual bump.
    let group=0
    const fine=levels.slice(0,-1).map((l,i)=>{const at=group,n=Math.ceil(l.w/8)*Math.ceil(l.h/8);group+=n;run('lose',{size:[l.w,l.h],read:l.at,level:levels[i+1].at,write:at});return {at,n}})
    const parts=await readBack(scratch.packed,0,group*4),lost=[0]
    for(const {at,n} of fine){let sum=0;for(let i=at;i<at+n;i++)sum+=parts[i];lost.push(Math.sqrt(lost[lost.length-1]**2+sum/n))}
    // How much of it is steeper than 45 degrees: there a picture taken from
    // above has nothing to show.
    let walls=0
    for(let y=0;y<small.h;y++)for(let x=0;x<small.w;x++){
      const i=y*small.w+x,gx=(low[y*small.w+(x+1)%small.w]-low[i])/size[0]*small.w,gy=(low[(y+1)%small.h*small.w+x]-low[i])/size[1]*small.h
      if((gx*gx+gy*gy)*relief*relief>1)walls++
    }
    coarse.forEach((l,i)=>run('uneven',{size:[w,h],over:[l.w,l.h],src:[l.w,l.h],count:Math.max(0,i-1),level:Math.min(levels.length-1,i+2),kind:i?1:0,from:i?[coarse[i-1].w,coarse[i-1].h]:[1,1],read:i?n+coarse[i-1].at:0,write:n+l.at}))
    // How steep, how rough, how hollow.
    place(sources.roughness,'roughness',2)
    if(spread>0)run('listen',{to:3,kind:1,level:Math.max(1,levels.length-1-7),scale:[.16/spread,.16/spread],metre});else run('flat_',{to:3,bias:.5})
    run('spread');halves('halve')
    for(const l of levels)run('encode',{size:[l.w,l.h],read:l.at,write:l.out,row:rowOf(l.w,4),kind:2})
    send(shape,index,4)
    // Where places go aside as well, each way is one more height.
    if(sources.shift?.file){
      place(sources.shift,'shift',0)
      for(let to=0;to<3;to++){
        run('single',{to});halves('halve1')
        coarse.forEach((l,i)=>run('uneven',{size:[w,h],over:[l.w,l.h],src:[l.w,l.h],count:Math.max(0,i-1),level:Math.min(levels.length-1,i+2),kind:i?1:0,from:i?[coarse[i-1].w,coarse[i-1].h]:[1,1],read:i?n+coarse[i-1].at:0,write:n+l.at,colour:1}))
      }
      halves('halve')
      const from=levels.length-bent.length
      bent.forEach((l,i)=>run('encodeShift',{size:[l.w,l.h],read:levels[i+from].at,write:l.out,row:rowOf(l.w,8)}))
      send(shift,moves.indexOf(s),8,bent)
      run('copy1');halves('halve1')
    }
    for(const l of coarse)run('encodeUneven',{size:[l.w,l.h],over:[Math.ceil(l.w/2),l.h],read:n+l.at,write:l.out,row:rowOf(l.w,2)})
    send(uneven,index,2,coarse)
    // Its colour, and the sky it sees.
    place(sources.colour,'colour',0)
    if(sources.ao)place(sources.ao,'ao',3);else if(spread>0)run('listen',{to:3,metre});else run('flat_',{to:3,bias:1})
    if(comb&&sources.colour?.file){run('way',{to:4,level:2,metre});run('comb',{kind:2,scale:relief*.5,metre});run('combed',{kind:2})}
    halves('halve')
    for(const l of levels)run('encode',{size:[l.w,l.h],read:l.at,write:l.out,row:rowOf(l.w,4),kind:1})
    send(colour,index,4)
    const last=levels[levels.length-1],mean=await readBack(scratch.plane,last.at*16,16)
    // A glow can be stronger than a texture holds, and a leaf is thinner than a
    // metre by far: the picture up to 1, and what that stands for beside it.
    const gain={}
    for(const [i,target] of extra.entries()){
      if(!takers[i].includes(s))continue
      for(const [c,slot] of Object.entries(slots))if(slot.texture===i){
        const src=sources[c],all=['glow','thickness'].includes(c)&&src?.file?Math.max(...[src.scale??1].flat()):1,most=c==='thickness'&&all>0||all>1?all:1
        if(most!==1)gain[c]=most
        place(most!==1?{...src,scale:[src.scale].flat().map(v=>v/most)}:src,c,slot.from)
      }
      halves('halve')
      for(const l of levels)run('encode',{size:[l.w,l.h],read:l.at,write:l.out,row:rowOf(l.w,4)})
      send(target,takers[i].indexOf(s),4)
    }
    for(const src of Object.values(sources))if(src.file&&uploaded.has(src.file)){
      const left=files.get(src.file)-1;files.set(src.file,left)
      if(!left){uploaded.get(src.file).release();uploaded.delete(src.file)}
    }
    // What it has: 'map' where a picture says it, the number where one is given.
    const has=Object.fromEntries(Object.entries(sources).filter(([c])=>!APART.includes(c)).map(([c,v])=>[c,v.file?'map':v.value]))
    surfaces[s.name]={name:s.name,index,extra:takers.map(l=>l.indexOf(s)),size,relief,has,gain,shift:moves.indexOf(s),once:!!s.given.once,lost:lost.map(v=>v*relief),walls:walls/low.length,depth:depth??0,match,spread:spread*relief,below:below.map(v=>v*relief),range:[below[0]*relief,below[below.length-1]*relief],
      colour:[mean[0],mean[1],mean[2]],texel:Math.max(...metre),low:{w:small.w,h:small.h,values:low}}
  }
  await device.queue.onSubmittedWorkDone()
  for(const b of Object.values(scratch))b.destroy()
  params.destroy();blank.destroy()
  const bytes=Math.max(1,drawn.length)*(levels.total*(4+4+2)+coarse.total*2)+takers.reduce((s,l)=>s+l.length,0)*levels.total*4+moves.length*bent.total*8
  return {colour:colour.map,shape:shape.map,height:height.map,uneven:uneven.map,shift:shift?.map??null,extra:extra.map(e=>e.map),slots,surfaces,size:[w,h],bytes,
    dispose(){for(const t of [colour,shape,height,uneven,shift,...extra])t?.map.dispose()}}
}
const F=new Float32Array(1),I=new Uint32Array(F.buffer)
function toHalf(v){
  F[0]=v;const x=I[0],s=x>>>16&0x8000,e=(x>>>23&255)-112,m=x&0x7fffff
  if(e<=0)return e<-10?s:s|((m|0x800000)>>(14-e))
  return e>30?s|0x7bff:s|e<<10|m>>13
}
