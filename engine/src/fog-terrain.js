import * as T from "../node_modules/three/build/three.webgpu.js"
import {texture,vec2,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"

// The shelter/roof raster only encodes elevations down to -5 m. Keep a
// separate floating-point datum for the air over deep cuts and ravines.
// Survey rows are terrain vertices, including both outer edges of the map.
export function valleyField(map){
  const rows=map?.ground?.heights
  const sections=map?.ground?.river?.sections
  const bounds=map?.bounds
  if(!Array.isArray(rows)||rows.length<2||!Array.isArray(rows[0])||
     !Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite))return
  const [x0,x1,z0,z1]=bounds
  const width=rows[0].length,height=rows.length
  if(width<2||width>4096||height>4096||x1<=x0||z1<=z0||
     !rows.every(row=>Array.isArray(row)&&row.length===width&&row.every(Number.isFinite)))return
  if(!rows.some(row=>row.some(y=>y< -1)))return
  const river=Array.isArray(sections)&&sections.length>1&&sections.every((p,i)=>
    Array.isArray(p)&&p.length>=4&&p.slice(0,4).every(Number.isFinite)&&p[3]>0&&(!i||sections[i-1][2]<p[2]))
  const bytes=new Uint16Array(width*height*2)
  let j=1
  for(let v=0;v<height;v++){
    const z=T.MathUtils.lerp(z0,z1,v/(height-1))
    let water=-Infinity,centre=0,radius=0
    if(river&&z>=sections[0][2]&&z<=sections.at(-1)[2]){
      while(sections[j][2]<z&&j<sections.length-1)j++
      const a=sections[j-1],b=sections[j],t=(z-a[2])/(b[2]-a[2])
      centre=T.MathUtils.lerp(a[0],b[0],t)
      water=T.MathUtils.lerp(a[1],b[1],t)
      radius=T.MathUtils.lerp(a[3],b[3],t)*.5
    }
    for(let u=0;u<width;u++){
      const x=T.MathUtils.lerp(x0,x1,u/(width-1))
      const bed=rows[v][u]
      const wet=radius?T.MathUtils.smoothstep(radius-Math.abs(x-centre),-1,1)
        *T.MathUtils.smoothstep(water-bed,-.26,.15):0
      const y=wet?T.MathUtils.lerp(bed,Math.max(water,bed),wet):bed
      const k=2*(v*width+u)
      bytes[k]=T.DataUtils.toHalfFloat(T.MathUtils.clamp(y,-65504,65504))
      bytes[k+1]=T.DataUtils.toHalfFloat(wet)
    }
  }
  const field=new T.DataTexture(bytes,width,height,T.RGFormat,T.HalfFloatType)
  field.name='Elevation and open river'
  field.magFilter=field.minFilter=T.LinearFilter
  field.needsUpdate=true
  return field
}

export function valleyFog(field,p,q,street,active,layer={}){
  if(!field)return street
  const {width,height}=field.image
  const size=vec2(width,height)
  const st=q.mul(size.sub(1)).add(.5).div(size)
  const survey=texture(field,st).level(0).rg.toVar()
  const above=p.y.sub(survey.x).max(0)
  const wet=survey.y
  // Cold air settles just above the water. A dry shelf gets a thinner
  // diffuse layer. Neither falloff uses the height of the upper town.
  const falloff=above.mul(mix(-.91,-2.34,wet)).exp().mul(mix(.72,1.36,wet))
  const edge=q.min(q.oneMinus())
  const weight=smoothstep(.12,2.46,survey.x.negate()).mul(active)
    .mul(smoothstep(0,.012,edge.x.min(edge.y)))
  layer.datum=survey.x
  layer.water=survey.y
  layer.weight=weight
  return mix(street,falloff,weight)
}
