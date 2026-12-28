import * as T from "../node_modules/three/build/three.webgpu.js"
import {attribute,positionGeometry,texture,vec3,uniform,positionWorld} from "../node_modules/three/build/three.tsl.js"
import {heightAt} from './valley.js'
import {deformation} from './deformation.js'

// Small bent leaves and broken stone along the trail. Stream the visible
// strips into the scene as groups, preserving local clumps across turns.
export function bracken(path,own,root,kit,info){
  let state=18342
  const rand=()=>((state=Math.imul(state,1664525)+1013904223|0)>>>0)/4294967296
  const clay=own(new T.MeshStandardNodeMaterial({side:T.DoubleSide,roughness:.88}))
  const clock=uniform(0)
  const tip=attribute('flex','float')
  const wind=deformation(clock,t=>{
    const p=positionGeometry
    const sway=p.x.mul(1.11).add(p.z.mul(.59)).add(t.mul(2.03)).sin().mul(tip)
    return vec3(sway,sway.mul(-.17),sway.mul(.43))
  })
  clay.positionNode=wind.position
  const patina=texture(kit.noise,positionWorld.xz.mul(.67).add(positionWorld.y.mul(.57))).rgb
  clay.colorNode=attribute('dye','vec3').mul(patina.mul(.78).add(.58))
  const strips=[]
  for(let start=-72;start<384;start+=16){
    const p=[],n=[],tint=[],flex=[],indices=[]
    function vertex(x,y,z,nx,ny,nz,color,factor,w=0){
      p.push(x,y,z);n.push(nx,ny,nz);flex.push(w)
      for(const c of color)tint.push(c*factor)
    }
    function tuft(x,y,z,scale,brass){
      const color=brass?[.39,.218,.056]:rand()<.57?[.126,.197,.028]:[.162,.219,.067]
      for(let i=0;i<11;i++){
        const a=rand()*6.283
        const dx=Math.cos(a),dz=Math.sin(a)
        const k=p.length/3
        const h=scale*(.33+rand()*.82)
        const reach=scale*(.25+rand()*.98)
        const width=(brass?.021:.046)*h
        const dx0=x+.22*dx*scale,dz0=z+.22*dz*scale
        const bright=.41+rand()*.93
        for(const side of [-1,1]){
          vertex(dx0+width*dz*side*.53,y-.11,dz0-width*dx*side*.53,dx,.42,dz,color,.11)
          vertex(dx0+.37*dx*reach+width*dz*side,y+.74*h,dz0+.37*dz*reach-width*dx*side,dx,.89,dz,color,bright,h*.045)
        }
        vertex(dx0+dx*reach,y+h,dz0+dz*reach,dx,1.8,dz,color,bright*1.73,h*.19)
        indices.push(k,k+1,k+2,k+1,k+3,k+2,k+1,k+4,k+3)
      }
    }
    function rock(x,y,z,r){
      const color=rand()<.34?[.239,.185,.103]:[.185,.172,.135]
      const i0=p.length/3
      const h=r*(.25+rand()*.55)
      vertex(x,y+h,z,.21,1,.16,color,1.2)
      const yaw=rand()*6.28
      for(let j=0;j<6;j++){
        const a=j*Math.PI/3+yaw,dx=Math.cos(a),dz=Math.sin(a)
        const w=r*(.77+rand()*.47)
        vertex(x+dx*w,y+h*(.12+rand()*.65),z+dz*w*.79,dx,.53,dz,color,.65+rand()*.4)
        vertex(x+dx*w*1.18,y-h-.07,z+dz*w,dx,0,dz,color,.15)
        const i=i0+1+j*2,k=i0+1+(j+1)%6*2
        indices.push(i0,k,i,i,k,k+1,i,k+1,i+1)
      }
    }
    for(let k=0;k<2160;k++){
      const z=start+16*rand()
      const lateral=(rand()<.5?1:-1)*(.76+rand()**1.75*12)
      const x=path.sample(z)+lateral
      const shade=Math.sin(.63*x+z*1.5)+Math.sin(1.3*x-z*.67)
      const size=(.12+.52*rand()**2)*(.98+.23*shade)
      const blend=T.MathUtils.smoothstep(Math.abs(lateral)+.17*shade,.88,2.27)
      const y=heightAt(x,z)
      if(rand()<.11)rock(x,y,z,.04+.6*size*blend)
      else if(blend>.07&&rand()<.68+shade*.2)tuft(x,y,z,size*blend,rand()<.28)
      if(k%7===0){
        const px=path.sample(z)+rand()*2.8-1.4
        rock(px,heightAt(px,z)-.008,z,.016+rand()**2*.077)
      }
    }
    const g=own(new T.BufferGeometry())
    for(const [name,values,dim] of [['position',p,3],['normal',n,3],['dye',tint,3],['flex',flex,1]])
      g.setAttribute(name,new T.Float32BufferAttribute(values,dim))
    g.setIndex(indices)
    info.bufferBytes+=g.index.array.byteLength+4*(p.length+n.length+tint.length+flex.length)
    const mesh=new T.Mesh(g,clay)
    mesh.receiveShadow=mesh.castShadow=true
    root.add(mesh)
    strips.push({mesh,center:start+8})
  }
  return (z,dt,s)=>{
    for(const {mesh,center} of strips)mesh.visible=s.vegetation&&s.details&&Math.abs(z-center)<68
    wind.step(s)
    clock.value+=dt
  }
}
