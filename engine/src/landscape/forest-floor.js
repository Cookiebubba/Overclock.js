import {treeStride} from './forest.js'
import {nearby} from './nearby.js'

// Use the tree itself, not its current mesh, to estimate the area lost
// to roots and the gradual change in what can grow beneath the crown.
// All distances in metres. Stem and spread are fractions of height.
export const floorReach=12
const within=(v,max)=>Number.isFinite(v)&&v>=0&&v<=max

export function floorProfiles(models,settings){
  return models.map(({role,form})=>{
    const {stem,spread,shade,litter}=settings?.[role]??{}
    if(!within(stem,.1)||!within(spread,1)||!within(shade,1)||!within(litter,1))
      throw RangeError('Invalid forest floor for '+role)
    const profile={stem,width:spread*(form?.spread??1),shade,litter,role}
    const offset=form?.floorOffset
    if(offset)profile.offset=[...offset,Math.hypot(...offset)]
    return profile
  })
}

function footprints(models,settings){
  const profiles=floorProfiles(models,settings)
  return (data,visit)=>{
    for(let i=0;i<data.length;i+=treeStride){
      const {stem,width,shade,litter,role,offset}=profiles[data[i+6]]
      const x=data[i],z=data[i+2],size=data[i+3]*data[i+5]
      const radius=Math.min(4,size*stem)
      let cx=x,cz=z,edge=Math.min(floorReach-radius,size*width)
      if(offset){
        // The crown and its litter can move. Keep the root at the
        // planted position, and the entire footprint in floorReach.
        const scale=Math.min(size,(floorReach-radius)/(offset[2]+width||1))
        const yaw=data[i+4]*2*Math.PI,c=Math.cos(yaw),s=Math.sin(yaw)
        cx+=scale*(c*offset[0]+s*offset[1])
        cz+=scale*(c*offset[1]-s*offset[0])
        edge=scale*width
      }
      visit(x,z,radius,edge,shade,litter,role,cx,cz)
    }
  }
}

export function groundPrints(models,settings){
  const each=footprints(models,settings)
  return (data,stroke)=>each(data,(x,z,radius,edge,shade,litter,role,cx,cz)=>{
    if(edge>0)stroke(cx,cz,cx,cz,radius,radius,edge,shade,litter,true)
    if(radius>0)stroke(x,z,x,z,radius,radius,.12+radius*.91)
  })
}

// Placement workers don't depend on the set of pages already on screen.
// Rebuild the same footprints in small neighbourhoods. A stem blocks all
// species. Crown cover can help one plant while suppressing another.
export function underCanopy(trees,settings){
  const each=footprints(trees.models,settings)
  const source=nearby(trees.size,(i,j)=>{
    const rows=[]
    each(trees.page(i,j),(x,z,radius,edge,shade,litter,role,cx,cz)=>rows.push({x,z,radius,edge,shade,litter,role,cx,cz}))
    return rows
  },16)
  const side=8
  const cells=nearby(side,(i,j)=>{
    const x=(i+.5)*side,z=(j+.5)*side
    const sites=[]
    source.visit(x,z,side*.5+floorReach+.001,rows=>{
      for(const p of rows){
        const crown=side*.5+p.radius+p.edge,root=side*.5+p.radius+2
        if(Math.abs(x-p.x)<=root&&Math.abs(z-p.z)<=root||
           Math.abs(x-p.cx)<=crown&&Math.abs(z-p.cz)<=crown)sites.push(p)
      }
    })
    return sites
  },96)
  return (x,z)=>{
    let space=2,shade=0,litter=0,role=null
    for(const p of cells.page(Math.floor(x/side),Math.floor(z/side))){
      const stem=Math.sqrt((x-p.x)**2+(z-p.z)**2)-p.radius
      space=Math.min(space,stem)
      const d=p.cx===p.x&&p.cz===p.z?stem:Math.sqrt((x-p.cx)**2+(z-p.cz)**2)-p.radius
      if(d>=p.edge||!p.edge)continue
      const t=Math.min(1,1-d/p.edge),w=t*t*(3-2*t)
      shade=Math.max(shade,w*p.shade)
      if(w*p.litter>litter){litter=w*p.litter;role=p.role}
    }
    return {space,shade,litter,role}
  }
}

// Watch only pages that can touch the moving cover window, including
// half a snap step. A change to a distant tree page costs no upload.
export function forestFloor({region,size,models},settings,metres){
  const print=groundPrints(models,settings)
  const range=metres*9/16+floorReach
  const pages=[]
  let revision=0
  function update({x,z}){
    let count=0,changed=false
    for(let j=Math.floor((z-range)/size);j<=Math.floor((z+range)/size);j++)
      for(let i=Math.floor((x-range)/size);i<=Math.floor((x+range)/size);i++){
        const data=region.resident.get(i+','+j)?.data
        if(!data?.length)continue
        if(pages[count]!==data)changed=true
        pages[count++]=data
      }
    if(changed||count!==pages.length)revision++
    pages.length=count
    return revision
  }
  function paint(stroke){
    for(const data of pages){
      if(stroke.page)stroke.page(data,print)
      else print(data,stroke)
    }
  }
  return {update,paint}
}
