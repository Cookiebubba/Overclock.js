import {arcChord} from './stride.js'

// During stance, accumulate motion of a single surface point per segment.
// A heel-to-toe transfer changes the point for the *next* segment, never
// subtracting the heel on one frame from the toe on the next. Interpolate
// these integrals with the same blend as the two skinned rows on the GPU.
export function bakeStep(samples,low,{clips,rows},height){
  const track=new Float32Array(rows*4)
  for(const {start,frames} of clips){
    const row=k=>start+(k+frames)%frames
    const down=k=>low[row(k)*3+1]<=height*.013
    let air=0
    while(air<frames&&down(air))air++
    if(air===frames)continue // No swing to release the foot.
    for(let k=air+1;k<air+frames;k++){
      if(!down(k))continue
      const begin=k
      while(down(k+1))k++
      const end=k
      if(end===begin)continue
      const middle=(begin+end)>>1
      const centre=row(middle)*3+1
      const pivot=samples.reduce((p,q)=>p[centre]<q[centre]?p:q)
      for(let j=begin;j<end;j++){
        const a=row(j)*3,b=row(j+1)*3
        let point=pivot,best=pivot[a+1]+pivot[b+1]-height*.004
        // Prefer the mid-stance pivot if several vertices are nearly level.
        for(const p of samples){
          const score=p[a+1]+p[b+1]
          if(score<best){best=score;point=p}
        }
        const from=row(j)*4,to=row(j+1)*4
        track[to]=track[from]+point[a]-point[b]
        track[to+1]=track[from+1]+point[a+2]-point[b+2]
      }
      // Refer all samples to mid-stance to minimise the bend of the
      // lower leg. The fourth component eases the offset away in flight.
      const mid=row(middle)*4,x=track[mid],z=track[mid+1]
      for(let j=begin;j<=end;j++){
        const at=row(j)*4
        track[at]-=x;track[at+1]-=z
        track[at+2]=(middle-j)/frames
        track[at+3]=1
      }
    }
    const fade=Math.ceil(frames*.15)
    for(let k=0;k<frames;k++){
      const at=row(k)*4
      if(track[at+3])continue
      let before=1,after=1
      while(before<fade*2&&track[row(k-before)*4+3]!==1)before++
      while(after<fade*2&&track[row(k+after)*4+3]!==1)after++
      const d=Math.min(before,after),span=Math.min(fade,(before+after)*.5)
      if(d>=span)continue
      const from=row(k+(before<after?-before:after))*4,t=1-d/span
      track.copyWithin(at,from,from+3)
      track[at+3]=t*t*(3-2*t)
    }
  }
  return track
}

// Local-space offset (XYZ) and sine of the cancelling yaw. Predict the
// same mid-stance transform from either side of the step, even on a turn.
// No per-player pose history or camera-dependent inputs are required.
export function poseStep(out,at,track,first,second,t,s,rate,height){
  const a=first*4,b=second*4
  const weight=track[a+3]+t*(track[b+3]-track[a+3])
  out.fill(0,at,at+4)
  if(!weight||!rate)return
  const dt=(track[a+2]+t*(track[b+2]-track[a+2]))/rate
  const angle=Math.max(-.55,Math.min(.55,(s.turnRate??0)*dt))
  const chord=arcChord(s.speed*dt/s.scale,angle*.5)
  const x=track[a]+t*(track[b]-track[a]),z=track[a+1]+t*(track[b+1]-track[a+1])
  const sin=Math.sin(angle),cos=Math.cos(angle)
  const dx=cos*x+sin*z+Math.sin(angle*.5)*chord
  const dz=cos*z-sin*x+Math.cos(angle*.5)*chord
  const limit=height*.09,w=weight*limit/Math.max(limit,Math.hypot(dx,dz))
  out[at]=dx*w;out[at+2]=dz*w
  out[at+3]=Math.sin(angle*w)
}

// Turning on the spot has no authored forward stride. Stagger the feet
// over a sixty-degree sector, holding a heading during the loaded half.
// Whole sectors around the circle keep this continuous across wrapped yaw.
export function pivotStep(out,at,s,leg,count,height){
  const sector=Math.PI/3,cycle=s.yaw/sector+leg/count
  const phase=cycle-Math.floor(cycle)
  const t=Math.max(0,Math.min(1,(phase-.29)/.42))
  const amount=Math.min(1,Math.abs(s.turnRate??0)/.35)
  const lift=Math.sin(t*Math.PI)
  out[at]=out[at+2]=0
  out[at+1]=height*.035*amount*lift*lift
  out[at+3]=Math.sin((t*t*(3-2*t)-phase)*sector*amount)
}
