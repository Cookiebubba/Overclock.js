import * as T from "../node_modules/three/build/three.webgpu.js"
import {attribute,uv,texture,vec2,vec3,vec4,float,uniform,normalMap,cameraWorldMatrix,
  mix,smoothstep,positionWorld,positionGeometry,normalWorldGeometry,cameraPosition} from "../node_modules/three/build/three.tsl.js"

// The five main veins start at the petiole. Smaller branches alternate
// left and right along each one. Bake once and let hardware mips retain
// their colour while the tangent normals converge to the flat leaf.
export function ivyMap(n=512){
  let seed=6381
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  const relief=new Float32Array(n*n)
  function branch(x,z,u,v,radius,tone,level){
    const dx=u-x,dz=v-z,len=Math.hypot(dx,dz)
    const steps=Math.ceil(len*n*1.7)
    const curl=(random()-.5)*.14
    for(let j=0;j<=steps;j++){
      const t=j/steps
      const bow=curl*t*(1-t)*4
      const a=(x+dx*t-dz*bow)*n,b=(z+dz*t+dx*bow)*n
      const r=Math.max(1,radius*n*(1-.67*t))
      for(let y=Math.max(0,Math.floor(b-r));y<=b+r && y<n;y++){
        for(let i=Math.max(0,Math.floor(a-r));i<=a+r && i<n;i++){
          const d=((a-i)**2+(b-y)**2)/(r*r)
          if(d<1)relief[y*n+i]=Math.max(relief[y*n+i],tone*(1-d)**2*(1-.5*t))
        }
      }
    }
    if(level<=0)return
    const count=level===2?13:6
    for(let i=0;i<count;i++){
      const t=(i+random()*.55+.6)/(count+1)
      const bow=curl*t*(1-t)*4
      const a=x+dx*t-dz*bow,b=z+dz*t+dx*bow
      const slope=(i%2?1:-1)*(.72+random()*.86)
      const s=(.25+random()*.13)*(1-t*.61)
      branch(a,b,a+(dx-dz*slope)*s,b+(dz+dx*slope)*s,radius*.51,tone*.56,level-1)
    }
  }
  for(const sign of [-1,1]){
    branch(.5,.13,.5+sign*.29,.058,.011,.88,2)
    branch(.5,.13,.5+sign*.45,.47,.013,.95,2)
  }
  branch(.5,.13,.5,.96,.016,1,2)
  const pixels=new Uint8Array(n*n*4)
  const tissue=new Float32Array(n*n)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const k=y*n+x,a=x/n,b=y/n
    const fan=Math.atan2(a-.5,b-.13)
    const waviness=Math.sin(fan*27+Math.sin(b*42))
    tissue[k]=.51+waviness*.056+(random()-.5)*.23
  }
  for(let i=0;i<320;i++){
    const a=random()*n,b=random()*n,r=n*(.002+.037*random()**4)
    const deep=random()>.31?-.45:.3
    for(let z=Math.max(0,Math.floor(b-r));z<=b+r&&z<n;z++){
      for(let x=Math.max(0,Math.floor(a-r));x<=a+r&&x<n;x++){
        const d=((a-x)**2+(b-z)**2)/(r*r)
        if(d<1)tissue[z*n+x]+=deep*(1-d)
      }
    }
  }
  const byte=v=>Math.max(0,Math.min(255,Math.round(v*255)))
  const h=k=>relief[k]+tissue[k]*.36
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const k=y*n+x
    pixels[4*k]=byte(.5+(x>0&&x<n-1?(h(k-1)-h(k+1))*.49:0))
    pixels[4*k+1]=byte(.5+(y>0&&y<n-1?(h(k-n)-h(k+n))*.49:0))
    pixels[4*k+2]=byte(tissue[k])
    pixels[4*k+3]=byte(relief[k])
  }
  const atlas=new T.DataTexture(pixels,n,n)
  atlas.generateMipmaps=true
  atlas.minFilter=T.LinearMipmapLinearFilter
  atlas.magFilter=T.LinearFilter
  atlas.needsUpdate=true
  return atlas
}

// Shade the same wind-deformed blade from both sides. The vein height
// is expressed in leaf space so the detail moves with the leaf.
export function ivyMaterial(own,lights,motion,noise){
  const wet=uniform(0),snow=uniform(0),normals=uniform(1)
  const atlas=own(ivyMap())
  const m=own(new T.MeshPhysicalNodeMaterial({side:T.DoubleSide}))
  const edge=attribute('margin','float')
  const leaf=smoothstep(-.8,-.1,edge)
  const relief=texture(atlas,uv())
  const ribs=relief.a.mul(leaf)
  const pigment=attribute('tint','vec3')
  const p=positionGeometry
  const macro=texture(noise,p.xz.mul(1.9).add(p.y.mul(vec2(.74,1.25))))
  const small=texture(noise,p.xz.mul(4.54).add(p.y.mul(vec2(-1.87,1.67))))
  const offset=texture(noise,p.xz.mul(.32).add(p.y.mul(vec2(.27,-.42)))).rg
  const tissue=texture(atlas,uv().mul(.57).add(offset.mul(.43)))
  const fading=smoothstep(.54,.83,macro.g.add(tissue.b.mul(.12)))
  const gold=smoothstep(.52,.79,macro.r.add(edge.mul(.084))).mul(leaf)
  const border=smoothstep(.82,.998,edge)
  const petiole=tissue.b.mul(.29).add(.71)
  const speck=smoothstep(.12,.38,tissue.b).oneMinus()
  const wax=tissue.b.mul(.27).add(.13).mul(leaf).add(wet.mul(.28)).min(.62)
  const color=mix(pigment,vec3(pigment.dot(vec3(.28,.64,.08))),.23)
  const dyed=color.mul(mix(vec3(.91,1.11,.94),vec3(2.1,.73,.32),gold))
  const freckles=mix(vec3(1),vec3(.51,.22,.12),speck.mul(leaf))
  const blade=dyed.mul(freckles).mul(tissue.b.mul(1.38).add(.37)).mul(macro.b.mul(.82).add(.58))
    .mul(small.g.mul(.74).add(.63)).mul(fading.mul(.2).add(.92))
  const margin=mix(blade,vec3(.27,.212,.067).mul(petiole),border.mul(.23))
  const through=ribs.mul(.86).oneMinus().mul(petiole).mul(leaf)
  const veins=mix(margin,vec3(.43,.425,.165),ribs.mul(.73))
  const upward=normalWorldGeometry.y.abs()
  const cap=snow.mul(smoothstep(.37,.74,upward.add(macro.g.mul(.28))))
  const diffuse=mix(veins.mul(wet.mul(.23).oneMinus()),vec3(.51,.62,.67),cap)
  m.colorNode=diffuse
  m.roughnessNode=tissue.b.mul(.19).add(.55).sub(wet.mul(.158))
  m.clearcoatRoughnessNode=macro.b.mul(.19).add(.36).sub(wet.mul(.037))
  m.clearcoatNode=wax.mul(cap.oneMinus())
  m.positionNode=motion
  m.normalNode=normalMap(vec3(relief.rg,1),vec2(leaf.mul(.91).mul(normals)))
  m.clearcoatNormalNode=m.normalNode
  const normal=cameraWorldMatrix.mul(vec4(m.normalNode,0)).xyz.normalize()
  const rim=normal.dot(cameraPosition.sub(positionWorld).normalize()).abs().oneMinus().pow(4)
  const highlight=lights.surface(float(1),wax.mul(.67),diffuse,normal,wax,m.clearcoatRoughnessNode)
  const back=lights.transmit(true).mul(through).mul(.97).mul(cap.oneMinus())
  const sky=vec3(.12,.17,.25).mul(upward.mul(.41).add(.59))
  const sheen=vec3(.046,.083,.13).mul(wax).mul(rim).mul(macro.r.mul(.67).add(.33))
  m.emissiveNode=highlight.mul(.89).add(diffuse.mul(back.add(sky))).add(sheen)
  return {material:m,update(s){
    wet.value=+s.wetness
    snow.value=+s.frost
    normals.value=+s.normalMaps
  }}
}
