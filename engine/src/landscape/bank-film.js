import {DataTexture,FloatType,RedFormat} from "../../node_modules/three/build/three.webgpu.js"
import {float,ivec2,vec4,mix,textureLoad,smoothstep} from "../../node_modules/three/build/three.tsl.js"
import {shoreFilm} from '../wet-film.js'
import {liquidNoise} from '../liquid-surface.js'

// The same stations as the triangle strip. Nearest loads and an explicit
// interpolation keep the height in float32, including at page boundaries
// and on adapters without filterable float. No square height field.
export function waterProfile(ground,step=2){
  const edge=-ground.manifest.origin[0],count=2*edge/step
  if(!Number.isSafeInteger(count)||count<1||count>1e6)throw RangeError('Invalid channel spacing')
  const width=256,height=Math.ceil((count+1)/width),values=new Float32Array(width*height)
  for(let i=0;i<=count;i++)values[i]=ground.watercourse(i*step-edge).level
  return {edge,step,count,width,height,values}
}

export function bankFilm(ground,{step,film=.066,wick=.19,darken=.45,gloss=1,stoneGloss=.69}={}){
  if(![film,wick,darken,gloss,stoneGloss].every(Number.isFinite)||film<=0||wick<film||darken<0||
    darken>.93||gloss<0||gloss>1||stoneGloss<0||stoneGloss>1)throw RangeError('Invalid bank film')
  const {edge,step:interval,count,width,height,values}=waterProfile(ground,step)
  const levels=new DataTexture(values,width,height,RedFormat,FloatType)
  levels.name='Channel grade'
  levels.needsUpdate=true
  const {node,periods}=liquidNoise()
  function coat(material,p,mask,face,amount=gloss){
    const read=i=>textureLoad(levels,ivec2(i.mod(width),i.div(width).floor())).r
    const row=p.z.add(edge).div(interval).clamp(0,count)
    const i=row.floor().min(count-1)
    const level=mix(read(i),read(i.add(1)),row.sub(i))
    const noise=size=>node.sample(p.xz.div(periods*size)).x.sub(.5)
    const h=p.y.sub(level).add(noise(.31).mul(.049)).add(noise(.043).mul(.016))
    // Water saturates the stone further up than a continuous film can
    // survive. Below the water itself avoid a second air interface.
    const fresh=smoothstep(-.019,.004,h).mul(smoothstep(film,film*.38,h)).mul(amount)
    const damp=smoothstep(wick,film*.53,h)
    return {...material,...shoreFilm(material,{fresh,damp},mask??float(1),{
      face,darken,fallback:vec4(0)
    })}
  }
  return {coat,stone:(nodes,p)=>coat(nodes,p,null,undefined,stoneGloss),dispose:()=>levels.dispose()}
}
