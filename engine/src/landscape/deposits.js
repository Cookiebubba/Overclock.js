import {talusPlates} from './talus-plates.js'
import {talusBlocks} from './talus-blocks.js'
import {hash,noise} from './noise.js'
import {settleStone,shingleBand} from './shingle.js'
import {stoneExposure} from './stone-exposure.js'
import {nearby} from './nearby.js'
import {fractureCount,stoneJoints,blockProfile,blockMargin} from './stone-joints.js'

// Positions, widths, heights and lengths in metres. Heading in turns,
// local up, linear colour and model number. Pages have stable row order.
export const stoneStride=14
const clamp=x=>Math.min(1,Math.max(0,x))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const valid=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b
const groups={
  boulders:{pitch:2,columns:8,reach:176,channel:.14,salt:411},
  cobbles:{pitch:.3125,columns:16,reach:40,channel:.68,salt:451},
  pebbles:{pitch:.09375,columns:24,reach:11,channel:.83,salt:491}
}

// Estimate where a falling fragment would be sheltered by nearby
// ground at two distances. A worker can sample the same hollow from
// either side of a page edge without the neighbouring page or a
// lighting map. Work in metres, independent of the terrain LOD.
function talusHollows(ground){
  const step=4
  const height=nearby(step,(i,j)=>ground.sample(i*step,j*step,step)[0],2048).page
  const value=nearby(step,(i,j)=>{
    const h=height(i,j)
    const a=height(i-1,j),b=height(i+1,j),c=height(i,j-1),d=height(i,j+1)
    const slope=Math.hypot(b-a,d-c)/(2*step)
    const close=(a+b+c+d-4*h)/(4*step)
    const far=(height(i-3,j)+height(i+3,j)+height(i,j-3)+height(i,j+3)-4*h)/(12*step)
    const shelter=(3.52*close+1.78*far)/Math.sqrt(1+slope*slope)
    return Math.max(-.46,Math.min(.48,shelter))+.13*(ramp(.32,.76,slope)-.44)
  },1024).page
  return (x,z)=>{
    const u=x/step,v=z/step,i=Math.floor(u),j=Math.floor(v)
    const fx=u-i,fz=v-j
    const a=value(i,j)*(1-fx)+value(i+1,j)*fx
    const b=value(i,j+1)*(1-fx)+value(i+1,j+1)*fx
    return a+(b-a)*fz
  }
}

function stoneStream(options){
  if(!options||typeof options!=='object'||Array.isArray(options))throw RangeError('Invalid stone stream')
  const {cacheNodes=false,initialBatch=1,batch=1}=options
  if(typeof cacheNodes!=='boolean'||![batch,initialBatch].every(n=>Number.isSafeInteger(n)&&n>0))
    throw RangeError('Invalid stone stream')
  return {cacheNodes,initialBatch,batch}
}

export function depositRecipe({kind,stream,reach=groups[kind]?.reach,taper,shadowSlack=0,density=1,forms=6,packing=0,compaction=false,plates=0,scree=0,moraine=0,fracture=0,crease=0,faceted=false,gather=0,rest=0,fringe=0,shingle=0,burial=.51,roundness=1,tint}={}){
  if(!Object.hasOwn(groups,kind)||!valid(reach,1,groups[kind].columns*groups[kind].pitch*32)||
    taper!==undefined&&(!Number.isFinite(taper)||taper<0||taper>=reach))
    throw RangeError('Invalid stone reach or taper')
  if(!Number.isFinite(shadowSlack)||shadowSlack<0||shadowSlack&&taper===undefined)
    throw RangeError('A stone shadow margin requires a taper and a nonnegative distance')
  if(!valid(packing,0,1)||typeof compaction!=='boolean'||!valid(plates,0,1)||(packing||compaction||plates)&&kind!=='boulders'||
    !valid(rest,0,2)||!valid(shingle,0,1)||!valid(crease,0,1)||typeof faceted!=='boolean'||!valid(fringe,0,1)||kind==='boulders'&&fringe>0||!valid(gather,0,1)||!valid(fracture,0,1)||
     !valid(moraine,0,3)||!valid(scree,0,3)||!valid(burial,.25,.78)||!valid(roundness,0,1.65)||
     !valid(density,0,3)||!Number.isInteger(forms)||!valid(forms,1,32))
    throw RangeError('Invalid deposit settings')
  const palette={}
  for(const rock of ['slab','block','shale']){
    const c=tint?.[rock]
    if(!Array.isArray(c)||c.length!==3||!Array.from(c).every(v=>valid(v,0,5)))
      throw RangeError('Invalid rock colour for '+rock)
    palette[rock]=[...c]
  }
  return {kind,reach,taper,shadowSlack,...stream!==undefined&&{stream:stoneStream(stream)},
    density,forms,packing,compaction,plates,scree,moraine,fracture,crease,faceted,gather,rest,fringe,shingle,burial,roundness,tint:palette}
}

export function deposits(ground,settings){
  const recipe=depositRecipe(settings)
  const {kind,reach,density,forms,scree,moraine,fracture,gather,rest,fringe,shingle,burial,roundness,tint}=recipe
  const {pitch,columns,channel,salt}=groups[kind]
  const mass=kind==='boulders',fine=kind==='pebbles'
  const {seed,insets,datum,climate}=ground.recipe
  const hollows=gather?talusHollows(ground):null
  const glacial=!!(moraine&&climate.glaciers?.moraine)
  const soil=scree&&ground.recipe.range?.talus?.depth?{talus:0}:null
  const shards=glacial||fracture?fractureCount(recipe):0
  const plates=recipe.plates&&soil&&fracture&&ground.column&&ground.recipe.range.style==='bedded'?Math.min(4,forms):0
  const split=plates?talusPlates(ground,recipe,forms+shards,plates):null
  const edge=-ground.manifest.origin[0],size=pitch*columns
  const maxWidth=pitch*(glacial||soil||shingle&&!mass?1.48:1.2)
  const draw=(i,j,k)=>hash(i+343,j-1237,seed+salt+k)/4294967296
  const axis=(i,f)=>Math.fround((i+f)*pitch)
  const span=(i,j)=>{
    const t=draw(i,j,2)
    return pitch*(.29+.91*(mass?t*t*(.71*t+.29):t*(.56*t+.44)))
  }

  // Stagger the grain sizes. Exclude a neighbouring grain using only its
  // grid address, including one on a page that does not exist here yet.
  function separated(i,j,x,z,width){
    const priority=draw(i,j,3)
    const reach=width>pitch*.95?2:1
    for(let b=j-reach;b<=j+reach;b++)for(let a=i-reach;a<=i+reach;a++){
      if(a===i&&b===j)continue
      const other=draw(a,b,3)
      if(other<priority||other===priority&&(a>i||a===i&&b>j))continue
      const dx=x-axis(a,draw(a,b,0)),dz=z-axis(b,draw(a,b,1))
      const r=.46*(width+span(a,b))
      if(dx*dx+dz*dz<r*r)return false
    }
    return true
  }

  // Let a fragment grow into a gap without driving it through the
  // next one. A neighbour inside the nominal exclusion distance is
  // already rejected by priority. Both sides see the same scale limit.
  function openWidth(i,j,x,z,size){
    let room=1.5
    for(let b=j-2;b<=j+2;b++)for(let a=i-2;a<=i+2;a++){
      if(a===i&&b===j)continue
      const dx=x-axis(a,draw(a,b,0)),dz=z-axis(b,draw(a,b,1))
      const f=dx*dx+dz*dz
      const d=.46*(size+span(a,b))
      if(f>=d*d)room=Math.min(room,Math.sqrt(f)/d)
    }
    return Math.min(size*room,maxWidth,size*(1.15+.25*draw(i,j,18))+(mass?.056:.097)*pitch)
  }

  // Look up the fall line for a source of broken stone. A short steep
  // lip feeds the slope below even when the foot of it is grass. Use
  // the recipe directly so a neighbouring tile need not be resident.
  function supply(x,z,height,normal,slope){
    if(!slope)return 0
    const inv=1/(slope*normal[1])
    const dx=-normal[0]*inv,dz=-normal[2]*inv
    const near=ground.sample(x+dx*2,z+dz*2)[0]
    const far=ground.sample(x+dx*7,z+dz*7)[0]
    const source=Math.max((near-height)*.5,(far-near)*.2)
    return ramp(.11,.33,slope)*(.08+.92*ramp(.49,1.26,source))
  }

  // Broad strips of broken rock and narrower pockets of different
  // grain sizes. Use one field for all grades, down to small patches
  // of gritty ground between blocks. A deep pile can hold more stone.
  function cluster(x,z,depth,bar,sorting){
    const seam=noise((x-.29*z)/4.19,(z+.29*x)/7.84,seed+531)
    const local=noise(x/(pitch*3.24),z/(pitch*3.87),seed+532)
    const band=1.13*seam+.53*bar+.33*local+(mass?0:fine?-.29:.39)*sorting
    const pile=ramp(-.046,.29,band+.068*ramp(.1,1.3,depth))
    return mass?.037+1.06*pile:.026+1.44*pile
  }

  // Loose stone needs support. On a steep triangle, a shelf under
  // the downhill rim can still catch the stone. Project half its
  // width along the slope onto the horizontal plane. Query the
  // actual ground, including beyond this placement page. Water and
  // till have their own burial and stranding rules.
  function supported(x,z,width,height,normal,slope){
    if(!rest||slope<=rest)return true
    const radius=.5*width,step=radius/slope
    const u=x+normal[0]*step,v=z+normal[2]*step
    return Math.abs(u)<=edge&&Math.abs(v)<=edge&&height-ground.heightAt(u,v)<=rest*radius*normal[1]
  }

  function stone(i,j,data,k,larger,reserve,ages){
    const x=axis(i,draw(i,j,0)),z=axis(j,draw(i,j,1))
    if(Math.abs(x)>edge||Math.abs(z)>edge)return false
    const chance=draw(i,j,4)
    if(chance>=density)return false
    const size=span(i,j)
    if(!separated(i,j,x,z,size))return false

    // Coarse bars a few metres across, fine bands within them. A stone
    // has most chance of remaining just below or above the waterline.
    const q=ground.sample(x,z,.5,soil)
    const lift=q[12],till=climate.glaciers?.moraine&&q[11]>0
    const rubble=soil&&!till?soil.talus:0
    const fresh=glacial&&till&&draw(i,j,17)<Math.max(q[11],ramp(.04,.52,lift))
    // Perennial ice and clean snow shed the loose fragments. Debris
    // washing down from the sides can linger on a dark seasonal drift.
    const wash=fresh&&q[13]>0?ramp(.22,.91,q[13])*ramp(.51,.057,q[10]):0
    const lake=q[6],bank=q[5],rise=q[0]-datum,depth=q[4]-q[0]
    // The sample array is reused by subsequent slope and biome reads.
    const snow=q[9]??0,young=q[10]>0||q[11]>0
    const beach=ground.shoreDistance?.(x,z,bank)??bank
    const shore=ramp(6.7,1.3,beach)*ramp(mass?4:1.68,.27,depth)
    const gravel=till?0:shingle*shore
    const band=gravel?shingleBand(x,z,bank,seed):0
    let width=fresh?openWidth(i,j,x,z,size):size
    if(rubble)width+=rubble*(openWidth(i,j,x,z,size)-size)
    if(gravel&&!mass)width+=gravel*(.32+.68*band)*(openWidth(i,j,x,z,size)-size)
    for(const p of insets)if((x-p.centre[0])**2+(z-p.centre[1])**2<(p.radius+width)**2)return false
    const high=ramp(climate.treeLine-240,climate.treeLine+110,rise)
    const apron=ramp(.02,.19,q[8])
    const foot=scree*ramp(.008,.034,q[8])*ramp(8,21,bank)
    if(!fresh&&!foot&&!shore&&!apron&&!high&&(!mass||chance>.002*density))return false
    const bar=noise(x/13,z/22,seed+522)+.65*noise(x/3.3,z/5.4,seed+523)
    const sorting=noise(x/.92,z/1.75,seed+524)+.53*noise(x/.36,z/.47,seed+525)
    const patch=ramp(-.38,.43,bar+(fine?-.64:.44)*sorting)
    let wet=channel*(.26+1.37*patch)*shore
    if(gravel){
      let supply=.049+1.38*band+.28*bar+(fine?-.51:.42)*sorting
      if(larger){
        // Leave space for the displaced rim. If the original stone
        // fits but its larger form does not, retain the original.
        const rows=larger()
        let edge=margin(x,z,.41*Math.fround(width),rows)
        if(edge<1&&width>size){
          width=size
          edge=margin(x,z,.41*Math.fround(width),rows)
        }
        if(edge<1)return false
        supply=Math.max(supply,(.44+.79*band)*ramp(2.49,1,edge))
      }
      const intensity=mass?.17:fine?1.46:1.12
      wet+=gravel*(intensity*Math.max(.031,supply)*shore-wet)
    }
    // Exposed crests shed stone. Talus coming down the gullies
    // stops in hollows. Keep the same broad bands for all grades
    // with shorter runs of coarse and fine material inside them.
    const group=gather&&!till&&high&&bank>7?
      gather*ramp(climate.treeLine-100,climate.treeLine+90,rise)*ramp(7,26,bank):0
    let weight=1
    if(group){
      const seam=noise((x-.32*z)/5.7,(z+.32*x)/8.8,seed+536)
      const band=hollows(x,z)+.74*seam+.41*bar+(mass?0:fine?-.27:.23)*sorting
      const pocket=ramp(-.024,.314,band)
      const stray=mass?.058+.094*ramp(.73,1.2,width/pitch):.039
      weight+=group*(stray+(mass?2.24:2.75)*pocket-1)
    }
    const debris=weight*(mass?.69:fine?.46:.8)*(.06+1.29*patch)*Math.max(apron,high)
    const meadow=mass?.002:0
    const fan=weight*foot*(.23+.98*patch)
    // The fan already has a local source above it. Low grades at its
    // toe would otherwise find nothing looking just a few metres up
    // the fall line. Leave streaks of finer chips among the blocks.
    const spill=rubble?scree*rubble*clamp(.6+.52*bar+(fine?-.4:.33)*sorting):0
    let pile=0
    if(fresh){
      pile=cluster(x,z,lift,bar,sorting)
      if(larger){
        const edge=margin(x,z,.41*width,larger())
        if(edge<1)return false
        pile=Math.max(pile,(fine?1.43:1.14)*ramp(2.49,1.08,edge))
      }
      if(wash)pile=Math.max(pile,wash*.64)
      pile*=moraine
    }
    // A larger, already placed stone also catches fragments. Leave
    // openings along its rim. Cobble and pebble patches overlap, with
    // some fine grit filling in between the clusters of larger chips.
    let caught=0
    const fitted=fringe&&larger&&!till&&rise>climate.treeLine-100&&bank>7
    if(fitted){
      const edge=margin(x,z,.41*width,larger(),2.49,ground)
      if(edge<1)return false
      if(edge<2.49){
        const pocket=noise((x-z*.38)/1.47,(z+x*.38)/1.26,seed+537)
        const sortingWeight=ramp(-.24,.17,pocket+(fine?-.39:.21)*sorting)
        const exposure=ramp(climate.treeLine-100,climate.treeLine+90,rise)*ramp(7,26,bank)
        caught=fringe*exposure*(.18+1.25*sortingWeight)*ramp(2.49,1.08,edge)
      }
    }
    if(chance>=Math.min(1,density*(fresh?pile:Math.max(meadow,wet,debris,fan,caught,spill))))return false

    const site=ground.groundAt(x,z)
    const {height,rock,normal,slope,biome}=site
    const bare=ramp(1.17,.56,slope)*(1-biome.snow)
    // Established turf hides most of the fine grains before it can
    // cover a block. A fresh stone fall from above can still land here.
    const show=climate.alpine?(mass?.31:fine?.036:.073):.85
    const talus=clamp(biome.rock*1.22+show*biome.high+apron*ramp(.11,.48,slope))
    const cover=Math.max(meadow*(1-biome.forest),wet,debris*talus,caught,spill)
    if(fresh){
      const footing=ramp(mass?1.05:1.44,mass?.52:.84,slope)
      const exposed=1-biome.snow
      const scattered=wash*(mass?.17:fine?.95:.47)
      if(chance>=density*footing*pile*(exposed+scattered*biome.snow))return false
    }else if(chance>=density*bare*cover){
      // Leave bare faces exposed. Small chips lodge a little higher
      // on the slope than loose blocks can.
      const pocket=fan*ramp(mass?1.03:1.18,.71,slope)*(1-biome.snow)
      if(chance>=density*pocket||chance>=density*pocket*supply(x,z,height,normal,slope))return false
    }
    if(!shore&&!till&&!supported(x,z,width,height,normal,slope))return false
    // Pebbles historically reserve even a rejected cobble candidate.
    // Preserve that spacing away from the fitted and glacial pockets.
    if(larger&&!gravel&&!fresh&&!fitted&&!reserve&&margin(x,z,.41*Math.fround(width),larger(),1)<1)return false
    // A minority came from higher up the valley. The exposed local bed
    // supplies most of the fragments. Shale breaks into thinner plates.
    const mixed=draw(i,j,5)<(fresh?.46:.34*shore+.08)
    const bed=mixed?['slab','block','shale'][Math.floor(draw(i,j,6)*3)]:rock
    let length=width*(fresh?.57+.42*draw(i,j,7):.46+.55*draw(i,j,7))
    let thick=width*(.37+.53*draw(i,j,8))*(bed==='shale'?.66:bed==='slab'?.83:1)
    const tilt=(fresh?.47+.3*thick/width:mass?.54:.32)*(bed==='shale'?.7:1)
    let upX=normal[0]+tilt*(draw(i,j,9)-.5),upZ=normal[2]+tilt*(draw(i,j,10)-.5)
    let turn=draw(i,j,15),sink=0
    let wear=(.57*shore+.60*draw(i,j,16)-.12)*roundness
    if(gravel){
      const river=ground.channelSlope?ramp(0,4,lake-bank):0
      const shape=settleStone(ground,seed,x,z,river,band,gravel,length/width,turn,wear,draw(i,j,22),draw(i,j,23))
      turn=shape.turn
      wear=shape.face
      length*=shape.across
      thick*=shape.flat
      sink=shape.sink
      upX-=shape.tx*normal[1];upZ-=shape.tz*normal[1]
    }
    const y=height+thick*(.5-burial-sink+(fresh?.28*draw(i,j,11)-.19:.27*(draw(i,j,11)-.5)))
    const brightness=fresh?.31+1.24*draw(i,j,12)**1.63+.6*draw(i,j,13)**5:.46+1.03*draw(i,j,12)+.42*draw(i,j,13)**4
    const warmth=(draw(i,j,14)-.5)*(1+.74*gravel)
    const c=tint[bed]
    data[k]=x;data[k+1]=y;data[k+2]=z
    data[k+3]=width;data[k+4]=thick;data[k+5]=length
    data[k+6]=turn
    data[k+7]=upX;data[k+8]=normal[1];data[k+9]=upZ
    data[k+10]=c[0]*brightness*(1+.43*warmth)
    data[k+11]=c[1]*brightness*(1+.08*warmth)
    data[k+12]=c[2]*brightness*(1-.41*warmth)
    // The last forms are more rounded, typical of channel gravel.
    wear=clamp(wear)
    // Beyond the ice deposit, exposed high beds also split into
    // blocks and plates. Streams and sheltered turf retain more
    // weathered shapes. Keep this grade's priority and dimensions.
    let angular=fresh&&draw(i,j,20)<(mass?.71:fine?.47:.58)
    if(fracture&&!till&&high&&bank>7){
      const altitude=ramp(climate.treeLine-69,climate.treeLine+95,rise)
      const exposure=clamp(biome.rock*1.28+.42*apron+.28*ramp(.19,.62,slope))
      const resistance=bed==='block'?.95:1
      angular=draw(i,j,21)<fracture*resistance*altitude*ramp(7,27,bank)*(.74+.26*exposure)
    }
    data[k+13]=angular?forms+Math.floor(shards*draw(i,j,19)):Math.min(forms-1,Math.floor(wear*forms))
    if(split&&angular&&rubble)split(data,k,site,false)
    if(ages)ages.push(stoneExposure(seed,x,z,data[k+3],rise-climate.treeLine,bank,snow,young))
    return true
  }
  const empty=new Float32Array(),anchor=new Float32Array(stoneStride)
  const pack=soil&&recipe.packing?talusBlocks(ground,recipe,pitch,shards,stoneStride,
    (i,j)=>stone(i,j,anchor,0)?anchor:empty,supported,split):null
  const capacity=stoneStride*(pack?5:1)
  function append(i,j,data,k,larger,reserve,ages){
    if(stone(i,j,data,k,larger,reserve,ages))k+=stoneStride
    return pack?pack(i,j,data,k,ages):k
  }
  function page(px,pz,larger,reserve,ages){
    if(!Number.isSafeInteger(px)||!Number.isSafeInteger(pz))throw RangeError('Invalid deposit page')
    if(!density||px*size>edge||pz*size>edge||(px+1)*size< -edge||(pz+1)*size< -edge)
      return new Float32Array()
    const data=new Float32Array(columns*columns*capacity)
    let n=0
    for(let j=pz*columns;j<(pz+1)*columns;j++)
      for(let i=px*columns;i<(px+1)*columns;i++)n=append(i,j,data,n,larger,reserve,ages)
    return data.slice(0,n)
  }
  // A point planting query should not have to grow a whole page
  // of gravel. Sample the identical candidate at its global address.
  const row=new Float32Array(capacity)
  function candidate(i,j,larger,reserve){
    if(!Number.isSafeInteger(i)||!Number.isSafeInteger(j))throw RangeError('Invalid deposit candidate')
    if(!density)return empty
    const n=append(i,j,row,0,larger,reserve)
    return n?row.slice(0,n):empty
  }
  return {page,candidate,recipe,size,reach,pitch,maxWidth,shards:shards+plates,glacial,edge,heightWindow:ground.heightWindow}
}

// Reproduce the *occupied* footprints of larger grades, including a
// margin over all four edges. Each worker needs only a small local cache
// of its own. Results never depend on what the render thread has loaded.
function footprints({page,pitch,size,recipe,maxWidth},fit=false){
  const forms=[]
  const cache=new Map()
  function get(i,j){
    const key=i+','+j
    if(!cache.has(key)){
      if(cache.size>=96)cache.delete(cache.keys().next().value)
      const a=page(i,j),rows=[]
      for(let k=0;k<a.length;k+=stoneStride){
        const theta=a[k+6]*Math.PI*2
        const p={x:a[k],y:a[k+1],z:a[k+2],c:Math.cos(theta),s:Math.sin(theta),w:a[k+3],l:a[k+5]}
        const index=a[k+13]-recipe.forms
        if(fit&&index>=0){
          const hull=forms[index]??=stoneJoints(recipe,index)
          p.planes=blockProfile(hull,a,k)
        }
        rows.push(p)
      }
      cache.set(key,rows)
    }
    return cache.get(key)
  }
  return (x,z,side,out,scale)=>{
    // An undressed block can reach one width from its centre.
    // Include the whole 1.58 rim on a 1.48 pitch block plus a chip.
    // Contact already includes its own filter border. Only the
    // physical extent of a stone can reach farther than that.
    const r=scale===undefined?maxWidth:(fit?2.5:scale)*pitch
    for(let j=Math.floor((z-r)/size);j<=Math.floor((z+side+r)/size);j++)
      for(let i=Math.floor((x-r)/size);i<=Math.floor((x+side+r)/size);i++)
        for(const p of get(i,j))if(p.x>=x-r&&p.z>=z-r&&p.x<=x+side+r&&p.z<=z+side+r)out.push(p)
  }
}

// Squared distance in units of the occupied shape. Test the actual
// ground height against all the tilted faces of a broken block.
// Rounded stones and older recipes retain their projected ellipse.
function margin(x,z,r,rows,limit=2.49,ground){
  let closest=limit,y
  for(const p of rows){
    const dx=x-p.x,dz=z-p.z
    if(ground&&p.planes){
      if(dx*dx+dz*dz>(p.w+r)**2*closest)continue
      y??=ground.heightAt(x,z)
      const d=blockMargin(p.planes,dx,y-p.y,dz,r)
      if(d<1)return d
      if(d<closest)closest=d
      continue
    }
    const a=.49*p.w+r
    if(dx*dx+dz*dz>a*a*closest)continue
    const b=.49*p.l+r
    const d=((dx*p.c-dz*p.s)/a)**2+((dx*p.s+dz*p.c)/b)**2
    if(d<1)return d
    if(d<closest)closest=d
  }
  return closest
}

function around(layer,exclude,reserve=false){
  const {size,glacial,recipe}=layer
  const catchChips=glacial||recipe.fringe>0||recipe.shingle>0
  const columns=size/layer.pitch
  // Sparse queries share the same neighbouring grades as their
  // containing page. Keep the order, including for negative pages.
  function gather(i,j){
    const rows=[]
    for(const add of exclude)add(i*size,j*size,size,rows,catchChips?1.5:1)
    return rows
  }
  const cached=nearby(size,gather,32)
  return {...layer,
    page(i,j,ages){
      let rows
      return layer.page(i,j,()=>rows??=gather(i,j),reserve,ages)
    },
    candidate(i,j){
      return layer.candidate(i,j,()=>cached.page(Math.floor(i/columns),Math.floor(j/columns)),reserve)
    }}
}

export function depositLayer(ground,settings,kind){
  return assemble(ground,settings,kind)
}

function assemble(ground,settings,kind,tilted){
  const create=key=>deposits(ground,{...settings[key],kind:key,tint:settings.tint})
  const layer=create(kind)
  if(kind==='boulders')return {...layer,page:(i,j,ages)=>layer.page(i,j,null,false,ages)}
  const fit=layer.recipe.fringe>0||settings.cobbles?.fringe>0
  const blocks=fit&&tilted?tilted:footprints(create('boulders'),fit)
  if(kind==='cobbles')return around(layer,[blocks])
  const smaller=create('cobbles')
  const cobbles=smaller.glacial||smaller.recipe.fringe||smaller.recipe.shingle?around(smaller,[blocks],true):smaller
  return around(layer,[blocks,footprints(cobbles)])
}

// Collect every larger grade that can shadow a fine soil page. Leave
// a halo for filtering across a page edge. The footprint cache stores
// the same tilted planes as the placement and plant clearance tests.
export function depositFootprints(ground,settings){
  const blocks=footprints(depositLayer(ground,settings,'boulders'),true)
  const layers=[blocks,...['cobbles','pebbles'].map(kind=>footprints(assemble(ground,settings,kind,blocks),true))]
  return (x,z,side,pad)=>{
    const rows=[]
    for(const layer of layers)layer(x-pad,z-pad,side+2*pad,rows)
    return rows
  }
}
