// One-subset BC7. Keep scratch storage per encoder worker, not per block.
// Fit the principal axis, refine by least squares, then compare decoded
// error between a single ramp and all scalar/color rotations.
const w4=[0,4,9,13,17,21,26,30,34,38,43,47,51,55,60,64]
const w2=[0,21,43,64]
const byte=x=>Math.max(0,Math.min(255,Math.round(x)))
const hi=new Float64Array(4),lo=new Float64Array(4),axis=new Float64Array(4)
const mean=new Float64Array(4),sum=new Float64Array(4),next=new Float64Array(4)
const pixels=new Uint8Array(64),order=new Uint8Array(4),indices=new Uint8Array(32)
const weights=new Float64Array(4)
const lerp=(a,b,t)=>(a*64+(b-a)*t+32)>>6

function fit(first,end,ramp,offset){
  // Project onto the highest variance component, then power iteration.
  let best=-1,pivot=first
  for(let j=first;j<end;j++){
    const c=order[j]
    let total=0,squares=0
    for(let i=c;i<64;i+=4){
      const v=pixels[i]
      total+=v;squares+=v*v
    }
    mean[j]=total/16
    sum[j]=total
    const variance=(squares-total*mean[j])*weights[c]
    if(variance>best){best=variance;pivot=j}
    axis[j]=0
  }
  axis[pivot]=1
  if(end-first>1&&best>0){
    for(let k=0;k<2;k++){
      next.fill(0)
      for(let i=0;i<64;i+=4){
        let q=0
        for(let j=first;j<end;j++)q+=axis[j]*(pixels[i+order[j]]-mean[j])*weights[order[j]]
        for(let j=first;j<end;j++)next[j]+=q*(pixels[i+order[j]]-mean[j])
      }
      for(let j=first;j<end;j++)axis[j]=next[j]
    }
  }
  let norm=0,min=Infinity,max=-Infinity
  for(let j=first;j<end;j++)norm+=axis[j]**2*weights[order[j]]
  for(let i=0;i<64;i+=4){
    let p=0
    for(let j=first;j<end;j++)p+=(pixels[i+order[j]]-mean[j])*axis[j]*weights[order[j]]
    min=Math.min(min,p);max=Math.max(max,p)
  }
  for(let j=first;j<end;j++){
    lo[j]=mean[j]+axis[j]*min/norm
    hi[j]=mean[j]+axis[j]*max/norm
  }
  const steps=ramp.length-1
  for(let pass=0;pass<3;pass++){
    if(pass===2){
      // Mode 6 shares an endpoint P-bit across RGBA. Mode 5 replicates
      // the high bit of each RGB endpoint and leaves alpha unquantized.
      for(let k=0;k<2;k++){
        const a=k?hi:lo
        if(steps===15){
          let sign=0
          for(let j=first;j<end;j++){
            const v=byte(a[j])
            sign+=weights[order[j]]*((v&1)?1:-1)
          }
          const parity=sign>=0?1:0
          for(let j=first;j<end;j++)a[j]=Math.max(parity,Math.min(254+parity,2*Math.round((a[j]-parity)/2)+parity))
        }else for(let j=first;j<end;j++){
          const v=byte(a[j])
          a[j]=j===3?v:(v&254)|(v>>7)
        }
      }
    }
    let sq=0
    for(let j=first;j<end;j++){
      axis[j]=(hi[j]-lo[j])*weights[order[j]]
      sq+=(hi[j]-lo[j])*axis[j]
      next[j]=0
    }
    let t1=0,t2=0,error=0
    const scale=sq?steps/sq:0
    for(let i=0;i<64;i+=4){
      let dot=0
      for(let j=first;j<end;j++)dot+=(pixels[i+order[j]]-lo[j])*axis[j]
      const index=Math.min(steps,Math.max(0,Math.round(dot*scale)))
      const t=ramp[index]
      indices[offset+(i>>2)]=index
      t1+=t;t2+=t*t
      for(let j=first;j<end;j++){
        const c=order[j]
        if(pass===2)error+=(pixels[i+c]-lerp(lo[j],hi[j],t))**2*weights[c]
        else next[j]+=pixels[i+c]*t
      }
    }
    if(pass===2)return error
    const det=16*t2-t1*t1
    if(det>0)for(let j=first;j<end;j++){
      lo[j]=(sum[j]*t2-next[j]*t1)/det
      hi[j]=lo[j]+64*(16*next[j]-t1*sum[j])/det
    }
  }
}

function write(dst,base,rotation){
  const single=rotation===-1
  let bit=0
  dst.fill(0,base,base+16)
  function put(value,count){
    const i=base+(bit>>3),s=bit&7
    dst[i]|=value<<s
    if(s+count>8)dst[i+1]|=value>>(8-s)
    bit+=count
  }
  put(single?64:32,single?7:6)
  if(!single)put(rotation,2)
  const flip=indices[0]>=(single?8:2),other=single?flip:indices[16]>=2
  for(let j=0;j<4;j++){
    const swap=j===3?other:flip,shift=!single&&j===3?0:1
    put((swap?hi:lo)[j]>>shift,8-shift)
    put((swap?lo:hi)[j]>>shift,8-shift)
  }
  if(single){
    put((flip?hi:lo)[0]&1,1)
    put((flip?lo:hi)[0]&1,1)
  }
  const bits=single?4:2
  for(let j=0;j<(single?1:2);j++)for(let i=0;i<16;i++){
    const v=indices[j*16+i]
    put((j?other:flip)?(1<<bits)-1-v:v,i===0?bits-1:bits)
  }
}

export function encodeBC7(data,width,height,material=false){
  if(!(data instanceof Uint8Array)||!Number.isInteger(width)||!Number.isInteger(height)||
     width<1||height<1||data.length!==width*height*4)throw RangeError('Expected packed RGBA8 pixels')
  const dst=new Uint8Array(Math.ceil(width/4)*Math.ceil(height/4)*16)
  weights.set(material?[1,1,.56,2.25]:[1,1.2,.9,1])
  let base=0
  for(let y=0;y<height;y+=4)for(let x=0;x<width;x+=4){
    for(let j=0;j<4;j++)for(let i=0;i<4;i++){
      const src=4*(Math.min(height-1,y+j)*width+Math.min(width-1,x+i))
      for(let c=0;c<4;c++)pixels[16*j+i*4+c]=data[src+c]
    }
    order[0]=0;order[1]=1;order[2]=2;order[3]=3
    let best=fit(0,4,w4,0)
    write(dst,base,-1)
    if(material&&best>0)for(let rot=0;rot<4;rot++){
      for(let c=0;c<4;c++)order[c]=c
      if(rot){order[rot-1]=3;order[3]=rot-1}
      const color=fit(0,3,w2,0)
      if(color>=best)continue
      const error=color+fit(3,4,w2,16)
      if(error<best){best=error;write(dst,base,rot)}
    }
    base+=16
  }
  return dst
}
