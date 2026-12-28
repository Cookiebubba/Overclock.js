import {mergeGeometries} from "../../../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js"
import {grassEar} from '../../landscape/grass-seed.js'
import {bladeWidth,bladeUV} from '../../landscape/leaf-veins.js'
import {plantShape,v,tau,tint,mix} from '../../landscape/plant-shape.js'
import {hash} from '../../landscape/noise.js'

const draw=seed=>(i,j)=>hash(i,j,seed)/4294967296
const radial=angle=>v(Math.cos(angle),0,Math.sin(angle))
const up=v(0,1,0)

// Old blades curl down around an upright core. Only the closest crown
// carries the fold along each blade and the spikelets on the seed stalks.
export function straw(seed,lod){
  const g=plantShape(),r=draw(seed)
  const count=[37,21,10][lod]
  for(let i=0;i<count;i++){
    const angle=tau*r(i,1),axis=radial(angle),side=radial(angle+1.57)
    const age=r(i,2),curl=age*age
    const height=.59+.38*r(i,3)-.19*age
    const base=axis.clone().multiplyScalar(.026+.165*age)
    const width=(.006+.007*r(i,4))*[1,1.46,2.36][lod]
    const pigment=tint(mix([.46,.325,.092],[.57,.397,.182],age),.65+.55*r(i,5))
    const twist=(r(i,7)-.5)*2.5
    const stem=t=>base.clone().addScaledVector(up,t*height-.45*curl*t*t*t)
      .addScaledVector(axis,(.11+.47*age)*t*t).addScaledVector(side,(r(i,6)-.5)*t*.23)
    if(lod===2)g.point(base,stem(1),side,width,tint(pigment,.4),pigment)
    else g.sheet(lod?3:6,lod?1:2,(t,a)=>{
      const p=stem(t).addScaledVector(radial(angle+1.57+twist*t),a*width*(1-.982*t*t))
      if(a===0)p.addScaledVector(axis,-width*.53*(1-t))
      return [p,tint(pigment,.28+.93*t)]
    })
  }
  const blades=g.geometry()
  if(lod===2)return blades
  // Use the engine's mature awned seed heads. Keep them in the same
  // draw as the blades so the tuft sways and changes detail as a unit.
  const ear=grassEar(5+seed%3,8)
  const stalk=ear.shape(lod+1).scale(1.4,(.93+.18*r(0,41))/ear.height,1.4)
  const tuft=mergeGeometries([blades,stalk])
  blades.dispose()
  stalk.dispose()
  tuft.computeBoundingBox()
  return tuft
}

// A forked thorn tree and low, many-stemmed brush share the same growth
// order. Every crown grows at the end of a woody branch. LOD changes the
// tessellation and the leaf sprays, never the placement of a major fork.
export function thorn(seed,lod,tree){
  const g=plantShape({mapped:true}),r=draw(seed)
  const bark=tree?[.131,.081,.054]:[.217,.134,.062]
  const green=tree?[.112,.149,.038]:[.185,.184,.071]
  function limb(start,delta,bow,radius,key){
    const bend=radial(tau*r(key,50))
    const crook=tree?(.66+.63*r(key,49)):.43
    const path=t=>start.clone().addScaledVector(delta,t).addScaledVector(bow,4*t*(1-t))
      .addScaledVector(bend,radius*crook*Math.sin(tau*t))
    const width=t=>radius*(1-.72*t)
    const main=tree&&radius>.018
    return g.stalk(path,main?[11,6,3][lod]:[5,3,2][lod],main?[11,7,5][lod]:lod?4:7,
      t=>width(t)*(1+.071*Math.cos(t*14+key)+.24*(1-t)**7),
      (t,a)=>tint(bark,.63+.4*t+.17*Math.sin(a*3+key)),t=>[width(t),t])
  }
  function crown(o,key,scale){
    const leaf=tint(green,.6+.75*r(key,57))
    const count=(tree?[142,51,15]:[34,18,7])[lod]
    // The main forks stay visible through a thin crown. Fine shoots
    // reach out from them into the sprays of leaves.
    const shoots=[]
    if(lod!==2)for(let k=0;k<(tree?7:4);k++){
      const a=k*2.4+r(key,58),reach=scale*(.58+.46*r(key,k+61))
      const tip=radial(a).multiplyScalar(reach).addScaledVector(up,(.45-r(key,k+70)*.48)*scale)
      shoots.push(limb(o,tip,radial(a+1.57).multiplyScalar(.11*scale).addScaledVector(up,-.14*scale),.023*scale,k))
    }
    for(let j=0;j<count;j++){
      const k=key*373+j,d=radial(j*2.399+r(k,30)),s=radial(j*2.399+r(k,30)+1.57)
      const radius=Math.sqrt(r(k,31)),level=(1-radius*radius)*.42+r(k,32)*.36
      const base=!tree&&!lod?shoots[j%shoots.length](.23+.77*radius):
        o.clone().addScaledVector(d,scale*radius).addScaledVector(up,(level-.28)*scale)
      const length=scale*(.18+.24*r(k,33))*(lod?1.47:1)
      const size=length*[.38,.54,.84][lod]
      const tone=tint(leaf,.58+.78*level+.32*r(k,34))
      const end=base.clone().addScaledVector(d,length).addScaledVector(up,length*(r(k,35)-.27))
      if(!lod&&tree){
        // Three opposing pairs leave open slivers of sky through a spray.
        g.point(base,end,s,size*.24,tint(tone,.42),tone)
        for(let m=0;m<3;m++)for(const sign of [-1,1]){
          const root=base.clone().lerp(end,.16+.27*m)
          const tip=root.clone().addScaledVector(s,sign*length*(.52-.07*m))
            .addScaledVector(d,.23*length).addScaledVector(up,length*(r(k,46+m+sign)-.47)*.61)
          g.point(root,tip,d,size*.45,tint(tone,.54),tint(tone,.76+.48*r(k,39+m+sign)))
        }
      }else if(!lod){
        // Creased leaves emerge from the actual twig. Reserve negative
        // U for leaf veins, positive U for the radius of the woody stem.
        for(const sign of [-1,0,1]){
          const axis=d.clone().multiplyScalar(sign?.53:1).addScaledVector(s,.76*sign)
          const side=s.clone().multiplyScalar(sign?.53:1).addScaledVector(d,-.76*sign)
          const lean=r(k,45+sign)-.45
          const width=size*(sign?.47:.62)
          g.sheet(sign?3:4,sign?1:2,(t,a)=>{
            const w=width*bladeWidth(t),[u,v]=bladeUV(t,a)
            const p=base.clone().addScaledVector(axis,length*t).addScaledVector(side,a*w)
              .addScaledVector(up,length*t*(lean+.65*(1-t))+.33*Math.abs(a)*w)
            return [p,tint(tone,.55+.61*t+.13*a),[-u,v]]
          })
        }
      }else g.point(base,end,s,size,tint(tone,.62),tone)
    }
  }
  const trunk=tree?limb(v(),v(r(0,12)*.23-.115,.39+.21*r(0,16),r(0,13)*.16-.08),
    v(-.042,0,.027),.045+.018*r(0,17),1):null
  const boughs=tree?6+Math.floor(4*r(0,43)):11
  const lean=radial(r(0,44)*tau),spreadFactor=1.03+.58*r(0,45)
  for(let i=0;i<boughs;i++){
    const a=tau*i/boughs+.52*r(i,1),d=radial(a),s=radial(a+1.57)
    const from=tree?trunk(.54+.46*r(i,2)):d.clone().multiplyScalar(.135*r(i,2))
    const spread=tree?(.19+.38*r(i,3))*spreadFactor:.15+.57*r(i,3)
    const top=tree?.71+.16*r(i,4)-spread*.14:.45+.41*r(i,4)-spread*.27
    const height=top+.063+.094*lean.dot(d)
    const branch=limb(from,d.clone().multiplyScalar(spread).addScaledVector(up,top-from.y),
      s.clone().multiplyScalar((tree?.26:.136)*(r(i,18)-.5))
        .addScaledVector(up,tree?-.025-.105*r(i,20):.073),tree?.024:.019,i)
    for(let j=0;j<4;j++){
      const key=i*4+j,root=branch(.5+.5*r(key,5))
      const dir=radial(a+2.7*(r(key,6)-.5))
      const end=limb(root,dir.clone().multiplyScalar(.14+r(key,7)*.14).addScaledVector(up,
        tree?height-root.y+.115*r(key,8):.08+.19*r(key,8)),v(0,-.043,0),tree?.011:.008,key)
      if(r(key,19)<(tree?.91:.88))crown(end(1),key,(tree?.168:.185)*(.64+.71*r(key,9)))
    }
  }
  return g.geometry()
}
