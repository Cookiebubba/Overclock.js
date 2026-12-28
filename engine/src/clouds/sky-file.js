import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,cos,ivec2,screenCoordinate,sin,texture,uniform,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {STEP} from './paint.js'
import {hdrWriter} from './hdr.js'
import {earth} from '../lighting/scattering.js'
import {raw} from './three-clouds.js'

// The sky of a world as a file. It holds all that a camera at its place sees
// of the sky, all round, with the light that was there, so that other
// programs can light a scene with it. What this engine needs to use it as a
// sky again stands in the file as well, see hdr.js.
const ROWS=128,HALF=Math.PI/2
const short=(v,n=5)=>typeof v==='number'?Number(v.toPrecision(n)):Array.isArray(v)?v.map(x=>short(x,n)):
  v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,short(x,n)])):v

//   width    of the picture, twice its height
//   samples  rays for each of its pixels
//   sun      whether the disc of the sun is in it, as bright as it has to
//            be to light a scene. Without it a program needs a sun of its own.
export async function saveSky({renderer,daylight,clouds},{width=4096,samples=16,sun=true,name='sky'}={}){
  const {limits}=renderer.backend.device
  if(!Number.isSafeInteger(width)||width%STEP||width<1024||width>limits.maxTextureDimension2D)
    throw RangeError(`A saved sky is ${STEP*2} to ${limits.maxTextureDimension2D} pixels wide, in steps of ${STEP}`)
  if(!Number.isSafeInteger(samples)||samples<1||samples>256)throw RangeError('A saved sky takes 1 to 256 samples for a pixel')
  const height=width/2
  return clouds.hold(async({painter,pace,gain,state})=>{
    const strip=painter.canvas({width,height,rows:ROWS})
    const target=new T.RenderTarget(width,ROWS,{type:T.FloatType,format:T.RGBAFormat,minFilter:T.NearestFilter,magFilter:T.NearestFilter,depthBuffer:false})
    const {direction,light}=daylight.key,first=uniform(0),r=earth.sunRadius
    // The light of the disc, spread over its soft edge as well.
    const glare=uniform(new T.Vector3(...light).divideScalar(Math.PI*r*r*1.0045))
    const sky=texture(raw(strip.picture,T.UnsignedInt5999Type,T.RGBFormat)),gaps=texture(raw(strip.gaps,T.UnsignedByteType,T.RedFormat))
    const material=new T.NodeMaterial()
    material.fragmentNode=Fn(()=>{
      const q=screenCoordinate.xy,turn=q.x.div(width).sub(.5).mul(Math.PI*2),up=q.y.add(first).div(height).sub(.5).mul(Math.PI)
      const dir=vec3(cos(turn).mul(cos(up)),sin(up),sin(turn).mul(cos(up))).toVar()
      const dome=vec4(sky.load(ivec2(q)).rgb.div(gain),gaps.sample(q.div(vec2(width,ROWS))).level(0).r).toVar()
      return vec4(daylight.everything(dome,dir,sun?glare:null),dome.a)
    })()
    const quad=new T.QuadMesh(material),colours=[]
    let shows=0,seen=0
    try{
      for(let row=height-ROWS;row>=0;row-=ROWS){
        strip.first=first.value=row
        const paint=painter.paint(strip,{rays:samples,shafts:32,pace,gain})
        while(!paint.work(16));
        const before=renderer.getRenderTarget()
        renderer.setRenderTarget(target)
        quad.render(renderer)
        renderer.setRenderTarget(before)
        const values=await renderer.readRenderTargetPixelsAsync(target,0,0,width,ROWS)
        colours.push(values)
        // How much of the disc the clouds leave.
        for(let y=0;y<ROWS;y++){
          const up=(row+y+.5)/height*Math.PI-HALF
          if(Math.abs(up-Math.asin(direction[1]))>r)continue
          for(let x=0;x<width;x++){
            const turn=((x+.5)/width-.5)*Math.PI*2
            if(Math.hypot(Math.cos(turn)*Math.cos(up)-direction[0],Math.sin(up)-direction[1],Math.sin(turn)*Math.cos(up)-direction[2])>r)continue
            shows+=values[(y*width+x)*4+3]*Math.cos(up);seen+=Math.cos(up)
          }
        }
      }
      // The weather and its time have to stay as they are to the last digit.
      const {weather,time,hour,...rest}=state,notes={version:1,...short({key:direction,light,open:seen?shows/seen:0,...rest}),disc:!!sun,time,hour,weather}
      const out=hdrWriter(width,height,notes)
      for(const values of colours)for(let y=ROWS-1;y>=0;y--)out.line(values,y*width*4)
      return {name:name+'.hdr',type:'image/vnd.radiance',file:out.end(),width,height,...notes}
    }finally{strip.destroy();target.dispose();material.dispose()}
  })
}
