// Pictures with all the light that was there, as Radiance files (.hdr). Other
// programs read them. Three colours of eight bits share an exponent, and each
// line is packed by its runs. What this engine wants to know besides stands in
// lines of comment that everybody else skips.
const NOTE='#sky ',LINE=180
const bits=new Uint32Array(1),number=new Float32Array(bits.buffer)
const scales=Float64Array.from({length:256},(_,i)=>2**(134-i)) // for the exponent bits of a float

// Lines of one picture in, the finished file out. The highest line comes
// first. "notes" is any plain object.
export function hdrWriter(width,height,notes=null){
  if(width<8||width>0x7fff)throw RangeError('A .hdr picture is 8 to 32767 pixels wide')
  const text=notes?JSON.stringify(notes).replace(/[^ -~]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')):''
  const comments=Array.from({length:Math.ceil(text.length/LINE)},(_,i)=>NOTE+text.slice(i*LINE,(i+1)*LINE)+'\n').join('')
  const head=new TextEncoder().encode(`#?RADIANCE\n${comments}FORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`)
  // The worst line is a little longer than its bytes.
  const room=width*4+4+Math.ceil(width/128)*4+16,parts=[head],channels=[0,1,2,3].map(()=>new Uint8Array(width))
  let size=head.length,lines=0
  // One line of numbers, "stride" apart, from "at" on.
  function line(values,at=0,stride=4){
    const out=new Uint8Array(room),[R,G,B,E]=channels
    for(let i=0,k=at;i<width;i++,k+=stride){
      const r=values[k]>0?values[k]:0,g=values[k+1]>0?values[k+1]:0,b=values[k+2]>0?values[k+2]:0
      number[0]=Math.min(1e30,Math.max(r,g,b))
      const e=bits[0]>>>23
      if(e<16){R[i]=G[i]=B[i]=E[i]=0;continue}
      const s=scales[e]
      R[i]=Math.min(255,r*s+.5);G[i]=Math.min(255,g*s+.5);B[i]=Math.min(255,b*s+.5);E[i]=e+2
    }
    out.set([2,2,width>>8,width&255])
    let n=4
    for(const c of channels){
      let i=0
      while(i<width){
        // The next run of four or more, and what comes before it.
        let from=i,run=0
        while(from<width){
          run=1
          while(run<127&&from+run<width&&c[from+run]===c[from])run++
          if(run>=4)break
          from+=run;run=0
        }
        while(i<from){const m=Math.min(128,from-i);out[n++]=m;out.set(c.subarray(i,i+m),n);n+=m;i+=m}
        if(run){out[n++]=128+run;out[n++]=c[from];i+=run}
      }
    }
    parts.push(out.slice(0,n));size+=n;lines++
  }
  function end(){
    if(lines!==height)throw Error(`The picture has ${height} lines, not ${lines}`)
    const file=new Uint8Array(size)
    let at=0
    for(const p of parts){file.set(p,at);at+=p.length}
    return file
  }
  return {line,end}
}

// Reads such a file. "pixels" are four bytes each, the highest line first,
// "notes" what this engine has written, or null in a file from elsewhere.
export function readHdr(input){
  const file=input instanceof Uint8Array?input:new Uint8Array(input)
  let at=0,width=0,height=0,text='',exposure=1,first=true
  while(!width){
    const stop=file.indexOf(10,at)
    if(stop<0||stop-at>1e5)throw Error('This is no .hdr picture')
    const line=String.fromCharCode(...file.subarray(at,stop)).replace(/\r$/,'')
    if(first&&!line.startsWith('#?'))throw Error('This is no .hdr picture')
    first=false;at=stop+1
    if(line.startsWith(NOTE))text+=line.slice(NOTE.length)
    else if(/^FORMAT=/.test(line)&&!/32-bit_rle_rgbe/.test(line))throw Error('A .hdr picture with colours in another form: '+line)
    else if(/^\s*EXPOSURE\s*=/.test(line))exposure*=Number(line.split('=')[1])||1
    const size=/^-Y\s+(\d+)\s+\+X\s+(\d+)\s*$/.exec(line)
    if(size){height=Number(size[1]);width=Number(size[2])}
    else if(/^[+-][XY]\s+\d+\s+[+-][XY]/.test(line))throw Error('A .hdr picture that is turned: '+line)
  }
  const pixels=new Uint8Array(width*height*4),short=()=>Error('The .hdr picture ends too early')
  if(width<8||width>0x7fff||file[at]!==2||file[at+1]!==2||file[at+2]&128){
    if(file.length-at<pixels.length)throw short()
    pixels.set(file.subarray(at,at+pixels.length))
  }else for(let y=0;y<height;y++){
    if(file[at]!==2||file[at+1]!==2||(file[at+2]<<8|file[at+3])!==width)throw at+4>file.length?short():Error('The .hdr picture is broken in line '+y)
    at+=4
    for(let c=0;c<4;c++)for(let x=0,o=y*width*4+c;x<width;){
      const n=file[at++]
      if(at>=file.length)throw short()
      if(n>128){
        const v=file[at++]
        for(let i=n-128;i>0&&x<width;i--,x++,o+=4)pixels[o]=v
      }else if(!n)throw Error('The .hdr picture is broken in line '+y)
      else for(let i=n;i>0&&x<width;i--,x++,o+=4)pixels[o]=file[at++]
    }
  }
  return {width,height,pixels,exposure,notes:text?JSON.parse(text):null}
}
