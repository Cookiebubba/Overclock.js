// Inspection only. Parse one-subset modes as specified by Khronos.
// Keep this independent of the encoder and out of the shipped runtime.
const short=[0,21,43,64]
const long=[0,4,9,13,17,21,26,30,34,38,43,47,51,55,60,64]

export function decodeBC7(bytes,width,height){
  if(!Number.isInteger(width)||width<=0||!Number.isInteger(height)||height<=0||
    bytes.length!==Math.ceil(width/4)*Math.ceil(height/4)*16)throw RangeError('Invalid BC7 dimensions')
  const out=new Uint8Array(width*height*4),ends=new Uint8Array(8),weights=new Uint8Array(32)
  let bit=0
  function take(n){
    const i=bit>>3,offset=bit&7
    bit+=n
    return ((bytes[i]|(bytes[i+1]<<8))>>offset)&((1<<n)-1)
  }
  for(let y=0;y<height;y+=4)for(let x=0;x<width;x+=4){
    const mode5=take(6)
    if(mode5!==32&&(mode5!==0||!take(1)))throw Error('Unsupported BC7 mode')
    const rotation=mode5?take(2):0
    if(mode5){
      for(let j=0;j<6;j++){
        const v=take(7)
        ends[j]=2*v+(v>>6)
      }
      ends[6]=take(8);ends[7]=take(8)
      for(let i=0;i<32;i++)weights[i]=short[take(i%16?2:1)]
    }else{
      for(let j=0;j<8;j++)ends[j]=2*take(7)
      for(let e=0;e<2;e++){
        const parity=take(1)
        for(let j=e;j<8;j+=2)ends[j]+=parity
      }
      for(let i=0;i<16;i++)weights[i]=weights[16+i]=long[take(i?4:3)]
    }
    for(let i=0;i<16;i++){
      const col=x+(i&3),row=y+(i>>2)
      if(col>=width||row>=height)continue
      const base=(row*width+col)*4
      for(let c=0;c<4;c++){
        const w=weights[c===3?16+i:i]
        const channel=!rotation?c:c===3?rotation-1:c===rotation-1?3:c
        out[base+channel]=((64-w)*ends[2*c]+w*ends[2*c+1]+32)>>6
      }
    }
  }
  return out
}
