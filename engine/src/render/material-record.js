import {HalfFloatType,NearestFilter,RenderTarget,RGBAIntegerFormat,UnsignedIntType} from "../../node_modules/three/build/three.webgpu.js"
import {ambientOcclusion,diffuseColor,float,metalness,mrt,normalView,normalViewGeometry,overrideNodes,packHalf2x16,packUnorm2x16,roughness,textureLoad,
  unpackHalf2x16,unpackUnorm2x16,uvec4,vec2,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"

// A material and its light in two shaders.
//
// A card keeps only the last few thousand instructions of a program at hand:
// about 2,900 on one from 2018, three times that on one from 2022. A longer
// shader is fetched again and again for every group of pixels, and then all of
// it runs at a half or a quarter of its speed, however little it does. A long
// material together with the light is beyond that. Each by itself need not be.
//
// So the material is worked out first and writes down what it has to say to
// the light: colour, occlusion, the direction it faces, how rough and how much
// of a metal it is. The light is the same material once more, with all of its
// own ways to answer light. Only what it would have worked out comes from the
// record.
//
//   const record=materialRecord('ground')
//   draw materials made by record.write(material,own) into record.target
//   with the layout record.layout
//   then the same shapes with record.light(material,own,{at,here})
//
// own: what each of the two has in place of the material's. at: the pixel to
// read. here: pairs of nodes, what the light has to find in the place of what,
// as positions. Its mesh brings no attributes but its corners.
//
// A material whose light needs more than that says so with a list `carried`:
// pairs of a node and how to keep it, 'unit' (0 to 1, sixteen bits), 'half'
// (a number of sixteen bits) or 'direction' (thirty-two bits). There is room
// for sixty-four bits. A node that is not in the list is worked out again in
// the light: nothing is wrong then, but its shader grows.
export const RECORD_BYTES=24

const packDirection=wgslFn(`
fn packDirection(n: vec3f) -> u32 {
  // Folded onto a square.
  let m=n/max(abs(n.x)+abs(n.y)+abs(n.z),1e-30);
  let folded=(vec2f(1)-abs(m.yx))*select(vec2f(-1),vec2f(1),m.xy>=vec2f(0));
  return pack2x16snorm(select(m.xy,folded,m.z<0.0));
}`)
const unpackDirection=wgslFn(`
fn unpackDirection(packed: u32) -> vec3f {
  let p=unpack2x16snorm(packed);
  let z=1.0-abs(p.x)-abs(p.y);
  let q=select(p,(vec2f(1)-abs(p.yx))*select(vec2f(-1),vec2f(1),p>=vec2f(0)),z<0.0);
  return normalize(vec3f(q,z));
}`)

// Three's own clone leaves out what a material has beyond its class, as the
// light of ice and skin: functions and nodes that somebody gave it.
export function wholeClone(material,own={}){
  const made=material.clone()
  for(const key of Object.keys(material)){
    if(key[0]==='_'||key==='uuid'||key==='userData')continue
    const value=material[key]
    if(typeof value==='function'||!(key in made))made[key]=value
  }
  return Object.assign(made,own)
}

// Two words for what is carried: [word, half of it] for each.
const SIZE={unit:1,half:1,direction:2}
export function placesOf(carried=[]){
  let used=0
  return carried.map(([,kind])=>{
    const size=SIZE[kind]
    if(!size)throw RangeError('Carry a unit, a half or a direction')
    if(size===2)used+=used%2
    const at=used
    used+=size
    if(used>4)throw RangeError('A record carries sixty-four bits beyond the usual')
    return [at>>1,at%2]
  })
}
function packed(carried){
  const words=[null,null],halves=[[],[]],places=placesOf(carried)
  carried.forEach(([node,kind],i)=>{
    const [word,part]=places[i]
    if(kind==='direction')words[word]=packDirection({n:node})
    else halves[word][part]=[node,kind]
  })
  return words.map((whole,w)=>{
    if(whole)return whole
    const [a,b]=halves[w],one=([node,kind],part)=>(kind==='unit'?packUnorm2x16:packHalf2x16)(part?vec2(0,node):vec2(node,0))
    if(a&&b&&a[1]===b[1])return (a[1]==='unit'?packUnorm2x16:packHalf2x16)(vec2(a[0],b[0]))
    return a&&b?one(a,0).bitOr(one(b,1)):a?one(a,0):b?one(b,1):0
  })
}
function unpacked(carried,record){
  const places=placesOf(carried)
  return carried.map(([node,kind],i)=>{
    const [word,part]=places[i],from=word?record.w:record.z
    const pair=kind==='direction'?unpackDirection({packed:from}):kind==='unit'?unpackUnorm2x16(from):unpackHalf2x16(from)
    return [node,kind==='direction'?pair:part?pair.y:pair.x]
  })
}

export function materialRecord(name='surface'){
  const target=new RenderTarget(1,1,{count:2,type:HalfFloatType,magFilter:NearestFilter,minFilter:NearestFilter,depthBuffer:false})
  const [colour,surface]=target.textures
  colour.name='colour'
  surface.name='surface'
  surface.type=UnsignedIntType
  surface.format=RGBAIntegerFormat
  return {target,
    // What every draw into the record has in common.
    layout:mrt({colour:vec4(diffuseColor.rgb,ambientOcclusion),surface:vec4(0)}),
    write(material,own={}){
      const [first,second]=packed(material.carried??[])
      const made=wholeClone(material,{lights:false,fog:false,aoNode:material.aoNode??(material.aoMap?null:float(1)),
        mrtNode:mrt({surface:uvec4(packDirection({n:normalView}),packUnorm2x16(vec2(roughness,metalness)),first,second)}),...own})
      made.name=name+' material'
      return made
    },
    light(material,own={},{at,here=[]}){
      const said=textureLoad(colour,at),record=textureLoad(surface,at),shine=unpackUnorm2x16(record.y)
      // What can never be a metal need not be asked, and costs no light.
      const metal=material.metalnessNode||material.metalnessMap||material.metalness!==0
      // How far the shape bends within a pixel is in the roughness already.
      const flat=[normalViewGeometry,vec3(0,0,1)]
      const made=wholeClone(material,{colorNode:said.rgb,aoNode:said.a,normalNode:unpackDirection({packed:record.x}),
        roughnessNode:shine.x,metalnessNode:metal?shine.y:float(0),
        map:null,aoMap:null,normalMap:null,bumpMap:null,roughnessMap:null,metalnessMap:null,
        contextNode:overrideNodes([flat,...here,...unpacked(material.carried??[],record)],null,'fragment'),...own})
      made.name=name+' light'
      return made
    },
    get bytes(){return target.width*target.height*RECORD_BYTES},
    dispose:()=>target.dispose()}
}
