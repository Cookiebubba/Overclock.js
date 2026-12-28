import {Matrix4,Quaternion,Vector3} from "../../node_modules/three/build/three.module.js"
import {depositLayer,stoneStride} from './deposits.js'
import {fragments} from './stone-fragments.js'
import {gritBed} from './grit-bed.js'
import {hash,noise} from './noise.js'

export const gritSize=4
const unit=x=>Math.min(1,Math.max(0,x))
const valid=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b

export function gritSettings({reach=5.6,rate=148,spread=.13,depth=.016,diameter=[.004,.029]}={}){
  if(!valid(reach,.5,18)||!valid(rate,0,480)||!valid(spread,.01,.4)||!valid(depth,0,.04)||
     !Array.isArray(diameter)||diameter.length!==2||!valid(diameter[0],.002,.063)||!valid(diameter[1],diameter[0],.085))
    throw RangeError('Invalid stone grit settings')
  return {reach,rate,spread,depth,diameter:[...diameter]}
}

// Intersect the finest shell with the same height field used to place
// its centre. On triangles spanning a terrain edge the cut is linear
// between the samples. Each directed segment has soil to its left in
// the XZ plane. A vertex right on the ground belongs to the lower half.
export function stoneCut(row,{position,index},height,visit){
  const up=new Vector3(0,1,0)
  const tilt=new Quaternion().setFromUnitVectors(up,new Vector3().fromArray(row,7).normalize())
  const matrix=new Matrix4().makeRotationY(row[6]*2*Math.PI)
    .premultiply(new Matrix4().makeRotationFromQuaternion(tilt))
    .scale(new Vector3().fromArray(row,3)).setPosition(row[0],row[1],row[2])
  const p=new Float64Array(position.length),m=matrix.elements
  for(let i=0;i<position.length;i+=3){
    const a=position[i],b=position[i+1],c=position[i+2]
    const x=a*m[0]+b*m[4]+c*m[8]+m[12]
    const y=a*m[1]+b*m[5]+c*m[9]+m[13]
    const z=a*m[2]+b*m[6]+c*m[10]+m[14]
    p[i]=x;p[i+1]=y-height(x,z);p[i+2]=z
  }
  function segment(i,a,b,c){
    const h=p[a+1],v=h/(h-p[b+1]),w=h/(h-p[c+1])
    const x=p[a],z=p[a+2]
    const ax=x+(p[b]-x)*v,az=z+(p[b+2]-z)*v
    const bx=x+(p[c]-x)*w,bz=z+(p[c+2]-z)*w
    if(ax===bx&&az===bz)return
    if(h>0)visit(i,ax,az,bx,bz)
    else visit(i,bx,bz,ax,az)
  }
  for(let i=0;i<index.length;i+=3){
    const a=index[i]*3,b=index[i+1]*3,c=index[i+2]*3
    const x=p[a+1]>0,y=p[b+1]>0,z=p[c+1]>0
    if(x===y){if(y!==z)segment(i,c,a,b)}
    else if(y===z)segment(i,a,b,c)
    else segment(i,b,c,a)
  }
}

export function stoneGrit(ground,settings,shells){
  const {rate,diameter:[lo,hi],spread,depth}=gritSettings(settings.grit)
  const blocks=depositLayer(ground,settings,'boulders'),{seed}=ground.recipe
  const columns=gritSize/blocks.pitch
  const edge=blocks.edge,keep=x=>Math.max(-edge,Math.min(edge,x))

  // One owner per block, even when the edge extends across several
  // pages. Use world space to gather material into small drifts. The
  // uphill side traps more of the loose fragments falling past it.
  function page(i,j){
    if(!Number.isSafeInteger(i)||!Number.isSafeInteger(j))throw RangeError('Invalid grit page')
    if(!rate||!blocks.recipe.density)return []
    const read=ground.heightWindow(i*gritSize-4,j*gritSize-4,gritSize+8)
    const height=(x,z)=>read(keep(x),keep(z))
    const output=fragments(height)
    function scatter(row,salt){
      const {normal,slope,bank,biome}=ground.groundAt(row[0],row[2])
      const supply=unit((bank-6)*.14)*unit((1.04-slope)*2.3)*unit(biome.high+.71*biome.rock)
      if(supply<=0)return
      const bed=depth&&supply>.04?gritBed(row,normal,depth*supply,seed,biome.high):null
      const segments=[],tint=row.subarray(10,13)
      stoneCut(row,shells[row[13]],height,(t,x,z,b,c)=>{
        const ux=b-x,uz=c-z,length=Math.sqrt(ux*ux+uz*uz)
        if(length<1e-6)return
        const nx=-uz/length,nz=ux/length
        const pile=.47+.53*unit(.5-1.84*(normal[0]*nx+normal[2]*nz))
        if(bed){
          const steps=Math.ceil(length/bed.step)
          for(let l=0;l<=steps;l++)bed.spread(x+ux*(l/steps),z+uz*(l/steps),pile)
        }
        segments.push({t,x,z,ux,uz,length,nx,nz,pile})
      })
      if(bed)output.soil(bed,edge)
      for(const {t,x,z,ux,uz,length,nx,nz,pile} of segments){
        const amount=length*rate*supply*pile
        for(let q=0;q<amount;q++){
          const draw=k=>hash(t,q*40+k,salt)/4294967296
          if(draw(0)>=amount-q)continue
          const a=draw(1),px=x+ux*a,pz=z+uz*a
          const pocket=unit(.61+1.47*noise(px*3.8,pz*3.8,seed+552)+.69*noise(px*12,pz*12,seed+553))
          if(draw(2)>pocket)continue
          const r=.5*(lo+(hi-lo)*draw(3)**2.6)
          const d=spread*draw(34)**2.45*(.35+.65*pocket)
          const xx=px+nx*(.52*r+d),zz=pz+nz*(.52*r+d)
          if(Math.abs(xx)+r>edge||Math.abs(zz)+r>edge)continue
          output.add(xx,zz,r,d/spread,tint,draw,bed)
        }
      }
    }
    for(let v=0;v<columns;v++)for(let u=0;u<columns;u++){
      const gx=columns*i+u,gz=columns*j+v
      const rows=blocks.candidate(gx,gz)
      for(let k=0;k<rows.length;k+=stoneStride)
        scatter(rows.subarray(k,k+stoneStride),hash(gx,gz,seed+551+k))
    }
    return output.finish()
  }
  return {page,size:gritSize}
}
