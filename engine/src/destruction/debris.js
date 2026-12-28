// The existing emitter layer owns dust. Only the opaque, tumbling chips
// need a separate shape, ground sample and resting pose.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {actorMesh} from '../scene/motion.js'
import {velocities} from '../replay.js'
import {whole} from '../physics/turns.js'
import {randomStream} from '../procedural.js'
import {worldPoint} from './bodies.js'

function shard(){
  const g=new T.IcosahedronGeometry(.58),p=g.attributes.position
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),taper=.84-.74*x
    p.setXYZ(i,x+y*.15,Math.max(-.4,y*taper),z*taper+.25*y)
  }
  g.computeVertexNormals()
  return g
}

export function debris({scene,floor=()=>0,maxChips=640,maxDust=112,particles,dust='dust'}){
  whole(maxChips,'chip budget',0,65536)
  whole(maxDust,'dust burst',0,4096)
  const v=new T.Vector3(),q=new T.Quaternion(),scale=new T.Vector3(),matrix=new T.Matrix4()
  const axes=new T.Euler(),axis=new T.Vector3()
  const mesh=actorMesh(new T.InstancedMesh(shard(),new T.MeshStandardMaterial({roughness:.86}),Math.max(1,maxChips)))
  mesh.name='Splinters and rubble'
  mesh.userData.physics=false
  mesh.count=0;mesh.setColorAt(0,new T.Color())
  if(maxChips)scene.add(mesh)
  const live=[],motion=[]
  let next=0
  function put(p){
    if(live.length<maxChips)live.push(p)
    else{live[next]=p;next=(next+1)%maxChips}
  }
  function update(time){
    if(!live.length)return
    let count=0
    for(const p of live){
      const t=Math.max(0,time-p.born),r=t/p.life
      if(r>=1)continue
      live[count]=p
      const flight=Math.min(p.land,t),rest=t>=p.land
      v.set(p.x+p.dx*flight,rest?p.base+p.size*.23:p.y+p.dy*t-4.905*t*t,p.z+p.dz*flight)
      q.setFromEuler(axes.set(rest?0:p.spin*flight,p.spin*flight,rest?0:flight*5))
      scale.set(p.long,p.size*.55,p.size).multiplyScalar(Math.min(1,5*(1-r)))
      mesh.setMatrixAt(count,matrix.compose(v,q,scale))
      mesh.setColorAt(count,p.tint)
      count++
    }
    live.length=count;mesh.count=count
    if(count)mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true
  }
  function scatter(m,key,time,place,count,landing){
    if(!count)return
    const rand=randomStream(key),wood=m.kind==='wood',glass=m.kind==='glass'
    const colour=new T.Color(m.inside),skin=new T.Color(m.skin)
    while(motion.length<count)motion.push(new T.Vector3())
    velocities({velocities:motion.slice(0,count),axis,seed:key,scale:1,def:{speed:1}})
    for(let i=0;i<count;i++){
      const [x,y,z]=place(),size=(wood?.003:glass?.004:.012)+(wood?.012:glass?.016:landing?.096:.072)*rand()**2
      // A few flakes spall towards the shooter, the rest follow the blow.
      const speed=motion[i]
      if(!landing&&i%4===0)speed.reflect(axis)
      const {x:dx,y:dy,z:dz}=speed
      let base=floor(x,z),land
      for(let pass=0;pass<2;pass++){
        land=(dy+Math.sqrt(dy*dy+19.62*Math.max(0,y-base)))/9.81
        base=floor(x+dx*land,z+dz*land)
      }
      put({born:time,life:m.life*(.58+.42*rand()),x,y,z,dx,dy,dz,land,base,size,
        long:size*(wood?4+rand()*11:1+rand()),spin:rand()*28-14,
        tint:colour.clone().lerp(skin,rand()).multiplyScalar(.5+.8*rand())})
    }
  }
  function burst({panel,broken,fall,order,direction},time){
    const {material:m,seed}=panel.plan,source=broken.length?broken:fall
    const key=seed^source[0].id,rand=randomStream(key)
    const count=m.life?Math.min(maxChips,Math.round(m.splinters*Math.min(12,Math.sqrt(source.length)))):0
    const puffs=Math.min(maxDust,Math.round(m.dust*Math.min(48,2+Math.sqrt(source.length)*2)))
    const place=()=>worldPoint(panel,source[Math.floor(rand()*source.length)].at)
    if(order.type==='cut'||order.type==='release'||order.type==='settle')axis.set(0,1,0)
    else axis.fromArray(direction)
    scatter(m,key,time,place,count,false)
    // Distribute puffs over a course or hole. Use the shared system's
    // current tick and let the owner advance and drain it once per frame.
    if(particles)for(let i=0;i<puffs;i+=3){
      particles.spawn({effect:dust,position:place(),count:Math.min(3,puffs-i),seed:key+i,scale:.45+.42*rand()})
    }
  }
  function land({panel,cells},{at,speed},time){
    const {material:m,seed}=panel.plan
    const count=Math.min(maxDust,Math.round(m.dust*Math.min(5,speed*.62)))
    const key=seed^cells[0].id
    if(count&&particles)particles.spawn({effect:dust,position:at,count,seed:key,scale:Math.min(1.35,.38+.15*Math.sqrt(cells.length))})
    if(m.pattern==='aggregate'||m.pattern==='courses'){
      const grit=Math.min(maxChips,Math.round(m.splinters*Math.min(1.6,speed*.15)*Math.min(1,cells.length/5)))
      axis.set(0,1,0)
      scatter(m,key^0x49ac,time,()=>at,grit,true)
    }
  }
  return {burst,land:particles&&maxDust||maxChips?land:null,update,dispose(){
    mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();mesh.dispose()
  }}
}
