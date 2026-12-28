import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,mix,screenUV,texture,uniform,vec2,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {PIECES} from './bolt.js'
import {country} from './region-light.js'

// What a flash of lightning adds to the finished picture: the light in the
// clouds, whose spread they hold ready, the channel in front of them, and
// the light on everything the camera sees. It lasts a few frames and costs
// next to nothing in between.
//
// The channel is drawn from its own geometry, so it is as sharp as the
// screen. Only the pieces near a pixel matter: they are sorted into bands
// across the screen. A few long pieces give the glow around it.
const BANDS=96,MOST=48,LONG=8,RIM=.006,GLOW=.22

// Where the surface behind a pixel is, seen from the camera.
const place=wgslFn(`
fn flashPlace(uv: vec2f, z: f32, lens: mat4x4f) -> vec3f {
  let v = lens*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,z,1.0);
  return v.xyz/v.w;
}
`)
// The depth picture knows the place of far things only to some metres, so
// their neighbours say nothing about how they lean. Neighbours farther apart
// do. x: how many pixels, y: how far the lean can be trusted then, z: metres
// by which a place may be off.
const span=wgslFn(`
fn flashSpan(uv: vec2f, z: f32, clear: f32, high: f32, lens: mat4x4f) -> vec3f {
  let v = flashPlace(uv,z,lens);
  // Two steps of a depth of 24 bits. Taking two places from each other
  // would only show how they were rounded.
  let rough = v.z*v.z*abs(lens[2][3])*select(1.2e-7,1.2e-7*z,clear<0.5);
  let pixel = length(flashPlace(uv+vec2f(0.0,high),z,lens)-v);
  let apart = clamp(round(8.0*rough/pixel),1.0,14.0);
  return vec3f(apart,1.0-smoothstep(0.2,0.5,rough/(apart*pixel)),rough);
}
`,[place])
const lean=wgslFn(`
fn flashLean(uv: vec2f, z: f32, side: vec4f, clear: f32, apart: vec2f, far: vec3f, lens: mat4x4f, up: vec3f) -> vec3f {
  let v = flashPlace(uv,z,lens);
  let s = select(side,vec4f(z),side==vec4f(clear));
  let l = v-flashPlace(uv-vec2f(apart.x,0.0),s.x,lens);
  let r = flashPlace(uv+vec2f(apart.x,0.0),s.y,lens)-v;
  let u = flashPlace(uv-vec2f(0.0,apart.y),s.z,lens)-v;
  let d = v-flashPlace(uv+vec2f(0.0,apart.y),s.w,lens);
  let n = normalize(cross(flashAlong(l,r,far.z),flashAlong(d,u,far.z))+vec3f(0.0,0.0,1e-9));
  // All that is seen from here faces this way more or less, and up.
  return normalize(mix(normalize(up*0.7-normalize(v)),n,far.y)+vec3f(0.0,0.0,1e-6));
}
// Neighbours that agree belong to the same surface, or else the nearer one.
fn flashAlong(a: vec3f, b: vec3f, rough: f32) -> vec3f {
  if (abs(a.z-b.z)<2.0*rough+0.3*min(abs(a.z),abs(b.z))) { return (a+b)*0.5; }
  return select(a,b,abs(b.z)<abs(a.z));
}
`,[place])
// How much of a flash a white surface shows.
const onLand=wgslFn(`
fn flashOnLand(v: vec3f, n: vec3f, from_: vec4f, foot: vec4f, up: vec3f, light: vec4f) -> vec3f {
  let way = foot.xyz-from_.xyz;
  let t = foot.w*clamp(dot(v-from_.xyz,way)/max(dot(way,way),1.0),0.0,1.0);
  let to = from_.xyz+way*t-v;
  let far = dot(to,to);
  // The channel is a lamp that shines from one side.
  let close = foot.xyz-v;
  let lamp = foot.w*light.x*max(dot(n,to),0.0)*inverseSqrt(max(far,1.0))*(2.0/(1.0+far/2.25e6)+10.0/(1.0+dot(close,close)/900.0));
  // The base of the cloud around the flash glows and shines down from a
  // wide part of the sky. Farther off it is seen at a flat angle.
  let base = from_.xyz-v;
  let away = max(length(base),1.0);
  let wide = light.z*max(dot(base,up)/away,0.3)/(away*away*1e-6+0.3)*(0.5+0.5*dot(n,normalize(base/away+up)));
  return vec3f(0.72,0.81,1.0)*(lamp+wide);
}
`)
const boltAt=wgslFn(`
fn flashBolt(lines: texture_2d<f32>, uv: vec2f, z: f32, clear: f32, lens: mat4x4f, box: vec4f, frame: vec4f) -> vec3f {
  if (any(uv<box.xy)||any(uv>box.zw)) { return vec3f(0.0); }
  let limit = select(length(flashPlace(uv,z,lens)),1e9,z==clear);
  let p = uv*vec2f(frame.x,1.0);
  let pixel = frame.y;
  var core = 0.0;
  var rim = 0.0;
  var glow = 0.0;
  let band = clamp(i32(select(uv.y,uv.x,frame.w>0.5)*${BANDS}.0),0,${BANDS-1});
  for (var i = 0; i < ${MOST}; i++) {
    let a = textureLoad(lines,vec2i(i*2,band),0);
    if (a.x<-1e5) { break; }
    let b = textureLoad(lines,vec2i(i*2+1,band),0);
    let s = a.zw-a.xy;
    let t = clamp(dot(p-a.xy,s)/max(dot(s,s),1e-12),0.0,1.0);
    let far = mix(b.x,b.y,t);
    if (far>limit) { continue; }
    let l = length(p-a.xy-s*t);
    let bright = mix(b.z,b.w,t);
    // About two metres shine. Far away that is less than a pixel.
    let true_ = 1.0*frame.z/far;
    let half = max(true_,0.6*pixel);
    core = max(core,bright*sqrt(min(1.0,true_/half))*(1.0-smoothstep(half-0.35*pixel,half+0.75*pixel,l)));
    rim = max(rim,bright*exp(-l/(half*2.0+2.0*pixel))*(1.0-smoothstep(${RIM/2},${RIM},l)));
  }
  for (var i = 0; i < ${LONG}; i++) {
    let a = textureLoad(lines,vec2i(i*2,${BANDS}),0);
    if (a.x<-1e5) { break; }
    let b = textureLoad(lines,vec2i(i*2+1,${BANDS}),0);
    let s = a.zw-a.xy;
    let t = clamp(dot(p-a.xy,s)/max(dot(s,s),1e-12),0.0,1.0);
    let far = mix(b.x,b.y,t);
    let l = length(p-a.xy-s*t);
    let w = 0.008+40.0*frame.z/far;
    let edge = max(0.0,1.0-l*l/${(GLOW*GLOW).toFixed(5)});
    // It lies in the air around the channel, so it ends at nearer things.
    glow = max(glow,mix(b.z,b.w,t)*edge*edge/(1.0+l*l/(w*w))*smoothstep(far*0.8,far,limit));
  }
  return vec3f(1.0)*core+vec3f(0.5,0.52,1.0)*rim*0.16+vec3f(0.55,0.66,1.0)*glow*0.022;
}
`,[place])

export function flashView(device,{lens,clear,wrap}){
  const lines=device.createTexture({label:'Lightning',size:[MOST*2,BANDS+1],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
  const list=texture(wrap(lines)),data=new Float32Array(MOST*2*(BANDS+1)*4),count=new Uint8Array(BANDS)
  const on=uniform(0),glow=uniform(0),light=uniform(new T.Vector4()),from=uniform(new T.Vector4()),foot=uniform(new T.Vector4()),up=uniform(new T.Vector3())
  const box=uniform(new T.Vector4()),frame=uniform(new T.Vector4()),texel=uniform(new T.Vector2())
  // The light in which the picture shows the land without the flash, where
  // the camera is, and the air between.
  const shown=uniform(new T.Vector4()),stands=uniform(new T.Matrix4()),lit=[0,1,2].map(()=>uniform(new T.Matrix4()))
  let air=null
  const p=new T.Vector4(),turn=new T.Quaternion(),v=new T.Vector3()
  // strike: what the system says of the flash, or null. "world" turns a way
  // from the eye into clip space. Brightness counts in what the screen shows.
  // "land" is the light on the land (RegionLight), if there is any, and
  // "ambient" what a white wall shows under this sky.
  function update(strike,{world,camera,eye,sunlight,exposure,ambient,land}){
    on.value=glow.value=0
    if(!strike?.glow||!texel.value.x)return
    const show=1/Math.max(exposure,1e-6),aspect=texel.value.y/texel.value.x
    camera.getWorldQuaternion(turn).invert()
    const seen=(q,out,w)=>{v.set(q[0]-eye.x,q[1]-eye.y,q[2]-eye.z).applyQuaternion(turn);out.value.set(v.x,v.y,v.z,w)}
    seen(strike.at,from,0)
    if(strike.foot)seen(strike.foot,foot,1);else foot.value.set(0,0,0,0)
    // By day a flash shows on the dark base of a storm and hardly beside
    // the sun. By night the camera is wide open, and it fills the sky.
    glow.value=Math.min(.08*sunlight,14*show)*strike.glow
    light.value.set(Math.min(.025*sunlight,.8*show)*strike.glow,0,glow.value,0)
    up.value.set(0,1,0).applyQuaternion(turn)
    stands.value.copy(camera.matrixWorld)
    if(land)land.rows.forEach((row,i)=>lit[i].value.copy(row.value))
    shown.value.set(...ambient,land?land.strength/Math.PI:0)
    on.value=1
    box.value.set(2,2,-1,-1)
    if(!strike.pieces)return
    const scale=camera.projectionMatrix.elements[5]*.5,bright=26*show
    data.fill(-1e6);count.fill(0)
    // Ends of a piece on the screen, in heights of it. What lies behind the
    // eye is cut off.
    const ends=(piece,out)=>{
      const [ax,ay,az,bx,by,bz]=piece,to=(x,y,z)=>{p.set(x-eye.x,y-eye.y,z-eye.z,1);const far=Math.hypot(p.x,p.y,p.z);p.applyMatrix4(world);return [p.x,p.y,p.w,far]}
      let a=to(ax,ay,az),b=to(bx,by,bz)
      if(a[2]<1&&b[2]<1)return false
      const cut=(q,r)=>{const s=(1-q[2])/(r[2]-q[2]);return q.map((n,i)=>n+(r[i]-n)*s)}
      if(a[2]<1)a=cut(a,b);else if(b[2]<1)b=cut(b,a)
      const on=q=>[(q[0]/q[2]*.5+.5)*aspect,.5-q[1]/q[2]*.5]
      out.set([...on(a),...on(b),a[3],b[3]])
      return true
    }
    const e=new Float32Array(6),all=[]
    let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9
    for(let i=0;i<PIECES.all;i++){
      const o=i*8,trunk=i<PIECES.trunk,k=trunk?strike.glow:strike.limbs
      const [s0,s1]=[strike.seen[i*2],strike.seen[i*2+1]]
      if((s0+s1)*k<.002||!ends(strike.pieces.subarray(o,o+6),e))continue
      const air=far=>Math.exp(-far/22000),b0=strike.pieces[o+6]*s0*k*bright*air(e[4]),b1=strike.pieces[o+7]*s1*k*bright*air(e[5])
      all.push([...e,b0,b1])
      if(trunk){x0=Math.min(x0,e[0],e[2]);x1=Math.max(x1,e[0],e[2]);y0=Math.min(y0,e[1],e[3]);y1=Math.max(y1,e[1],e[3])}
    }
    if(!all.length)return
    // Bands lie across the way the channel runs.
    const flat=(Math.min(x1,aspect)-Math.max(x0,0))/aspect>Math.min(y1,1)-Math.max(y0,0),[i0,i1,size]=flat?[0,2,aspect]:[1,3,1]
    for(const a of all){
      const low=Math.max(0,Math.floor((Math.min(a[i0],a[i1])-RIM)/size*BANDS)),high=Math.min(BANDS-1,Math.floor((Math.max(a[i0],a[i1])+RIM)/size*BANDS))
      for(let k=low;k<=high;k++)if(count[k]<MOST)data.set(a,(k*MOST+count[k]++)*8)
    }
    // The glow comes from the trunk in eight parts.
    const step=PIECES.trunk/LONG
    let k=0
    for(let i=0;i<LONG;i++){
      const s=i*step*8,t=((i+1)*step-1)*8,one=new Float32Array(6)
      one.set(strike.pieces.subarray(s,s+3));one.set(strike.pieces.subarray(t+3,t+6),3)
      if(!ends(one,e))continue
      const air=far=>Math.exp(-far/22000)*strike.glow*bright
      data.set([...e,strike.seen[i*step*2]*air(e[4]),strike.seen[((i+1)*step-1)*2+1]*air(e[5])],(BANDS*MOST+k++)*8)
    }
    for(const a of all){x0=Math.min(x0,a[0],a[2]);x1=Math.max(x1,a[0],a[2]);y0=Math.min(y0,a[1],a[3]);y1=Math.max(y1,a[1],a[3])}
    box.value.set((x0-GLOW)/aspect,y0-GLOW,(x1+GLOW)/aspect,y1+GLOW)
    frame.value.set(aspect,texel.value.y,scale,flat?1:0)
    device.queue.writeTexture({texture:lines},data,{bytesPerRow:MOST*2*16},[MOST*2,BANDS+1])
  }
  // The surface under the clouds and the channel over them. The picture
  // without the flash says how bright the land is by nature, once the air in
  // front of it is taken away and it is compared with the light it has.
  function over(surface,clouds,depthNode,uv=screenUV){
    return Fn(()=>{
      const base=vec3(surface).toVar(),bolt=vec3(0).toVar()
      If(on.greaterThan(0),()=>{
        const depth=at=>depthNode.sample(at).level(0).r,here=depth(uv).toVar()
        If(here.notEqual(clear),()=>{
          const far=span(uv,here,clear,texel.y,lens).toVar(),apart=texel.mul(far.x).toVar()
          const side=vec4(depth(uv.sub(vec2(apart.x,0))),depth(uv.add(vec2(apart.x,0))),depth(uv.sub(vec2(0,apart.y))),depth(uv.add(vec2(0,apart.y))))
          const v=place(uv,here,lens).toVar(),n=lean(uv,here,side,clear,apart,far,lens,up).toVar()
          const p=stands.mul(vec4(v,1)).xyz.toVar()
          const white=mix(shown.rgb,country({n:stands.mul(vec4(n,0)).xyz,y:p.y,a:lit[0],b:lit[1],c:lit[2]}).mul(shown.w),shown.w.greaterThan(0).select(1,0))
          const {adds,leaves}=air?air(stands.mul(vec4(0,0,0,1)).xyz,p):{adds:vec3(0),leaves:vec3(v.length().div(-25000).exp())}
          const own=base.sub(adds).div(leaves.max(.05).mul(white).max(1e-8)).clamp(0,.8)
          base.addAssign(own.mul(leaves).mul(onLand(v,n,from,foot,up,light)))
        })
        bolt.assign(boltAt(list,uv,here,clear,lens,box,frame))
      })
      return base.mul(clouds.a).add(clouds.rgb).add(bolt)
    })()
  }
  return {over,update,glow,
    // before(eye,place): what the air between two places adds and leaves.
    set air(before){air=before},resize(w,h){texel.value.set(1/w,1/h)},get active(){return on.value>0},bytes:data.byteLength,dispose(){lines.destroy()}}
}
