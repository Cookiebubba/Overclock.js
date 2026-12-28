import {hash,noise} from './noise.js'
import {collapseShelves} from './shelf-collapse.js'
import {liftedBoxes} from './lifted-boxes.js'

const clamp=t=>Math.max(0,Math.min(1,t))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const mix=(a,b,t)=>a+(b-a)*t

export function shelfSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid rock shelves')
  const {reach=40,projection=.5,thickness=.78,joint=2.7,cover=false,undercut=0,chipping=0,cornerWear=0,splitFolds=false,
    fade='smooth',grid='half',hold=0,fineRadius=0,fineFade=12,fineStep=2}=input
  if(!['half','cell','adaptive','collapse'].includes(grid)||!['smooth','late'].includes(fade)||typeof cover!=='boolean'||typeof splitFolds!=='boolean'||
    ![reach,projection,thickness,joint,undercut,chipping,cornerWear,hold,fineRadius,fineFade,fineStep].every(Number.isFinite)||hold<0||hold>140||
    fineRadius<0||fineFade<=0||fineStep<=0||fineRadius>0&&fineRadius+fineFade>shelfDistances(reach,0,hold).far||
    undercut<0||undercut>1||chipping<0||chipping>1||cornerWear<0||cornerWear>1||
    reach<8||reach>96||projection<0||projection>1.6||thickness<.36||thickness>4||joint<1||joint>12)
    throw RangeError('Invalid rock shelves')
  return {reach,projection,thickness,joint,cover,undercut,chipping,cornerWear,splitFolds,fade,grid,hold,fineRadius,fineFade,fineStep}
}

// The material and the projecting vertices must follow the same
// distance override when comparing with a fully extended surface.
export function shelfDistances(reach,minimum=0,hold=0){
  const near=Math.max(reach*.6,minimum,hold)
  return {near,far:near+reach*.4}
}

// Count a whole number of thin layers in each bed. The value is
// continuous over a material boundary and the repeat of the column.
export function beddingCoordinate(column,thickness){
  let total=0
  const layers=new Map()
  for(const b of column.entries){
    const width=thickness*(b.rock==='shale'?.66:b.rock==='block'?1.33:1)
    const count=Math.max(1,Math.round(b.thickness/width))
    layers.set(b,{base:total,scale:count/b.thickness})
    total+=count
  }
  return height=>{
    const turn=height/column.span,repeat=Math.floor(turn)
    const h=(turn-repeat)*column.span
    const b=column.bedAt(height),layer=layers.get(b)
    return repeat*total+layer.base+(h-b.base)*layer.scale
  }
}

const coordinate=(p,key)=>key==='u'?p.u:p.v

// Intersect both triangles touching an edge in the same direction.
// A neighbouring page can reproduce its vertices without the first page.
function crossing(p,q,key,value){
  const a=coordinate(p,key)<coordinate(q,key)?p:q,b=p===a?q:p
  // Both triangles crossing this edge meet the same break in
  // the same direction. Keep a short list at the lower endpoint.
  // A second cut can then use the shared point as its endpoint.
  for(let hit=a.first;hit;hit=hit.next)
    if(hit.upper===b&&hit.axis===key&&coordinate(hit,key)===value)return hit
  const first=coordinate(a,key)
  const t=(value-first)/(coordinate(b,key)-first)
  const v={x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),z:mix(a.z,b.z,t),
    nx:mix(a.nx,b.nx,t),nz:mix(a.nz,b.nz,t),
    u:key==='u'?value:mix(a.u,b.u,t),v:key==='v'?value:mix(a.v,b.v,t),
    dx:mix(a.dx,b.dx,t),dy:mix(a.dy,b.dy,t),dz:mix(a.dz,b.dz,t),
    gain:mix(a.gain,b.gain,t),hue:mix(a.hue,b.hue,t),depth:mix(a.depth,b.depth,t),
    axis:key,upper:b,next:a.first,first:null,index:-1}
  a.first=v
  return v
}

function split(poly,key,value,left,right){
  let l=0,r=0,p=poly[poly.length-1]
  let a=coordinate(p,key)
  for(const q of poly){
    const b=coordinate(q,key)
    if(a<value&&b>value||a>value&&b<value){
      const v=crossing(p,q,key,value)
      left[l++]=v
      right[r++]=v
    }
    if(b<=value)left[l++]=q
    if(b>=value)right[r++]=q
    p=q;a=b
  }
  left.length=l
  right.length=r
}

// The next split reads one tail and writes the other. The head is
// consumed immediately, including any nested cuts on the other axis.
function cutter(key,contact,breaks){
  return {key,contact,breaks,head:[],tail:[],other:[]}
}

// Cut a convex polygon once at each bend in a profile. The two sides
// meet at the bottom of a crack and share the point's vertex. On the
// second axis, pass the first axis interval through to the final face.
function strips(poly,cut,emit,bed,s,low,high){
  const {key,contact,breaks,head,tail,other}=cut
  let lo=Infinity,hi=-Infinity
  for(const p of poly){
    const a=coordinate(p,key)
    lo=Math.min(lo,a);hi=Math.max(hi,a)
  }
  let layer=Math.floor(lo)
  if(contact(layer)>lo)layer--
  while(contact(layer+1)<=lo)layer++
  for(;;layer++){
    const a=contact(layer),b=contact(layer+1)
    for(let i=1;i<breaks.length;i++){
      const left=mix(a,b,breaks[i-1]),right=i===breaks.length-1?b:mix(a,b,breaks[i])
      if(right<=lo)continue
      if(hi<=right){
        if(poly.length>=3)emit(poly,layer,i,left,right,bed,s,low,high)
        return
      }
      const next=poly===tail?other:tail
      split(poly,key,right,head,next)
      if(head.length>=3)emit(head,layer,i,left,right,bed,s,low,high)
      poly=next
    }
  }
}

const burial=.04,minSlope=.69

// Would interpolating along a whole edge straighten a bend in a
// fracture or miss a turn in the outward displacement? Measure each
// cut in its own intervals and the displacement in metres.
function bent(a,m,b){
  const dx=m.dx-(a.dx+b.dx)*.5,dz=m.dz-(a.dz+b.dz)*.5
  return Math.abs(m.u-(a.u+b.u)*.5)>.08||Math.abs(m.v-(a.v+b.v)*.5)>.08||
    dx*dx+dz*dz>.1*.1
}

export function rockShelves(ground,input,{targets=false,record=false,indexed=false}={}){
  const settings=shelfSettings(input)
  const {projection,thickness,joint,cover,undercut,chipping,cornerWear,splitFolds}=settings
  const {seed,range,insets,climate,datum}=ground.recipe
  const {cell,origin}=ground.manifest
  const cells=32,step=cell*.5,size=step*cells,extent=-origin[0]
  const whole=settings.grid==='cell',adaptive=settings.grid==='adaptive'
  const layered=range.style==='bedded'
  const layer=layered?beddingCoordinate(ground.column,thickness):h=>h/(thickness*1.6)
  // Recess narrower strips at each seam. Both sides use the same
  // profile even where a bed and a cross joint meet on a page edge.
  const edges=[0,.17-.095*undercut,.72+.16*undercut,1]
  const joints=[0,.08-.03*undercut,.88+.04*undercut,1]
  const lip=k=>k+.57*(hash(k,3,seed+1232)/4294967296-.5)
  const seam=k=>k+.58*(hash(k,7,seed+1233)/4294967296-.5)
  const plane=layered?ground.column.plane:(x,z)=>x*.47+z*.23
  const n=(x,z,key)=>noise(x,z,seed+key)

  function blockDepth(i,j){
    const x=(hash(i,j,seed+1242)&65535)/65535
    return .16+.62*x*x
  }

  // Include the two half steps on each side used by the slope.
  const stride=cells+5
  let heights
  const gradient=(k,s)=>(heights[k-2*s]-heights[k+2*s])/(2*cell)
  function point(x,z,k,coverAt){
    const y=heights[k],depth=coverAt?coverAt(x,z):0
    const nx=gradient(k,1),nz=gradient(k,stride)
    const slope=Math.sqrt(nx*nx+nz*nz)
    // Bound the number of cuts even in a compressed mountain range.
    // Test every incident edge of the half-cell mesh, not just the
    // coarser samples used to estimate the slope.
    let amount=projection*ramp(minSlope,1.43,slope)
    if(amount){
      const delta=Math.max(Math.abs(heights[k-1]-y),Math.abs(heights[k+1]-y),
        Math.abs(heights[k-stride]-y),Math.abs(heights[k+stride]-y),
        Math.abs(heights[k+1-stride]-y),Math.abs(heights[k-1+stride]-y))
      amount*=ramp(3,1.75,delta)
    }
    const rock=y+plane(x,z)
    // Vary the direction of both sets of cuts in world space. Shale
    // has thinner beds. Keep more of their lamination intact.
    let chip=0,turn=0
    if(chipping){
      const a=.84*x+z,b=y+.46*x-.31*z
      const scale=layered&&ground.column.bedAt(rock).rock==='shale'?chipping*.48:chipping
      chip=scale*(n(a*1.93,b*1.37,1210)*.173+n(a*3.1,b*2.3,1211)*.068)
      turn=scale*(n(a*.83,b*.72,1212)*.91+n(a*2.23,b*1.32,1213)*.21)
    }
    const u=layer(rock+.45*n((x-.39*y)/3.9,z/4.8,1201)+.129*n((x+.28*y)/1.9,z/1.53,1202)+chip)
    const v=(-.41*x+z+.049*y+1.25*n(x/6.3,(z+.48*y)/6.1,1203)+.49*n((x-.57*y)/2.43,z/2.13,1204)+turn)/joint
    if(amount){
      const above=y-datum-climate.snowLine
      amount*=ramp(4,8,ground.site(x,z).bank)*ramp(250,-90,above)
      // A steep crevasse wall can be hundreds of metres above its bed.
      const seasonal=climate.drifts&&above>-480
      const ice=climate.glaciers&&above>climate.glaciers.balance-740
      if(amount&&!coverAt&&(seasonal||ice)){
        const layers=ground.sample(x,z)
        amount*=ramp(.52,.04,(seasonal?layers[9]:0)+(ice?layers[10]:0)+(layers[12]??0))
      }
      for(const p of insets){
        const a=x-p.centre[0],b=z-p.centre[1]
        amount*=ramp(p.radius,p.radius+2,Math.sqrt(a*a+b*b))
      }
    }
    if(!amount)return {x,y,z,nx,nz,u,v,dx:0,dy:0,dz:0,gain:1,hue:0,depth,
      axis:'',upper:null,next:null,first:null,index:-1}
    // Push out along the bedding plane. A jutting lip leaves a real
    // underside which can be silhouetted against the next cliff.
    const strength=amount*(.9+.69*n(x/7,z/6.1,1205)+.38*n(x/2,z/2.21,1206))
    const dx=nx/slope*strength,dz=nz/slope*strength
    const dy=layered?(plane(x-dx,z-dz)-plane(x+dx,z+dz))*.5:0
    const gain=.89+.24*n(x/.83,z/.91,1207)
    const hue=n(x/3.18,z/3.09,1208)
    return {x,y,z,nx,nz,u,v,dx,dy,dz,gain,hue,depth,axis:'',upper:null,next:null,first:null,index:-1}
  }

  function page(px,pz,band,moves){
    if(!Number.isSafeInteger(px)||!Number.isSafeInteger(pz)||band!==undefined&&
       (!Array.isArray(band)||band.length!==2||!Number.isFinite(band[0])||!Number.isFinite(band[1])||band[0]>band[1]))
      throw RangeError('Invalid shelf page')
    const x0=px*size,z0=pz*size
    if(!projection||x0>=extent||z0>=extent||x0+size<=-extent||z0+size<=-extent)
      return band?{low:0,high:0,value:[]}:[]
    const h=ground.heightWindow(x0-cell,z0-cell,size+2*cell,size+2*cell,{cover})
    if(cover&&typeof h.coverAt!=='function')throw Error('Shelf cover requires terrain depth')
    const height=(x,z)=>h(Math.max(-extent,Math.min(x,extent)),Math.max(-extent,Math.min(z,extent)))
    if(!band)return build(x0,z0,height,h.coverAt,moves)
    // A vertex retracts according to its buried position. All cuts
    // interpolate inside a ground triangle. Bound those positions by
    // all of the underlying grid nodes, not just the four corners.
    let low=Infinity,high=-Infinity
    for(let j=0;j<=cells;j+=2)for(let i=0;i<=cells;i+=2){
      const y=height(x0+i*step,z0+j*step)-burial
      low=Math.min(low,y);high=Math.max(high,y)
    }
    // Leave room for height interpolation and float32 storage.
    const guard=Math.max(1,Math.abs(low),Math.abs(high))*1e-6
    low-=guard;high+=guard
    const value=low>band[1]||high<band[0]?null:build(x0,z0,height,h.coverAt,moves)
    return {low,high,value}
  }

  // Keep only the temporary arrays between pages. The final mesh
  // must be independent so it can be transferred or retained.
  const empty=new Float32Array(0)
  let position=empty,normal=empty,color=empty,rise=empty
  let indices=new Uint32Array(0)
  function grow(a){
    const b=new a.constructor(a.length*2||3*4096)
    b.set(a)
    return b
  }

  // Dot of the two unnormalised face normals across diagonal AC,
  // at full lift. Use the same vertex data as the draw.
  function facing(a,b,c,d){
    const x=position[a]+rise[a],y=position[a+1]+rise[a+1],z=position[a+2]+rise[a+2]
    const bx=position[b]+rise[b]-x,by=position[b+1]+rise[b+1]-y,bz=position[b+2]+rise[b+2]-z
    const cx=position[c]+rise[c]-x,cy=position[c+1]+rise[c+1]-y,cz=position[c+2]+rise[c+2]-z
    const dx=position[d]+rise[d]-x,dy=position[d+1]+rise[d+1]-y,dz=position[d+2]+rise[d+2]-z
    return (by*cz-bz*cy)*(cy*dz-cz*dy)+(bz*cx-bx*cz)*(cz*dx-cx*dz)+(bx*cy-by*cx)*(cx*dy-cy*dx)
  }

  function span(a,b){
    const x=position[a]+rise[a]-position[b]-rise[b]
    const y=position[a+1]+rise[a+1]-position[b+1]-rise[b+1]
    const z=position[a+2]+rise[a+2]-position[b+2]-rise[b+2]
    return Math.sqrt(x*x+y*y+z*z)
  }
  // Concentrate detail towards the narrow end of a tapered cut.
  // Stay in the middle third to avoid slivers where the cut closes.
  const balance=(u,v)=>Math.max(1/3,Math.min(2/3,u/(u+v)))

  // A page with no possible lift needs neither bed coordinates nor cuts.
  function hasSlope(){
    for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++){
      const k=(j+2)*stride+i+2
      const dx=gradient(k,1),dz=gradient(k,stride)
      if(Math.sqrt(dx*dx+dz*dz)>minSlope)return true
    }
    return false
  }

  function build(x0,z0,height,coverAt,moves){
    heights??=new Float64Array(stride*stride)
    for(let j=0;j<stride;j++)for(let i=0;i<stride;i++)
      heights[j*stride+i]=height(x0+(i-2)*step,z0+(j-2)*step)
    if(!hasSlope())return []
    const side=cells+1,points=[]
    for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++){
      const skip=whole&&(i%2||j%2)&&i>0&&i<cells&&j>0&&j<cells
      points.push(skip?null:point(x0+i*step,z0+j*step,(j+2)*stride+i+2,cover?coverAt:null))
    }
    if(adaptive){
      // Each interior midpoint belongs to two terrain triangles.
      // Decide once for both. Page edges always keep their midpoints.
      for(let j=1;j<cells;j++)for(let i=1;i<cells;i++){
        if(!(i%2||j%2))continue
        const k=j*side+i,d=j%2?(i%2?side-1:side):1
        if(!bent(points[k-d],points[k],points[k+d]))points[k]=null
      }
    }

    let floats=0,faces=0,count=0
    const bedCuts=cutter('u',lip,edges),blockCuts=cutter('v',seam,joints),corners=[]
    function reserve(){
      if(floats===position.length){
        position=grow(position);normal=grow(normal);color=grow(color);rise=grow(rise)
      }
    }
    function emit(a,b,c){
      if(count===indices.length)indices=grow(indices)
      indices[count++]=a
      indices[count++]=b
      indices[count++]=c
    }
    // Each diagonal of the original fan can turn into a knife edge.
    function folded(poly){
      const a=3*poly[0].index
      for(let i=2;i<poly.length-1;i++)
        if(facing(a,3*poly[i-1].index,3*poly[i].index,3*poly[i+1].index)<0)return true
      return false
    }
    // Join the original border to one interior point. Keep the same
    // weights at full lift and at rest, and leave buried cuts alone.
    function soften(poly){
      if(!folded(poly)||poly.some(p=>p.depth>.04))return false
      reserve()
      const m=floats,n=poly.length
      if(n===4){
        const a=3*poly[0].index,b=3*poly[1].index,c=3*poly[2].index,d=3*poly[3].index
        const s=balance(span(a,b),span(c,d)),t=balance(span(a,d),span(b,c))
        for(const attr of [position,rise,normal,color])for(let j=0;j<3;j++)
          attr[m+j]=mix(mix(attr[a+j],attr[d+j],s),mix(attr[b+j],attr[c+j],s),t)
      }else{
        // Clipping leaves a convex polygon in the terrain triangle.
        // Its vertex mean stays inside even on a narrow bevel.
        for(const attr of [position,rise,normal,color])for(let j=0;j<3;j++){
          let sum=0
          for(const p of poly)sum+=attr[3*p.index+j]
          attr[m+j]=sum/n
        }
      }
      // Accept only if every new interior turn is less than 90 degrees.
      for(let i=0;i<n;i++)
        if(facing(m,3*poly[i].index,3*poly[(i+1)%n].index,3*poly[(i+2)%n].index)<=0)return false
      const inv=1/Math.hypot(normal[m],normal[m+1],normal[m+2])
      normal[m]*=inv;normal[m+1]*=inv;normal[m+2]*=inv
      floats+=3
      for(let i=0;i<n;i++)emit(poly[i].index,poly[(i+1)%n].index,m/3)
      return true
    }
    function polygon(poly,block,t,start,end,bed,s,low,high){
      const i=s===1?bed-1:bed+1,j=t===1?block-1:block+1
      const d=blockDepth(bed,block),e=blockDepth(i,block),f=blockDepth(bed,j),g=blockDepth(i,j)
      // Every term is continuous at the contacts, including the depths
      // at which neighbouring fractures meet. Reuse cut vertices.
      for(const p of poly){
        if(p.index>=0)continue
        reserve()
        p.index=floats/3
        const a=clamp((p.u-low)/(high-low)),b=clamp((p.v-start)/(end-start))
        const bottom=s===1?1-a:s===3?a:0,side=t===1?1-b:t===3?b:0
        const centre=mix(mix(d,e,bottom*.5),mix(f,g,bottom*.5),side*.5)
        const u=p.x*.82+p.z,v=p.y-.21*p.x+.19*p.z
        const edge=n(u*.76,v*.52,1251),nick=n(u*3.5,v*3.3,1253),dent=n(u*1.67,v*.86,1254)
        // A groove may close within one block. The mask must depend
        // only on this point so both walls meet at the same depth.
        const part=chipping?mix(1,ramp(-.16,.24,.96*nick+dent+.31*edge)*1.06,chipping):1
        const notch=chipping?mix(1,ramp(-.07,.17,nick-.61*edge+.68*dent)*1.26,chipping):1
        const split=bottom*(.12+.21*edge)*part+side*(.09+.23*dent)*notch
        // Interpolate metres through every joint before applying the
        // nonlinear mask. Otherwise a cut between a buried corner and
        // bare rock can project a ledge through the loose stone.
        const open=p.depth>.04?ramp(.52,.04,p.depth):1
        const offset=centre+.42*edge+.24*dent+.15*nick-split
        let amount=offset
        if(undercut){
          // Only cut a deep groove where the thicker, harder rock
          // holds a lip. The depth must agree on both sides of a
          // break. Limit the advance at the foot of the wall.
          const hard=ramp(.23,.53,centre+.43*edge+.31*nick)
          const cut=bottom*(.42*hard+.26*edge-.055)*part+side*(.25+.27*dent)*notch
          const ledge=2*centre-.16+.37*edge+.28*dent+.21*nick-cut-split
          const steep=ramp(1.06,2.19,Math.sqrt(p.nx*p.nx+p.nz*p.nz))
          amount=mix(offset,Math.min(ledge,offset+.52*steep),undercut)
        }
        // Break the exposed corners where two bevels meet. Measure
        // in from each bevel on the face and taper back to zero at
        // either shared contact, whichever side supplied the vertex.
        if(cornerWear&&amount>.35){
          const alongBed=t===2?Math.min(b,1-b):0
          const alongJoint=s===2?Math.min(a,1-a):0
          // Use the larger distance. Adding both slopes can turn
          // a long face triangle down into a false underside.
          const tip=1-Math.max(4.6*alongBed,3.1*alongJoint,bottom,side)
          if(tip>0){
            // A shallow projection can open into a spike if its
            // corners retreat farther than the seam behind them.
            const exposed=ramp(.35,1,amount)
            const wear=.08+.23*ramp(-.22,.28,nick*.5-edge+dent*.4)
            amount*=1-cornerWear*tip*exposed*wear
          }
        }
        amount*=open
        const gain=p.gain*(.936+.22*centre)*(1.07-split*.95)
        const dx=p.dx*amount,dy=p.dy*amount,dz=p.dz*amount
        const k=floats
        position[k]=p.x;position[k+1]=p.y-burial;position[k+2]=p.z
        rise[k]=dx;rise[k+1]=dy;rise[k+2]=dz
        color[k]=gain*(1+.1*p.hue);color[k+1]=gain;color[k+2]=gain*(1-.08*p.hue)
        const inv=1/Math.sqrt(1+p.nx*p.nx+p.nz*p.nz)
        normal[k]=p.nx*inv;normal[k+1]=inv;normal[k+2]=p.nz*inv
        floats+=3
      }
      if(!(splitFolds&&poly.length>=4&&soften(poly)))
        for(let k=2;k<poly.length;k++)emit(poly[0].index,poly[k-1].index,poly[k].index)
      faces++
    }
    function crossCut(piece,bed,s,low,high){
      strips(piece,blockCuts,polygon,bed,s,low,high)
    }
    function triangle(a,b,c){
      if(!(a.dx||b.dx||c.dx||a.dz||b.dz||c.dz)||a.depth>=.52&&b.depth>=.52&&c.depth>=.52)return
      corners[0]=a;corners[1]=b;corners[2]=c
      strips(corners,bedCuts,crossCut)
    }
    // Split either leg without crossing the terrain diagonal. All
    // triangles still retract into the original plane.
    function cellFace(a,b,c,ab,ac){
      if(ab){
        triangle(ab,b,c)
        if(ac){
          triangle(a,ab,ac)
          triangle(ac,ab,c)
        }else triangle(a,ab,c)
      }else if(ac){
        triangle(a,b,ac)
        triangle(ac,b,c)
      }else triangle(a,b,c)
    }
    function divided(a,b,c,ab,ac,bc,reverse){
      if(!bc)return cellFace(a,b,c,ab,ac)
      if(!ab||!ac){
        cellFace(a,b,bc,ab,null)
        cellFace(a,bc,c,null,ac)
      }else if(reverse){
        // Match the starting corner as well as the winding of the
        // fine grid. It determines how a cut polygon is triangulated.
        triangle(ab,ac,a);triangle(b,bc,ab)
        triangle(bc,c,ac);triangle(bc,ac,ab)
      }else{
        triangle(a,ab,ac);triangle(ab,b,bc)
        triangle(ac,bc,c);triangle(ac,ab,bc)
      }
    }
    if(whole||adaptive){
      for(let j=0;j<cells;j+=2)for(let i=0;i<cells;i+=2){
        const k=j*side+i,end=k+2*side+2
        const left=points[k+side],top=points[k+1],right=points[end-side],bottom=points[end-1]
        const mid=points[k+side+1]
        divided(points[k],points[k+2*side],points[k+2],left,top,mid,false)
        divided(points[end],points[k+2],points[k+2*side],right,bottom,mid,true)
      }
    }else{
      for(let j=0;j<cells;j++)for(let i=0;i<cells;i++){
        const k=j*side+i
        triangle(points[k],points[k+side],points[k+1])
        triangle(points[k+1],points[k+side],points[k+side+1])
      }
    }
    if(!faces)return []
    const Index=floats/3>65535?Uint32Array:Uint16Array
    // Both the reduced mesh and the interleaved mesh get their own
    // arrays during collapse. Keep the scratch views local to build.
    const collapse=settings.grid==='collapse'
    const take=a=>collapse&&(!targets||indexed)?a.subarray(0,floats):a.slice(0,floats)
    const fine={asset:'stone',faces,index:new Index(indices.subarray(0,count)),
      position:take(position),normal:take(normal),color:take(color),rise:take(rise)}
    const patch=collapse?collapseShelves(fine,cell,targets,{record,moves,indexed}):fine
    patch.liftedBoxes=liftedBoxes(targets?fine:patch,x0,z0,size)
    return [patch]
  }
  return {settings,size,page}
}
