// Field lighting, screen gather and reflections for authored Three scenes.
import {fieldInput,fieldPalette,fixedFieldLimit} from './field-input.js'
import {fieldLighting} from './field-lighting.js'
import {cookMeshes,cookedFields} from './cook.js'
import {gpuFields,fieldBudget} from './gpu-fields.js'

// Albedo of a material for the field's flat table: its colour times the
// mean of its colour map, if the image can be read.
function meanColour(map){
  // (Of a picture that is on the card alone, a small copy: render/image-layers.js.)
  const img=map?.userData?.small??map?.image
  if(!img||!(img.width>0))return null
  try{
    const c=new OffscreenCanvas(4,4),g=c.getContext('2d',{willReadFrequently:true})
    g.drawImage(img,0,0,4,4)
    const d=g.getImageData(0,0,4,4).data
    const out=[0,0,0]
    for(let i=0;i<d.length;i+=4)for(let k=0;k<3;k++)out[k]+=(d[i+k]/255)**2.2
    return out.map(v=>v/16)
  }catch{return null}
}
export function albedoTable(materials){
  const out=new Float32Array(Math.max(1,materials.length)*8)
  materials.forEach((m,i)=>{
    const c=m.color??{r:.6,g:.6,b:.6},mean=meanColour(m.map)??[1,1,1],e=m.emissive??{r:0,g:0,b:0},k=m.emissiveIntensity??1
    const em=m.emissiveMap?meanColour(m.emissiveMap)??[1,1,1]:[1,1,1]
    out.set([Math.min(1,c.r*mean[0]),Math.min(1,c.g*mean[1]),Math.min(1,c.b*mean[2]),m.roughness??1,e.r*k*em[0],e.g*k*em[1],e.b*k*em[2],0],i*8)
  })
  return out
}

// What light is traced through: the distance fields of a scene's shapes and
// where they stand. Workers make them, and nothing of the pictures is needed
// for it, so a world begins this first of all and hands it on as `made`.
export async function sceneFields({renderer,input,tier,boxes=null,terrain=null,populations=[],maxInstances,
  fieldAtlas=null,fieldMB=256,fieldForm,cook=cookMeshes,fieldPackage=null,captureFields=null}){
  const device=renderer.backend.device
  const t0=performance.now()
  const found=fieldInput(input,maxInstances,populations)
  const {all,slots,merged,boxSlots,terrainSlot}=fieldPalette(found,albedoTable(found.materials),boxes,terrain)
  // Each mesh's distance field is at most maxDim voxels a side, packed in
  // one 3D atlas. Scenes of thousands of meshes overflow it: halve the
  // per-mesh resolution until they fit, and report it (fieldMaxDim).
  let cooked=[],fields=null,fieldMaxDim=96,budgeted=false
  // &fieldatlas=budget: the engine picks the size that fits; the
  // halving below stays as the fallback.
  if(fieldAtlas==='budget'&&found.meshes.length){
    const fit=fieldBudget(found.meshes,{voxel:tier.fieldVoxel,most:96,bytes:Math.min(fieldMB*2**20,device.limits.maxBufferSize),limit:device.limits.maxTextureDimension3D})
    if(!fit?.fits)throw RangeError('No field atlas fits the requested budget')
    fieldMaxDim=fit.maxDim
    budgeted=true
  }
  const prepared=fieldPackage!=null?await (await import('./field-package.js')).preparedFields(fieldPackage,cook??cookMeshes):null
  const build=prepared?.cook??cook??cookMeshes
  let field
  const levels={size:tier.fieldSize,levels:tier.fieldLevels,voxel:tier.fieldVoxel,form:fieldForm}
  for(;;){
    field={only:true,voxel:tier.fieldVoxel,maxDim:fieldMaxDim}
    cooked=found.meshes.length?await build(found.meshes,{field}):[]
    try{
      fields=cooked.length?await cookedFields(device,cooked,levels):await gpuFields(device,{fields:[],...levels})
      break
    }catch(e){
      if(!(e instanceof RangeError)||fieldMaxDim<=12)throw e
      // ASKS 88: a smaller size that fits the device's largest buffer, before
      // halving (96 to 48 where 80, 64 or 56 would do).
      const fit=fieldBudget?.(found.meshes,{voxel:tier.fieldVoxel,most:fieldMaxDim-1,bytes:device.limits.maxBufferSize,limit:device.limits.maxTextureDimension3D})
      const next=fit?.fits?fit.maxDim:fieldMaxDim/2
      console.warn('lumen: '+e.message+' at maxDim '+fieldMaxDim+'; '+next)
      fieldMaxDim=next
    }
  }
  const cookMs=performance.now()-t0
  captureFields?.({meshes:found.meshes,cooked,field})
  if(boxSlots)fields.setBoxes(boxes.rows,boxSlots)
  if(terrain)fields.setTerrain({...terrain,slot:terrainSlot})
  return {found,fields,materials:all,slots,info:{fieldPackage:prepared?.stats()??null,meshes:found.meshes.length,fieldMaxDim,fieldBudget:budgeted,
    ...(terrain?.slots?{terrainColours:terrain.colours.length,terrainColourBytes:terrain.slots.byteLength}:{}),
    fixedInstanceLimit:maxInstances===undefined?fixedFieldLimit:null,instanceLimit:maxInstances??null,
    mergedColours:merged,cookMs:Math.round(cookMs)}}
}

export async function sceneLumen({renderer,scene,camera,tier,sun,fill,frame=null,gather=null,mirror=false,
  skyScale=2,matchSky=false,environment=false,probes='',rays='straight',follow=true,even=false,expose=false,made=null,...shapes}){
  const t0=performance.now()
  const {found,fields,materials,slots,info}=await(made??sceneFields({renderer,tier,...shapes}))
  // (What streams in may have moved on since they were begun.)
  if(made)found.refresh?.()
  const runtime=fieldLighting({renderer,scene,camera,tier,sun,fill,frame,gather,mirror,mirrorLight:true,
    skyScale,matchSky,environment,probes,rays,follow,even,expose})
  await runtime.start({fields,instances:found.instances,refresh:found.refresh,materials,usedSlots:slots})
  info.setupMs=Math.round(performance.now()-t0)
  const {stats}=runtime
  runtime.stats=()=>({...info,instances:found.instances.length,dropped:found.total-found.instances.length,loss:found.loss,...stats()})
  return runtime
}
