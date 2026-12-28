import * as T from "../../node_modules/three/build/three.webgpu.js"
import {faceDirection,modelWorldMatrix,mrt,normalWorldGeometry,output,positionWorld,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {plantTest} from './plant-cutout.js'
import {colourPass} from './three-adapter.js'

// Capture a full turn and views from above. Every plant has an anchor
// at (0,0,0). Work in units of its nominal height, about a pivot halfway
// up the stem. A tight rectangle at each inclination leaves a transparent
// gutter even for the broadest branch and an off-centre crown.
export function plantBounds(parts,height,angle){
  if(!(height>0&&Number.isFinite(height)&&Number.isFinite(angle)))throw RangeError('Invalid plant size or angle')
  let radius=0,bottom=Infinity,top=-Infinity
  const c=Math.cos(angle),s=Math.abs(Math.sin(angle))
  for(const {geometry:g} of parts){
    const p=g.attributes.position
    for(let i=0;i<p.count;i++){
      const r=Math.sqrt(p.getX(i)**2+p.getZ(i)**2)/height
      const y=(p.getY(i)/height-.5)*c
      radius=Math.max(radius,r)
      bottom=Math.min(bottom,y-r*s)
      top=Math.max(top,y+r*s)
    }
  }
  if(!(radius>0&&top>bottom&&Number.isFinite(top+bottom+radius)))throw RangeError('Empty plant bounds')
  return {width:radius*2.16,height:(top-bottom)*1.08,offset:(bottom+top)*.5,angle}
}

export function foliageCapture(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid foliage capture')
  const {alpha,tint=[1,1,1]}=input
  if(!Array.isArray(tint)||tint.length!==3||![...tint].every(v=>Number.isFinite(v)&&v>=0&&v<=3)||
    alpha!==undefined&&!(Number.isFinite(alpha)&&alpha>0&&alpha<1))throw RangeError('Invalid foliage capture')
  return {alpha,tint:[...tint]}
}

function captureMaterial(source,foliage){
  if(!source.isMeshStandardMaterial&&!source.isMeshBasicMaterial||source.transparent||source.alphaMap)
    throw TypeError('Expected standard or unlit plant parts with alpha in the base map')
  const capture=new T.MeshBasicNodeMaterial({map:source.map,color:source.color,side:source.side,
    vertexColors:source.vertexColors,alphaTest:source.alphaTest,opacity:source.opacity,
    toneMapped:false,fog:false})
  // A dense group of needles becomes one opaque surface in the
  // capture. A species may need its own coverage and pigment there.
  if(source.alphaTest>0&&foliage){
    capture.color.multiply(new T.Color(...foliage.tint))
    if(foliage.alpha!==undefined)capture.alphaTest=foliage.alpha
  }
  if(foliage?.alpha===undefined)capture.alphaTestNode=plantTest(source)
  return capture
}

// Save pigment and the direction and depth of the first surviving
// surface. Black transparent borders make mip filtering coverage weighted.
// Shade only on playback so a change of sun or sky needs no new capture.
export function plantAtlas(renderer,models,{columns=8,rows=3,cellWidth=192,cellHeight=320,step=Math.PI/5,anisotropy=1}={}){
  if(!models.length||![rows,columns,cellWidth,cellHeight].every(n=>Number.isSafeInteger(n)&&n>0)||
    !Number.isFinite(step)||step<=0||(rows-1)*step>Math.PI/2)
    throw RangeError('Invalid plant capture')
  if(!Number.isInteger(anisotropy)||anisotropy<1||anisotropy>16)throw RangeError('Invalid plant atlas anisotropy')
  const n=rows*models.length,width=columns*cellWidth,height=n*cellHeight
  const limit=renderer.backend.device.limits.maxTextureDimension2D
  if(width>limit||height>limit)throw RangeError('Plant capture exceeds the device texture size')
  const target=new T.RenderTarget(width,height,{count:2,type:T.UnsignedByteType,
    generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter})
  const [colour,shape]=target.textures
  // A tall, narrow tree can cover far more pixels per texel vertically
  // than across the crown. Keep that detail in both images together.
  colour.anisotropy=shape.anisotropy=anisotropy
  colour.name='output'
  shape.name='shape'
  const scene=new T.Scene(),camera=new T.OrthographicCamera(0,columns,n,0,.1,8)
  camera.position.z=4
  const bounds=[],foliageByModel=[],materials=new Set(),rotation=new T.Matrix4()
  // Undo the unequal X and Y scales of the capture cell in the
  // inverse transpose that Three uses to transform vertex normals.
  const m=modelWorldMatrix
  const scale=vec3(...['x','y','z'].map(axis=>vec3(m[0][axis],m[1][axis],m[2][axis]).length()))
  const normal=normalWorldGeometry.mul(scale).normalize().mul(faceDirection)
  const draw=mrt({
    output:vec4(output.rgb.max(0).sqrt(),1),
    shape:vec4(normal.mul(.5).add(.5),positionWorld.z.mul(.5).add(.5))
  }).setClearColor('output',0,0).setClearColor('shape',0,0)
  try{
    for(const model of models){
      const {height,levels}=model,parts=levels[0]
      const foliage=model.foliage!=null?foliageCapture(model.foliage):null
      foliageByModel.push(foliage)
      const captures=new Map()
      for(let j=0;j<rows;j++){
        const row=bounds.length
        const b=plantBounds(parts,height,j*step)
        bounds.push(b)
        for(let k=0;k<columns;k++){
          // Place the pivot first, then turn, tilt and fit the cell.
          const base=new T.Matrix4().makeTranslation(k+.5,n-row-.5-b.offset/b.height,0)
            .multiply(new T.Matrix4().makeScale(1/b.width,1/b.height,1))
            .multiply(new T.Matrix4().makeRotationX(b.angle))
            .multiply(rotation.makeRotationY(-k*2*Math.PI/columns))
            .multiply(new T.Matrix4().makeTranslation(0,-.5,0))
            .scale(new T.Vector3().setScalar(1/height))
          for(const {geometry,material} of parts){
            if(!captures.has(material)){
              const copy=captureMaterial(material,foliage)
              materials.add(copy)
              captures.set(material,copy)
            }
            const mesh=new T.Mesh(geometry,captures.get(material))
            mesh.matrixAutoUpdate=false
            mesh.matrix.copy(base)
            scene.add(mesh)
          }
        }
      }
    }
    colourPass(renderer,()=>{
      renderer.setRenderTarget(target)
      renderer.setMRT(draw)
      renderer.render(scene,camera)
    })
  }catch(e){target.dispose();throw e}
  finally{for(const m of materials)m.dispose()}
  return {target,colour,shape,columns,rows,step,bounds,cellWidth,cellHeight,
    stats:()=>({width,height,anisotropy,views:bounds.length*columns,foliage:foliageByModel}),dispose(){target.dispose()}}
}
