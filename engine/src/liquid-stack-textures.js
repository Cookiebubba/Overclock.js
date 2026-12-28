import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,vec2,vec4,float,int,ivec2,uniform,uniformArray,texture,textureLoad} from "../node_modules/three/build/three.tsl.js"
import {STACK_FLOATS,STACK_BYTES,stackDatum} from './liquid-stack.js'
import {LIQUID_FLOATS} from './liquids.js'

// The liquid stack (liquid-stack.js) as textures a shader can read: the
// grids side by side in one texture, finest first (not an array texture:
// Three r180 drops the layer of one when a level is given or when it is
// read in a vertex shader). Heights are stored relative to `datum` so
// half floats keep millimetres near the eye.
//
//   const seen = stackTextures(stack)
//   seen.update(camera.position.toArray())   // once a frame; uploads only what changed
//   seen.sample(worldXZ)                     // vec4: surface height, depth, flow x, flow z (metres, m/s)
//   seen.about(worldXZ)                      // vec2: liquid index + 1 (that of the liquid here or within two cells; 0 none), foam 0..1
//   seen.foam(worldXZ)                       // foam 0..1, blended between cells
//   seen.beside(worldXZ)                     // depth one cell away on four sides, summed
//
// A point outside every grid reads as dry.
export function stackTextures(stack){
  const {levels}=stack,size=levels[0].size,layers=levels.length
  const half=new Uint16Array(size*size*STACK_FLOATS*layers),bytes=new Uint8Array(size*size*STACK_BYTES*layers)
  const data=new T.DataTexture(half,size*layers,size)
  data.format=T.RGBAFormat;data.type=T.HalfFloatType;data.minFilter=data.magFilter=T.LinearFilter
  const meta=new T.DataTexture(bytes,size*layers,size)
  meta.format=T.RGFormat;meta.type=T.UnsignedByteType;meta.minFilter=meta.magFilter=T.NearestFilter
  for(const t of [data,meta]){t.wrapS=t.wrapT=T.ClampToEdgeWrapping;t.generateMipmaps=false;t.needsUpdate=true}
  // x, z of the grid's corner; cell size; 1 when the grid holds data.
  const grids=uniformArray(levels.map(()=>new T.Vector4(0,0,1,0)))
  const datum=uniform(0)
  const dataNode=texture(data),metaNode=texture(meta)
  let uploads=0

  function update(eye){
    const base=stackDatum(eye)
    const moved=base!==datum.value
    datum.value=base
    stack.compose(eye)
    let any=false
    levels.forEach((level,l)=>{
      grids.array[l].set(level.origin[0],level.origin[1],level.cell,1)
      if(!level.changed&&!moved)return
      any=true
      // A grid that comes with its half floats for this datum (made in
      // a worker, liquid-thread.js): rows are copied, nothing is converted.
      const put=level.half&&level.datum===base?(i0,j0,i1,j1)=>{
        for(let j=j0;j<j1;j++){
          const c=j*size+i0,at=j*size*layers+l*size+i0
          half.set(level.half.subarray(c*4,(c+i1-i0)*4),at*4);bytes.set(level.meta.subarray(c*2,(c+i1-i0)*2),at*2)
        }
      }:(i0,j0,i1,j1)=>{
        for(let j=j0;j<j1;j++)for(let i=i0,c=j*size+i0,at=j*size*layers+l*size+i0;i<i1;i++,c++,at++){
          const o=at*4
          half[o]=T.DataUtils.toHalfFloat(level.data[c*4]-base)
          half[o+1]=T.DataUtils.toHalfFloat(level.data[c*4+1])
          half[o+2]=T.DataUtils.toHalfFloat(level.data[c*4+2]);half[o+3]=T.DataUtils.toHalfFloat(level.data[c*4+3])
          bytes[at*2]=level.meta[c*2];bytes[at*2+1]=level.meta[c*2+1]
        }
      }
      if(moved||level.whole){put(0,0,size,size);return}
      // The grid slid: move what is kept as the stack did. Then write what is new.
      if(level.shift){
        const [di,dj]=level.shift
        const i0=Math.max(0,-di),i1=Math.min(size,size-di),j0=Math.max(0,-dj),j1=Math.min(size,size-dj)
        for(let r=0;r<j1-j0;r++){
          const j=dj>=0?j0+r:j1-1-r,to=j*size*layers+l*size+i0,from=(j+dj)*size*layers+l*size+i0+di
          half.copyWithin(to*4,from*4,(from+i1-i0)*4);bytes.copyWithin(to*2,from*2,(from+i1-i0)*2)
        }
      }
      for(const d of level.dirty)put(...d)
    })
    if(any){data.needsUpdate=true;meta.needsUpdate=true;uploads++}
    return any
  }

  // The finest grid a point lies in, a cell clear of its edge.
  const pick=p=>{
    const layer=int(-1).toVar(),uv=vec2(0).toVar()
    for(let l=layers-1;l>=0;l--){
      const g=grids.element(l),q=p.sub(g.xy).div(g.z.mul(size)),edge=1.5/size
      const inside=q.x.greaterThan(edge).and(q.y.greaterThan(edge)).and(q.x.lessThan(1-edge)).and(q.y.lessThan(1-edge)).and(g.w.greaterThan(.5))
      layer.assign(inside.select(int(l),layer));uv.assign(inside.select(vec2(q.x.add(l).div(layers),q.y),uv))
    }
    return {layer,uv}
  }
  const sample=Fn(([p])=>{
    const {layer,uv}=pick(p)
    const s=dataNode.sample(uv).level(0)
    return layer.lessThan(0).select(vec4(0),vec4(s.x.add(datum),s.yzw))
  })
  // The cell a point lies in, not blended with its neighbours: a dry
  // cell holds its ground's height, which is nothing to blend a surface with.
  const cell=Fn(([p])=>{
    const {layer,uv}=pick(p)
    const s=textureLoad(dataNode,ivec2(uv.mul(vec2(size*layers,size))))
    return layer.lessThan(0).select(vec4(0),vec4(s.x.add(datum),s.yzw))
  })
  const about=Fn(([p])=>{
    const {layer,uv}=pick(p)
    const s=metaNode.sample(uv).level(0)
    return layer.lessThan(0).select(vec2(0),vec2(s.x.mul(255).round(),s.y))
  })
  // The foam of the cells round a point, blended (the texture cannot be
  // asked to: the index beside the foam must not be blended).
  const foam=Fn(([p])=>{
    const {layer,uv}=pick(p)
    const t=uv.mul(vec2(size*layers,size)).sub(.5),i=t.floor(),f=t.sub(i),c=ivec2(i)
    const at=(x,y)=>textureLoad(metaNode,c.add(ivec2(x,y))).y
    return layer.lessThan(0).select(float(0),at(0,0).mul(f.x.oneMinus()).add(at(1,0).mul(f.x)).mul(f.y.oneMinus()).add(at(0,1).mul(f.x.oneMinus()).add(at(1,1).mul(f.x)).mul(f.y)))
  })
  // How much liquid stands a cell away on each side, summed (metres): with
  // the depth at the point itself, nought only further than two cells from
  // any liquid, and falling to it smoothly.
  const beside=Fn(([p])=>{
    const {layer,uv}=pick(p)
    const dx=vec2(1/(size*layers),0),dy=vec2(0,1/size)
    const at=q=>dataNode.sample(q).level(0).y
    return layer.lessThan(0).select(float(0),at(uv.add(dx)).add(at(uv.sub(dx))).add(at(uv.add(dy))).add(at(uv.sub(dy))))
  })
  return {stack,data,meta,grids,datum,update,sample,cell,about,foam,beside,get uploads(){return uploads},
    dispose(){data.dispose();meta.dispose()}}
}

// A sheet over a region, a vertex every `step` cells, for the liquid
// surface to lift to the stack's surface height and cut away where it is
// dry: whatever writes liquid into the region is then seen. In world space.
// `wet`: only the squares with liquid in or beside them, as the region
// holds it now (a river in a wide valley is a small part of its region;
// make the sheet again when liquid has spread). Its vertices stand at the
// height of the liquid nearest them, for the surface to fall back on where
// the stack has none at or beside them (liquid-surface.js `rest`).
export function regionSheet(region,{step=1,lowest=-1e4,highest=1e4,wet=false}={}){
  const w=Math.ceil(region.width/step),h=Math.ceil(region.height/step)
  let g
  if(!wet){
    g=new T.PlaneGeometry(region.width*region.cell,region.height*region.cell,w,h).rotateX(-Math.PI/2)
    g.translate(region.origin[0]+region.width*region.cell/2,0,region.origin[1]+region.height*region.cell/2)
  }else{
    // Squares with a wet cell in them, then one square around those.
    const has=new Uint8Array(w*h)
    for(let j=0,c=0;j<region.height;j++)for(let i=0;i<region.width;i++,c++)if(region.kind[c]&&region.depth[c]>0)has[Math.floor(j/step)*w+Math.floor(i/step)]=1
    const at=new Map(),position=[],index=[]
    // The surface of the wet cell nearest a corner, looked for two squares out.
    const rest=(i,j)=>{
      const ci=Math.min(region.width,i*step),cj=Math.min(region.height,j*step)
      let best=Infinity,y=0
      for(let b=Math.max(0,cj-2*step);b<Math.min(region.height,cj+2*step);b++)for(let a=Math.max(0,ci-2*step);a<Math.min(region.width,ci+2*step);a++){
        const c=b*region.width+a
        if(!region.kind[c]||!(region.depth[c]>0))continue
        const d=(a+.5-ci)**2+(b+.5-cj)**2
        if(d<best){best=d;y=(region.bed[c]+region.depth[c])/1000}
      }
      return y
    }
    const corner=(i,j)=>{
      const key=j*(w+1)+i
      let v=at.get(key)
      if(v===undefined){
        v=position.length/3;at.set(key,v)
        position.push(region.origin[0]+Math.min(region.width,i*step)*region.cell,rest(i,j),region.origin[1]+Math.min(region.height,j*step)*region.cell)
      }
      return v
    }
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      let near=0
      for(let b=Math.max(0,j-1);b<=Math.min(h-1,j+1)&&!near;b++)for(let a=Math.max(0,i-1);a<=Math.min(w-1,i+1);a++)if(has[b*w+a]){near=1;break}
      if(!near)continue
      const p=corner(i,j),q=corner(i+1,j),r=corner(i,j+1),t=corner(i+1,j+1)
      index.push(p,r,q,q,r,t)
    }
    g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(position,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(position.map((v,k)=>k%3===1?1:0),3))
    g.setAttribute('uv',new T.Float32BufferAttribute(position.flatMap((v,k)=>k%3===0?[(v-region.origin[0])/(region.width*region.cell)]:k%3===2?[(v-region.origin[1])/(region.height*region.cell)]:[]),2))
    g.setIndex(index)
  }
  g.boundingBox=new T.Box3(new T.Vector3(region.origin[0],lowest,region.origin[1]),
    new T.Vector3(region.origin[0]+region.width*region.cell,highest,region.origin[1]+region.height*region.cell))
  g.boundingSphere=g.boundingBox.getBoundingSphere(new T.Sphere())
  return g
}

// The liquid table (liquids.js) as a texture: a row a liquid, five texels
// across, so one draw can be any liquid of the table, pixel by pixel.
//
//   const rows = tableTexture(table)
//   const r = rows.row(kind)     // kind: liquid index + 1, as the stack holds it
//   r.absorption, r.scattering, r.emission, r.foam (vec3), r.roughness, r.ior,
//   r.crust, r.foamWidth, r.waves, r.foamTime, r.viscosity, r.slope
//
// update() packs the table again after its rows were replaced.
export function tableTexture(table){
  const groups=LIQUID_FLOATS/4,count=table.rows.length
  const half=new Uint16Array(count*LIQUID_FLOATS),floats=new Float32Array(count*LIQUID_FLOATS)
  const data=new T.DataTexture(half,groups,count)
  data.format=T.RGBAFormat;data.type=T.HalfFloatType;data.minFilter=data.magFilter=T.NearestFilter;data.generateMipmaps=false
  function update(from=table){
    from.pack(floats)
    for(let i=0;i<floats.length;i++)half[i]=T.DataUtils.toHalfFloat(Math.min(65000,floats[i]))
    data.needsUpdate=true
  }
  update()
  function row(kind){
    const y=int(kind).sub(1).clamp(0,count-1).toVar()
    const g=[0,1,2,3,4].map(i=>textureLoad(data,ivec2(i,y)).toVar())
    return {absorption:g[0].rgb,roughness:g[0].a,scattering:g[1].rgb,ior:g[1].a,emission:g[2].rgb,crust:g[2].a,foam:g[3].rgb,foamWidth:g[3].a,
      waves:g[4].r,foamTime:g[4].g,viscosity:g[4].b,slope:g[4].a}
  }
  return {table,data,row,update,dispose(){data.dispose()}}
}
