import {lightArray} from './light-buffers.js'
import {Vector3,Vector4} from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,wgslFn,normalWorldGeometry,Loop,uniform,positionWorld,cameraPosition,texture,vec2,vec3,vec4,float,
  smoothstep,mix,sin,cameraViewMatrix} from "../node_modules/three/build/three.tsl.js"

// Integrate in units of pane half-height. The axis bends towards the
// tip as the flame rises, with the yellow outer mantle surrounding a
// hotter core. A short opaque metal burner occludes it when seen from below.
const wick=wgslFn(`
fn lanternRadiance(rel:vec3f,eye:vec3f,clock:f32,defect:vec3f,angle:f32)->vec3f {
  let path=rel-dot(rel,eye)*eye;
  let base=path+vec3f(defect.x,.4*defect.y,defect.z)*.052;
  let beat=sin(clock*9.)+.55*sin(clock*17.38);
  let height=1.04+.093*beat;
  let direction=vec2f(sin(clock*6.2),cos(clock*4.65));
  let distance=length(base*vec3f(1.45,.88,1.45));
  var core=vec3f(0.);
  for(var i=0;i<18;i++){
    let p=base+eye*((f32(i)-8.5)*.11);
    let t=(p.y+.455)/height;
    let axis=direction*t*t*.148+vec2f(sin(t*11.+clock*11.),cos(t*13.-clock*8.))*(.015+.025*t);
    let radius=length(p.xz-axis);
    let flame=.192*pow(max(0.,1.-t),.73)*smoothstep(-.06,.12,t)+.013;
    let fall=smoothstep(-.052,.061,t)*(1.-smoothstep(.85,1.09,t));
    let shell=(1.-smoothstep(.51,1.45,radius/flame))*fall;
    let light=mix(vec3f(1.63,.264,.022),vec3f(4.1,1.92,.39),
      smoothstep(0.,.45,t)*(1.-smoothstep(.1,.89,radius/flame)));
    core+=light*shell;
    let r=length(p.xz);
    let neck=smoothstep(-.85,-.62,p.y);
    let metal=mix(.44,.19,neck)+.056*(1.-smoothstep(.015,.045,abs(p.y+.545)));
    let body=(1.-smoothstep(metal-.015,metal+.025,r))*(1.-smoothstep(-.485,-.46,p.y));
    let rim=1.-smoothstep(.015,.048,abs(p.y+.55));
    core=mix(core,vec3f(.062,.018,.007)+vec3f(.41,.162,.022)*rim,body);
  }
  let fleck=defect.x*.56+defect.y*.22+defect.z*.13;
  let smoke=smoothstep(.32,1.,rel.y+.38*fleck);
  let patina=clamp(.81+.68*fleck-smoke*.52,.22,1.);
  let diffuser=exp(-distance*2.93)*(.88+beat*.058);
  let amber=vec3f(1.,.299,.045)*(diffuser*1.33+.088);
  let silver=vec3f(.068,.111,.166)*pow(1.-min(1.,angle),3.);
  return (core+amber)*patina+silver*(.86+fleck);
}
`)

// Radius, stream speed and phase are keyed by the pane's position.
// The large drops slide down the glass, leaving narrow trails. Small
// drops cling in place. xyz holds the resulting slope and lens area.
const beads=wgslFn(`
fn paneBeads(world:vec3f, n:vec3f, clock:f32, distance:f32, rain:f32)->vec4f {
  let tangent=vec2f(n.z,-n.x);
  let st=vec2f(dot(world.xz,tangent),world.y);
  var film=vec4f(0.);
  for(var i=0;i<2;i++){
    let stream=i==0;
    let size=select(vec2f(91.,83.),vec2f(38.,8.),stream);
    let column=floor(st.x*size.x);
    let pace=fract(sin(column*14.713)*714.38);
    let tick=clock*(.26+pace*.57);
    let fall=select(0.,tick+.13*sin(6.28*tick)+pace,stream);
    let jitter=select(vec2f(sin(st.y*49.7),sin(st.x*63.4))*.37,vec2f(sin((st.y+fall/8.)*36.1)*.092,0.),stream);
    let cell=st*size+jitter+vec2f(0.,fall);
    let key=vec3f(column,floor(cell.y),f32(i));
    var rnd=fract(key*vec3f(.1031,.11369,.13787));
    rnd+=vec3f(dot(rnd,rnd.yzx+19.19));
    rnd=fract((rnd.xxy+rnd.yzz)*rnd.zyx);
    let centre=vec2f(.26+.48*rnd.x,.21+.44*rnd.y);
    let p=fract(cell)-centre;
    let radius=mix(.068,.236,rnd.z*rnd.z);
    let q=p/radius*select(vec2f(1.,.89),vec2f(1.,2.93),stream);
    let r=length(q);
    let mask=(1.-smoothstep(.07,.53,distance*select(.17,.086,stream)))*
      smoothstep(.22,.65,rnd.y)*rain;
    let edge=select(.44,.2,stream);
    let body=(1.-smoothstep(1.-edge,1.+edge,r))*mask;
    let trail=(1.-smoothstep(.08,.33,abs(q.x)))*smoothstep(.012,.052,p.y)
      *(1.-smoothstep(.09,.34,p.y))*select(0.,mask,stream);
    film+=vec4f(q*body,body,trail);
  }
  return film;
}
`)

// A projected tapered mantle for the lower presets. Tilt the axis with
// the viewer's elevation and hide the bottom behind a small brass cup.
const mantle=wgslFn(`
fn shortMantle(rel:vec3f,eye:vec3f,clock:f32,film:vec3f,angle:f32)->vec3f {
  let path=rel-dot(rel,eye)*eye;
  let v=path+film*.043;
  let beat=sin(clock*11.);
  let side=vec2f(eye.z,-eye.x)/max(.01,length(eye.xz));
  let level=v.y/max(.34,dot(eye.xz,eye.xz));
  let t=(level+.46)/(1.1+.08*beat);
  let bend=vec2f(sin(6.2*clock+t*.52),cos(4.65*clock+t*1.09))*.151*t*t;
  let lateral=abs(dot(v.xz-bend,side));
  let radial=mix(lateral,length(v.xz-bend),smoothstep(.49,.94,abs(eye.y)));
  let width=.166*pow(max(0.,1.-t),.76)+.013;
  let core=(1.-smoothstep(.36,1.47,radial/width))*smoothstep(-.02,.105,t)*(1.-smoothstep(.61,1.,t));
  let cup=smoothstep(-.55,-.438,v.y);
  let brass=vec3f(.48,.129,.018)*(1.-smoothstep(.008,.052,abs(v.y+.56)))*(1.-smoothstep(.21,.29,radial));
  let glow=vec3f(.97,.296,.044)*(.072+exp(-length(v*vec3f(1.46,.9,1.46))*2.74)*1.18);
  let flame=vec3f(7.2,2.42,.38)*core*cup;
  let soot=clamp(.82+.45*film.y-.49*smoothstep(.42,1.,rel.y),.21,1.);
  return (glow+flame+brass)*soot+vec3f(.072,.126,.21)*pow(1.-min(1.,angle),3.);
}
`)

// Map and derived fixtures use the same power factor in the light list
// and in the glass shader. No GPU stall or camera-dependent selection.
export function flames(){
  const slots=Array.from({length:192},()=>new Vector4())
  const heights=Array(slots.length).fill(0)
  // Heights and centres are complete once lights.update has called gain
  // for the last fixture. All glass draws consume this same frame snapshot.
  const size=lightArray(heights,'float')
  const centres=lightArray(slots),count=uniform(0,'int'),enabled=uniform(0)
  const optics=uniform(0),rain=uniform(0),integrate=uniform(0)
  const waves=[]
  let clock=0
  function gutter({pos,radius=6,life=.82,depth=.92,speed=24}={}){
    if(!pos?.isVector3 && (!Array.isArray(pos)||pos.length!==3))throw TypeError('Expected a shock origin')
    const centre=pos.isVector3?pos.clone():new Vector3().fromArray(pos)
    if(![radius,life,depth,speed,...centre.toArray()].every(Number.isFinite)||
      !(life>0&&radius>0&&depth>=0&&depth<=1&&speed>0))throw RangeError('Invalid shock parameters')
    const wave={centre,radius,life,depth,speed,age:0}
    if(waves.length===16)waves.shift()
    waves.push(wave)
    return {
      get active(){return waves.includes(wave)},
      remove(){
        const i=waves.indexOf(wave)
        if(i<0)return false
        waves.splice(i,1)
        return true
      }
    }
  }
  function tick(dt,s){
    clock+=dt
    count.value=0
    enabled.value=+!!s.lanternGlass
    optics.value=+(!!s.lanternGlass&&!!s.paneOptics)
    integrate.value=+!!s.lampDetail
    rain.value=+(!!s.wetness&&!!s.rain&&!s.snowfall)
    for(let i=waves.length-1;i>=0;i--){
      const w=waves[i]
      w.age+=dt
      if(w.age>=w.life+w.radius/w.speed)waves.splice(i,1)
    }
  }
  function gain(p,s,pane){
    let scale=1
    if(s.fixtureResponse){
      const seed=p.x*2.39+p.y*5.73+p.z*4.03
      scale+=.04*Math.sin(clock*11+seed)+.026*Math.sin(clock*17.3-seed)+.013*Math.cos(clock*23+seed)
      for(const w of waves){
        const d=w.centre.distanceTo(p)
        if(d>=w.radius)continue
        const progress=(w.age-d/w.speed)/w.life
        if(progress<0 || progress>=1)continue
        const edge=Math.max(0,(d/w.radius-.67)/.33)
        const flutter=Math.min(1,progress*3)*(.18+.18*Math.sin(seed+progress*47))
        scale*=1-w.depth*(1-progress**2)*(1-edge**2)*(1-flutter)
      }
    }
    if(count.value<((s.lampDetail||s.hoistDetail||optics.value)?slots.length:96)){
      const i=count.value++
      const fit=(s.lampDetail||optics.value)&&pane
      heights[i]=fit?pane[3]:0
      if(fit)slots[i].set(pane[0],pane[1],pane[2],scale)
      else slots[i].set(p.x,p.y,p.z,scale)
    }
    return scale
  }
  function pane(mask,noise,time,base){
    const n=normalWorldGeometry
    const active=mask.greaterThan(0).and(optics.greaterThan(0))
    const drop=Fn(()=>{
      const film=vec4(0).toVar()
      If(active.and(rain.greaterThan(0)),()=>{
        film.assign(beads(positionWorld,n,time,cameraPosition.sub(positionWorld).length(),rain))
      })
      return film
    })()
    const tangent=vec3(n.z,0,n.x.negate())
    const bend=tangent.mul(drop.x).add(vec3(0,drop.y,0))
    const rgba=Fn(()=>{
      const response=vec4(base,0).toVar()
      If(mask.greaterThan(0).and(enabled.greaterThan(0)),()=>{
        const distance=float(.42).toVar()
        const selected=vec4(0).toVar(),half=float(0).toVar()
        Loop({start:0,end:count,type:'int'},({i})=>{
          const e=centres.element(i)
          const d=positionWorld.sub(e.xyz)
          const d2=d.dot(d)
          If(d2.lessThan(distance),()=>{
            distance.assign(d2)
            selected.assign(e)
            half.assign(size.element(i))
          })
        })
        If(distance.lessThan(.42),()=>{
          // Project a small interior source through the pane. Grazing
          // views move it behind the brass cage instead of along the face.
          const rel=positionWorld.sub(selected.xyz)
          const eye=cameraPosition.sub(positionWorld).normalize()
          const local=rel.sub(eye.mul(eye.dot(rel))).toVar()
          const t=time.add(selected.x.mul(7.1)).add(selected.z)
          const y=local.y.add(.046)
          const side=local.xz.length().add(sin(t.mul(11).add(y.mul(23))).mul(.009))
          const heart=vec2(side.mul(23),y.mul(10)).length().mul(-1.3).exp()
          const halo=vec2(side.mul(6.9),y.mul(4.4)).length()
          const heat=smoothstep(.002,1.18,halo).oneMinus()
          const st=positionWorld.xz.add(positionWorld.y.mul(vec2(.52,.79)))
          const soot=texture(noise,st.mul(2.21)).level(0).r
          const flecks=texture(noise,st.mul(8.9)).level(0).g
          const glass=soot.mul(.6).add(flecks.mul(.35)).add(.46)
          const edge=vec3(.72,.167,.022).mul(glass).mul(.63)
          const flame=vec3(1,.31,.039).mul(heat.mul(glass).mul(3.6))
            .add(vec3(1,.69,.27).mul(heart.mul(15)))
          const color=edge.add(flame).toVar()
          If(half.greaterThan(.01),()=>{
            const film=texture(noise,st.mul(3.74)).level(0).rgb.sub(.5)
            const facing=normalWorldGeometry.dot(eye).abs()
            const offset=rel.div(half).add(bend.mul(.245))
            If(integrate.greaterThan(0),()=>{
              color.assign(wick(offset,eye,t,film,facing))
            }).Else(()=>{
              color.assign(mantle(offset,eye,t,film,facing))
            })
            If(optics.greaterThan(0),()=>{
              const height=rel.y.div(half)
              const edge=smoothstep(.72,.98,height.abs())
              const dirt=film.g.mul(.23).add(film.b.mul(.18))
              const rim=drop.xy.length().mul(1.22).clamp()
              const gleam=drop.xy.sub(vec2(-.29,.43)).length()
              const pinpoint=smoothstep(.04,.39,gleam).oneMinus().mul(drop.z)
              const weight=dirt.add(1).sub(edge.mul(.54)).add(drop.w.mul(.29)).sub(rim.mul(.58))
              color.mulAssign(weight.clamp(.16,1.38))
              color.addAssign(vec3(.94,.82,.69).mul(pinpoint.mul(.58).add(rim.mul(.031))))
            })
          })
          response.assign(vec4(color.mul(selected.w),1))
        })
      })
      return response
    })()
    function reflector(fallback=vec4(0)){
      const normal=n.add(bend.mul(.71)).normalize()
      const view=cameraViewMatrix.mul(vec4(normal,0)).xyz
      // Reserve a separate band in the existing reflection buffer.
      const rough=drop.z.mul(.084).add(.139)
      return active.select(vec4(view,rough.add(3).negate()),fallback)
    }
    return {rgba,reflector}
  }
  return {gutter,tick,gain,pane,reset(){clock=0;count.value=0;waves.length=0}}
}
