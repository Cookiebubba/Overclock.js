// What the files of a surface are, and how deep the surface really is.
// Nothing here touches the graphics card: the same code runs in a page, in
// a build step and in a test.

// Every value a surface can have, and what it is where nothing is given.
// tone: a colour as people see it, kept as sRGB. size: how many numbers.
export const CHANNELS={
  colour:{size:3,tone:true,base:[1,1,1]},normal:{size:2,base:[0,0]},height:{size:1,base:[0]},roughness:{size:1,base:[1]},
  ao:{size:1,base:[1]},metal:{size:1,base:[0]},opacity:{size:1,base:[1]},glow:{size:3,tone:true,base:[0,0,0]},
  // Light that comes through (leaves, snow, wax), and how thick it is there.
  through:{size:1,base:[0]},thickness:{size:1,base:[1]},
  clearcoat:{size:1,base:[0]},clearcoatRoughness:{size:1,base:[0]},sheen:{size:3,tone:true,base:[0,0,0]},sheenRoughness:{size:1,base:[1]},
  // Brushed: a direction as two numbers from -1 to 1, and how strongly.
  brushed:{size:3,base:[1,0,0]},specular:{size:1,base:[1]},
  // A thin clear film, as oil on water: whether it is there, and how many
  // thousandths of a millimetre it is thick.
  film:{size:1,base:[0]},filmThickness:{size:1,base:[.4]},
  flow:{size:2,base:[0,0]},
  // Full 3D displacement, in metres: along the picture's right, up it (or down
  // it with y:'down', as in normal maps) and out of the surface. A file that
  // holds it in other units, or around a middle grey, says so with scale and
  // bias.
  shift:{size:3,base:[0,0,0]},
}

// name in a file, and what it holds: where the channels of the file go.
const one=(to,from='r',more)=>[{to,from,...more}]
const HOLDS={
  colour:[{to:'colour',from:'rgb'}],
  normal:[{to:'normal',from:'rg'}],normaldx:[{to:'normal',from:'rg',down:true}],
  height:one('height'),roughness:one('roughness'),gloss:one('roughness','r',{invert:true}),
  ao:one('ao'),metal:one('metal'),opacity:one('opacity'),glow:[{to:'glow',from:'rgb'}],
  through:one('through'),thickness:one('thickness'),clearcoat:one('clearcoat'),clearcoatRoughness:one('clearcoatRoughness'),
  sheen:[{to:'sheen',from:'rgb'}],specular:one('specular'),film:one('film'),filmThickness:one('filmThickness'),
  brushed:[{to:'brushed',from:'rgb'}],flow:[{to:'flow',from:'rg'}],shift:[{to:'shift',from:'rgb'}],
  // Several in one file: Poly Haven's arm and Unreal's orm, glTF's, Unity's.
  orm:[{to:'ao',from:'r'},{to:'roughness',from:'g'},{to:'metal',from:'b'}],
  rma:[{to:'roughness',from:'r'},{to:'metal',from:'g'},{to:'ao',from:'b'}],
  mra:[{to:'metal',from:'r'},{to:'roughness',from:'g'},{to:'ao',from:'b'}],
  metalrough:[{to:'roughness',from:'g'},{to:'metal',from:'b'}],
  unitymask:[{to:'metal',from:'r'},{to:'ao',from:'g'},{to:'roughness',from:'a',invert:true}],
  metalsmooth:[{to:'metal',from:'r'},{to:'roughness',from:'a',invert:true}],
}
const NAMES={
  colour:'diff diffuse col color colour albedo alb basecolor basecolour basemap bc',
  normal:'norgl normalgl normalogl nor normal nrm norm nml normalmap',normaldx:'nordx normaldx',
  height:'disp displacement height heightmap hgt bump parallax',
  roughness:'rough roughness rgh',gloss:'gloss glossiness smooth smoothness',
  ao:'ao ambientocclusion occlusion occ mixedao cavity',metal:'metal metallic metalness mtl metalic',
  opacity:'opacity alpha transparency opac',glow:'emissive emission emit glow illumination selfillum',
  through:'translucency translucent sss subsurface scattering scatter',thickness:'thickness',
  clearcoat:'clearcoat coat',clearcoatRoughness:'clearcoatroughness coatroughness',sheen:'sheen fuzz sheencolor',
  specular:'spec specular specularlevel reflection',film:'iridescence thinfilm',filmThickness:'iridescencethickness',
  brushed:'aniso anisotropy',flow:'flow flowmap',shift:'vdm vectordisplacement vdisp vectordisp',
  orm:'arm orm aorm occlusionroughnessmetallic occlusionroughnessmetalness aoroughnessmetallic',rma:'rma',mra:'mra',
  metalrough:'metallicroughness metalroughness metalnessroughness',unitymask:'maskmap',metalsmooth:'metallicsmoothness metallicsmooth',
}
const KIND=new Map(Object.entries(NAMES).flatMap(([kind,names])=>names.split(' ').map(n=>[n,kind])))
const NOISE=/^(\d+k?|\d+x\d+|tga|png|jpe?g|exr|tiff?|webp|ktx2|tex|t|map|texture|lod\d|var\d+|v\d+|gl|dx|ogl|opengl|directx)$/

// What a file holds, by its name: 'rock_wall_nor_gl_2k.jpg' is a normal map
// with y up. Reads the words from the end, where every library puts them,
// and the longest name first. Null where the name says nothing.
export function recognise(file){
  const stem=String(file).split(/[?#]/)[0].split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i,'')
  const words=stem.replace(/([a-z])([A-Z])/g,'$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g,'$1_$2').split(/[^A-Za-z0-9]+/).filter(Boolean).map(w=>w.toLowerCase())
  for(let end=words.length;end>0;end--){
    for(let from=Math.max(0,end-4);from<end;from++){
      const kind=KIND.get(words.slice(from,end).join(''))
      if(kind){
        const next=words[end]
        return kind==='normal'&&/^(dx|directx)$/.test(next??'')?'normaldx':kind
      }
    }
    if(!NOISE.test(words[end-1]))break
  }
  return null
}

// The files of one surface, in any order, as {channel: source}. A file that
// says one thing alone wins over a packed one. A surface can also be given
// channel by channel:
//   {colour:'a.jpg', normal:{file:'n.png',y:'down'}, roughness:{file:'orm.png',from:'g'}, metal:0}
// A number or a list of numbers stands for the whole surface.
export function sourcesOf(maps){
  const out={},put=(channel,source,weak)=>{if(!out[channel]||out[channel].weak&&!weak)out[channel]={...source,...weak?{weak}:{}}}
  if(Array.isArray(maps)){
    const unknown=[]
    for(const file of maps){
      const name=typeof file==='string'?file:file.name??file.file,kind=recognise(name)
      if(!kind){unknown.push(name);continue}
      const holds=HOLDS[kind]
      for(const {to,...how} of holds)put(to,{file,...how},holds.length>1)
    }
    if(unknown.length)throw Error(`Can't tell what these maps are: ${unknown.join(', ')}. Name them, like {colour:'${unknown[0]}'}`)
  }else for(const [key,value] of Object.entries(maps??{})){
    if(value==null)continue
    const kind=CHANNELS[key]?key:KIND.get(key.toLowerCase().replace(/[^a-z0-9]/g,''))
    if(!kind)throw Error(`Unknown map "${key}". Known: ${Object.keys(CHANNELS).join(', ')}, orm, unitymask`)
    if(typeof value==='number'||Array.isArray(value)){
      const {size}=CHANNELS[kind]??{},list=[value].flat()
      if(!size||list.length!==size&&list.length!==1)throw Error(`"${key}" takes ${size??'a file'}${size?' number(s)':''}`)
      put(kind,{value:size>1&&list.length===1?Array(size).fill(list[0]):list})
      continue
    }
    const given=typeof value==='object'&&!isPicture(value)?value:{file:value},holds=HOLDS[kind]
    const {y,...rest}=given
    for(const {to,...how} of holds)put(to,{...how,...rest,...y?{down:y==='down'}:{}},holds.length>1)
  }
  for(const s of Object.values(out))delete s.weak
  return out
}
export const isPicture=v=>typeof v==='string'||v?.isTexture===true||typeof ImageBitmap!=='undefined'&&v instanceof ImageBitmap||
  typeof Blob!=='undefined'&&v instanceof Blob||typeof HTMLImageElement!=='undefined'&&v instanceof HTMLImageElement||typeof HTMLCanvasElement!=='undefined'&&v instanceof HTMLCanvasElement||v?.pixels!=null

// The maps of a material that came with a model (GLTFLoader's Standard and
// Physical materials, or any with the same names), its factors with them.
export function mapsOfMaterial(m){
  const out={},of=(channel,map,from,more)=>{if(map)out[channel]={file:map,from,...more}}
  const lin=c=>c?[c.r,c.g,c.b]:null
  of('colour',m.map,'rgb',{scale:lin(m.color)});if(!m.map&&m.color)out.colour=lin(m.color)
  if(m.normalMap)of('normal',m.normalMap,'rg',{scale:m.normalScale?[m.normalScale.x,m.normalScale.y]:null})
  else if(m.bumpMap)of('height',m.bumpMap,'r')
  if(m.displacementMap){of('height',m.displacementMap,'r');out.depth=m.displacementScale;out.middle=-m.displacementBias/(m.displacementScale||1)}
  if(m.roughnessMap)of('roughness',m.roughnessMap,'g',{scale:m.roughness});else if(m.roughness!=null)out.roughness=m.roughness
  if(m.metalnessMap)of('metal',m.metalnessMap,'b',{scale:m.metalness});else if(m.metalness)out.metal=m.metalness
  of('ao',m.aoMap,'r')
  if(m.map&&(m.alphaTest>0||m.transparent))of('opacity',m.map,'a',{scale:m.opacity})
  const glow=lin(m.emissive)?.map(v=>v*(m.emissiveIntensity??1))
  if(m.emissiveMap)of('glow',m.emissiveMap,'rgb',{scale:glow});else if(glow?.some(v=>v>0))out.glow=glow
  if(m.clearcoatMap)of('clearcoat',m.clearcoatMap,'r',{scale:m.clearcoat});else if(m.clearcoat)out.clearcoat=m.clearcoat
  if(m.clearcoatRoughnessMap)of('clearcoatRoughness',m.clearcoatRoughnessMap,'g',{scale:m.clearcoatRoughness});else if(m.clearcoatRoughness)out.clearcoatRoughness=m.clearcoatRoughness
  if(m.sheen){
    if(m.sheenColorMap)of('sheen',m.sheenColorMap,'rgb',{scale:lin(m.sheenColor)});else out.sheen=lin(m.sheenColor)
    if(m.sheenRoughnessMap)of('sheenRoughness',m.sheenRoughnessMap,'a',{scale:m.sheenRoughness});else out.sheenRoughness=m.sheenRoughness
  }
  if(m.anisotropy)out.brushed=m.anisotropyMap?{file:m.anisotropyMap,from:'rgb',scale:[1,1,m.anisotropy],turn:m.anisotropyRotation}:[Math.cos(m.anisotropyRotation??0),Math.sin(m.anisotropyRotation??0),m.anisotropy]
  if(m.iridescence){
    if(m.iridescenceMap)of('film',m.iridescenceMap,'r',{scale:m.iridescence});else out.film=m.iridescence
    const thin=(m.iridescenceThicknessMinimum??m.iridescenceThicknessRange?.[0]??100)/1000,thick=(m.iridescenceThicknessMaximum??m.iridescenceThicknessRange?.[1]??400)/1000
    if(m.iridescenceThicknessMap)of('filmThickness',m.iridescenceThicknessMap,'g',{scale:thick-thin,bias:thin});else out.filmThickness=thick
  }
  // How much it mirrors when looked at straight, beside the usual .04.
  const mirrors=(m.specularIntensity??1)*(((m.ior??1.5)-1)/((m.ior??1.5)+1))**2/.04
  if(m.specularIntensityMap)of('specular',m.specularIntensityMap,'a',{scale:mirrors});else if(Math.abs(mirrors-1)>.01)out.specular=mirrors
  return out
}

// How deep a surface is, in metres, from the two maps a scan always has: its
// normal map says how steep it is everywhere, its height map how high in
// units nobody wrote down. The depth that makes one the slope of the other
// is the real one. `match` says how well they agree (1: perfectly, under
// about .3: the height map belongs to something else and is no use).
//
// height: numbers 0 to 1, row by row. slopes: pairs, metres per metre along
// the picture's right and its up. size: metres the picture is wide and high.
// Compares over `reach` pixels, where neither rounding nor blur decides.
export function fitDepth(height,slopes,w,h,size,{reach=2}={}){
  const [mx,my]=[size[0]/w,size[1]/h],at=(x,y)=>((y+h)%h)*w+(x+w)%w
  let hh=0,hs=0,ss=0
  // Both blurred the same way: slopes over a square of 2 reach, the height's
  // difference across it.
  const box=(x,y,k)=>{
    let s=0
    for(let j=-reach;j<=reach;j++)for(let i=-reach;i<=reach;i++)s+=slopes[at(x+i,y+j)*2+k]
    return s/(2*reach+1)**2
  }
  const edge=(x,y,dx,dy)=>{
    let a=0,b=0
    for(let k=-reach;k<=reach;k++){
      const px=dy?k:0,py=dx?k:0
      a+=height[at(x+dx*(reach+1)+px,y+dy*(reach+1)+py)]+height[at(x+dx*reach+px,y+dy*reach+py)]
      b+=height[at(x-dx*(reach+1)+px,y-dy*(reach+1)+py)]+height[at(x-dx*reach+px,y-dy*reach+py)]
    }
    return (a-b)/2/(2*reach+1)/(2*reach+1)
  }
  const step=Math.max(1,Math.round(Math.max(w,h)/340))
  for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){
    // Rows go down the picture, slopes along y go up it.
    const gx=edge(x,y,1,0)/mx,gy=-edge(x,y,0,1)/my,sx=box(x,y,0),sy=box(x,y,1)
    hh+=gx*gx+gy*gy;hs+=gx*sx+gy*sy;ss+=sx*sx+sy*sy
  }
  if(!(hh>0)||!(ss>0))return {depth:0,match:0}
  return {depth:Math.max(0,hs/hh),match:hs/Math.sqrt(hh*ss)}
}

// How much of a surface lies below each height, as the heights below which
// 0, 1/n, 2/n .. all of it lies. So "cover 40 percent" can be asked for.
export function quantiles(values,n=16){
  const sorted=Float32Array.from(values).sort(),out=[]
  for(let i=0;i<=n;i++)out.push(sorted[Math.min(sorted.length-1,Math.round(i/n*(sorted.length-1)))])
  return out
}
