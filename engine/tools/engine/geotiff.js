// A small reader for the GeoTIFF files open elevation and imagery come
// in: classic TIFF, stripped or tiled, float32 samples with no
// compression, LZW or deflate and the floating-point predictor (height
// models), or JPEG tiles (orthophotos, handed out as standalone JPEG
// files for a browser to decode). Node built-ins only.
import {inflateSync} from 'node:zlib'

const TYPE_SIZE={1:1,2:1,3:2,4:4,5:8,6:1,7:1,8:2,9:4,10:8,11:4,12:8,16:8}

// Every image file directory of a TIFF as {tag: values}.
export function tiffDirectories(buf){
  const le=buf[0]===0x49,v=new DataView(buf.buffer,buf.byteOffset,buf.byteLength)
  const u16=o=>v.getUint16(o,le),u32=o=>v.getUint32(o,le)
  if(u16(2)!==42)throw Error('Not a classic TIFF')
  const ifds=[]
  for(let ifd=u32(4);ifd&&ifds.length<16;){
    const count=u16(ifd),tags={}
    for(let i=0;i<count;i++){
      const e=ifd+2+i*12,tag=u16(e),type=u16(e+2),n=u32(e+4),size=(TYPE_SIZE[type]??1)*n
      const at=size<=4?e+8:u32(e+8)
      if(type===2){tags[tag]=buf.subarray(at,at+n).toString('latin1');continue}
      if(type===7||type===1){tags[tag]=buf.subarray(at,at+n);continue}
      const vals=[]
      for(let k=0;k<n;k++){
        const o=at+k*TYPE_SIZE[type]
        vals.push(type===3?u16(o):type===12?v.getFloat64(o,le):type===11?v.getFloat32(o,le):type===5?u32(o)/u32(o+4):type===16?Number(v.getBigUint64(o,le)):u32(o))
      }
      tags[tag]=vals
    }
    ifds.push(tags)
    ifd=u32(ifd+2+count*12)
  }
  return {le,ifds}
}

function lzw(input,expected){
  const out=new Uint8Array(expected),prefix=new Int32Array(4096),suffix=new Uint8Array(4096),first=new Uint8Array(4096),len=new Uint16Array(4096)
  for(let i=0;i<256;i++){prefix[i]=-1;suffix[i]=i;first[i]=i;len[i]=1}
  let next=258,width=9,old=-1,op=0,bit=0
  const total=input.length*8
  const read=()=>{
    let c=0
    for(let k=0;k<width;k++,bit++)c=(c<<1)|((input[bit>>3]>>(7-(bit&7)))&1)
    return c
  }
  const put=code=>{
    const n=len[code]
    if(op+n>expected){op=expected;return}
    for(let k=n-1,c=code;k>=0;k--){out[op+k]=suffix[c];c=prefix[c]}
    op+=n
  }
  while(bit+width<=total&&op<expected){
    const code=read()
    if(code===257)break
    if(code===256){
      next=258;width=9
      if(bit+width>total)break
      const c=read()
      if(code===257||c===257)break
      put(c);old=c
      continue
    }
    if(code<next){
      put(code)
      if(old>=0&&next<4096){prefix[next]=old;suffix[next]=first[code];first[next]=first[old];len[next]=len[old]+1;next++}
    }else{
      // The code being defined: the old string plus its own first byte.
      if(next<4096){prefix[next]=old;suffix[next]=first[old];first[next]=first[old];len[next]=len[old]+1;next++}
      put(code)
    }
    old=code
    // TIFF widens one code early.
    if(next>=4095)width=12;else if(next>=2047)width=12;else if(next>=1023)width=11;else if(next>=511)width=10
  }
  return out
}

// One float32 image of a GeoTIFF: {W, H, data, origin:[x,y] of the
// upper left corner, pixel:[dx,dy], nodata}. `index` picks an overview.
// Sample (i, j) is the value of the cell whose centre is
// origin + ((i+.5)*dx, -(j+.5)*dy).
export function floatRaster(buf,index=0){
  const {le,ifds}=tiffDirectories(buf),t=ifds[index]
  const W=t[256][0],H=t[257][0],comp=t[259]?.[0]??1,pred=t[317]?.[0]??1
  if((t[258]?.[0]??32)!==32||(t[339]?.[0]??3)!==3)throw Error('Expected float32 samples')
  const tiled=!!t[322],tw=tiled?t[322][0]:W,th=tiled?t[323][0]:(t[278]?.[0]??H)
  const offs=tiled?t[324]:t[273],counts=tiled?t[325]:t[279]
  const across=Math.ceil(W/tw),out=new Float32Array(W*H),dv=new DataView(new ArrayBuffer(4))
  for(let k=0;k<offs.length;k++){
    const raw=buf.subarray(offs[k],offs[k]+counts[k]),rows=tiled?th:Math.min(th,H-k*th),bytes=tw*rows*4
    const data=comp===5?lzw(raw,bytes):comp===8||comp===32946?new Uint8Array(inflateSync(raw)):comp===1?new Uint8Array(raw):null
    if(!data)throw Error('TIFF compression '+comp+' is not supported')
    const vals=new Float32Array(tw*rows)
    if(pred===3){
      // Floating-point predictor: bytes differenced along the row, then
      // the four byte planes of each row stored one after another.
      for(let r=0;r<rows;r++){
        const row=data.subarray(r*tw*4,(r+1)*tw*4)
        for(let i=1;i<row.length;i++)row[i]=(row[i]+row[i-1])&255
        for(let i=0;i<tw;i++){dv.setUint8(0,row[i]);dv.setUint8(1,row[tw+i]);dv.setUint8(2,row[2*tw+i]);dv.setUint8(3,row[3*tw+i]);vals[r*tw+i]=dv.getFloat32(0,false)}
      }
    }else{
      const d=new DataView(data.buffer,data.byteOffset,data.byteLength)
      for(let i=0;i<vals.length&&i*4+3<data.length;i++)vals[i]=d.getFloat32(i*4,le)
    }
    const tx=tiled?(k%across)*tw:0,ty=tiled?Math.floor(k/across)*th:k*th
    for(let r=0;r<rows&&ty+r<H;r++){
      const n=Math.min(tw,W-tx)
      out.set(vals.subarray(r*tw,r*tw+n),(ty+r)*W+tx)
    }
  }
  const g=ifds[0],scale=g[33550],tie=g[33922],shrink=g[256][0]/W
  const nodata=g[42113]!=null?Number(String(g[42113]).replace(/\0/g,'')):null
  return {W,H,data:out,origin:[tie[3],tie[4]],pixel:[scale[0]*shrink,scale[1]*shrink],nodata}
}

// The JPEG tiles of an RGB GeoTIFF as standalone JPEG files, with where
// each sits: {W, H, origin, pixel, tiles:[{jpeg, x, y, w, h}]}.
export function jpegTiles(buf,index=0){
  const {ifds}=tiffDirectories(buf),t=ifds[index]
  if(t[259]?.[0]!==7)throw Error('Expected JPEG compression')
  const W=t[256][0],H=t[257][0],tw=t[322][0],th=t[323][0],tables=t[347]
  const across=Math.ceil(W/tw),tiles=[]
  for(let k=0;k<t[324].length;k++){
    const raw=buf.subarray(t[324][k],t[324][k]+t[325][k])
    const jpeg=tables?Buffer.concat([tables.subarray(0,tables.length-2),raw.subarray(2)]):Buffer.from(raw)
    const x=(k%across)*tw,y=Math.floor(k/across)*th
    tiles.push({jpeg,x,y,w:Math.min(tw,W-x),h:Math.min(th,H-y)})
  }
  const g=ifds[0],scale=g[33550],tie=g[33922],shrink=g[256][0]/W
  return {W,H,tiles,origin:[tie[3],tie[4]],pixel:[scale[0]*shrink,scale[1]*shrink],photometric:t[262]?.[0]}
}
