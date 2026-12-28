import {keptTask} from '../kept-answers.js'
import {Box3,Matrix3,Matrix4,MeshStandardMaterial,Quaternion,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {positionWorld,smoothstep} from "../../node_modules/three/build/three.tsl.js"
import {detailRadius} from '../render/detail.js'
import {sunShadow} from '../render/sun-coverage.js'
import {perRender} from '../render/per-render.js'
import {leafMaterial} from '../render/leaf.js'
import {surfaceGather} from '../render/surface-gather.js'
import {hidePlantCutout} from '../render/plant-cutout.js'
import {stipple} from '../render/stipple.js'
import {plantPopulation} from '../plant-stand.js'
import {treeStride} from './forest.js'
import {hash} from './noise.js'
import {sprayPlans,sprayLibrary} from './spray-library.js'
import {sprayAnchors,sprayQuads,joinLeaders} from './spray-anchors.js'
import {pairedShoots,extendBranches} from './spray-twigs.js'
import {exposedSprays} from './spray-shelter.js'

// Pack the corresponding geometry once, shared by all instances and
// every shape of this tree. Each cell includes the edge of the source
// sheet, and the largest extent of any of its replacement shapes.
function partition(anchors,height,radius){
  const side=Math.max(.24,height*.046),bins=new Map(),bounds=new Box3()
  let extent=0
  for(const [index,o] of anchors.entries()){
    const {joint:p,end,across}=o
    const key=Math.floor(p.x/side)+','+Math.floor(p.y/side)+','+Math.floor(p.z/side)
    if(!bins.has(key))bins.set(key,{key,box:new Box3(),extent:0,members:[]})
    const bin=bins.get(key)
    const size=Math.max(o.extent,radius*Math.max(p.distanceTo(end),across.length()))
    bin.box.expandByPoint(p)
    bin.extent=Math.max(bin.extent,size)
    extent=Math.max(extent,size)
    bin.members.push({...o,index})
  }
  for(const bin of bins.values())bounds.union(bin.box)
  return {height,bounds,extent,bins:[...bins.values()]}
}

// Decompose after applying the host tree's nonuniform spread. This uses
// the same order as plantPopulation (scale, heading, then tilt). Preserve
// each joint exactly and keep the end on the original axis.
const up=new Vector3(0,1,0)
function sprayPlacement(o,transform,choice,seed){
  const root=o.joint.clone().applyMatrix4(transform)
  const axis=o.end.clone().applyMatrix4(transform).sub(root)
  const side=o.across.clone().applyMatrix3(choice.linear)
  const length=axis.length(),width=side.length()
  axis.normalize()
  side.applyQuaternion(new Quaternion().setFromUnitVectors(axis,up))
  const rotation=(hash(o.index,seed,743)/4294967296-.5)*.47
  const yaw=Math.atan2(-side.z,side.x)+rotation
  const girth=Math.min(width/length,1.7)
  const size=Math.sqrt(width*length)
  const form=choice.styles.get(o.style)
  const model=form[size<.225?0:size<.477?1:2]
  const tint=.73+.54*hash(o.index,seed,985)/4294967296
  return {id:choice.id+'/'+o.index,model,position:root.toArray(),scale:length,girth,
    depth:Math.sqrt(girth)*(.77+.43*hash(o.index,seed,746)/4294967296),yaw,up:axis.toArray(),
    reach:choice.far+choice.radii[model]*Math.max(length,width)*1.21+.002,
    tint:[tint*(.95+choice.tone*.18),tint,.97*tint+.12*(1-choice.tone)]}
}

// Start alongside the tree downloads. The worker owns all temporary
// arrays and transfers just the finished geometry and texture levels.
export async function prepareSprays(source,settings,spawn){
  const {recipe}=sprayPlans(source,settings)
  if(!recipe.atlases.length)return null
  return (await keptTask(spawn??(()=>new Worker(new URL('./spray-worker.js',import.meta.url),{type:'module'})),recipe)).library
}

// A small neighbourhood of attachments follows the eye through the
// already resident forest pages. Reuse unchanged cells on every pass,
// even when an unrelated page arrives on the far side of the forest.
function localCells(population,focus,trees,forms,far,size){
  const transform=new Matrix4(),inverse=new Matrix4(),linear=new Matrix3()
  const centre=new Vector3(),local=new Vector3(),v=new Vector3()
  const step=.42,guard=far+Math.sqrt(3)*step*.5+.01
  const choice={...forms,linear,far}
  let current=new Map(),pages
  function update(eye,active,detail){
    const moved=!focus.equals(eye)
    focus.copy(eye)
    v.copy(eye).divideScalar(step).round().multiplyScalar(step)
    const walked=moved&&'walked'
    if(pages===active&&centre.equals(v))return walked
    pages=active
    centre.copy(v)
    const next=new Map()
    let changed=false
    for(const {page} of pages.values()){
      const {data:a}=page
      // Trees reach much further than sprays. No crown is this wide.
      if(Math.max(Math.abs((page.x+.5)*size-centre.x),Math.abs((page.z+.5)*size-centre.z))>size*.5+far+30)continue
      for(let i=0;i<a.length;i+=treeStride){
        const tree=trees[a[i+6]]
        if(!tree)continue
        const x=a[i],y=a[i+1],z=a[i+2],height=a[i+3],girth=a[i+5],scale=height/tree.height
        const distance=(centre.x-x)**2+(centre.y-y)**2+(centre.z-z)**2
        const {minimum,maximum,ratio}=detail
        const reach=Math.min(maximum,Math.max(minimum,height*ratio))
        if(distance>(reach+step)**2)continue
        const outer=scale*Math.max(1,girth),inner=scale*Math.min(1,girth)
        if((centre.x-x)**2+(centre.z-z)**2>(tree.spread*scale*girth+tree.extent*outer+guard)**2)continue
        transform.makeRotationY(a[i+4]*2*Math.PI).scale(v.set(girth*scale,scale,girth*scale)).setPosition(x,y,z)
        local.copy(centre).applyMatrix4(inverse.copy(transform).invert())
        // Nonuniform scale can swing the tips across an axis. Bound
        // the world-space length by the larger scale, then measure
        // the safest possible distance to a joint by the smaller one.
        if(tree.bounds.distanceToPoint(local)*inner>guard+tree.extent*outer)continue
        linear.setFromMatrix4(transform)
        choice.id=page.key+'/'+i/treeStride
        choice.tone=a[i+7]
        const seed=hash(Math.floor(x*100),Math.floor(z*100),4318)
        for(const {key,box,extent,members} of tree.bins){
          if(box.distanceToPoint(local)*inner>guard+extent*outer)continue
          const id=choice.id+'/'+key
          let cell=current.get(id)
          if(cell?.page!==page){
            const rows=members.map(o=>sprayPlacement(o,transform,choice,seed))
            cell={page,token:population.prepare(rows)}
            changed=true
          }
          next.set(id,cell)
        }
      }
    }
    if(!changed&&next.size===current.size)return walked
    const news=population.replace(Array.from(next.values(),c=>c.token))
    current=next
    return news.length?news:walked
  }
  return update
}

// Cut over in the same band of world space for the eye, reflected
// scene and sun. The pixel threshold is complementary in both draws.
// The field and the distant atlas keep the complete original canopy.
export function sprayRegion(source,models,settings,options){
  const {renderer,camera,sun,skyView}=options
  const {near=1.22,fade=1.2}=settings
  if(!Number.isFinite(near)||near<=0||!Number.isFinite(fade)||fade<=0)
    throw RangeError('Invalid spray settings')
  const book=sprayPlans(source,settings)
  if(!book.plans.length)return null
  const joined=[]
  let keptLeaders=0
  const anchors=models.map((model,i)=>{
    const plan=book.layout[i]
    if(!plan)return null
    const {asset}=source.models[i]
    const pixels=plan.quads?.[asset],trim=plan.trim?.[asset]
    if(trim!==undefined&&(!pixels||!Number.isFinite(trim)||trim<0||trim>1))
      throw RangeError('Spray trimming requires quads and a fraction in 0..1')
    if(pixels!==undefined&&(!Number.isFinite(pixels)||pixels<=0||model.levels.length!==3||
       model.detail?.thresholds?.length!==2||
       pixels>=model.detail.thresholds[0]||model.levels[1]?.filter(p=>p.material.alphaTest>0).length!==1))
      throw RangeError('Expected a middle spray level and a smaller pixel threshold')
    const flat=pixels?{corners:[]}:null
    const rule=plan.twigs?.[asset],shoots=rule===undefined?null:[]
    if(shoots&&(!model.levels[0].some(p=>p.stem)||
      model.levels.slice(0,pixels?2:1).some(parts=>parts.filter(p=>p.branch).length!==1)))
      throw RangeError('Spray twigs need a trunk and one branch mesh per sheet level')
    const leaders=plan.joinLeaders?.includes(asset)?[]:null
    const list=sprayAnchors(model.levels[0],plan,flat,shoots,leaders)
    let sheets
    if(leaders){
      const fine=model.levels[0].find(p=>p.material.alphaTest>0)
      sheets=joinLeaders(fine.geometry,leaders)
      joined.push(sheets)
      if(flat?.exact)keptLeaders+=leaders.length
    }
    const twigs=shoots?pairedShoots(shoots,rule):[]
    return {plan,pixels,flat,list,trim,twigs,sheets}
  })
  const focus=new Vector3()
  const material=leafMaterial(new MeshStandardMaterial({roughness:.69,vertexColors:true}),
    {filter:[.5,.66,.38],indirect:true})
  material.name='Conifer sprays'
  if(skyView)material.aoNode=skyView.pow(1.5)
  surfaceGather(material,.62,{filter:'linear'})
  const forms=sprayLibrary(book,material,options.library)
  const interior=options.solid===false?null:material.clone()
  if(interior)for(const model of forms.models){
    model.interior=near
    for(const [part] of model.levels)part.interior=interior
  }
  // Let the complete original foliage cast in sun views where a
  // typical needle spans fewer than two texels. The close map sees
  // the real sprays. A reference holds them in every projection.
  const needle=settings.needle??.021
  function includeView(c){
    const shadow=sunShadow(sun,c)
    if(!shadow)return true
    if(objects.full)return true
    const pixels=shadow.mapSize.y*Math.abs(c.projectionMatrix.elements[5])*.5
    return pixels*needle>=2
  }
  const inner=Math.max(detailRadius(renderer,'sprays'),near),far=inner+fade
  const objects=plantPopulation(forms.models,{...options,focus,track:true,system:'sprays',capacity:64,includeView,
    clipRadius:options.clipSprays?far:0})
  if(far>source.radius)throw RangeError('Sprays extend outside the forest region')
  const range=positionWorld.sub(perRender(focus)).length()
  // The needles of the crown take the pixels that the sprays leave. Which ones
  // changes from picture to picture while a view keeps a history, or the
  // pattern stands on every spruce five metres away.
  const dither=stipple()
  const active=perRender(1).onRenderUpdate(f=>Number(includeView(f.camera)))
  const close=smoothstep(inner,far,range).lessThanEqual(dither).and(range.lessThan(far)).and(active.greaterThan(0))
  material.maskNode=material.maskShadowNode=close
  const radius=Math.max(...forms.radii)*1.21
  const trees=anchors.map((a,i)=>{
    if(!a)return null
    const tree=partition(a.list,models[i].height,radius)
    const {min,max}=tree.bounds
    tree.spread=Math.hypot(Math.max(-min.x,max.x),Math.max(-min.z,max.z))
    return tree
  })
  const wood=settings.wood
  if(wood&&(!Array.isArray(wood)||wood.length!==3||!wood.every(c=>Number.isFinite(c)&&c>=0&&c<=1)))
    throw RangeError('Invalid branch colour')
  const {maps}=forms
  function visible(p,atlas,fit){
    if(p.material.alphaTest>0){
      const material=hidePlantCutout(p.material.clone(),close,{map:atlas?.map,fit,shadowAlpha:atlas?.shadowAlpha})
      if(atlas){
        material.normalMap=atlas.normalMap
        material.normalScale.multiplyScalar(atlas.relief)
      }
      return {...p,material}
    }
    // Optional base-map multiplier in place of baked shadow and AO.
    if(p.branch&&wood){
      const material=p.material.clone()
      material.vertexColors=false
      material.color.fromArray(wood)
      return {...p,material}
    }
    return p
  }
  const quads=[],extensions=[]
  let trimmed=0,twigCount=0
  const live=models.map((model,i)=>{
    if(!trees[i])return model
    const {plan,pixels,flat,trim,twigs,sheets}=anchors[i],atlas=maps.get(plan)
    twigCount+=twigs.length
    const stops=atlas&&plan.cutouts?.[source.models[i].asset]
    const fit=stops&&{...stops,height:model.height}
    const original=(pixels||sheets)&&model.levels[0].find(p=>p.material.alphaTest>0)
    const fine=sheets?{...original,geometry:sheets}:original
    const levels=model.levels.map((parts,level)=>parts.map(p=>{
      if(twigs.length&&p.branch&&(!level||pixels&&level===1)){
        const geometry=extendBranches(p.geometry,twigs)
        extensions.push(geometry)
        return visible({...p,geometry})
      }
      if(!level)return visible(p===original?fine:p,atlas,fit)
      if(!pixels||level!==1||!(p.material.alphaTest>0))return visible(p)
      const {corners}=flat
      const middle=flat.exact?fine:original
      const {position}=middle.geometry.attributes
      const kept=trim?exposedSprays(position,corners,model.height,trim):corners
      trimmed+=(corners.length-kept.length)/4
      const geometry=sprayQuads(middle.geometry,flat,kept)
      quads.push(geometry)
      return visible({...middle,geometry},atlas,fit)
    }))
    if(!pixels)return {...model,levels}
    // Only the eye and reflections hold the middle mesh for longer.
    // Preserve the original sun thresholds even if they were implicit.
    const {thresholds,shadowThresholds=thresholds}=model.detail
    const detail={...model.detail,thresholds:[thresholds[0],pixels],shadowThresholds}
    return {...model,levels,detail}
  })
  const update=localCells(objects,focus,trees,forms,far,source.size)
  objects.group.name='Conifer sprays'
  const {shadows}=objects
  const imprints=[...maps.values()].map(({map})=>[map.image.width,map.image.height])
  const measure=()=>({inner,far,imprints,eye:objects.selection(camera,true),shadows:shadows()})
  return {models:live,object:objects.group,update,far,measure,
    stats:()=>({...objects.stats(),inner,far,imprints,quads:quads.length,trimmed,twigs:twigCount,leaderClearance:book.recipe.leaderClearance??0,joinedLeaders:joined.length,keptLeaders,prepared:!!options.library,eye:objects.selection(camera),sun:objects.selection(sun.shadow.camera),shadows:shadows()}),
    dispose(){
      objects.dispose()
      material.dispose()
      interior?.dispose()
      for(const g of quads)g.dispose()
      for(const g of extensions)g.dispose()
      for(const g of joined)g.dispose()
      for(const atlas of maps.values())atlas.dispose()
      for(const m of forms.models)for(const [{geometry}] of m.levels)geometry.dispose()
      for(const [i,m] of live.entries())if(trees[i])for(const parts of m.levels)
        for(const p of parts)if(p.material.alphaTest>0||p.branch&&wood)p.material.dispose()
    }}
}
