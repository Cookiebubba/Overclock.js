// Cooks colour onto a cooked landscape (cook-land.js): one page for
// each height tile, in the same order, so a tile's colour is found with
// the tile's own key. A page is tile + 2 * GUTTER pixels square, one
// pixel a cell (pixel i of a tile covers cell i), BC7 sRGB blocks,
// deflated. The pages of level L go to c<L>.bin and the manifest gains
// `colour`.
//
// The caller hands in layers of pixels, finest first, like the height
// layers: {level, rect:[x0,z0,x1,z1], rgb, taper}. rgb is three bytes a
// pixel, rows from z0, cell * 2^level metres a pixel, and may be a
// function (level, rect) => rgb called when the layer is needed. Every
// coarser level is the level below averaged two by two; near its edge a
// layer eases into the next one over `taper` metres (two surveys rarely
// agree in tone).
import {deflateRawSync} from 'node:zlib'
import {readFileSync,writeFileSync,openSync,writeSync,closeSync} from 'node:fs'
import {join} from 'node:path'
import {hostEncoder} from './bc7-host.js'
import {encodeBC7} from './bc7.js'

export const GUTTER=4
const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t)

const raster=(level,rect,cell,rgb)=>{
  const step=cell*2**level,nx=Math.round((rect[2]-rect[0])/step),nz=Math.round((rect[3]-rect[1])/step)
  rgb??=new Uint8Array(nx*nz*3)
  if(rgb.length!==nx*nz*3)throw Error(`Level ${level}: expected ${nx} x ${nz} pixels`)
  return {level,rect,step,nx,nz,rgb,
    // Bilinear between pixel centres, clamped at the edge.
    at(x,z,out,o){
      const u=Math.min(nx-1,Math.max(0,(x-rect[0])/step-.5)),v=Math.min(nz-1,Math.max(0,(z-rect[1])/step-.5))
      const i=Math.min(nx-2,Math.floor(u)),j=Math.min(nz-2,Math.floor(v)),a=u-i,b=v-j,k=(j*nx+i)*3
      for(let c=0;c<3;c++)out[o+c]=(rgb[k+c]*(1-a)+rgb[k+3+c]*a)*(1-b)+(rgb[k+nx*3+c]*(1-a)+rgb[k+nx*3+3+c]*a)*b+.5
    },
    // Metres from pixel (i, j)'s centre to the rectangle's edge.
    inset:(i,j)=>(Math.min(i,j,nx-1-i,nz-1-j)+.5)*step}
}
// The level above: each pixel the mean of four (in linear light the mean would be brighter by little; the eye does not see it at these sizes).
const halved=(l,cell)=>{
  const up=raster(l.level+1,l.rect,cell),{nx}=l,s=l.rgb,d=up.rgb
  for(let j=0;j<up.nz;j++)for(let i=0;i<up.nx;i++){
    const a=((2*j)*nx+2*i)*3,b=a+nx*3,o=(j*up.nx+i)*3
    for(let c=0;c<3;c++)d[o+c]=(s[a+c]+s[a+3+c]+s[b+c]+s[b+3+c]+2)>>2
  }
  return up
}

export function cookColour({out,layers,log=()=>{}}){
  const file=join(out,'land.json'),manifest=JSON.parse(readFileSync(file,'utf8')),{cell,tile,rootLevel,finest,origin}=manifest
  const root=[origin[0],origin[1],origin[0]+tile*cell*2**rootLevel,origin[1]+tile*cell*2**rootLevel]
  if(layers[0].level!==finest)throw Error('The finest colour layer must be at the finest height level')
  if(layers.at(-1).rect.some((v,a)=>v!==root[a]))throw Error('The last colour layer must cover the root tile')
  const wasm=hostEncoder('wasm'),side=tile+2*GUTTER,page=new Uint8Array(side*side*4).fill(255),px=new Float64Array(3)
  const encode=()=>wasm([{levelData:page}],side,side,false)?.[0]??encodeBC7(page,side,side)
  const pixels=layer=>typeof layer.rgb==='function'?layer.rgb(layer.level,layer.rect):layer.rgb
  // Levels bottom up; each is written as soon as the one above it exists (its gutter may reach outside).
  const colour={texels:tile,gutter:GUTTER,format:'bc7-srgb',levels:{}}
  let bytes=0,count=0
  const write=(l,up)=>{
    const L=l.level,h=manifest.levels[L],span=tile*l.step
    if(!h)throw Error('No height level '+L)
    if(Math.round((l.rect[0]-origin[0])/span)!==h.x0||Math.round((l.rect[1]-origin[1])/span)!==h.z0||l.nx!==h.nx*tile||l.nz!==h.nz*tile)throw Error(`Level ${L}: colour does not cover the height tiles`)
    const name='c'+L+'.bin',fd=openSync(join(out,name),'w'),tiles=[]
    let offset=0
    for(let tz=0;tz<h.nz;tz++)for(let tx=0;tx<h.nx;tx++){
      for(let j=0;j<side;j++)for(let i=0;i<side;i++){
        const I=tx*tile+i-GUTTER,J=tz*tile+j-GUTTER,o=(j*side+i)*4
        if(I>=0&&J>=0&&I<l.nx&&J<l.nz){const k=(J*l.nx+I)*3;page[o]=l.rgb[k];page[o+1]=l.rgb[k+1];page[o+2]=l.rgb[k+2]}
        else{(up??l).at(l.rect[0]+(I+.5)*l.step,l.rect[1]+(J+.5)*l.step,px,0);page[o]=px[0];page[o+1]=px[1];page[o+2]=px[2]}
      }
      const packed=deflateRawSync(encode(),{level:6})
      writeSync(fd,packed)
      tiles.push([offset,packed.length])
      offset+=packed.length
    }
    closeSync(fd)
    colour.levels[L]={file:name,tiles}
    bytes+=offset;count+=tiles.length
    log(`colour level ${L}: ${tiles.length} pages, ${(offset/1048576).toFixed(1)} MB`)
  }
  let cur=null,held=null,l=raster(layers[0].level,layers[0].rect,cell,pixels(layers[0]))
  for(const [k,layer] of layers.entries()){
    const next=layers[k+1],top=next?.level??rootLevel+1
    const coarse=next?raster(next.level,next.rect,cell,pixels(next)):null
    if(coarse&&layer.taper){
      // Ease this layer's own pixels into the next layer's near its edge.
      for(let j=0;j<l.nz;j++)for(let i=0;i<l.nx;i++){
        const w=smooth(l.inset(i,j)/layer.taper)
        if(w>=1)continue
        const o=(j*l.nx+i)*3
        coarse.at(l.rect[0]+(i+.5)*l.step,l.rect[1]+(j+.5)*l.step,px,0)
        for(let c=0;c<3;c++)l.rgb[o+c]=px[c]+(l.rgb[o+c]-px[c])*w
      }
    }
    if(cur){
      // Inside the finer layer its averaged pixels replace this layer's.
      const fine=halved(cur,cell),I0=Math.round((fine.rect[0]-l.rect[0])/l.step),J0=Math.round((fine.rect[1]-l.rect[1])/l.step)
      for(let j=0;j<fine.nz;j++)l.rgb.set(fine.rgb.subarray(j*fine.nx*3,(j+1)*fine.nx*3),((J0+j)*l.nx+I0)*3)
    }
    // The level below waited for this one, for its gutter.
    if(held){write(held,l);held=null}
    for(let L=layer.level;L<top;L++){
      const up=L+1<top?halved(l,cell):null
      if(up||!next)write(l,up)
      else held=l
      if(up)l=up
    }
    cur=l
    l=coarse
  }
  manifest.colour=colour
  writeFileSync(file,JSON.stringify(manifest))
  return {pages:count,bytes}
}
