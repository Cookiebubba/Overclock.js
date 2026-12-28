import {MeshStandardMaterial} from "../../../node_modules/three/build/three.webgpu.js"
import {treeStride} from '../../landscape/forest.js'
import {pageRegion} from '../../landscape/region.js'
import {forestMeshes} from '../../landscape/forest-meshes.js'
import {distantForest} from '../../landscape/distant-forest.js'
import {plantAtlas} from '../../render/plant-atlas.js'

export function treePage(sites,models){
  const data=new Float32Array(sites.length*treeStride)
  let k=0
  for(const {x,y,z,size,yaw,form,shade} of sites){
    data[k++]=x;data[k++]=y;data[k++]=z;data[k++]=size*models[form].height
    data[k++]=yaw/(2*Math.PI);data[k++]=1;data[k++]=form;data[k++]=(shade-.68)/.55
  }
  return data
}

export function canopy(models,{size,extent,reach,load,wind,...view}){
  // The capture path needs just the base colour, alpha and vertex
  // pigment. Projected bark normals are for the live meshes only.
  const material=new MeshStandardMaterial({side:models[0].levels[0][0].material.side,vertexColors:true})
  const captures=models.map(({height,levels})=>({height,levels:[[{geometry:levels[0][0].geometry,material},levels[0][1]]]}))
  let atlas
  try{
    atlas=plantAtlas(view.renderer,captures,{cellWidth:128,cellHeight:176,anisotropy:4})
  }finally{material.dispose()}
  const radius=Math.min(extent,720)
  const region=pageRegion({size,radius,extent,load:(i,j)=>treePage(load(i,j),models)})
  const source={size,radius,region}
  const detail={minimum:.6*reach,ratio:10,maximum:.84*reach,fade:.15*reach}
  const near=forestMeshes(source,models,{...view,wind,detail})
  // Our mesh range is fixed from the first frame. Start the shared
  // card shader at full match and introduce its distant tint only
  // beyond the strip where both representations are visible.
  if(near.band)near.band.alike=1
  const far=distantForest(source,atlas,{...view,near,light:{indirect:true,filter:'linear'}})
  return {object:far.object,field:far.field,dispose:far.dispose,
    update:eye=>far.update(eye.x,eye.z,eye),
    get settled(){return far.settled},
    stats:()=>({count:far.stats().trees})}
}
