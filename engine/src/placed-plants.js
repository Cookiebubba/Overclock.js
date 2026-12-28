import {Box3,Sphere,Vector3} from "../node_modules/three/build/three.webgpu.js"

// Pages of placements as numbers. While walking, hundreds of plants and
// stones arrive in a frame, and all that the clusters need of each is a
// matrix, a reach and a colour. What only the ordinary draws ask for, each
// plant by itself and what encloses it, is made when they do.

// Sixteen floats each: a turn about +Y, then the tilt that takes +Y to `up`,
// stretched by [girth, 1, depth] times scale. The same steps in the same
// order as Matrix4 and Quaternion take, without an object for any of them.
export function placementMatrices(plants){
  const out=new Float32Array(plants.length*16)
  for(let i=0,o=0;i<plants.length;i++,o+=16){
    const {position,yaw,scale,girth=1,depth=girth,up}=plants[i]
    const c=Math.cos(yaw),s=Math.sin(yaw),wide=scale*girth,deep=scale*depth
    out[o+12]=position[0];out[o+13]=position[1];out[o+14]=position[2];out[o+15]=1
    if(!up){
      out[o]=c*wide;out[o+2]=-s*wide
      out[o+5]=scale
      out[o+8]=s*deep;out[o+10]=c*deep
      continue
    }
    const shrink=1/Math.sqrt(up[0]*up[0]+up[1]*up[1]+up[2]*up[2])
    // The turn from +Y to there, as a quaternion [x, 0, z, w].
    let x=up[2]*shrink,z=-(up[0]*shrink),w=up[1]*shrink+1
    if(w<1e-8){x=0;z=1;w=0}
    const unit=1/Math.sqrt(x*x+z*z+w*w)
    x*=unit;z*=unit;w*=unit
    const x2=x+x,z2=z+z,xx=x*x2,xz=x*z2,zz=z*z2,wx=w*x2,wz=w*z2
    out[o]=((1-zz)*c+xz*-s)*wide;out[o+1]=(wz*c+-wx*-s)*wide;out[o+2]=(xz*c+(1-xx)*-s)*wide
    out[o+4]=-wz*scale;out[o+5]=(1-(xx+zz))*scale;out[o+6]=wx*scale
    out[o+8]=((1-zz)*s+xz*c)*deep;out[o+9]=(wz*s+-wx*c)*deep;out[o+10]=(xz*s+(1-xx)*c)*deep
  }
  return out
}

// The box and the sphere that each of these cannot leave: a model inside
// `box` that moves by up to `motion`. sizes: its largest side in metres.
export function placementBounds(box,motion,matrices){
  const {min:a,max:b}=box,wide=b.x-a.x,tall=b.y-a.y,deep=b.z-a.z
  const bounds=new Box3(),spheres=[],sizes=[],low=[0,0,0],high=[0,0,0]
  let largest=0
  for(let o=0;o<matrices.length;o+=16){
    for(let k=0;k<3;k++){
      const x=matrices[o+k],y=matrices[o+4+k],z=matrices[o+8+k],at=matrices[o+12+k]
      low[k]=Math.min(x*a.x,x*b.x)+Math.min(y*a.y,y*b.y)+Math.min(z*a.z,z*b.z)+at
      high[k]=Math.max(x*a.x,x*b.x)+Math.max(y*a.y,y*b.y)+Math.max(z*a.z,z*b.z)+at
    }
    const length=k=>Math.sqrt(matrices[o+k]**2+matrices[o+k+1]**2+matrices[o+k+2]**2)
    const metres=Math.max(tall*length(4),wide*length(0),deep*length(8))
    // Room for what the numbers were rounded by on their way to the card.
    const guard=Math.max(1,metres,length(12),Math.hypot(...low),Math.hypot(...high))*1e-6,margin=motion+guard
    const part=new Box3(new Vector3(...low),new Vector3(...high)).expandByScalar(margin)
    bounds.union(part)
    const sphere=part.getBoundingSphere(new Sphere())
    sphere.margin=margin
    spheres.push(sphere)
    sizes.push(metres)
    largest=Math.max(largest,metres)
  }
  return {bounds,spheres,sizes,largest}
}

// All models of a page share a coarse test of whether it is in view. Draw
// distance is measured from the placements. A model may lie off its root, so
// what it covers and where the roots are stay apart.
class Page{
  chunks=[]
  depth=0;crossing=0;swept=0;inRange=false
  #found=null
  #find(){
    if(this.#found)return this.#found
    const bounds=new Box3(),roots=new Box3(),point=new Vector3()
    let near2=Infinity,far=0
    for(const {bounds:own,positions,reaches} of this.chunks){
      bounds.union(own)
      for(let i=0;i<reaches.length;i++){
        roots.expandByPoint(point.fromArray(positions,3*i))
        near2=Math.min(near2,reaches[i]*reaches[i])
        far=Math.max(far,reaches[i])
      }
    }
    return this.#found={bounds,roots,near2,far}
  }
  get bounds(){return this.#find().bounds}
  get roots(){return this.#find().roots}
  get near2(){return this.#find().near2}
  get far(){return this.#find().far}
}

// The plants of one model in a page, copied: editing the rows afterwards
// changes nothing here. reaches in metres, tints three linear numbers each or
// null, variation one each or null.
class Chunk{
  #plan;#ids;#bounded=null;#plants=null
  constructor(model,rows,plan,page){
    const n=rows.length
    this.model=model;this.page=page;this.count=n;this.#plan=plan
    this.matrices=placementMatrices(rows)
    this.positions=new Float64Array(3*n)
    this.reaches=new Float64Array(n)
    this.tints=plan.asset.tinted?new Float32Array(3*n).fill(1):null
    this.variation=plan.asset.variation?new Float32Array(n):null
    this.#ids=new Array(n)
    for(let i=0;i<n;i++){
      const {id,position,reach=0,tint,variation=0}=rows[i]
      this.#ids[i]=id
      this.positions[3*i]=position[0];this.positions[3*i+1]=position[1];this.positions[3*i+2]=position[2]
      this.reaches[i]=reach
      if(tint){this.tints[3*i]=tint[0];this.tints[3*i+1]=tint[1];this.tints[3*i+2]=tint[2]}
      if(this.variation)this.variation[i]=variation
    }
  }
  get plants(){
    const {positions:p,reaches,tints:t,variation}=this
    return this.#plants??=this.#ids.map((id,i)=>({id,position:[p[3*i],p[3*i+1],p[3*i+2]],reach:reaches[i],
      ...t&&{tint:[t[3*i],t[3*i+1],t[3*i+2]]},...variation&&{variation:variation[i]}}))
  }
  #bound(){return this.#bounded??=placementBounds(this.#plan.box,this.#plan.settings.motion,this.matrices)}
  get bounds(){return this.#bound().bounds}
  get spheres(){return this.#bound().spheres}
  get sizes(){return this.#bound().sizes}
  get largest(){return this.#bound().largest}
}

// groups: rows by the index of their model.
export function placedPage(groups,plans){
  const page=new Page()
  for(const [model,rows] of groups)page.chunks.push(new Chunk(model,rows,plans[model],page))
  return page.chunks
}
