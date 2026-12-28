import {Fn,float,cameraProjectionMatrix,cameraViewMatrix,mix,modelWorldMatrix,positionGeometry,
  texture,varying,vec2,vec4,viewportSize} from "../../node_modules/three/build/three.tsl.js"

import {placementMatrix as plantMatrix} from './static-placement.js'

// Use one reference for every rule on a plant. Repeating the mat4
// binding for cutout and distance would occupy four extra inputs.
export {plantMatrix}

// The ordinary shadow override copies a scalar alphaTest and maskShadowNode,
// but not alphaTestNode. Keep the scalar at the lowest possible threshold
// and supply the same varying to all three tests. Recognise only our own
// test when making a depth twin or a silhouette for the distant forest.
const known=new WeakMap()
export function plantTest(m){
  const pair=known.get(m.alphaTestNode)
  return pair&&pair.map===m.map&&pair.mask===m.maskShadowNode&&pair.floor===m.alphaTest?m.alphaTestNode:null
}

// r187 also samples the base map and tests its alpha against the scalar
// after maskShadowNode. For our fitted thresholds every surviving texel
// has already passed that test. Only omit the second read in a depth-only
// view. Transmitted shadows can still need the actual fractional alpha.
export function plantShadowCutout(m){
  const test=plantTest(m)
  if(!test||m.alphaMap||m.transparent||m.opacity!==1||m.maskNode||m.colorNode||m.castShadowNode||
    m.alphaHash||m.alphaToCoverage||m.opacityNode||m.fragmentNode||m.transmission||m.transmissionNode||m.backdropNode)return null
  const shadow=m.clone()
  const {shadowAlpha}=known.get(test)
  if(shadowAlpha)shadow.maskShadowNode=texture(shadowAlpha()).r.greaterThan(test)
  shadow.map=shadow.alphaTestNode=null
  shadow.alphaTest=0
  return shadow
}

function stop(row){
  if(!Array.isArray(row)||row.length<2||row.length>3||!Number.isFinite(row[0])||row[0]<=0||
      !Array.from(row.slice(1)).every(x=>Number.isFinite(x)&&x>0&&x<1))
    throw RangeError('Expected [pixels, lower cutoff, optional upper cutoff]')
  return vec2(row[1],row[2]??row[1])
}

// For an upright model rooted at y=0. Fit two projected sizes to the
// desired silhouette, with independent lower and upper crown cutoffs.
// At each vertex use the size of the whole plant, not a derivative on
// a single (possibly edge-on) card. No per-frame upload or random test.
export function plantCutout(m,{height,small,large,widthWeight=0,relativeWidth=1}){
  if(!m?.isNodeMaterial||!m.map?.isTexture||!(m.alphaTest>0)||m.alphaMap||m.opacity!==1||
    m.transparent||m.alphaHash||m.alphaToCoverage||m.alphaTestNode||m.maskNode||m.maskShadowNode||
    m.castShadowNode||m.opacityNode||m.colorNode||m.fragmentNode)
    throw TypeError('Expected a cutout node material with alpha in the base map')
  const low=stop(small),high=stop(large)
  if(!Number.isFinite(height)||height<=0||large[0]<=small[0])throw RangeError('Invalid plant or projected height')
  if(!Number.isFinite(widthWeight)||widthWeight<0||widthWeight>1||!Number.isFinite(relativeWidth)||relativeWidth<=0)
    throw RangeError('Invalid cutout width')
  const start=small[0],span=Math.log2(large[0]/start)
  const value=Fn(builder=>{
    let axis=modelWorldMatrix[1].xyz,origin=modelWorldMatrix[3]
    // Spreading a crown in model space changes the width of the
    // smallest sprays. Instance girth can narrow them further. Keep
    // the atlas fit independent of its rectangular capture cells.
    let scale=1+widthWeight*(relativeWidth-1)
    if(builder.object.isInstancedMesh||builder.object.userData.virtual){
      const instance=plantMatrix
      axis=modelWorldMatrix.mul(vec4(instance[1].xyz,0)).xyz
      origin=modelWorldMatrix.mul(instance[3])
      if(widthWeight){
        const width=instance[0].xyz.length().add(instance[2].xyz.length()).mul(.5)
        scale=width.div(instance[1].xyz.length().max(.00001)).mul(widthWeight*relativeWidth).add(1-widthWeight)
      }
    }
    const centre=origin.add(vec4(axis.mul(.5*height),0))
    const clip=cameraProjectionMatrix.mul(cameraViewMatrix.mul(centre))
    const pixels=axis.length().mul(height*.5).mul(cameraProjectionMatrix[1].y.abs())
      .mul(viewportSize.y).div(clip.w.max(.001))
    const f=pixels.mul(scale).div(start).max(1).log2().div(span).min(1)
    const cuts=mix(low,high,f)
    return mix(cuts.x,cuts.y,positionGeometry.y.div(height).sub(.18).div(.64).clamp())
  })()
  const test=varying(value)
  m.alphaTest=Math.min(...small.slice(1),...large.slice(1))
  return cutoutTest(m,test)
}

// During a transition, remove the coarse image from colour, depth and
// shadow together. Apply to the live meshes after any atlas capture.
export function hidePlantCutout(m,hidden,{map=m?.map,fit,shadowAlpha}={}){
  let fitted=m&&plantTest(m)
  if(!m?.isNodeMaterial||!m.map?.isTexture||!(m.alphaTest>0)||!hidden?.isNode||
    m.alphaMap||m.transparent||m.opacity!==1||m.maskNode||m.colorNode||m.castShadowNode||
    m.alphaHash||m.alphaToCoverage||m.opacityNode||m.fragmentNode||
    !fitted&&(m.alphaTestNode||m.maskShadowNode))
    throw TypeError('Expected a mapped plant cutout')
  if(!map?.isTexture)throw TypeError('Invalid replacement plant map')
  // An immutable atlas can supply an exact copy of its alpha mip chain
  // in a single red channel. Carry it through any further visibility test.
  if(!shadowAlpha&&map===m.map&&fitted)shadowAlpha=known.get(fitted).shadowAlpha
  if(shadowAlpha&&typeof shadowAlpha!=='function')throw TypeError('Expected a shadow alpha texture factory')
  m.map=map
  if(fit){
    m.maskShadowNode=m.alphaTestNode=null
    fitted=plantTest(plantCutout(m,fit))
  }
  return cutoutTest(m,hidden.select(1.1,fitted??float(m.alphaTest)),shadowAlpha)
}

function cutoutTest(m,test,shadowAlpha){
  m.alphaTestNode=test
  m.maskShadowNode=texture(m.map).a.greaterThan(test)
  known.set(test,{mask:m.maskShadowNode,map:m.map,floor:m.alphaTest,shadowAlpha})
  m.needsUpdate=true
  return m
}
