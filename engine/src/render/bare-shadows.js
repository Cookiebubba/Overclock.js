import {DepthTexture,GreaterEqualCompare,LessEqualCompare,RenderTarget,ShadowNode} from "../../node_modules/three/build/three.webgpu.js"

// A shadow map is a picture of depths. Three keeps a picture of colours beside
// each, four bytes a texel, and every caster is painted into it. It is read only
// where light goes through coloured things (`renderer.shadowMap.transmitted`).
// Elsewhere a map can do without: half the memory, and nothing to paint.
class DepthTarget extends RenderTarget{
  constructor(width,height,depthTexture){super(width,height,{count:0,depthTexture})}
  // Such a target is as large as its depth, which Three leaves as it is here.
  setSize(width,height,depth=1){
    Object.assign(this.depthTexture.image,{width,height})
    super.setSize(width,height,depth)
  }
}

export const depthTarget=(width,height,depthTexture)=>new DepthTarget(width,height,depthTexture)

// Three works out a caster's whole colour in such a map too, because its alpha
// may leave holes. This says of a material that it leaves none, and its shadow
// follows from its shape alone. A material with an alpha test, a mask or its
// own castShadowNode keeps them. One that calls Discard() inside its colour
// must not be named here.
export function castsWhole(material){material.userData.castsWhole=true;return material}
const holes=m=>m.alphaTest>0||m.alphaHash||m.alphaMap||m.maskNode||m.maskShadowNode||m.castShadowNode

// All lights of a renderer whose shadows Three sets up: directional ones and spots.
const bare=new WeakSet()
let told=false
// whole: false works out the colours of every caster, as Three does.
export function bareShadows(renderer,{whole:asked=true}={}){
  bare.add(renderer)
  // By what Three found out about a material. It does so again for a new version.
  const whole=new WeakMap(),nodesOf=renderer._getShadowNodes
  if(nodesOf&&asked)renderer._getShadowNodes=function(material){
    const nodes=nodesOf.call(this,material)
    if(!nodes.colorNode||!material.userData.castsWhole||this.shadowMap.transmitted||holes(material))return nodes
    if(!whole.has(nodes))whole.set(nodes,{...nodes,colorNode:null})
    return whole.get(nodes)
  }
  if(told)return
  told=true
  const {setupRenderTarget}=ShadowNode.prototype
  ShadowNode.prototype.setupRenderTarget=function(shadow,builder){
    const {renderer}=builder
    // A light's own filter is handed the colours too.
    if(!bare.has(renderer)||renderer.shadowMap.transmitted||shadow.filterNode)return setupRenderTarget.call(this,shadow,builder)
    const {width,height}=shadow.mapSize,depthTexture=new DepthTexture(width,height)
    depthTexture.name='ShadowDepthTexture'
    depthTexture.compareFunction=renderer.reversedDepthBuffer?GreaterEqualCompare:LessEqualCompare
    return {shadowMap:depthTarget(width,height,depthTexture),depthTexture}
  }
}
