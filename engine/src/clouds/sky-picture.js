import * as T from "../../node_modules/three/build/three.webgpu.js"
import {texture,uniform,vec2,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {readHdr} from './hdr.js'
import {cloudCrew} from './core.js'
import {weatherState} from './weather-state.js'
import {weatherAnswers,weatherDesk} from './answers.js'
import {swayOf} from './wind.js'
import {QUALITY} from './system.js'
import {RegionLight} from './region-light.js'
import {earth} from '../lighting/scattering.js'
import {raw} from './three-clouds.js'

// A picture as the sky of a world: one that saveSky has written, or any
// other .hdr picture that goes all round. Nothing is computed for it but a
// look at the picture. It brings its own sun, and light for the scene. One of
// ours knows its weather too, so the wind blows and it rains as it did there.
const HALF=Math.PI/2,SMALL=1024
const bright=(r,g,b)=>.2126*r+.7152*g+.0722*b

// An address, the bytes of a file, or what saveSky returned.
export async function openSky(input){
  if(typeof input==='string'||input instanceof URL){
    const reply=await fetch(input)
    if(!reply.ok)throw Error(`No sky at ${input} (${reply.status})`)
    input=await reply.arrayBuffer()
  }
  const file=input?.file??input
  if(!(file instanceof ArrayBuffer)&&!ArrayBuffer.isView(file))throw RangeError('A sky picture is an address, the bytes of a .hdr file or a saved sky')
  return input.pixels?input:readHdr(file)
}

// Three numbers with one exponent, as in the texture format rgb9e5ufloat.
export function pack(r,g,b){
  const m=Math.min(65408,Math.max(r,g,b))
  if(!(m>0))return 0
  let e=Math.max(-15,Math.floor(Math.log2(m))+1),s=2**(9-e)
  if(Math.round(m*s)>511){e++;s/=2}
  const k=v=>Math.min(511,Math.max(0,Math.round(v*s)))
  return (k(r)|k(g)<<9|k(b)<<18|(e+15)<<27)>>>0
}

// What a world needs of a picture: its pixels in four bytes each, a small
// copy without the sun to light the scene with, and the sun itself.
//   sunlight  of the world, see daylight.js
//   gain      for a photograph, how bright its pixels are in the world
//   sun       how much of the sun's light reaches the land, from 0 to 1. The
//             picture tells it: none if a cloud stood before the sun. Peaks
//             that rose into the sun elsewhere stay grey then
export function skyTables({width,height,pixels,notes=null,exposure=1},{sunlight=5,gain=null,sun=null}={}){
  if(Math.abs(width-2*height)>2)throw RangeError(`A sky picture is twice as wide as high, not ${width} by ${height}`)
  const unit=Float64Array.from({length:256},(_,e)=>e?2**(e-136):0),step=2*Math.PI/width
  const rise=y=>(.5-(y+.5)/height)*Math.PI
  // The mean of each few pixels, and which one is the brightest.
  const W=Math.min(SMALL,width),H=W/2,small=new Float64Array(W*H*3),across=new Float64Array(W),down=new Float64Array(H)
  const cell=Int32Array.from({length:width},(_,x)=>Math.floor(x*W/width)),line=Int32Array.from({length:height},(_,y)=>Math.min(H-1,Math.floor(y*H/height)))
  for(const c of cell)across[c]++
  for(const l of line)down[l]++
  let best=-1,peak=0
  for(let y=0,i=0;y<height;y++){
    const row=line[y]*W
    for(let x=0;x<width;x++,i+=4){
      const u=unit[pixels[i+3]],r=pixels[i]*u,g=pixels[i+1]*u,b=pixels[i+2]*u,k=(row+cell[x])*3,v=.2126*r+.7152*g+.0722*b
      small[k]+=r;small[k+1]+=g;small[k+2]+=b
      if(v>best&&y<height*.52){best=v;peak=i}
    }
  }
  for(let y=0,k=0;y<H;y++)for(let x=0;x<W;x++)for(let c=0;c<3;c++)small[k++]/=down[y]*across[x]
  const read=i=>{const u=unit[pixels[i+3]];return [pixels[i]*u,pixels[i+1]*u,pixels[i+2]*u]}
  const way=i=>{const y=rise(Math.floor(i/4/width)),a=((i/4%width+.5)/width-.5)*2*Math.PI;return [Math.cos(y)*Math.cos(a),Math.sin(y),Math.cos(y)*Math.sin(a)]}
  // Each pixel that is no farther from a direction than an angle.
  function near(d,angle,each){
    const up=Math.asin(Math.max(-1,Math.min(1,d[1]))),mid=(Math.atan2(d[2],d[0])/(2*Math.PI)+.5)*width
    const from=Math.max(0,Math.floor((.5-(up+angle)/Math.PI)*height)),to=Math.min(height-1,Math.ceil((.5-(up-angle)/Math.PI)*height))
    for(let y=from;y<=to;y++){
      const c=Math.cos(rise(y)),wide=Math.min(width/2,Math.ceil(angle*1.6/Math.max(1e-3,c)/step)+1)
      for(let j=-wide;j<wide;j++){
        const i=(y*width+((Math.floor(mid)+j)%width+width)%width)*4,p=way(i),far=Math.hypot(p[0]-d[0],p[1]-d[1],p[2]-d[2])
        if(far<=angle)each(i,far,c*step*step,p)
      }
    }
  }
  // The mean around a direction, where the sun itself is not to be seen.
  function ring(d,from,to){
    const sum=[0,0,0]
    let n=0
    near(d,to,(i,far)=>{if(far<from)return;read(i).forEach((v,c)=>{sum[c]+=v});n++})
    return sum.map(v=>v/Math.max(1,n))
  }
  // What the upper half throws on level ground.
  function falls(){
    const sum=[0,0,0]
    for(let y=0,k=0;y<H/2;y++){
      const up=(.5-(y+.5)/H)*Math.PI,w=Math.cos(up)*Math.sin(up)*(Math.PI/H)*(2*Math.PI/W)
      for(let x=0;x<W;x++)for(let c=0;c<3;c++)sum[c]+=small[k++]*w
    }
    return sum
  }
  // "scale" makes the light of a pixel that of a world whose sunlight is 1.
  // "wide" is the angle within which the sun has to go from the light copy,
  // because the scene has a light of its own for it.
  const most=Math.min(64,sunlight*12)/sunlight,changed=new Map()
  let lamp,wide,halo,scale,shown
  if(notes){
    const {key,solar,light,open}=notes,r=earth.sunRadius
    scale=1/notes.sunlight
    lamp={key,solar,light:light.map(v=>v*(sun??open)*scale)}
    wide=1.2*r+step
    halo=ring(key,wide,wide+Math.max(.006,2.5*step))
    // As bright as the world draws its own disc, see daylight.js.
    shown=v=>v.map((x,c)=>x-Math.max(0,x-halo[c])*(1-most*Math.PI*r*r*1.0045))
  }else{
    // The pixels that are nearly as bright as the brightest one say where
    // the sun of a photograph is.
    const d=[0,0,0],rgb=[0,0,0]
    near(way(peak),.035,(i,_,area,p)=>{const v=bright(...read(i));if(v>best*.4)for(let c=0;c<3;c++)d[c]+=p[c]*v*area})
    const l=Math.hypot(...d),key=l>0?d.map(v=>v/l):[0,1,0]
    wide=.044
    halo=ring(key,.06,.1)
    near(key,wide,(i,_,area)=>read(i).forEach((v,c)=>{rgb[c]+=Math.max(0,v-halo[c])*area}))
    const direct=bright(...rgb),rest=bright(...falls())-direct*Math.max(0,key[1]),shines=direct>.15*rest
    // Nobody knows how bright a photograph was. The sun of a clear day tells
    // it, or a day without one.
    scale=(gain!=null?gain/sunlight:shines?Math.exp(-.13/Math.max(.03,key[1]))/direct:.12/Math.max(1e-9,rest))/exposure
    lamp={key,solar:key,light:rgb.map(v=>shines?v*scale*(sun??1):0)}
    if(!shines)wide=0
    shown=v=>v.map(x=>x*Math.min(1,most/scale/Math.max(...v)))
  }
  if(wide)near(lamp.key,wide,i=>{
    const v=read(i),over=v.map((x,c)=>Math.max(0,x-halo[c]))
    if(bright(...over)<.02*bright(...halo))return
    const x=cell[i/4%width],y=line[Math.floor(i/4/width)],k=(y*W+x)*3,n=down[y]*across[x]
    for(let c=0;c<3;c++)small[k+c]-=over[c]/n
    changed.set(i,shown(v))
  })
  // Below the horizon there is often nothing but one colour, which the
  // lowest row that is kept has as well.
  const floor=read((height-1)*width*4)
  function flat(y){
    for(let i=y*width*4;i<(y+1)*width*4;i+=20){
      const u=unit[pixels[i+3]]
      for(let c=0;c<3;c++)if(Math.abs(pixels[i+c]*u-floor[c])>.05*floor[c]+1e-9)return false
    }
    return true
  }
  let rows=height
  while(rows>height/2&&flat(rows-1))rows--
  rows=Math.min(height,rows+2)
  // The exponents move so far that the brightest pixel just fits.
  let top=1
  for(let i=0;i<rows*width*4;i+=4)if(pixels[i+3]>top&&!changed.has(i))top=pixels[i+3]
  for(const v of changed.values())top=Math.max(top,Math.floor(Math.log2(Math.max(1e-30,...v)))+129)
  const shift=144-top,words=new Uint32Array(width*rows)
  for(let i=0,k=0;k<words.length;i+=4,k++){
    const e=pixels[i+3]+31-top,r=pixels[i]*2,g=pixels[i+1]*2,b=pixels[i+2]*2
    if(pixels[i+3]&&e>-9)words[k]=(e<0?r>>-e|g>>-e<<9|b>>-e<<18:r|g<<9|b<<18|e<<27)>>>0
  }
  for(const [i,v] of changed)if(i/4<words.length)words[i/4]=pack(...v.map(x=>x*2**shift))
  // The small copy, in units that suit the format.
  let high=1e-12
  for(const v of small)if(v>high)high=v
  const light=new Uint32Array(W*H),fit=16384/high
  for(let k=0,j=0;k<light.length;k++,j+=3)light[k]=pack(small[j]*fit,small[j+1]*fit,small[j+2]*fit)
  return {width,rows,low:HALF-rows*Math.PI/height,words,gain:scale*2**-shift,light:{words:light,width:W,rows:H,gain:scale/fit},lamp,
    // How a sky looks on the whole that says nothing about it.
    overhead:notes?.overhead??{open:.5,glow:falls().map(v=>v/Math.PI*scale),murk:0},around:notes?.around??null}
}

const pictureUv=wgslFn(`
fn skyPictureUv(dir: vec3f, low: f32, turn: vec2f) -> vec2f {
  let d = vec2f(dir.x*turn.x+dir.z*turn.y,dir.z*turn.x-dir.x*turn.y);
  return vec2f(atan2(d.y,d.x)/6.2831853+0.5,(1.5707963-asin(clamp(dir.y,-1.0,1.0)))/(1.5707963-low));
}`)
const spin=([x,y,z],a)=>[x*Math.cos(a)-z*Math.sin(a),y,x*Math.sin(a)+z*Math.cos(a)]
// The light on six faces, turned about the vertical.
const spun=(faces,a)=>[[1,0],[-1,0],null,null,[0,1],[0,-1]].map((n,i)=>{
  if(!n)return faces[i]
  const [x,,z]=spin([n[0],0,n[1]],-a)
  return faces[i].map((_,c)=>x*x*faces[x>0?0:1][c]+z*z*faces[z>0?4:5][c])
})

// All of a picture lies behind the land. So a peak that stood in the clouds
// or over them has the light of the height from which they were seen.
function level({low,high,from,to},y){
  const t=Math.max(0,Math.min(1,(y-from)/(to-from)))
  return low.map((face,i)=>face.map((v,c)=>v+(high[i][c]-v)*t))
}

// The sky of a world, with the same functions as in three-clouds.js. Those
// that would change the weather are not there.
export function skyClouds({renderer,camera,sunlight,datum=0,request,picture=null,clock=null,tier=null,terrain=request.terrain}){
  const {device}=renderer.backend,{sky,quality=({compact:'low',unified:'medium'})[tier]??'high'}=request
  const angle=(request.turn??0)*Math.PI/180,{notes}=sky,tables=skyTables(sky,{sunlight,gain:request.gain,sun:request.sun})
  const {lamp,overhead}=tables,country=tables.around&&spun(level(tables.around,notes.eye),angle)
  function upload(label,{words,width,rows}){
    const t=device.createTexture({label,size:[width,rows],format:'rgb9e5ufloat',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
    device.queue.writeTexture({texture:t},words,{bytesPerRow:width*4},[width,rows])
    return t
  }
  const pictures=[upload('Sky picture',tables),upload('Sky light',tables.light)],bytes=(tables.words.length+tables.light.words.length)*4
  const [seen,lit]=pictures.map(p=>{const t=raw(p,T.UnsignedInt5999Type,T.RGBFormat);t.wrapS=T.RepeatWrapping;return texture(t)})
  const {low}=tables,gains=[uniform(tables.gain),uniform(tables.light.gain)],about=uniform(new T.Vector2(Math.cos(angle),Math.sin(angle)))
  tables.words=tables.light.words=null
  // "latest" asks for the picture that lights the scene.
  const sample=(dir,latest=false)=>vec4((latest?lit.sample(pictureUv(dir,-HALF,about)):seen.sample(pictureUv(dir,low,about))).level(0).rgb.mul(gains[latest?1:0]),0)
  const region=country&&new RegionLight(),eye=new T.Vector3(),published=new T.Vector3(...spin(lamp.solar,angle))
  // The weather that a sky of ours was saved from goes on in words.
  const weather=notes?.weather?weatherState():null
  weather?.setState(notes.weather)
  // How much less far one sees through the rain or snow of the place, per
  // kilometre. The picture has it before the sky, but not before the land.
  let core=null,answers=null,fresh=true,clocked=0,veil=0
  const ready=(async()=>{
    if(!weather)return
    core=await cloudCrew({worker:false})
    const land=terrain??null,all=weatherAnswers({core,weather,land,datum})
    if(land)core.setLand(land,datum)
    core.tell(all.moment(notes.time,notes.hour,true),notes.time)
    answers=all
  })()
  picture?.connect({tune:{drops:(typeof quality==='string'?QUALITY[quality]:quality)?.drops??0},strike:null},sunlight)
  function update(now,solar,cut=false){
    camera.getWorldPosition(eye)
    picture?.prepare(cut)
    clocked=clock?.()?.time??now*.001
    if(answers){
      const {x,y,z}=eye
      const falls=answers.falls(x,z,y-datum)
      answers.blow(clocked)
      veil=4*falls.rain**2*(.24+.76*falls.snow)
      if(picture&&request.raindrops!==false)picture.falls({eye:[x,y,z],time:now*.001,cut,...falls,wind:answers.wind(x,z,y-datum),roofs:request.roofs},
        overhead.glow.map(v=>v*sunlight))
    }
    region?.set({low:country,high:country,from:0,to:1},{eye,scale:sunlight})
    const first=fresh
    fresh=false
    return first
  }
  const desk=weather?weatherDesk({weather,datum,asks:()=>answers,here:()=>({time:clocked,at:eye}),point:p=>new T.Vector3(p.x,p.y,p.z)}):{}
  return {...desk,setWeather:null,setClimate:null,placeWeather:null,liftWeather:null,...(weather&&{weatherSystems:()=>weather.systems(notes.time),lightning:()=>[]}),
    // Everything is in the picture: sun, moon, stars and haze.
    whole:true,lamp:{key:spin(lamp.key,angle),solar:published.toArray(),light:lamp.light},
    ready,get overhead(){return {...overhead,murk:overhead.murk+veil}},update,sample,published,weather,surroundings:region&&(texture=>region.over(texture)),
    get sway(){return answers&&swayOf(answers.wind(eye.x,eye.z))},
    stats:()=>({picture:[tables.width,tables.rows],low,turn:request.turn??0,bytes,ours:!!notes,weather:weather?.current??null,time:notes?.time??null,hour:notes?.hour??null,drops:picture?.stats()??null}),
    dispose(){
      picture?.connect(null)
      core?.dispose()
      for(const p of pictures)p.destroy()
    }}
}
