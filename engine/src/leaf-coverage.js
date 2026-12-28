import {vec4,materialColor,materialAlphaTest,uv,screenCoordinate,vec2,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"

// A fixed cutout threshold makes narrow branches disappear once a pixel
// covers multiple leaf texels. At that scale alpha is projected area.
// Use a different sequence from the tier dissolve so neither side of a
// crossfade systematically wins the coverage test.
export function leafCoverage(control){
  const pixel=screenCoordinate.xy.floor()
  const screen=pixel.dot(vec2(.018784,.087857)).fract().mul(47.357).fract()
  const samples=new Map()
  return m=>{
    if(!m.isNodeMaterial||!m.map||m.alphaTest<=0||m.transparent||m.alphaTestNode||m.userData.engine)return
    const {width,height}=m.map.image??{}
    if(!width||!height)return
    const key=[width,height,m.map.channel].join('/')
    let result=samples.get(key)
    if(!result){
      const st=uv(m.map.channel).mul(vec2(width,height))
      const area=st.dFdx().length().max(st.dFdy().length())
      const shrink=smoothstep(3,15,area).mul(control)
      const test=mix(materialAlphaTest,materialAlphaTest.mul(screen.mul(.62).add(.14)),shrink)
      // Transparent padding can have a black matte. Partially undo the
      // attenuation at coarse mips, with a cap for opaque edge bleed.
      const gain=materialColor.a.mul(.7).add(.3).reciprocal().min(1.85)
      const tint=vec4(materialColor.rgb.mul(mix(1,gain,shrink)),materialColor.a)
      result={test,tint}
      samples.set(key,result)
    }
    m.alphaTestNode=result.test
    if(m.isMeshBasicNodeMaterial&&!m.colorNode)m.colorNode=result.tint
    m.userData.leafCoverage=true
  }
}
