import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,wgslFn,instanceIndex,storage,uniform,vec2,vec3,vec4,attribute,positionPrevious,
  normalLocal,positionGeometry,normalWorldGeometry,faceDirection,materialColor,uv,float,
  smoothstep,mix,sin,texture} from "../node_modules/three/build/three.tsl.js"

// One workgroup per hanging panel. A thread owns a knot. No thread may
// exit early, including the three attached to rings. Every iteration
// reads one shared pose before publishing any of the corrected positions.
export const across=13,down=19,knots=across*down
const solve=wgslFn(`
fn drape(index:u32, state:vec4f, speed:vec3f, timing:vec4f)->mat3x3f{
  let id=i32(index%247u);
  let col=id%13;
  let row=id/13;
  let u=f32(col)/12.;
  let v=f32(row)/18.;
  let side=state.w;
  let phase=f32(index/247u)*2.41;
  let pinned=row==0 && (col==1 || col==6 || col==11);
  let top=vec3f((u-.5)*.54,-.025,0.);
  let x=f32(col-6);
  let ruffle=sin((x+5.)*1.256637+v*(.75+sin(phase)*2.1));
  let crease=ruffle*(.026+.014*v);
  let drop=.022*abs(sin((x+5.)*.6283185));
  var p=state.xyz;
  var vel=speed;
  let start=timing.x;
  let seconds=start/90.;
  if(timing.z>.5){
    let bend=.18+.074*sin(phase+seconds*1.3)+.086*(u-.5);
    p=top+vec3f(.041*v*v*side,-1.28*v-drop+v*bend*bend*.54,
       crease+side*v*v*bend+v*.038*sin(phase+u*7.+v*3.5));
    vel=vec3f(0.);
  }
  let dx=.050;
  let dy=1.30/18.;
  let diagonal=length(vec2f(dx,dy));
  let dt=1./90.;
  let anchor=vec3f(top.x,top.y-drop,.026*sin((x+5.)*1.256637));
  if(pinned){p=top;}
  for(var k=0;k<i32(timing.y);k++){
    let time=(start+f32(k))/90.;
    let gust=sin(3.1*time+phase*.34-v*4.8+u*2.);
    let flutter=sin(7.8*time-11.*v+phase+u*4.1);
    let pressure=side*(3.4+2.8*gust+1.45*flutter)*timing.w;
    let force=vec3f(side*1.3*gust-4.*(p.x-top.x),-9.81,pressure);
    let last=p;
    vel=vel*.976+force*dt;
    p+=vel*dt;
    if(pinned){p=top;}
    weave[id]=p;
    workgroupBarrier();
    for(var cycle=0;cycle<8;cycle++){
      var delta=vec3f(0.);
      if(!pinned){
        if(col>0){delta+=link(p,id-1,dx);}
        if(col<12){delta+=link(p,id+1,dx);}
        if(row>0){delta+=link(p,id-13,dy);}
        if(row<18){delta+=link(p,id+13,dy);}
        if(col>0 && row>0){delta+=.42*link(p,id-14,diagonal);}
        if(col<12 && row>0){delta+=.42*link(p,id-12,diagonal);}
        if(col>0 && row<18){delta+=.42*link(p,id+12,diagonal);}
        if(col<12 && row<18){delta+=.42*link(p,id+14,diagonal);}
        if(col>1){delta+=.13*link(p,id-2,2.*dx);}
        if(col<11){delta+=.13*link(p,id+2,2.*dx);}
        if(row>1){delta+=.32*link(p,id-26,2.*dy);}
        if(row<17){delta+=.32*link(p,id+26,2.*dy);}
        p+=delta*.192;
        // Limit accumulated stretch along the warp. The upper edge
        // between adjacent rings retains a small amount of slack.
        let span=p-anchor;
        let distance=length(span);
        p-=span*max(0.,1.-(1.303*v+.0017)/max(.001,distance))*.72;
        if(row==0){p=mix(p,anchor,.22);}
      }
      workgroupBarrier();
      weave[id]=p;
      workgroupBarrier();
    }
    vel=clamp((p-last)/dt,vec3f(-3.6),vec3f(3.6));
    workgroupBarrier();
  }
  weave[id]=p;
  workgroupBarrier();
  let a=weave[id+min(1,12-col)]-weave[id-min(1,col)];
  let b=weave[id-min(1,row)*13]-weave[id+min(1,18-row)*13];
  let n=cross(a,b);
  return mat3x3f(p,vel,n/max(.000001,length(n)));
}

var<workgroup> weave:array<vec3f,247>;

fn link(p:vec3f,i:i32,rest:f32)->vec3f{
  let delta=weave[i]-p;
  return delta*(1.-rest/max(.000001,length(delta)));
}
`)

export function clothGrid(posts,own){
  const count=posts.length*knots
  const grid=own(new T.BufferGeometry())
  const write=name=>{
    const a=new T.StorageBufferAttribute(count,4)
    grid.setAttribute(name,a)
    return storage(a,'vec4',count)
  }
  const state=write('thread'),prior=write('threadPrior'),speed=write('threadSpeed'),normal=write('threadNormal')
  const indices=[],coords=[],positions=[],normals=[]
  for(const [k,{x,y,z,sign}] of posts.entries()){
    for(let j=0;j<down;j++)for(let i=0;i<across;i++){
      const idx=k*knots+i+j*across
      positions.push(x,y-.51,z+sign*.45)
      normals.push(sign,0,0)
      coords.push(i/(across-1),1-j/(down-1))
      grid.attributes.thread.setW(idx,sign)
      if(i&&j)indices.push(idx-across-1,idx-1,idx,idx-across-1,idx,idx-across)
    }
  }
  grid.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  grid.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
  grid.setAttribute('uv',new T.Float32BufferAttribute(coords,2))
  grid.setIndex(indices)
  grid.computeBoundingSphere()
  grid.boundingSphere.radius+=1.6
  const timing=uniform(new T.Vector4()),velocity=uniform(0)
  // Dispatch whole panels. A numeric invocation count makes r187 inject
  // an early return before the workgroup barriers, even for exact multiples.
  const compute=own(Fn(()=>{
    const current=state.element(instanceIndex).toVar()
    const v=speed.element(instanceIndex)
    const result=solve(instanceIndex,current,v.xyz,timing).toVar()
    prior.element(instanceIndex).assign(current)
    state.element(instanceIndex).assign(vec4(result.element(0),current.w))
    v.assign(vec4(result.element(1),0))
    normal.element(instanceIndex).assign(vec4(result.element(2),0))
  })().compute([posts.length,1,1],[knots]).setName('Banner constraints'))
  let fresh=true,carry=0,tick=0
  function update(r,delta,s){
    velocity.value=0
    if(!s.gpuCloth||!s.dressing){fresh=true;carry=0;return}
    carry+=Math.min(delta,6/90)*90
    const steps=Math.min(6,Math.floor(carry+1e-7))
    if(!steps&&!fresh)return
    carry-=steps
    // A short settling period gives the first visible frame a loaded
    // pose. Count integer ticks so dispatch grouping does not alter time.
    const settle=fresh?36:0
    timing.value.set(tick-settle,steps+settle,+fresh,s.rain ? .84 : 1)
    velocity.value=+(!fresh&&s.edgeResolve&&s.motionVectors&&s.temporalAA)
    r.compute(compute)
    fresh=false
    tick+=steps
  }
  const position=Fn(builder=>{
    const knot=attribute('thread','vec4')
    const rotate=v=>vec3(v.z.mul(knot.w),v.y,v.x.mul(knot.w).negate())
    normalLocal.assign(rotate(attribute('threadNormal','vec4')))
    const point=positionGeometry.add(rotate(knot))
    if(builder.renderer.getMRT()?.has('velocity')){
      const before=positionGeometry.add(rotate(attribute('threadPrior','vec4')))
      positionPrevious.assign(mix(point,before,velocity))
    }
    return point
  })()
  return {grid,update,position,compute}
}

export function standardsGPU(posts,own,lights,textureMap,noise,velvet){
  const cloth=clothGrid(posts,own)
  const m=own(new T.MeshPhysicalNodeMaterial({map:textureMap,side:T.DoubleSide,alphaTest:.52}))
  m.positionNode=cloth.position
  const n=normalWorldGeometry.mul(faceDirection)
  const gold=smoothstep(.07,.31,materialColor.g)
  const fray=texture(noise,uv().mul(1.28)).g
  const scuff=texture(noise,uv().mul(vec2(1.12,.42)).add(positionGeometry.z.mul(.31))).r
  const stitch=uv().x.mul(511).add(sin(uv().y.mul(193)).mul(.73))
  const visible=smoothstep(.29,1.4,stitch.fwidth()).oneMinus()
  const yarn=sin(stitch.mul(3.14)).mul(.073).mul(visible)
  const dye=materialColor.rgb.mul(fray.mul(.34).add(.76).add(yarn))
  const tint=dye.mul(mix(vec3(.82,.86,.94),vec3(1,.89,.68),gold)).mul(scuff.mul(.65).add(.59))
  m.colorNode=vec4(tint,materialColor.a)
  m.roughnessNode=mix(.79,.41,gold).add(yarn)
  m.metalnessNode=gold.mul(.53)
  m.sheenNode=mix(vec3(.56,.074,.057),vec3(.81,.39,.15),gold).mul(velvet)
  m.sheenRoughnessNode=float(.52)
  const direct=lights.surface(float(1),gold.mul(.52).add(.016),tint,n,velvet,m.roughnessNode)
  const transmitted=lights.transmit(true).mul(gold.mul(.87).oneMinus())
  m.emissiveNode=tint.mul(transmitted.mul(.36).add(.081)).add(direct)
  const mesh=new T.Mesh(cloth.grid,m)
  mesh.name='Woven standards'
  mesh.receiveShadow=true
  return {mesh,update:cloth.update}
}
