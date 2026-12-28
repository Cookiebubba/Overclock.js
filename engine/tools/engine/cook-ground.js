// Cooks a set of tiling ground materials (rock, scree, grass, snow...)
// into two BC7 array textures with full mip chains, one layer a
// material, for the landscape's detail material (src/landscape/ground.js).
//
//   colour.bin  rgb: albedo (sRGB), a: height of the surface (0..1)
//   detail.bin  r, g: tangent normal x, y (OpenGL: y up in the picture),
//               b: roughness, a: ambient occlusion
//
// and ground.json: the materials in order (a control page names them by
// this index), each with its name, the metres one repeat covers and its
// mean albedo (what the far colour is compared with).
//
// materials: [{name, metres, albedo, normal, rough, height, ao}] where
// each map is RGBA bytes of size x size (missing maps: rough 1, height
// .5, ao 1, normal flat).
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {hostEncoder} from './bc7-host.js'
import {encodeBC7} from './bc7.js'

const toLinear=new Float32Array(256).map((_,v)=>{const c=v/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4})
const toSrgb=c=>Math.round(255*(c<=.0031308?c*12.92:1.055*c**(1/2.4)-.055))

// The next level down: each texel the mean of four. `srgb`: the first three channels are averaged in linear light.
function halve(src,size,srgb){
  const n=size/2,out=new Uint8Array(n*n*4)
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const a=(2*j*size+2*i)*4,b=a+size*4,o=(j*n+i)*4
    for(let c=0;c<4;c++){
      if(srgb&&c<3)out[o+c]=toSrgb((toLinear[src[a+c]]+toLinear[src[a+4+c]]+toLinear[src[b+c]]+toLinear[src[b+4+c]])/4)
      else out[o+c]=(src[a+c]+src[a+4+c]+src[b+c]+src[b+4+c]+2)>>2
    }
  }
  return out
}

export function cookGround({out,materials,size=1024,log=()=>{}}){
  if(size&(size-1))throw Error('The material size must be a power of two')
  if(materials.length<2||materials.length>32)throw Error('A ground set holds 2 to 32 materials')
  const wasm=hostEncoder('wasm'),px=size*size
  const encode=(levels,side,material)=>wasm(levels.map(levelData=>({levelData})),side,side,material)??levels.map((l,k)=>encodeBC7(l,side>>k,side>>k,material))
  const chains={colour:[],detail:[]},list=[]
  for(const m of materials){
    const colour=new Uint8Array(px*4),detail=new Uint8Array(px*4),mean=[0,0,0]
    for(const map of ['albedo','normal','rough','height','ao'])if(m[map]&&m[map].length!==px*4)throw Error(`${m.name}: ${map} is not ${size} x ${size} RGBA`)
    for(let k=0;k<px;k++){
      const o=k*4
      for(let c=0;c<3;c++){colour[o+c]=m.albedo[o+c];mean[c]+=toLinear[m.albedo[o+c]]}
      colour[o+3]=m.height?m.height[o]:128
      detail[o]=m.normal?m.normal[o]:128;detail[o+1]=m.normal?m.normal[o+1]:128
      detail[o+2]=m.rough?m.rough[o]:255;detail[o+3]=m.ao?m.ao[o]:255
    }
    // Heights use the whole range, so two materials blend by their relief and not by how each was exposed.
    if(m.height){
      let lo=255,hi=0
      for(let k=3;k<px*4;k+=4){if(colour[k]<lo)lo=colour[k];if(colour[k]>hi)hi=colour[k]}
      if(hi>lo)for(let k=3;k<px*4;k+=4)colour[k]=Math.round((colour[k]-lo)*255/(hi-lo))
    }
    const levelsOf=(top,srgb)=>{const l=[top];for(let s=size;s>4;s>>=1)l.push(halve(l.at(-1),s,srgb));return l}
    chains.colour.push(encode(levelsOf(colour,true),size,false))
    chains.detail.push(encode(levelsOf(detail,false),size,true))
    list.push({name:m.name,metres:m.metres,mean:mean.map(v=>+(v/px).toFixed(4)),...(m.cliff?{cliff:true}:{})})
    log(m.name)
  }
  mkdirSync(out,{recursive:true})
  const manifest={version:1,size,materials:list,textures:{}}
  for(const [name,format] of [['colour','bc7-srgb'],['detail','bc7']]){
    // Level by level, every material's blocks one after the other: the order an array texture is filled in.
    const parts=[],levels=[]
    let offset=0
    for(let l=0;l<chains[name][0].length;l++){
      let length=0
      for(const chain of chains[name]){parts.push(chain[l]);length+=chain[l].length}
      levels.push([offset,length]);offset+=length
    }
    writeFileSync(join(out,name+'.bin'),Buffer.concat(parts))
    manifest.textures[name]={file:name+'.bin',format,levels}
  }
  writeFileSync(join(out,'ground.json'),JSON.stringify(manifest))
  return {materials:list.length,bytes:Object.values(manifest.textures).reduce((a,t)=>a+t.levels.at(-1)[0]+t.levels.at(-1)[1],0)}
}
