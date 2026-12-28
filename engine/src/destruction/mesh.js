import * as T from "../../node_modules/three/build/three.webgpu.js"
import {actorMesh} from '../scene/motion.js'
import {finishIndexedSurface} from '../indexed-surface.js'
import {randomStream} from './materials.js'

// One rigid bone per cell. Vertex data and material groups stay on the
// GPU while the wall falls. A cluster writes the same pose to its cells.
const one=new T.Vector3(1,1,1),position=new T.Vector3(),rotation=new T.Quaternion()
const transform=new T.Matrix4(),origin=new T.Matrix4(),hidden=new T.Matrix4().makeScale(0,0,0)
const tint=(colour,by)=>colour.clone().multiplyScalar(by)

function build({cells,plan:{seed,material:m}}){
  const xyz=[],rgb=[],uv=[],ids=[],weights=[],skin=[],core=[],seams=[]
  const rng=randomStream(seed),spall=randomStream(seed^0x53a9),brick=m.pattern==='courses',glass=m.pattern==='radial'
  const clay=new T.Color(m.skin),inside=new T.Color(m.inside),lime=new T.Color(0xb9ad97)
  const a=new T.Vector3(),b=new T.Vector3(),normal=new T.Vector3()
  let id
  function face(points,colour,indices){
    const start=xyz.length/3,p=points[0]
    normal.crossVectors(a.fromArray(points[1]).sub(b.fromArray(p)),new T.Vector3().fromArray(points[2]).sub(b))
    const x=Math.abs(normal.x),y=Math.abs(normal.y),z=Math.abs(normal.z)
    const u=x>z&&x>=y?2:0,v=y>z&&y>x?2:1
    for(const q of points){
      xyz.push(...q);uv.push(q[u],q[v])
      rgb.push(colour.r,colour.g,colour.b)
      ids.push(id,0,0,0);weights.push(1,0,0,0)
    }
    for(let j=2;j<points.length;j++)indices.push(start,start+j-1,start+j)
  }
  function band(outer,inner,col,indices){
    for(let j=0;j<outer.length;j++){
      const k=(j+1)%outer.length
      face([outer[j],outer[k],inner[k],inner[j]],col,indices)
    }
  }
  // Identify the actual neighbouring cell across each skin edge. A
  // fracture exposes the lip there and runs out along the adjoining
  // edges. The far edges of the neighbour retain their original skin.
  function rim(c,p,mid){
    const inset=(a,k)=>a.map((v,j)=>v+(mid[j]-v)*k)
    const tips=p.map(a=>inset(a,.012+.034*spall()))
    const across=p.map((a,i)=>c.faces.find(f=>typeof f.side==='number'&&
      f.points.includes(a)&&f.points.includes(p[(i+1)%p.length]))?.side)
    for(let i=0;i<p.length;i++){
      const j=(i+1)%p.length,a=p[i],b=p[j]
      const n=Math.min(6,Math.max(2,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.041)))
      let last=a,inner=tips[i]
      const start=rgb.length
      for(let k=1;k<=n;k++){
        const next=k===n?b:a.map((v,l)=>v+(b[l]-v)*k/n)
        const tip=k===n?tips[j]:inset(next,.009+.09*spall()**2)
        face([last,next,tip,inner],clay,skin)
        face([inner,tip,mid],clay,skin)
        last=next;inner=tip
      }
      seams[id].push({start,n,other:across[i],before:across[(i+p.length-1)%p.length],after:across[j]})
    }
  }
  for(const c of cells){
    id=c.id
    const fired=brick?tint(clay,.62+.62*rng()):clay
    const cut=tint(inside,.8+.38*rng())
    const inset=brick?Math.min(.004,(c.hi[1]-c.lo[1])*.055,(c.hi[2]-c.lo[2])*.05):0
    const front=p=>[p[0],p[1],p[2]-Math.sign(p[2])*inset]
    seams[id]=[]
    for(const {side,points:p} of c.faces){
      const broad=side==='front'||side==='back'
      if(brick&&broad){
        // Recessed mortar and an uneven chamfer catching the sun.
        const q=p.map(front),scale=.68+.48*rng()
        const edge=q.map(v=>v.map((x,j)=>j===2?x:x+Math.sign(c.at[j]-x)*inset*scale))
        const lip=p.map(v=>v.map((x,j)=>j===2?x:x+Math.sign(c.at[j]-x)*inset*(scale+.32+.7*rng())))
        band(q,edge,tint(lime,.73+.33*rng()),skin)
        band(edge,lip,tint(fired,.81),skin);face(lip,fired,skin)
      }else if(typeof side==='number'||side==='joint'){
        if(brick)face(p.map(front),cut,core)
        else if(glass)face(p,cut,core)
        else{
          // Leave the shared boundary exact. Chip the exposed centre back
          // into each solid. Flat shaded facets have independent grain.
          const centre=[0,0,0]
          for(const point of p)for(let j=0;j<3;j++)centre[j]+=point[j]/p.length
          const depth=.07+.18*rng()
          const chip=centre.map((x,j)=>x+(c.at[j]-x)*depth)
          for(let j=0;j<p.length;j++)face([p[j],p[(j+1)%p.length],chip],tint(cut,.68+.55*rng()),core)
        }
      }else if(broad&&cells.length>1){
        const mid=[0,0,0]
        for(const point of p)for(let j=0;j<3;j++)mid[j]+=point[j]/p.length
        if(glass){
          const inner=p.map(point=>point.map((v,j)=>v+(mid[j]-v)*.022))
          band(p,inner,inside,core)
          face(inner,fired,skin)
        }else rim(c,p,mid)
      }else face(brick?p.map(front):p,fired,skin)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(ids,4))
  g.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4))
  g.setIndex(skin.concat(core))
  if(skin.length)g.addGroup(0,skin.length,0)
  if(core.length)g.addGroup(skin.length,core.length,1)
  finishIndexedSurface(g)
  return {g,seams}
}

export function panelMesh(scene,panel,materials){
  const {material:m}=panel.plan
  let {g,seams}=build(panel)
  const palette=m.pattern==='radial'?m.limit:panel.cells.length
  const bones=Array.from({length:palette},()=>new T.Bone())
  const skeleton=new T.Skeleton(bones)
  const rest=new T.Matrix4().compose(position.fromArray(panel.at),rotation.fromArray(panel.turn),one)
  for(const b of bones)b.matrixWorld.copy(rest)
  const mesh=actorMesh(new T.SkinnedMesh(g,materials),{castShadow:m.kind!=='glass',frustumCulled:true})
  mesh.name='Breakable '+m.kind
  // The removable fixed packs already represent this in Box3D.
  mesh.userData.physics=false
  mesh.bind(skeleton,new T.Matrix4())
  // Keep the sorting origin by the panel. Enlarge a conservative bound
  // per body instead of skinning every vertex on the CPU to find it.
  mesh.position.fromArray(panel.at)
  mesh.updateMatrixWorld()
  mesh.boundingSphere=new T.Sphere(new T.Vector3(),.5*Math.hypot(...panel.plan.size))
  scene.add(mesh)
  const skin=new T.Color(m.skin),cut=new T.Color(m.inside)
  let remaining=panel.cells.length,marked=false
  return {mesh,
    recut(){
      g.dispose()
      const next=build(panel)
      mesh.geometry=g=next.g;seams=next.seams
      remaining=panel.cells.length;marked=false
    },
    restore(recut){
      // A changed glass fan needs new geometry. An old chipped rim also
      // needs its unmarked colours back before exposing the new edges.
      if(recut||marked)this.recut()
      for(const bone of bones)bone.matrixWorld.copy(rest)
      mesh.visible=true
      mesh.boundingSphere.radius=.5*Math.hypot(...panel.plan.size)
      remaining=panel.cells.length
      this.hide(panel.cells.filter(c=>c.free))
      this.crack(panel.cells.filter(c=>!c.free&&c.links.some(i=>panel.cells[i].free)))
    },
    crack(cells){
      if(m.kind==='glass'||m.pattern==='courses')return
      const colour=g.attributes.color,free=i=>panel.cells[i]?.free
      for(const {id} of cells)for(const {start,n,other,before,after} of seams[id]){
        const torn=free(other),left=free(before),right=free(after)
        if(!torn&&!left&&!right)continue
        const random=randomStream(start^id)
        for(let i=0;i<n;i++){
          const t=(i+.5)/n
          const run=Math.max(left?1-t:0,right?t:0)
          const shade=torn?.45+.56*random():1-Math.min(.95,1.2*run**1.7)
          const tint=torn?cut:skin
          // A quad on the lip followed by its three-vertex skin triangle.
          for(let j=0;j<4;j++)colour.setXYZ(start/3+i*7+j,tint.r*shade,tint.g*shade,tint.b*shade)
        }
      }
      if(cells.length){colour.needsUpdate=true;marked=true}
    },
    move({cells,body,centre,radius}){
      position.fromArray(body.at)
      const bound=mesh.boundingSphere
      bound.radius=Math.max(bound.radius,position.distanceTo(mesh.position)+radius)
      transform.compose(position,rotation.fromArray(body.turn),one)
      transform.multiply(origin.makeTranslation(-centre[0],-centre[1],-centre[2]))
      for(const c of cells)bones[c.id].matrixWorld.copy(transform)
    },
    hide(cells){
      for(const c of cells)bones[c.id].matrixWorld.copy(hidden)
      remaining-=cells.length
      if(!remaining)mesh.visible=false
    },
    dispose(){mesh.removeFromParent();g.dispose();skeleton.dispose()}
  }
}
