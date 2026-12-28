import {pointGrid,NX,NY,NZ} from './point-grid.js'
import {prepareDirect} from './lighting.js'
import {PointLight,PointLightNode,Vector3,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {If,Loop,Break,int,uint,uvec2,uvec4,ivec3,vec3,vec4,countTrailingZeros,cameraWorldMatrix,positionView,directPointLight,uniformArray,renderGroup} from "../../node_modules/three/build/three.tsl.js"

// World-space input records. Individual shadow maps need separate lights.
// The optional fourth component of radiance is a project-defined scalar.
export function packPoints(rows,points,inverse,parameter,radius2=0){
  const v=new Vector3()
  if(rows.length!==points.length*3)throw RangeError('Point count changed')
  points.forEach((p,i)=>{
    if(p.castShadow||p.parent)throw Error('Expected a free unshadowed world-space source')
    if(radius2&&p.decay!==2)throw RangeError('Finite point sources require inverse square falloff')
    v.copy(p.position).applyMatrix4(inverse)
    const c=p.color,e=p.intensity
    rows[3*i].set(v.x,v.y,v.z,p.distance)
    rows[3*i+1].set(p.position.x,p.position.y,p.position.z,p.decay)
    rows[3*i+2].set(c.r*e,c.g*e,c.b*e,parameter?parameter(p,i):p.parameter??0)
  })
}

class PointBatch extends PointLight {
  constructor({points,grid,table,modifier,radius2}){
    super()
    Object.assign(this,{points,grid,table,modifier,radius2})
  }
}

// With decay fixed at two, the denominator of Three's attenuation
// cancels the numerator of the source-size correction. The distance
// squared is already available from the support test.
function finitePoint(color,d,d2,range,range2,radius2){
  const edge=d2.div(range2.max(1e-30)).pow2().oneMinus().clamp().pow2()
  const falloff=range.greaterThan(0).select(edge,1).div(d2.add(radius2).max(.01))
  return {lightDirection:d.mul(d2.max(1e-30).inverseSqrt()),lightColor:color.mul(falloff)}
}

class PointBatchNode extends PointLightNode {
  static get type(){return 'PointBatchNode'}
  setupDirect(builder){
    prepareDirect(builder)
    const {table,modifier,points,grid,radius2}=this.light
    const at=builder.context.positionView||positionView
    const shade=i=>{
      const base=i.mul(int(3))
      const view=table.element(base)
      const d=view.xyz.sub(at).toVar()
      const d2=d.dot(d).toVar(),range2=view.w.mul(view.w).toVar()
      If(view.w.lessThanEqual(0).or(d2.lessThan(range2)),()=>{
        const world=table.element(base.add(int(1)))
        const power=table.element(base.add(int(2)))
        const color=modifier?modifier(power.xyz,world.xyz,power.w,d2):power.xyz
        const direct=radius2?finitePoint(color,d,d2,view.w,range2,radius2):
          directPointLight({lightVector:d,cutoffDistance:view.w,decayExponent:world.w,color})
        builder.lightsNode.setupDirectLight(builder,this,direct)
      })
    }
    if(!grid){
      Loop(points.length,({i})=>shade(i))
      return null
    }
    const base=points.length*3
    const p=cameraWorldMatrix.mul(vec4(at,1)).xyz
    const local=p.sub(table.element(int(base)).xyz).mul(table.element(int(base+1)).xyz)
    const q=ivec3(local.clamp(vec3(0),vec3(NX-1,NY-1,NZ-1))).toVar()
    const row=q.z.mul(int(NY)).add(q.y).mul(int(NX)).add(q.x).add(int(base+2))
    const packed=uvec4(table.element(row)).toVar()
    const masks=uvec2(packed.x.bitOr(packed.y.shiftLeft(uint(16))),
      packed.z.bitOr(packed.w.shiftLeft(uint(16)))).toVar()
    // Pop the next set bit, low word first. Keep the original shading
    // order and the exact final sphere test, including infinite lights.
    Loop(points.length,()=>{
      If(masks.x.bitOr(masks.y).equal(uint(0)),()=>{Break()})
      const lo=masks.x.notEqual(uint(0)).toVar()
      const bits=lo.select(masks.x,masks.y).toVar()
      const i=int(countTrailingZeros(bits)).add(lo.select(int(0),int(32))).toVar()
      const rest=bits.bitAnd(bits.sub(uint(1))).toVar()
      masks.assign(lo.select(uvec2(rest,masks.y),uvec2(0,rest)))
      shade(i)
    })
    return null
  }
}

// r187: a light class names its node itself. A subclass inherits its
// parent's node, so set it directly, never test for a present one.
PointBatch.registerNode(PointBatchNode)

// A second lens can share the table and grid without reparenting the light.
export function sharedPoints(source){
  return source instanceof PointBatch?new PointBatch(source):null
}

export function pointBatch(renderer,size,modifier,options={}){
  if(!Number.isInteger(size)||size<1||size>64)throw RangeError('Invalid local point count')
  const {activeOnly,parameter,sourceRadius=0}=options
  const radius2=sourceRadius**2
  if(!Number.isFinite(sourceRadius)||sourceRadius<0||!Number.isFinite(Math.fround(radius2)))throw RangeError('Invalid point source radius')
  const points=Array.from({length:size},()=>new PointLight(0xffffff,0))
  const rows=Array.from({length:size*3},()=>new Vector4())
  const grid=options.grid?pointGrid(size,{activeOnly}):null
  const table=uniformArray(grid?rows.concat(grid.rows):rows,'vec4').setGroup(renderGroup)
  const upload=table.update.bind(table)
  table.onRenderUpdate(frame=>{
    packPoints(rows,points,frame.camera.matrixWorldInverse,parameter,radius2)
    grid?.update(points)
    upload(frame)
  })
  return new PointBatch({points,grid,table,modifier,radius2})
}
