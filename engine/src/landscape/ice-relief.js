import {noise} from './noise.js'
import {liftedBoxes} from './lifted-boxes.js'

function ramp(a,b,x){
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)))
  return t*t*(3-2*t)
}

export function iceReliefSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid ice relief')
  const {reach=11,projection=.265,scale=1}=input
  if(![reach,projection,scale].every(Number.isFinite)||reach<5||reach>32||
    projection<0||projection>.45||scale<.6||scale>2)throw RangeError('Invalid ice relief')
  return {reach,projection,scale}
}

// An outer skin over the permanent ice triangles. The horizontal grid
// alone can leave two samples ten metres apart on a crevasse wall.
// Bisect by length along the wall. Every shared edge gets exactly the
// same cuts even if the triangle across it belongs to another worker.
export function iceRelief(ground,input){
  const settings=iceReliefSettings(input),{projection,scale}=settings
  const {cell,origin,levels}=ground.manifest
  const {seed,climate}=ground.recipe
  const cells=8,size=cells*cell,extent=-origin[0],quantum=levels[0].quantum
  const n=(x,z,k)=>noise(x,z,seed+k)
  const bury=.017

  function shape(p){
    const {x,y,z,nx,ny,nz,cover}=p
    const inv=1/Math.sqrt(nx*nx+ny*ny+nz*nz)
    const wall=Math.max(ramp(.98,.28,ny*inv),p.crest*.72)
    // Scallops run farther down the wall than across it. Two oblique
    // projections keep the folds turning on ledges and around corners.
    const u=(.68*x+.73*z)/scale,v=(.68*z-.73*x)/scale,h=y/scale
    const drift=n(u*.51+h*.23,v*.56-h*.15,1421)
    const band=n(v*.91+u*.36,h*1.04+u*.29,1422)
    const hollow=n(u*1.64+h*.19+drift,v*1.4+h*.89+band*.43,1423)
    const chip=n(v*3.14+h*1.13,u*2.9-h*2.41,1424)
    const split=ramp(.212,0,Math.abs(hollow+.42*band+.18*chip))
    const flake=p.crest*n(u*8.23+h*2.4+chip,v*7.71-h*5.14,1425)
    const lift=Math.max(.074,Math.min(1,.61+.56*drift+.43*band+.36*hollow+.195*chip-.238*split+.17*flake))
    const amount=projection*cover*(.129+.871*wall)*lift*inv
    p.dx=nx*amount
    p.dy=ny*amount+cover*bury
    p.dz=nz*amount
    p.gain=1.02+.13*band+.14*chip-.27*split+.23*flake
  }

  function page(px,pz){
    if(!Number.isSafeInteger(px)||!Number.isSafeInteger(pz))throw RangeError('Invalid ice page')
    const x0=px*size,z0=pz*size
    if(!climate.glaciers||!projection||x0>=extent||z0>=extent||x0+size<=-extent||z0+size<=-extent)return []
    // One ring of triangles for smooth normals, one more for the lift
    // directions. Read both thickness and quantized height at once.
    const side=cells+5,grid=[]
    let thick=false
    for(let j=-2;j<=cells+2;j++)for(let i=-2;i<=cells+2;i++){
      const x=x0+i*cell,z=z0+j*cell
      const s=ground.sample(x,z,cell)
      const y=Math.round(Math.fround(s[0])/quantum)*quantum
      const cover=ramp(1.3,5,s[10])
      grid.push({x,y,z,cover})
      if(cover&&i>=0&&j>=0&&i<=cells&&j<=cells)thick=true
    }
    if(!thick)return []
    const points=[],edges=new Map(),indices=[]
    function point(x,y,z,nx,ny,nz,cover,crest){
      const p={id:points.length,index:-1,x,y,z,nx,ny,nz,cover,crest,ax:0,ay:0,az:0}
      points.push(p)
      return p
    }
    // Average incident unit normals. A very tall wall next to a level
    // floor should not pull both sides of the crack into one another.
    const ring=[1,side,side-1,-1,-side,1-side,1]
    for(let j=1;j<side-1;j++)for(let i=1;i<side-1;i++){
      const k=j*side+i,{x,y,z,cover}=grid[k]
      let nx=0,ny=0,nz=0,drop=0,bend=0
      for(let t=0;t<6;t++){
        const a=grid[k+ring[t]],b=grid[k+ring[t+1]]
        const dx=(a.z-z)*(b.y-y)-(a.y-y)*(b.z-z)
        const dz=(a.y-y)*(b.x-x)-(a.x-x)*(b.y-y)
        const inv=1/Math.sqrt(dx*dx+cell**4+dz*dz)
        nx+=dx*inv;ny+=cell*cell*inv;nz+=dz*inv
        drop=Math.max(drop,Math.abs(a.y-y))
        bend+=(y-a.y)/Math.sqrt(cell*cell+(y-a.y)**2)
      }
      const inv=1/Math.sqrt(nx*nx+ny*ny+nz*nz)
      // A convex lip can have a nearly level mean normal. Look at
      // the spread of incident normals and which way the ground bends.
      const crest=ramp(.018,.19,1-1/(6*inv))*ramp(-.5,1.3,bend)
      // Limit subdivision on extreme steps in custom terrain. A face
      // with any lift then spans at most twice this drop.
      grid[k]=point(x,y,z,nx*inv,ny*inv,nz*inv,cover*ramp(24,16,drop),crest)
    }
    function middle(a,b){
      const key=a.id>b.id?a.id*a.id+b.id:b.id*b.id+a.id
      let m=edges.get(key)
      if(!m){
        m=point((a.x+b.x)*.5,(a.y+b.y)*.5,(a.z+b.z)*.5,
          (a.nx+b.nx)*.5,(a.ny+b.ny)*.5,(a.nz+b.nz)*.5,(a.cover+b.cover)*.5,(a.crest+b.crest)*.5)
        edges.set(key,m)
      }
      return m
    }
    // Squared length in the subdivision metric. Along a crest allow
    // a quarter of the ordinary horizontal span. Only the endpoints
    // decide whether to cut, even at two different page boundaries.
    function distance(a,b){
      const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z
      const crest=Math.max(a.crest,b.crest)
      const wall=ramp(.78,.29,Math.min(a.ny,b.ny))
      return (x*x+z*z)*(1+1.26*wall+14.75*crest*crest)+(.52+1.3*wall+1.04*crest*crest)*y*y
    }
    let vertices=0,faces=0
    function index(p){
      if(p.index===-1)p.index=vertices++
      return p.index
    }
    function triangle(a,b,c,inside){
      const ab=distance(a,b),bc=distance(b,c),ca=distance(c,a)
      const edge=Math.max(ab,bc,ca)
      if(edge>.18**2){
        if(bc===edge){const p=a;a=b;b=c;c=p}
        else if(ca===edge){const p=a;a=c;c=b;b=p}
        const m=middle(a,b)
        triangle(a,m,c,inside)
        triangle(m,b,c,inside)
        return
      }
      if(a.dx===undefined)shape(a)
      if(b.dx===undefined)shape(b)
      if(c.dx===undefined)shape(c)
      const u=b.x-a.x+b.dx-a.dx,v=b.y-a.y+b.dy-a.dy,w=b.z-a.z+b.dz-a.dz
      const x=c.x-a.x+c.dx-a.dx,y=c.y-a.y+c.dy-a.dy,z=c.z-a.z+c.dz-a.dz
      const nx=v*z-w*y,ny=w*x-u*z,nz=u*y-v*x
      a.ax+=nx;b.ax+=nx;c.ax+=nx
      a.ay+=ny;b.ay+=ny;c.ay+=ny
      a.az+=nz;b.az+=nz;c.az+=nz
      if(inside)indices.push(index(a),index(b),index(c))
    }
    function face(a,b,c,inside){
      if(!a.cover&&!b.cover&&!c.cover)return
      triangle(a,b,c,inside)
      if(inside)faces++
    }
    for(let j=1;j<=cells+2;j++)for(let i=1;i<=cells+2;i++){
      const k=j*side+i,inside=i>1&&i<=cells+1&&j>1&&j<=cells+1
      face(grid[k],grid[k+side],grid[k+1],inside)
      face(grid[k+1],grid[k+side],grid[k+side+1],inside)
    }
    if(!faces)return []
    const buffer=()=>new Float32Array(vertices*3)
    const position=buffer(),normal=buffer(),rise=buffer(),color=buffer()
    for(const p of points){
      if(p.index===-1)continue
      const i=p.index*3
      position[i]=p.x;position[i+1]=p.y-bury;position[i+2]=p.z
      rise[i]=p.dx;rise[i+1]=p.dy;rise[i+2]=p.dz
      let {ax,ay,az}=p
      if(ax*ax+ay*ay+az*az<1e-18){ax=p.nx;ay=p.ny;az=p.nz}
      const inv=1/Math.sqrt(ax*ax+ay*ay+az*az)
      normal[i]=ax*inv;normal[i+1]=ay*inv;normal[i+2]=az*inv
      color[i]=color[i+1]=color[i+2]=p.gain
    }
    const Index=vertices>65535?Uint32Array:Uint16Array
    const patch={asset:'ice',faces,index:new Index(indices),position,normal,color,rise}
    patch.liftedBoxes=liftedBoxes(patch,x0,z0,size)
    return [patch]
  }
  return {settings,size,page}
}
