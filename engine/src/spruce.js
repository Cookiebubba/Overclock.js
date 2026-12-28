import * as T from "../node_modules/three/build/three.webgpu.js"

// One fir, built from a tapered bole and whorls of hanging sprays.
// The two lighter models share its angles, proportions and needle palette.
function generator(){
  let s=0x40eed
  return ()=>((s=Math.imul(s,1664525)+1013904223|0)>>>0)/4294967296
}

export function spruce(lod){
  const rand=generator()
  const p=[],n=[],uv=[],indices=[],kind=[]
  function vertex(x,y,z,nx,ny,nz,u,v,k){
    p.push(x,y,z);n.push(nx,ny,nz);uv.push(u,v);kind.push(k)
  }
  function quad(i){
    indices.push(i,i+1,i+2,i,i+2,i+3)
  }
  const {cos,sin,PI,pow}=Math
  if(lod===2){
    for(const [x,y] of [[-.19,0],[.19,0],[.19,1],[-.19,1]])
      vertex(x,y,0,x*3,.68,.6,x/.38+.5,y,1)
    quad(0)
  }else{
    const sides=lod?6:13
    for(const [height,r] of [[-.06,.028],[.012,.02],[.15,.014],[.48,.009],[.93,.002]]){
      for(let i=0;i<=sides;i++){
        const a=i*2*PI/sides
        const radius=r*.87*(1+(i%2)*.14)
        const k=p.length/3
        vertex(radius*cos(a),height,radius*sin(a),cos(a),.02,sin(a),i/sides*1.5,height*7,0)
        if(height>0&&i)indices.push(k-sides-2,k-1,k,k-sides-2,k,k-sides-1)
      }
    }
    // Weathered, broken snags below the first living whorl.
    if(!lod)for(let i=0;i<17;i++){
      const a=i*2.399,y=.059+.011*i,len=.018+rand()**2*.059
      const x=cos(a),z=sin(a),drop=(rand()-.57)*len*.84
      const k=p.length/3
      for(let j=0;j<4;j++){
        const u=cos(PI*.5*j),v=sin(PI*.5*j)
        for(const t of [0,1]){
          const r=.0037-t*.0026
          vertex(x*len*t-z*u*r,y+v*r+drop*t,z*len*t+x*u*r,-z*u,v,x*u,t*.33,j*.08,0)
        }
        const b=k+j*2,c=k+((j+1)%4)*2
        indices.push(b,c,c+1,b,c+1,b+1)
      }
    }
    const levels=lod?13:20
    for(let j=0;j<levels;j++){
      const t=j/levels
      const count=lod?5:6
      for(let i=0;i<count;i++){
        const angle=(i+rand()*.45)*2*PI/count+j*1.618
        const x=cos(angle),z=sin(angle)
        const y=.251+t*.748+rand()*.063-.055
        const size=(.026+pow(1-t,.65)*.146)*(.64+rand()*.48)
        const width=size*(lod?.97:.56)
        const slope=(rand()*.48-.48)+t*.53
        for(let fold=0;fold<(lod?1:2);fold++){
          const i0=p.length/3
          const theta=(fold?-.89:.14)+rand()*.86
          for(const [s,m] of [[0,-1],[1,-1],[1,1],[0,1]]){
            const off=m*width*cos(theta)
            const reach=s*size
            const lift=m*sin(theta)*width*.55+slope*reach
            vertex(reach*x-off*z,y+lift,reach*z+off*x,x*.56,.81,z*.56,s,m*.5+.5,1)
          }
          quad(i0)
        }
      }
    }
  }
  const geom=new T.BufferGeometry()
  for(const [key,list,size] of [['position',p,3],['normal',n,3],['uv',uv,2],['needle',kind,1]])
    geom.setAttribute(key,new T.Float32BufferAttribute(list,size))
  geom.setIndex(indices)
  return geom
}

export function sprayTexture(far=false){
  const rand=generator(),c=document.createElement('canvas')
  c.width=far?512:1024;c.height=far?1536:768
  const g=c.getContext('2d')
  g.lineCap='round'
  function line(x,y,a,b,w,color){
    g.strokeStyle=color;g.lineWidth=w;g.beginPath();g.moveTo(x,y);g.lineTo(a,b);g.stroke()
  }
  const green=f=>{
    const b=12+f*96
    return 'rgb('+Math.floor(b*.98)+','+Math.floor(b*1.12)+','+Math.floor(b*.78)+')'
  }
  if(far){
    line(256,1519,256,74,15,'#403029')
    for(let j=0;j<138;j++){
      const f=rand(),sign=rand()>.5?1:-1
      const y=24+1190*f,width=(21+176*f**.63)*(.28+.72*rand())*sign
      const dip=(f*.59-.15)*Math.abs(width)
      for(let i=0;i<58;i++){
        const r=i/58,x=256+width*r,h=y+dip*r+12*Math.sin(r*3)
        const l=(1-r)*42+2
        line(x,h,x+sign*l*rand(),h+l*(rand()*2.6-.52),5+rand()*5,green(.11+.48*rand()+.28*r+.13*(1-f)))
      }
    }
  }else{
    line(0,384,949,384,10,'#3c2a1f')
    for(let j=0;j<51;j++){
      const t=j/51,x=63+t*824
      const side=j%2?1:-1
      const rise=(1-t)**.54*248*(.25+.75*rand())*side
      const reach=64+(1-t)*184*rand()
      const base=.1+.34*rand()+t*.18
      line(x,384,x+reach,384+rise,6,green(base))
      for(let i=0;i<28;i++){
        const r=rand(),u=x+r*reach,v=384+rise*r
        const len=14+rand()*69*(1-.4*t)
        const a=rand()*2.6-1.3+side*.45
        const f=base+r*.21
        line(u,v,u+len*Math.cos(a),v+len*Math.sin(a),3+rand()*5,green(f))
        for(let k=0;k<8;k++){
          const q=rand()*len
          const b=a+rand()*2-1
          const xx=u+q*Math.cos(a),yy=v+q*Math.sin(a)
          line(xx,yy,xx+22*Math.cos(b),yy+22*Math.sin(b),2.1,green(f+rand()*.41))
        }
      }
    }
  }
  const tex=new T.CanvasTexture(c)
  tex.anisotropy=2
  return tex
}
