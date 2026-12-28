// Cooks the control layer onto a cooked landscape (cook-land.js, and
// cook-colour.js when the rule reads colour): which ground materials
// lie where. One page for each height tile, in the same order, so a
// tile's control page is found with the tile's own key. A page is
// texels + 2 * gutter texels square (a texel covers tile / texels
// cells), four bytes a texel, deflated:
//
//   r, g   the two materials with the most weight there (indices into
//          manifest.control.materials)
//   b      the second one's share, 0..255 (never above one half)
//   a      spare (255)
//
// The pages of level L go to m<L>.bin and the manifest gains `control`.
//
// Here the materials come from a rule, evaluated once for every texel
// of the finest data at each place:
//
//   rule(w, height, slope, r, g, b, x, z, step)
//
// fills w (one weight a material, zeroed before the call) from the
// ground's height in metres, its slope (rise over run), its colour
// (sRGB bytes, 128 grey where the landscape has no colour), the place
// and the distance between height nodes. Every coarser level is the
// level below reduced two by two, so a material does not change with
// the level it is read from.
import {deflateRawSync,inflateRawSync} from 'node:zlib'
import {readFileSync,writeFileSync,openSync,readSync,writeSync,closeSync} from 'node:fs'
import {join} from 'node:path'
import {unpackHeights,BORDER} from '../../src/landscape/codec.js'
import {decodeBC7} from './decode-bc7.js'

// The two heaviest of n (id, weight) pairs, equal ids summed first: writes [idA, idB, share of B * 255] at out[o].
export function topTwo(ids,ws,n,out,o){
  let a=-1,b=-1,wa=0,wb=0
  for(let k=0;k<n;k++){
    if(!(ws[k]>0))continue
    let w=ws[k]
    for(let j=k+1;j<n;j++)if(ids[j]===ids[k]&&ws[j]>0){w+=ws[j];ws[j]=0}
    if(w>wa){b=a;wb=wa;a=ids[k];wa=w}else if(w>wb){b=ids[k];wb=w}
  }
  if(a<0)a=0
  out[o]=a;out[o+1]=b<0?a:b;out[o+2]=b<0?0:Math.round(255*wb/(wa+wb))
}

export function cookControl({out,materials,rule,texels,gutter=2,log=()=>{},onLevel}){
  const file=join(out,'land.json'),manifest=JSON.parse(readFileSync(file,'utf8')),{cell,tile,origin}=manifest
  texels??=tile/2
  const s=tile/texels,M=materials.length
  if(!Number.isInteger(s)||s<1)throw Error('A tile must be a whole number of control texels across')
  if(M<1||M>255)throw Error('A landscape has 1 to 255 materials')
  const full=tile+1+2*BORDER,d=Math.max(1,s>>1),w=new Float32Array(M),ids=new Uint8Array(8),ws=new Float32Array(8)
  const cs=manifest.colour?manifest.colour.texels+2*manifest.colour.gutter:0,cg=manifest.colour?.gutter??0
  if(manifest.colour&&manifest.colour.texels!==tile)throw Error('Colour pages must have one pixel a cell')
  const side=texels+2*gutter,page=new Uint8Array(side*side*4).fill(255)
  const control={texels,gutter,format:'rgba8',materials,levels:{}}
  const read=(fd,[offset,length])=>{const b=Buffer.alloc(length);readSync(fd,b,0,length,offset);return inflateRawSync(b)}
  let prev=null,bytes=0,count=0
  for(const L of Object.keys(manifest.levels).map(Number).sort((a,b)=>a-b)){
    const h=manifest.levels[L],step=cell*2**L,nx=h.nx*texels,nz=h.nz*texels,raster=new Uint8Array(nx*nz*3)
    const hf=openSync(join(out,h.file),'r'),c=manifest.colour?.levels[L],cf=c?openSync(join(out,c.file),'r'):null
    let ruled=0
    for(let tz=0;tz<h.nz;tz++)for(let tx=0;tx<h.nx;tx++){
      const X=h.x0+tx,Z=h.z0+tz
      // A tile that lies wholly inside the level below is filled from it.
      if(prev&&2*X>=prev.h.x0&&2*X+2<=prev.h.x0+prev.h.nx&&2*Z>=prev.h.z0&&2*Z+2<=prev.h.z0+prev.h.nz)continue
      const e=h.tiles[tz*h.nx+tx],H=unpackHeights(read(hf,e),full),q=h.quantum,g=q/(2*d*step)
      const rgb=cf?decodeBC7(read(cf,c.tiles[tz*h.nx+tx]),cs,cs):null
      const x0=origin[0]+X*tile*step,z0=origin[1]+Z*tile*step
      for(let j=0;j<texels;j++)for(let i=0;i<texels;i++){
        const k=(Math.floor((j+.5)*s)+BORDER)*full+Math.floor((i+.5)*s)+BORDER
        const gx=(H[k+d]-H[k-d])*g,gz=(H[k+d*full]-H[k-d*full])*g
        let r=128,gr=128,b=128
        if(rgb){
          r=gr=b=0
          for(let v=0;v<s;v++)for(let u=0;u<s;u++){const p=((cg+j*s+v)*cs+cg+i*s+u)*4;r+=rgb[p];gr+=rgb[p+1];b+=rgb[p+2]}
          r/=s*s;gr/=s*s;b/=s*s
        }
        w.fill(0)
        rule(w,(e[2]+H[k])*q,Math.hypot(gx,gz),r,gr,b,x0+(i+.5)*s*step,z0+(j+.5)*s*step,step)
        let a=0,bb=-1
        for(let m=1;m<M;m++)if(w[m]>w[a])a=m
        for(let m=0;m<M;m++)if(m!==a&&w[m]>0&&(bb<0||w[m]>w[bb]))bb=m
        const o=((tz*texels+j)*nx+tx*texels+i)*3
        raster[o]=a;raster[o+1]=bb<0?a:bb;raster[o+2]=bb<0?0:Math.round(255*w[bb]/(w[a]+w[bb]))
      }
      ruled++
    }
    closeSync(hf);if(cf!==null)closeSync(cf)
    if(prev){
      // Where the level below has data, its texels two by two.
      const p=prev,I0=p.h.x0*texels/2-h.x0*texels,J0=p.h.z0*texels/2-h.z0*texels
      for(let j=0;j<p.nz/2;j++)for(let i=0;i<p.nx/2;i++){
        if(I0+i<0||J0+j<0||I0+i>=nx||J0+j>=nz)continue
        for(let n=0;n<4;n++){
          const o=((2*j+(n>>1))*p.nx+2*i+(n&1))*3
          ids[2*n]=p.raster[o];ws[2*n]=255-p.raster[o+2];ids[2*n+1]=p.raster[o+1];ws[2*n+1]=p.raster[o+2]
        }
        topTwo(ids,ws,8,raster,((J0+j)*nx+I0+i)*3)
      }
    }
    // Pages, the gutter from the neighbours (clamped at the rim of the level).
    const name='m'+L+'.bin',fd=openSync(join(out,name),'w'),tiles=[]
    let offset=0
    for(let tz=0;tz<h.nz;tz++)for(let tx=0;tx<h.nx;tx++){
      for(let j=0;j<side;j++){
        const J=Math.min(nz-1,Math.max(0,tz*texels+j-gutter))
        for(let i=0;i<side;i++){
          const I=Math.min(nx-1,Math.max(0,tx*texels+i-gutter)),k=(J*nx+I)*3,o=(j*side+i)*4
          page[o]=raster[k];page[o+1]=raster[k+1];page[o+2]=raster[k+2]
        }
      }
      const packed=deflateRawSync(page,{level:6})
      writeSync(fd,packed)
      tiles.push([offset,packed.length])
      offset+=packed.length
    }
    closeSync(fd)
    control.levels[L]={file:name,tiles}
    bytes+=offset;count+=tiles.length
    log(`control level ${L}: ${tiles.length} pages (${ruled} from the rule), ${(offset/1048576).toFixed(2)} MB`)
    onLevel?.(L,raster,nx,nz)
    prev={h,raster,nx,nz}
  }
  manifest.control=control
  writeFileSync(file,JSON.stringify(manifest))
  return {pages:count,bytes}
}
