import {finishIndexedSurface} from '../indexed-surface.js'
import {rootEarth} from './root-earth.js'
import {washedProfile,washedSettings} from './washed-wood.js'
import {rootPlate} from './wood-roots.js'
import {BufferGeometry,BufferAttribute,QuadraticBezierCurve3,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {hash,noise} from './noise.js'

const turn=Math.PI*2
const clamp=v=>Math.max(0,Math.min(1,v))
const point=(x,y,z)=>new Vector3(x,y,z)

// The end disks and every segment of the smaller branches use the
// same closed ring at a given resolution, including the UV seam.
const rings=new Map()
function circle(n){
  if(!rings.has(n))rings.set(n,Array.from({length:n+1},(_,i)=>{
    const a=turn*(i%n)/n
    return {a,s:Math.sin(a),c:Math.cos(a)}
  }))
  return rings.get(n)
}

// Build in units of trunk diameter, along +Y. One set of branch
// attachments, curves, scars and breaks supplies every mesh resolution.
// The pose sets the final length and two transverse scales independently.
export function woodForm(asset,form,options){
  if(!['snag','drift','branch'].includes(asset)||!Number.isInteger(form)||form<0)
    throw RangeError('Invalid wood form')
  const branch=asset==='branch',beach=branch||asset==='drift'
  const seed=hash(form,183,branch?1481:beach?459:239)
  const pick=k=>hash(k,seed,1171)/4294967296
  const length=(branch?18:beach?14:21)+pick(1)*8
  const knots=[],limbs=[]
  const roots=!branch&&form%3===0
  const settings=asset==='drift'&&options!==undefined?washedSettings(options):null
  const wash=settings&&Object.values(settings).some(Boolean)?washedProfile(seed,roots,settings):null
  const exposure=wash?.limbs??0
  const curve=branch?.134+.119*pick(8):beach?.11:.059
  const lean=pick(2)*turn,dry=pick(3)
  const path=t=>point(
    curve*(Math.sin(t*5.7+lean)+.34*Math.cos(t*13.8+lean)),
    (t-.5)*length,
    curve*(Math.cos(t*4.5+lean)+.31*Math.sin(t*16.5+lean)))
  const girth=t=>(.5-(branch?.24:.17)*t+(roots?.24:.048)*Math.exp(-t*length*1.7))*(wash?.swell(t)??1)
  // The rim is displaced lengthwise, sometimes by several ring
  // intervals. Hold each angular track steady there so neighbouring
  // strips cannot fold across one another on a steep break.
  const twist=t=>wash?lean*.13:.15*Math.sin(t*4.8+lean)+.044*Math.sin(t*13)
  if(roots){
    const plate=rootPlate({path,girth,length,seed,beach,exposure})
    limbs.push(...plate.roots)
    knots.push(...plate.knots)
  }
  function limb(key,t,a,leader=false){
    const roll=k=>pick(100+key*16+k)
    const u=point(Math.sin(a),0,Math.cos(a)),v=point(u.z,0,-u.x)
    const base=path(t),r=girth(t)
    const radius=leader?.119+.08*roll(0):(branch?.062:.046)+.069*roll(0)+exposure*(.015+.039*roll(11))
    const reach=leader?2.64+2.93*roll(1):.13+roll(1)**2*(branch?2.51:beach?.97:2.95)+exposure*(.12+1.91*roll(12)**2)
    const rake=leader?length*(.174+.135*roll(2))/reach:branch?.53+1.18*roll(2):.12+.56*roll(2)
    const sweep=(roll(3)-.5)*(leader?.43:.59)
    const start=base.clone().addScaledVector(u,r-radius*1.55)
    const elbow=base.clone().addScaledVector(u,r+reach*.51).addScaledVector(v,sweep*reach*.27)
    elbow.y+=rake*reach*.28
    const end=base.clone().addScaledVector(u,r+reach).addScaledVector(v,sweep*reach)
    end.y+=rake*reach
    const curve=new QuadraticBezierCurve3(start,elbow,end)
    const twig={key,curve,radius,reach,wear:roll(4),shade:.68+.28*roll(5),leader:leader||exposure>0&&reach>1.39}
    knots.push({t,a,r,radius})
    limbs.push(twig)
    if(reach>1.15&&roll(6)<(leader?.79:.43)){
      const joint=curve.getPoint(.58)
      const fork=end.clone().addScaledVector(v,reach*(roll(7)<.5?-.48:.53))
      fork.y+=(roll(8)-.5)*reach*.71
      const mid=joint.clone().lerp(fork,.38).addScaledVector(u,.18)
      limbs.push({...twig,key:key+70,curve:new QuadraticBezierCurve3(joint,mid,fork),
        radius:radius*.41,reach:reach*.49,fork:true,leader:false})
    }
  }
  // A longer fork turns away from the spine in the local +Z plane.
  // Keep this break even on the coarsest silhouette.
  if(branch&&form%4!==3)limb(41,.26+.37*pick(54),.19*(pick(55)-.5),true)
  const whorls=branch?2+Math.floor(4*pick(18)):beach?4:7
  for(let i=0;i<whorls;i++){
    const n=1+Math.floor(pick(30+i)*(beach?2:4))
    for(let j=0;j<n;j++){
      const a=(pick(41+i)+(j+.29*pick(50+j+4*i))/n)*turn
      limb(8+4*i+j,(i+.24+.55*pick(920+j+4*i))/whorls,a)
    }
  }

  function shell(level){
    if(!Number.isInteger(level)||level<0||level>3)throw RangeError('Invalid deadwood detail')
    // Count the rings once. Each closed ring has one extra UV vertex.
    // A cut end adds its own rings and a centre, separate from the bark.
    const sides=(branch?[24,16,8,5]:wash?[144,72,36,12]:[64,32,16,8])[level]
    const steps=(branch?[38,17,9,4]:wash?[112,56,21,7]:[84,36,14,5])[level]
    const cutDepth=(branch?[4,2,1,1]:wash?[32,16,6,2]:[7,4,2,1])[level]
    const earth=roots&&!beach&&form%2?rootEarth(path(0),limbs,seed,level):null
    const branches=[],seams=[]
    let vertices=earth?.vertices??0,size=earth?.indices??0
    function count(n,rows,cuts){
      vertices+=(n+1)*(rows+1+cuts)+2
      size+=6*n*(rows+cuts-1)
    }
    count(sides,steps,cutDepth*2)
    for(const limb of limbs){
      const {radius,reach,order,fork,leader}=limb
      const root=order!=null
      if(root){
        if(order>=2&&level>0||order===1&&level>1||level===1&&radius<.033)continue
      }else if(!leader&&(level===3||level===2&&(fork||reach<.45)))continue
      const n=root?[[16,9,6,4],[9,5],[5],[3]][order][level]:(leader?[12,8,5,4]:branch?[7,5,4]:[12,8,5])[level]
      const segments=root?[[32,14,6,3],[14,6],[8],[6]][order][level]:(leader?[12,7,4,3]:branch?[7,4,2]:[9,5,3])[level]
      const depth=level===0&&(!root||!order)?2:1
      count(n,segments,1+depth)
      branches.push({limb,root,n,segments,depth})
    }
    const position=new Float32Array(vertices*3),grain=new Float32Array(vertices*3),uv=new Float32Array(vertices*2)
    const indices=vertices>65535?new Uint32Array(size):new Uint16Array(size)
    let next=0,cursor=0
    function triangle(a,b,c){
      indices[cursor++]=a;indices[cursor++]=b;indices[cursor++]=c
    }
    // Grain is bark retention (-1 for earth), local exposure and radial distance
    // on the broken end. A negative radius denotes longitudinal grain.
    function vertex(p,u,v,bark,light,ring=-1){
      const i=next++,k=i*3
      position[k]=p.x;position[k+1]=p.y;position[k+2]=p.z
      uv[2*i]=u;uv[2*i+1]=v
      grain[k]=bark;grain[k+1]=light;grain[k+2]=ring
      return i
    }
    function stitch(a,b,n,reverse=false){
      if(reverse)[a,b]=[b,a]
      for(let i=0;i<n;i++){
        triangle(a+i,a+i+1,b+i)
        triangle(a+i+1,b+i+1,b+i)
      }
    }
    // Rings step inwards on the broken surfaces. Offsets in the fibre
    // direction make a rough, splintered fracture instead of a flat disk.
    function end(points,c,axis,sign,key,radius,depth,face){
      const side=sign>0?1:0
      function grainEnd(p,i,f,light){
        const {s:a,c:b}=ring[i]
        let u=.5+a*f*.45,v=.5+b*f*.45
        if(!face)return vertex(p,u,v,0,light,f)
        const {s,c}=face[i]
        const hit=wash.cut(side,s*f,c*f)
        // The outer ring comes directly from the shaft. Move only
        // the interior points, using the same cross section.
        if(f<1)p.y=p.y*(1-hit.amount)+(side-.5)*length*hit.amount+sign*hit.height
        // Stretch the grain along the split. On the walls, the
        // length of exposed fibre depends on the actual axial depth.
        const axial=p.y-(side-.5)*length
        u+=(.5+hit.across*.92-u)*hit.amount
        v+=(.5+hit.along*.42+axial*.88-v)*hit.amount
        return vertex(p,u,v,0,light*hit.shade,f)
      }
      const n=points.length,m=depth,ring=circle(n)
      const first=next
      for(let j=0;j<m;j++){
        const f=1-j/m
        for(let i=0;i<=n;i++){
          const p=points[i%n],{s,c:b}=ring[i]
          const h=j?noise(s*f*6,b*f*6,seed+key)*.4:0
          const q=c.clone().lerp(p,f).addScaledVector(axis,sign*radius*h)
          grainEnd(q,i,f,.72+.26*f+h*.63)
        }
        const row=first+j*(n+1)
        seams.push([row,row+n])
        if(j)stitch(row-n-1,row,n,sign<0)
      }
      const centre=grainEnd(c,0,0,.66),row=first+(m-1)*(n+1)
      for(let i=0;i<n;i++){
        if(sign<0)triangle(row+i+1,row+i,centre)
        else triangle(row+i,row+i+1,centre)
      }
    }

    const low=[],high=[],startU=pick(4),startV=pick(5)
    const faces=wash?.breaks?[0,1].map(side=>circle(sides).map(({a})=>{
      const angle=a+twist(side),s=Math.sin(angle),c=Math.cos(angle)
      return {s,c,...wash.cut(side,s,c)}
    })):null
    for(let j=0;j<=steps;j++){
      const t=j/steps,r=girth(t),base=path(t),row=next
      const offset=twist(t),section=wash?.section(t),face=faces?.[t<.5?0:1]
      const sweep=wash?wash.offset(t)*wash.channels*.13:0
      const drift=.3*Math.sin(t*7+lean),edge=Math.abs(1-2*t)**7
      const stain=roots&&!beach?.45*Math.exp(-t*9):0
      // A knot reaches only a few rings. Its axial distance is the
      // same at every angle on one ring.
      const active=[]
      for(const k of knots){
        const v=(t-k.t)*length/(k.radius*2.4)
        if(Math.abs(v)<=1.4)active.push({k,v})
      }
      for(let i=0;i<=sides;i++){
        const a=turn*(i%sides)/sides+offset,s=Math.sin(a),c=Math.cos(a)
        const rough=noise(s*3.1+t*2.4,c*3.1+t*2.5,seed+13)
        const strips=noise(s*7.9+t*4,c*8.2-t*2.1,seed+14)
        let collar=0,shadow=0
        for(const {k,v} of active){
          const d=v*v+(1-Math.cos(a-k.a))*k.r*k.r/(k.radius*k.radius*1.65)
          if(d<1.9){
            collar+=k.radius*.59*clamp(1-d*.53)**2
            shadow=Math.max(shadow,clamp(1-d*.76))
          }
        }
        const split=Math.max(0,Math.cos(7*a+drift+lean))**19
        const furrow=split*clamp(.34+noise(s*4+t*3,c*4,seed+23)*1.7)
        const wear=section?.(s,c,rough)
        const radial=r*(wear?.scale??1)*(1+.096*rough+.069*strips-.109*furrow+.032*Math.cos(5*a-lean))+collar
        const angle=(t<.5?1:-1)
        const torn=.28*Math.sin(a*3+lean)+.36*noise(c*6,s*6,seed+(t<.5?16:17))
        const splinter=Math.max(0,Math.cos(a*11+lean))**6*(.28+.47*Math.sin(a*5))
        const cut=roots&&t<.5?torn*.32:(torn+splinter)*(beach?.52:.91)
        const hit=face?.[i]
        const y=base.y-angle*(hit?cut*(1-hit.amount)+hit.height:cut)*edge
        const p=point(base.x+s*radial,y,base.z+c*radial)
        const weather=noise(s*2.3+t*3,c*2.3+t*4,seed+18)
        const bark=clamp((branch?-.18:beach?-.44:.12)+dry*.73+1.4*weather+.56*rough+stain-.45*(wear?.scar??0))
        const light=(1-.53*shadow-.38*furrow)*(.93+strips*.14+rough*.13)
        const pale=wear?wear.shade*(1+.363*wash.channels):1
        const distance=t*length+(wear?(y-base.y)*wash.breaks:0)
        vertex(p,2*i/sides+offset/Math.PI+startU+sweep+(wear?.drift??0),distance*.38+torn*.033+startV,bark,light*pale)
        if(i<sides&&(j===0||j===steps))(j?high:low).push(p)
      }
      seams.push([row,row+sides])
      if(j)stitch(row-sides-1,row,sides)
    }
    for(const sign of [-1,1]){
      const c=path(sign>0?1:0)
      c.y-=sign*.16
      end(sign>0?high:low,c,point(0,1,0),sign,sign+29,.48,cutDepth,faces?.[sign>0?1:0])
    }

    earth?.emit({vertex,stitch,seams,triangle})
    for(const {limb,root,n,segments,depth} of branches){
      const {key,curve,radius,reach,order,wear,shade,endWidth}=limb
      const ring=circle(n),ridges=ring.map(({a})=>.072*Math.cos(a*4+key))
      const f=curve.getTangent(0)
      const reference=Math.abs(f.y)<.87?point(0,1,0):point(1,0,0)
      let back=reference.cross(f).normalize()
      const ends=[[],[]],axes=[]
      for(let j=0;j<=segments;j++){
        const t=j/segments,c=curve.getPoint(t),row=next
        const axis=curve.getTangent(t)
        const side=axis.clone().cross(back).normalize()
        back=side.clone().cross(axis).normalize()
        const collar=(root?order?.21:.54:.78)*(1-t)**6
        const baseWidth=(root?endWidth+(1-endWidth)*(1-t)**1.35:1-(.4+.38*wear)*t)+collar
        const tip=t**4,fade=1-.37*(1-t)**4
        const bend=root?.13*Math.sin(t*17+key):0
        if(!j||j===segments)axes.push(axis)
        for(let i=0;i<=n;i++){
          const {a,s,c:b}=ring[i]
          const line=noise(s*3-t,b*3+.5*t,seed+key+30)
          const folds=root?.14*Math.cos(a*3+key+7*t)+bend:0
          const r=radius*baseWidth*(1+.24*line+ridges[i]+folds)
          const q=c.clone().addScaledVector(back,b*r).addScaledVector(side,s*r)
          q.addScaledVector(axis,r*(root?1.46:.58)*line*tip)
          const bark=clamp((beach?-.46:root?.61:.1)+wear*.65+line*.69-.24*t)
          vertex(q,i/n+wear,t*reach*.66+2*wear,bark,shade*(.93+line*.12)*fade)
          if(i<n&&(!j||j===segments))ends[j?1:0].push(q)
        }
        seams.push([row,row+n])
        if(j)stitch(row-n-1,row,n)
      }
      end(ends[0],curve.getPoint(0),axes[0],-1,key,radius,1)
      end(ends[1],curve.getPoint(1),axes[1],1,key,radius*(endWidth??1),depth)
    }
    if(cursor!==size||next!==vertices)throw Error('Broken wood ring count')
    const geometry=new BufferGeometry()
    geometry.setAttribute('position',new BufferAttribute(position,3))
    geometry.setAttribute('uv',new BufferAttribute(uv,2))
    geometry.setAttribute('wood',new BufferAttribute(grain,3))
    geometry.setIndex(new BufferAttribute(indices,1))
    finishIndexedSurface(geometry)
    const normals=geometry.attributes.normal
    // The duplicated texture edge is smooth. The broken ends have
    // their own vertices so the exposed fibres catch grazing light.
    for(const [i,j] of seams){
      const a=new Vector3().fromBufferAttribute(normals,i)
      const b=new Vector3().fromBufferAttribute(normals,j)
      const v=a.add(b).normalize()
      for(const k of [i,j])normals.setXYZ(k,v.x,v.y,v.z)
    }
    geometry.scale(1,1/length,1)
    return geometry
  }

  return {shell,roots,length,limbs:limbs.length}
}
