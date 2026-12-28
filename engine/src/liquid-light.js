import {MeshStandardNodeMaterial,PhysicalLightingModel} from "../node_modules/three/build/three.webgpu.js"
import {Fn,cameraWorldMatrix,float,mix,positionWorld,smoothstep,vec2} from "../node_modules/three/build/three.tsl.js"
import {focusGain} from './caustics.js'
import {waveDrift,waveSample} from './liquid-waves.js'

// A thin refracting surface maps parallel rays to the bed. Estimate
// the local change in area from the slope gradients along x and z.
// Screen derivatives use the same filtered ripple samples as the top.
// Guard a singular projection and fade once the pattern is subpixel.
function concentration(p,slope,distance){
  const x=p.dFdx(),z=p.dFdy(),sx=slope.dFdx(),sz=slope.dFdy()
  const area=x.x.mul(z.y).sub(x.y.mul(z.x))
  const scale=distance.mul(area.sign()).div(area.abs().max(1e-10))
  const dx=sx.mul(z.y).sub(sz.mul(x.y)).mul(scale)
  const dz=sz.mul(x.x).sub(sx.mul(z.x)).mul(scale)
  const det=dx.x.add(1).mul(dz.y.add(1)).sub(dx.y.mul(dz.x))
  const spread=distance.mul(.21).add(.14)
  const gain=focusGain(det,spread).mul(spread.pow2().add(1).sqrt())
  const visible=smoothstep(.015,.07,x.length().max(z.length())).oneMinus().mul(smoothstep(1e-10,1e-8,area.abs()))
  return mix(float(1),gain,visible)
}

function refracted(source,{strength=.67,kind=1}){
  if(!source)throw TypeError('Caustics require a liquid stack and wave tiles')
  const {stack,waves,clock,calm,rough,swell,table,uniforms}=source
  if(!Number.isFinite(strength)||strength<0||strength>1||
    !Number.isInteger(kind)||kind<=0||kind>(table?.table.rows.length??255))
    throw RangeError('Invalid light strength or liquid kind')
  if(!strength)return null
  return Fn(([lightDirection])=>{
    const sun=cameraWorldMatrix.transformDirection(lightDirection)
    const p=positionWorld.xz
    const water=stack.sample(p).toVar()
    const depth=water.x.sub(positionWorld.y).clamp(0,6)
    const active=stack.about(p).x.equal(kind).toFloat()
    const wet=smoothstep(.015,.12,water.y).mul(smoothstep(.015,.085,depth))
      .mul(smoothstep(1.7,3.8,depth).oneMinus()).mul(smoothstep(.08,.34,sun.y)).mul(active)
    // Trace up to the mean plane by Snell's law. Ignore the tiny
    // capillary waves that no longer focus coherently on the bed.
    const optics=table?table.row(float(kind)):uniforms
    const cosine=sun.y.clamp()
    const vertical=optics.ior.max(1).pow2().sub(1).add(cosine.pow2()).max(.01).sqrt()
    const q=p.add(sun.xz.mul(depth.div(vertical)))
    const distance=cosine.div(vertical).oneMinus().mul(depth)
    const speed=water.zw.length().div(water.y.max(.02).mul(9.81).sqrt())
    const amplitude=mix(float(calm),float(rough),smoothstep(.1,.9,speed)).add(swell?.036:0).mul(optics.waves).min(.085)
    const {a,b,wa,wb,norm}=waveDrift(q,water.zw,clock)
    const sum=vec2(0).toVar()
    for(const tile of waves.tiles.slice(0,2)){
      const l=waveSample(tile,a).slope,r=waveSample(tile,b).slope
      const weight=smoothstep(0,tile.wavelength*.25,water.y)
      sum.addAssign(l.mul(wa).add(r.mul(wb)).mul(weight))
    }
    const slope=sum.mul(amplitude.div(norm.mul(waves.tiles.length).sqrt()))
    return mix(float(1),concentration(q,slope,distance),wet.mul(strength))
  })
}

class BedLighting extends PhysicalLightingModel{
  direct(input,builder){
    // The incoming light already includes visibility. Preserve shadow,
    // point lights, indirect diffuse and emission.
    if(input.lightNode?.light?.isDirectionalLight){
      const gain=this.project(input.lightDirection)
      super.direct({...input,lightColor:input.lightColor.mul(gain)},builder)
    }else super.direct(input,builder)
  }
}

// Use like MeshStandardNodeMaterial, then bind a daylight surface once
// its stack and wave tiles are ready. No extra render pass.
export class LiquidBedMaterial extends MeshStandardNodeMaterial{
  static get type(){return 'LiquidBedMaterial'}
  receiveCaustics(surface,settings={}){
    this.project=surface?refracted(surface.transmission,settings):null
    this.needsUpdate=true
    return this
  }
  copy(source){
    super.copy(source)
    this.project=source.project??null
    this.reflectorNode=source.reflectorNode
    return this
  }
  customProgramCacheKey(){
    return super.customProgramCacheKey()+'-'+(this.project?.id??0)
  }
  setupLightingModel(){
    if(!this.project)return super.setupLightingModel()
    const lighting=new BedLighting()
    lighting.project=this.project
    return lighting
  }
}
