import {finishIndexedSurface} from './indexed-surface.js'
import {stemKnots} from './stem-knots.js'
import {BufferGeometry,BufferAttribute,Vector3} from "../node_modules/three/build/three.webgpu.js"

const limit=1048576
const clamp=x=>Math.max(0,Math.min(1,x))
function smooth(x){
  const t=clamp(x)
  return t*t*(3-2*t)
}

// Sample the original top-down height image with repeat wrapping and
// the same half-texel convention as a TextureLoader colour texture.
function sampler({width:w,height:h,data}){
  if(![w,h].every(x=>Number.isSafeInteger(x)&&x>0)||
    !(data instanceof Uint8Array&&data.length===w*h))
    throw RangeError('Expected an 8-bit height per texel')
  return (u,v)=>{
    const x=(u-Math.floor(u))*w-.5,y=(Math.ceil(v)-v)*h-.5
    const i=Math.floor(x),j=Math.floor(y)
    const a=(i+w)%w,b=(i+1)%w,c=(j+h)%h*w,d=(j+1)%h*w
    const s=x-i,t=y-j
    return ((data[a+c]*(1-s)+data[b+c]*s)*(1-t)+(data[a+d]*(1-s)+data[b+d]*s)*t)/255
  }
}

// Longest-edge bisection of the lower part of a mapped static stem.
// The test for splitting an edge depends only on its two endpoints,
// so that the other triangle makes the same decision even at a UV
// seam. Carry the original smooth normal and optional RGB ground stain.
export function stemRelief(source,image,settings={}){
  return reliefMesh(source,image,settings)
}

// A streamed patch can rise out of its original triangles as the
// observer approaches. Carry the parent positions, normals and burial
// depths all the way through subdivision, including along chart cuts.
export function patchRelief(source,image,{spacing,scale,bias,blend}={}){
  const {position,burial,strength}=source.attributes
  if([burial,strength].some(a=>a?.itemSize!==1||a.count!==position?.count))
    throw TypeError('Patch relief needs burial and strength for every point')
  return reliefMesh(source,image,{spacing,scale,bias,blend},{burial,strength})
}

function reliefMesh(source,image,{height=3,spacing=.012,scale=.04,bias=.5,blend=.38,knots=[]},patch){
  if(![height,spacing,scale,bias,blend].every(Number.isFinite)||height<=0||spacing<=0||
    scale<0||bias<0||bias>1||blend<0||blend>1)
    throw RangeError('Invalid stem relief')
  const read=sampler(image),marks=stemKnots(knots,height,spacing)
  const {position,normal,uv,color}=source.attributes,index=source.index
  if(position?.itemSize!==3||normal?.itemSize!==3||uv?.itemSize!==2||(color&&color.itemSize<3)||
    index?.itemSize!==1||!index.count||index.count%3||source.drawRange.start!==0||source.drawRange.count<index.count||
    [normal,uv,color].some(a=>a&&a.count!==position.count))
    throw TypeError('Expected a complete indexed stem with normals and UVs')
  if(position.count>=limit)throw RangeError('Stem relief exceeds one million vertices')
  const p=[],n=[],st=[],rgb=color?[]:null,root=[],faces=[]
  const gain=[],drop=[]
  const seam=new Map(),midpoints=new Map(),shared=new Map()
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i)
    const key=x+','+y+','+z
    if(!seam.has(key))seam.set(key,i)
    root.push(seam.get(key))
    p.push(x,y,z)
    if(patch){
      gain.push(patch.strength.getX(i))
      drop.push(patch.burial.getX(i))
    }
    marks?.vertex(x,y,z)
    n.push(normal.getX(i),normal.getY(i),normal.getZ(i))
    st.push(uv.getX(i),uv.getY(i))
    if(rgb)rgb.push(color.getX(i),color.getY(i),color.getZ(i))
  }
  if(![gain,drop].every(attr=>attr.every(x=>Number.isFinite(x)&&x>=0)))throw RangeError('Invalid patch strength or burial')
  if(![p,n,st,rgb].every(attr=>!attr||attr.every(Number.isFinite)))throw RangeError('Nonfinite stem data')
  const edge=(a,b)=>a<b?a*limit+b:b*limit+a
  function middle(a,b){
    const key=edge(a,b)
    const cached=midpoints.get(key)
    if(cached!==undefined)return cached
    const i=root.length
    if(i>=limit)throw RangeError('Stem relief exceeds one million vertices')
    midpoints.set(key,i)
    const pair=edge(root[a],root[b])
    const first=shared.get(pair)
    if(first===undefined)shared.set(pair,i)
    root.push(first??i)
    for(let j=0;j<3;j++){
      p.push((p[3*a+j]+p[3*b+j])*.5)
      n.push((n[3*a+j]+n[3*b+j])*.5)
      if(rgb)rgb.push((rgb[3*a+j]+rgb[3*b+j])*.5)
    }
    if(patch){
      gain.push((gain[a]+gain[b])*.5)
      drop.push((drop[a]+drop[b])*.5)
    }
    marks?.vertex(p[i*3],p[i*3+1],p[i*3+2])
    st.push((st[2*a]+st[2*b])*.5,(st[2*a+1]+st[2*b+1])*.5)
    return i
  }
  function length(a,b){
    const i=3*a,j=3*b
    const low=Math.min(p[i+1],p[j+1]),high=Math.max(p[i+1],p[j+1])
    // Ease the target spacing through the fade. A hard cutoff here
    // could keep bisecting the two sides of a long, unsplit edge.
    const d=Math.max(0,low-height*.76,-high-.01)
    const step=marks?Math.min(marks.widths[a],marks.widths[b]):spacing
    const max=patch?step/Math.max(.08,Math.min(1,Math.max(gain[a],gain[b]))):
      step+.17*d+.72*Math.max(0,low-height,-high-.14)
    const l=(p[i]-p[j])**2+(p[i+1]-p[j+1])**2+(p[i+2]-p[j+2])**2
    return l>max*max?l:0
  }
  function split(a,b,c,depth,ab,bc,ca){
    if(depth>56)throw RangeError('Stem relief exceeds subdivision depth')
    if(!ab&&!bc&&!ca){faces.push(a,b,c);return}
    // Rotate the two surviving edge tests along with their endpoints.
    if(bc>ab&&bc>=ca){const k=a;a=b;b=c;c=k;bc=ca;ca=ab}
    else if(ca>ab&&ca>bc){const k=c;c=b;b=a;a=k;ca=bc;bc=ab}
    const m=middle(a,b),mc=length(m,c)
    split(a,m,c,depth+1,length(a,m),mc,ca)
    split(m,b,c,depth+1,length(m,b),bc,mc)
  }
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2)
    if(![a,b,c].every(v=>Number.isInteger(v)&&v>=0&&v<position.count))throw RangeError('Invalid stem index')
    split(a,b,c,0,length(a,b),length(b,c),length(c,a))
  }

  // Two charts may start on different texels or use different
  // normals. Always reuse the exact displaced point across the cut.
  const out=new Float32Array(p.length)
  for(let i=0;i<root.length;i++){
    const a=root[i]*3,k=3*i
    const y=p[k+1]
    const fade=patch?gain[i]:smooth((height-y)/(.26*height))*smooth((y+.14)/.14)
    if(marks&&rgb)for(let c=0;c<3;c++)rgb[k+c]*=1+(marks.stains[i]-1)*fade
    if(a!==k){
      out[k]=out[a];out[k+1]=out[a+1];out[k+2]=out[a+2]
      continue
    }
    const inv=1/(Math.hypot(n[k],n[k+1],n[k+2])||1)
    const heightMap=scale*(read(st[i*2],st[i*2+1])-bias)
    const offset=fade*(marks?heightMap*marks.gains[i]+marks.offsets[i]:heightMap)*inv
    for(let c=0;c<3;c++)out[k+c]=p[k+c]+n[k+c]*offset
  }
  limitFolds(p,out,faces,root)
  const g=new BufferGeometry()
  g.name=source.name
  g.setAttribute('position',new BufferAttribute(out,3))
  g.setAttribute('uv',new BufferAttribute(new Float32Array(st),2))
  if(rgb)g.setAttribute('color',new BufferAttribute(new Float32Array(rgb),3))
  g.setIndex(faces)
  // Keep the scan's fine normal map. Only part of the broader
  // geometric slope should rotate it a second time.
  finishIndexedSurface(g)
  const normals=g.attributes.normal.array
  for(let i=0;i<root.length;i++)if(root[i]!==i)
    for(let c=0;c<3;c++)normals[root[i]*3+c]+=normals[3*i+c]
  for(let i=root.length-1;i>=0;i--){
    const k=i*3,a=root[i]*3
    const fade=patch?blend:smooth((height-p[k+1])/(height*.26))*smooth((p[k+1]+.14)/.14)*blend
    const r=fade/(Math.hypot(normals[a],normals[a+1],normals[a+2])||1)
    for(let c=0;c<3;c++)normals[k+c]=n[k+c]*(1-fade)+normals[a+c]*r
  }
  g.normalizeNormals()
  if(patch){
    const base=new Float32Array(p)
    for(let i=0;i<out.length;i++)out[i]-=base[i]
    g.setAttribute('rise',g.attributes.position)
    g.setAttribute('raisedNormal',g.attributes.normal)
    g.setAttribute('position',new BufferAttribute(base,3))
    g.setAttribute('normal',new BufferAttribute(new Float32Array(n),3))
    g.setAttribute('burial',new BufferAttribute(new Float32Array(drop),1))
  }
  g.computeBoundingBox()
  return g
}

// The broad stem normal can point away from a narrow source triangle.
// At an abrupt step in the scan, back off locally if the displaced face
// would fold over. Apply the change to both sides of every chart cut.
function limitFolds(base,out,faces,root){
  const x=new Vector3(),y=new Vector3(),z=new Vector3()
  const before=new Vector3(),after=new Vector3()
  function face(normal,array,a,b,c){
    x.fromArray(array,a*3)
    y.fromArray(array,b*3).sub(x)
    z.fromArray(array,c*3).sub(x)
    normal.crossVectors(y,z)
  }
  // A corrected point can only change triangles that touch it, including
  // across chart cuts. Stamp the shared point with the next pass number.
  // Keep all displacements fixed until the entire pass has been checked.
  const changed=new Uint8Array(root.length)
  for(let pass=0;pass<24;pass++){
    let count=0
    for(let i=0;i<faces.length;i+=3){
      const a=faces[i],b=faces[i+1],c=faces[i+2]
      if(changed[root[a]]<pass&&changed[root[b]]<pass&&changed[root[c]]<pass)continue
      face(before,base,a,b,c)
      face(after,out,a,b,c)
      const dot=before.dot(after)
      if(dot>0&&dot*dot>.01*before.lengthSq()*after.lengthSq()||!before.lengthSq())continue
      changed[root[a]]=changed[root[b]]=changed[root[c]]=pass+1
      count++
    }
    if(!count)return
    for(let i=0;i<root.length;i++)if(changed[root[i]]===pass+1)
      for(let k=i*3;k<i*3+3;k++)out[k]=.5*(out[k]+base[k])
  }
  throw RangeError('Cannot keep stem faces oriented at this scale')
}
