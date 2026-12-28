export async function digestHex(bytes){
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('')
}

// Texture pages are byte-shuffled. Scene fields already store each
// channel together and only need the same bounded inflation.
export async function decodePage(stream,length,{unshuffle=true}={}){
  if(!Number.isSafeInteger(length)||length<1||length>64*1024**2)throw RangeError('Page size outside budget')
  const reader=stream.pipeThrough(new DecompressionStream('deflate')).getReader()
  const bytes=new Uint8Array(length),n=unshuffle?length>>4:0
  let cursor=0
  for(;;){
    const {value,done}=await reader.read()
    if(done)break
    if(cursor+value.length>length){
      await reader.cancel()
      throw Error('Page overflow')
    }
    // A chunk from the decoder can straddle any number of byte lanes.
    let p=0
    while(p<value.length&&cursor<16*n){
      const lane=Math.floor(cursor/n),column=cursor-lane*n
      const size=Math.min(n-column,value.length-p)
      for(let i=0,j=column*16+lane;i<size;i++,j+=16)bytes[j]=value[p+i]
      cursor+=size;p+=size
    }
    if(p<value.length){
      bytes.set(value.subarray(p),cursor)
      cursor+=value.length-p
    }
  }
  if(cursor!==length)throw Error('Short page')
  return bytes
}

export async function readPage({url,bytes,hash},request=fetch){
  const response=await request(url)
  if(!response.ok)throw Error('Missing page '+response.status)
  const data=await decodePage(response.body,bytes)
  return verifyPage(data,{bytes,hash})
}

export async function verifyPage(data,{bytes,hash}){
  if(data.byteLength!==bytes||await digestHex(data)!==hash)throw Error('Damaged page')
  return data
}
