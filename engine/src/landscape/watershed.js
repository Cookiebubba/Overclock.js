import {talusFans,talusSettings,talusCover} from './talus.js'
import {outcrops,outcropSettings} from './outcrops.js'
import {riverBanks,bankSettings} from './river-banks.js'
import {valleyCuts,valleyFlanks,foothills,foothillSettings} from './valley-cuts.js'
import {snowDrifts,driftSettings,meltDepth} from './snow-drifts.js'
import {alpineSoil,alpineSettings} from './alpine.js'
import {glaciers,glacierSettings} from './glaciers.js'
import {cirques,cirqueSettings} from './cirques.js'
import {noise} from './noise.js'
import {beds,rockColumn} from './strata.js'

const clamp=x=>x<=0?0:x>=1?1:x
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)}
const ramp=(a,b,v)=>{
  const t=Math.max(0,Math.min(1,(v-a)/(b-a)))
  return t*t*(3-2*t)
}

const mix=(a,b,t)=>a+(b-a)*t
const sq=x=>x*x
const roof=x=>1-2*Math.abs(x-Math.floor(x)-.5)
const norm=(x,z)=>Math.sqrt(x*x+z*z)
const between=(n,lo,hi)=>Number.isFinite(n)&&n>=lo&&n<=hi

function headwaterSettings(rule,grade){
  if(rule!==undefined&&(!rule||typeof rule!=='object'||Array.isArray(rule)))throw RangeError('Invalid headwaters')
  const {approach=520,width=.56,grade:maximum=Math.max(grade,.029)}=rule??{}
  if(!between(approach,0,12000)||!between(width,.25,1)||!between(maximum,grade,.1))
    throw RangeError('Invalid headwaters')
  return {approach,width,grade:maximum}
}

// Metres, Y up. +Z is downstream. Size is the playable width, with a
// further half width on each side for the horizon. Widening the map
// reveals more ranges without rescaling the existing ones.
export function watershedRecipe(settings={},seed=1){
  const {version=2,size=8192,datum=0,range:mountains={},drainage={},climate={},insets=[]}=settings
  const {height=1690,spacing=5600,style='bedded',dip=.18,fracture=.85}=mountains
  const {floor=590,width=26,depth=1.36,lakeWidth=1000,lakeLength=1480,grade=.012}=drainage
  const {treeLine=635,snowLine=1210,rain=.67}=climate
  if(version!==1&&version!==2)throw RangeError('Unknown watershed version')
  if(version===1&&(drainage.headwaters!==undefined||drainage.banks!==undefined))throw RangeError('Headwaters and banks require watershed version 2')
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff||!between(size,2048,262144)||
    !between(datum,-10000,10000))throw RangeError('Invalid watershed size, datum or seed')
  if(!between(height,100,4200)||!between(spacing,2400,32000)||!between(dip,-1,1)||
    !between(fracture,0,2)||!['bedded','crystalline'].includes(style))
    throw RangeError('Invalid mountain range')
  if(!between(width,2,200)||!between(depth,.1,16)||!between(floor,width*2,spacing*.25)||
    !between(lakeWidth,0,floor*2)||!between(lakeLength,16,spacing)||!between(grade,.0001,.1))
    throw RangeError('Invalid drainage')
  if(!between(treeLine,1,6000)||!between(snowLine,treeLine,8000)||!between(rain,0,1))
    throw RangeError('Invalid basin climate')
  if(!Array.isArray(insets)||!insets.every(r=>r&&Array.isArray(r.centre)&&r.centre.length===2&&r.centre.every(Number.isFinite)&&
    between(r.radius,1,size)&&between(r.blend,.25,r.radius)&&between(r.height,datum-1000,datum+height*1.8)))
    throw RangeError('Invalid ground inset')
  return {type:'watershed',version,size,seed,datum,
    range:{height,spacing,style,dip,fracture,beds:beds(mountains.beds),
      ...mountains.foothills!=null&&{foothills:foothillSettings(mountains.foothills)},
      ...mountains.talus!=null&&{talus:talusSettings(mountains.talus)},
      ...mountains.outcrops!=null&&{outcrops:outcropSettings(mountains.outcrops)},
      ...mountains.cirques!=null&&{cirques:cirqueSettings(mountains.cirques)},
      ...mountains.cuts!=null&&{cuts:valleyCuts(mountains.cuts)}},
    drainage:{floor,width,depth,lakeWidth,lakeLength,grade,
      ...version===2&&{headwaters:headwaterSettings(drainage.headwaters,grade)},
      ...drainage.banks!==undefined&&{banks:bankSettings(drainage.banks)}},
    climate:{treeLine,snowLine,rain,
      ...climate.alpine!=null&&{alpine:alpineSettings(climate.alpine)},
      ...climate.drifts!=null&&{drifts:driftSettings(climate.drifts)},
      ...climate.glaciers!=null&&{glaciers:glacierSettings(climate.glaciers)}},
    insets:insets.map(({centre,radius,blend,height})=>({centre:[...centre],radius,blend,height}))}
}

export function watershed(input){
  if(input.version===undefined)throw RangeError('Unknown watershed version')
  const recipe=watershedRecipe(input,input.seed)
  const {seed,datum,range,climate,insets}=recipe
  const {height:relief,spacing,style,fracture}=range
  const {floor,width,depth,lakeWidth,lakeLength,grade,headwaters}=recipe.drainage
  const layered=style==='bedded',column=rockColumn(recipe)
  const flanks=range.cuts?valleyFlanks(recipe):null
  const upper=range.cirques?cirques(recipe):null
  const foot=range.foothills?foothills(recipe,column):null
  // Each height profile samples only earlier stages. In particular
  // the fan must see the exposed ledges before any loose rock lands.
  const BASE=0,EXPOSED=1,SURFACE=2
  const ledges=range.outcrops?outcrops(recipe,column,(x,z,step)=>evaluate(x,z,step,false,BASE)):null
  const rock=(x,z,step)=>evaluate(x,z,step,false,EXPOSED)
  const talus=range.talus?talusFans(recipe,rock):null
  const drifts=climate.drifts
  const bare=climate.alpine?alpineSoil(recipe,rock):null
  const snowDepth=drifts?snowDrifts(recipe,rock):null
  const iceDepth=climate.glaciers?glaciers(recipe,rock):null
  const glacierBed=talus&&iceDepth?{scour:0}:null
  const till=climate.glaciers?.moraine?{cover:0,lift:0}:null
  const scale=spacing/5600,rate=1/scale
  const n=(x,z,k)=>noise(x,z,seed+k)
  const low=(z,k)=>n(z,5.71,k)
  const broad=(z,k)=>n(z,1.34,k)
  const axis=z=>spacing*(.138*low(z*rate/2290,11)+.043*broad(z*rate/877,21))
  const bend=(z,b)=>floor*(.157*low(z*rate/385,27+b)+.051*broad(z*rate/121,31-b))+
    width*(.22*low(z/42,17)+.07*low(z/14,22))
  const bars=recipe.drainage.banks?.strength?
    riverBanks(recipe,centre):null
  function centre(z,b){return axis(z)+bend(z,b)}
  // Direction of increasing Z in the local basin. Using its centre
  // line avoids following every small change in bank width.
  function channelSlope(x,z){
    const b=drainage(x,z).b
    return (centre(z+3,b)-centre(z-3,b))/6
  }
  const bankRadius=(z,b)=>.5*width*(1+.35*low(z/183,34+b)+.22*broad(z/55,43-b)+.12*low(z/17,69))
  // A common base level holds the lake flat. Upstream the bed climbs
  // through a glacial bowl. Downstream the sill eases into the outflow.
  const lakeCentre=-lakeLength*.56
  const start=lakeWidth?lakeCentre-lakeLength*.63:0,end=lakeWidth?lakeCentre+lakeLength*.63:0
  const eased=h=>h>0?h*h/(h+42*scale):0
  // The glacial steps raise the shoulders of the valley. In version
  // one the river climbed the whole staircase with them. On a new
  // watershed it cuts through the steps, picking up a fraction of the
  // grade upstream of the gentle approach to the lake.
  const lift=s=>relief*(.09*smooth(s/1300)+.057*smooth((s-178)/223)+.103*smooth((s-922)/334)+
    .19*smooth((s-1740)/641)+.088*smooth((s-2520)/480)+.24*smooth((s-3090)/860))
  // Each smooth step has a peak derivative of 1.5. Only the long
  // first ramp overlaps another step. Easing the distance and then
  // the extra lift can only reduce the longitudinal grade.
  const steepest=1.5*relief*rate*(.09/1300+Math.max(.057/223,.103/334,.19/641,.088/480,.24/860))
  const fraction=headwaters?Math.min(1,(headwaters.grade-grade)/steepest):1
  const lip=headwaters?lift(eased(headwaters.approach)*rate):0
  function profile(z,row){
    const up=eased(start-z),down=eased(z-end)
    const base=datum+grade*(Math.min(up,6000)-Math.min(down,12000))
    const steps=lift(up*rate)
    row.high=base+steps
    row.level=row.high
    row.span=1
    if(headwaters&&z<start){
      const delta=Math.max(0,steps-lip)
      row.level=base+fraction*delta*delta/(delta+.017*relief)
      // Preserve the minimum nominal channel width of two metres.
      // Thinner beds can miss both corners of a half-metre cell.
      const taper=smooth((start-z-headwaters.approach)/(1460*scale))
      row.span=Math.max(2/width,mix(1,headwaters.width,taper))
    }
  }
  function watercourse(z,basin=0){
    const x=axis(z)+basin*spacing,row={}
    profile(z,row)
    return {x:x+bend(z,basin),z,centre:x,radius:bankRadius(z,basin)*row.span,level:row.level}
  }
  function lakeDistance(x,z,offset=x-axis(z)){
    if(!lakeWidth||Math.abs(z-lakeCentre)>=lakeLength*.64+200||Math.abs(offset)>=lakeWidth*.64+floor*.25+200)
      return Infinity
    const u=x*rate,v=z*rate,w=lakeWidth*.5,len=lakeLength*.5
    const c=offset-w*.33*low(v/650,157)
    const bays=.17*n(u/400,v/380,32)+.08*n(u/121,v/131,44)+.022*n(u/39,v/46,45)
    return Math.max((norm(c/w,(z-lakeCentre)/len)-1+bays)*Math.min(w,len),
      Math.abs(z-lakeCentre)-1.24*len,Math.abs(c)-1.24*w)
  }
  const climateHeight=(x,z,height,nz)=>height-datum-115*nz+55*noise(x/185,z/177,seed+251)
  const firstHigh=climate.treeLine-130
  const canBeHigh=(x,z,height)=>climateHeight(x,z,height,-1)>firstHigh
  // Shared by ground queries, the planting rules and material pages.
  function biome(x,z,height,slope,nz,wet,bank,out={},pack,step=.5,ice,loose){
    // North-facing slopes keep more snow. The sheltered, moist foothills
    // support more forest than the open floodplain or steep bare walls.
    const altitude=height-datum
    const cold=climateHeight(x,z,height,nz)
    const detail=drifts?clamp(2-step/drifts.span):0
    let snow=0
    if(detail<1&&altitude>climate.snowLine-700){
      const drift=348*n(x/373,z/490,254)+174*n(x/101,z/92,255)+77*n(x/32,z/41,256)
      snow=ramp(climate.snowLine-50,climate.snowLine+265,cold+120*(wet-.45)+drift)*
        ramp(1.8+drift*.002,.56,slope)
    }
    if(detail){
      const depth=pack??sample(x,z,step)[9]
      const ledge=ramp(2.57,1.46,slope)
      snow=mix(snow,ramp(.069,.71,depth)*ledge,detail)
    }
    if(iceDepth&&ice==null||(till||talus)&&loose==null){
      const layers=sample(x,z,step,soilSample)
      ice??=layers[10]
      loose??=soilSample.cover
    }
    if(iceDepth)snow=Math.max(snow,ramp(.06,.82,ice))
    const stone=Math.max(loose??0,ramp(.49,1.23,slope))
    let exposure=ramp(climate.treeLine+55,climate.snowLine+150,cold)
    if(bare&&snow<1&&stone<1)exposure=bare(x,z,height,cold,slope,wet,step,exposure)
    const rock=(1-snow)*Math.max(stone,exposure)
    const shore=(1-snow-rock)*ramp(6,.24,shoreDistance(x,z,bank))
    const soil=Math.max(0,1-rock-snow-shore)
    const high=soil*ramp(firstHigh,climate.treeLine+55,cold)
    const cover=noise(x/233,z/315,recipe.seed+205)+.47*noise(x/71,z/51,recipe.seed+206)
    const forest=(soil-high)*ramp(.13,.84,wet+cover*.7+.44*ramp(3,66,altitude)-.35*ramp(81,19,bank))
    out.shore=shore;out.meadow=Math.max(0,soil-high-forest)
    out.forest=forest;out.high=high;out.rock=rock;out.snow=snow
    return out
  }
  // All the nodes along a tile row share a valley axis, water level
  // and headwall. Adjacent planting queries also revisit the same
  // half-metre rows. Bound the cache per source. The slot is just a
  // hint, always check the exact coordinate and the drainage basin.
  const rows=Array.from({length:256},()=>({z:NaN,b:NaN,valley:0,high:0,level:0,span:1,head:0,bend:0,radius:0}))
  function drainage(x,z){
    const row=rows[(z*2)&255]
    if(z!==row.z){
      row.z=z
      row.valley=axis(z)
      profile(z,row)
      row.head=smooth(((start-z)*rate+405)/1000)
      row.b=NaN
    }
    const b=Math.floor((x-row.valley)/spacing+.5)
    if(b!==row.b){
      row.b=b
      row.bend=bend(z,b)
      row.radius=bankRadius(z,b)*row.span
    }
    return row
  }
  function shoreDistance(x,z,bank=site(x,z).bank){
    if(!bars||bank<=0||bank>=bars.edge)return bank
    const row=drainage(x,z)
    const line=x-row.valley-row.b*spacing-row.bend
    return bars.shore(x,z,bank,bars.amount(row,line,bank))
  }
  const stain=till&&drifts?.dust?till:null
  const loss=stain?meltDepth(drifts):0
  const soilSample={}
  const out=new Float64Array(stain?14:till?13:iceDepth?11:drifts?10:9)
  // Reused scratch per query. The first four channels are the tile
  // generator contract. Extra channels describe local water and climate.
  // With a ceiling, stop as soon as the ground is certain to end above
  // it: ledges take away no more than their bound, and loose stone,
  // ice and snow only ever add to the bed.
  const undercut=ledges?ledges.drop:0
  function evaluate(x,z,step,siteOnly,stage=SURFACE,soil=null,ceiling=Infinity){
    const u=x*rate,v=z*rate
    const row=drainage(x,z),{valley,level,head,b}=row
    const offset=x-valley-b*spacing
    const line=offset-row.bend,river=Math.abs(line)-row.radius
    const lake=b===0?lakeDistance(x,z,offset):Infinity
    // Beyond the floodplain, neighbouring catchments must approach
    // the same dry limit even with different channel widths.
    const bank=Math.min(lake,river,180)
    // Move the divide more than the valley floor. Every term at a
    // divide is evaluated in world space so neighbours share one crest.
    const h0=n(u/1700+1.64,v/1610-3.73,70)
    const h1=n((u+.27*v)/732,v/844,72)
    const h2=n((u-.2*v)/363,v/402,73)
    const a=2*Math.abs(offset)/spacing
    const phase=(x-valley)*2/spacing
    const fold=phase+(.274*h0+.066*h1+.032*h2)*smooth((a-.07)/.57)
    const ridge=Math.abs(fold-2*Math.floor((fold+1)*.5))
    // Glacial steps narrow to a gorge above the lake. The valley sides
    // close in at different rates. Aprons run right out onto level land.
    const plain=floor*2/spacing*(1-head*.96)*clamp(1.02+.7*h2-.5*h1)
    const wall=clamp((ridge-plain)/(1-plain))
    const weight=smooth(wall*3.15)
    // A point already placed on the drawn triangle needs only
    // moisture and water here. Neither depends on the summit shape.
    const moisture=clamp(climate.rain*.73+.25*h0+.18*h2+.32*(1-smooth(bank/90))-.22*weight)
    if(siteOnly)return {moisture,level,bank,lake:lake<0}
    // The lower walls carry the incision up to the old shoulders.
    // Stay flat across the floodplain and preserve every crest.
    const high=level===row.high||wall>=.42?row.high:mix(level,row.high,smooth(wall/.42))
    let rise=0,apron=0
    if(wall>0){
      // Each spur grows from a crest. A succession of overlapping planes
      // cuts peaks and saddles, rather than perturbing a straight skyline.
      const skew=u-132*h0+62*h2
      const cross=v+.21*u+222*h1-165*h0
      const spine=cross+48*h2
      const primary=roof(spine/2680+.15+low(u/3400,85)*.35)
      const secondary=roof(spine/1030+.57+.45*h1)
      const summit=.54+.435*primary+.12*secondary+.33*n(u/2190,v/1655,97)
      // Cross-cutting hollows open wider as they descend to the valley.
      const gully=cross+.13*u+81*n(skew/595,cross/620,83)
      const ribs=n(skew/622,gully/874,86)
      const cut=n((skew+73*ribs)/398,gully/341,87)
      const flute=n((u+24*ribs)/178,(gully+22*cut)/117,88)
      const hollow=n((u+.11*gully)/622,gully/517,89)
      const ridgelet=Math.abs(hollow)-.19
      const spurs=.124*ribs+.068*cut+.032*flute+.097*ridgelet
      const startSlope=wall*(.78+.22*wall)
      const crest=layered ? .113*smooth((wall-.6)*5.1):.08*wall*wall
      const face=(startSlope+crest)*mix(.72,summit,weight)
      const bench=head*(.021+.043*smooth((wall-.085)*7))*smooth(wall*24)
      const incision=flanks?flanks.liftAt(u,v,wall,h0,h1,h2,summit,step*rate):0
      const raw=face+smooth(wall*5)*spurs+bench+incision
      const crestShape=upper&&wall>.24?upper.shape(u,v,fold,wall,h0,h1,h2,summit,raw,spurs,incision,step*rate):null
      const profile=raw+(crestShape?.lift??0)
      // Snow, water and talus occupy the lower angle shelves. Leave
      // exposed faces between them, cutting obliquely across a spur.
      // Give a deep cut a sloping floor instead of clipping the
      // bottom of every gully at the height of the floodplain.
      const lower=wall*.212,round=wall*.132
      const base=flanks&&profile<lower+round?
        lower+round*sq(clamp(.5+.5*(profile-lower)/round)):Math.max(0,profile)
      rise=relief*(base*smooth(wall*14))
      const mass=relief/1690
      const show=weight+head*(1-weight)*smooth(wall*12)
      const rockiness=smooth(.57+ribs*.66-h0+.91*h2+.65*flute)
      if(layered){
        const erode=column.erosion(rise+high+column.plane(x,z))
        rise+=show*erode*clamp(fracture*(.72+.46*rockiness))
      }
      // The small joints are strongest on the headwalls. Suppress
      // wavelengths that the requested tile cannot resolve.
      const ampl=mass*fracture*show*(crestShape?.exposure??1)*mix(.43,1.16,smooth(.59+cut*1.6+.83*ribs))
      const s=step*rate
      if(s<79){
        const cleft=Math.abs(n((skew+74*ribs)/140,(gully+13*flute)/79,103))
        let detail=38*(cleft-.17)*clamp(79/s-1)
        if(s<35)detail+=21*n((u+15*flute)/33,(gully+9*cut)/44,101)*clamp(35/s-1)
        if(s<17)detail+=7.6*n(skew/22,cross/17,105)*clamp(17/s-1)
        if(s<9)detail+=3.4*n(u/10,v/9,110)*clamp(9/s-1)
        if(s<4)detail+=1.35*n(u/4.3,v/4,111)*clamp(4/s-1)
        rise+=ampl*detail
      }
      if(foot){
        apron=foot.amount(wall,bank)
        if(apron)rise+=apron*foot.offset(x,z,u,v,rise,high,h0,h1,flute,s)
      }
    }
    // Minor relief fades at the waterline. Determine the sign of the
    // bed from the same bank used for water, driftwood and vegetation.
    let y,exposed=0
    const bar=bars&&bank<bars.edge?bars.amount(row,line,bank):0
    if(bank<0){
      const bed=Math.max(clamp(-river/(width*row.span*.39))*depth*(1+.23*low(z/81,71))*(bar?1-bars.scour*bar:1),
        Math.min(-lake*.22,Math.min(63,lakeWidth*.077)))
      y=level-bed
    }else{
      const field=1.42+.84*n(u/124,v/126,117)+.34*n(x/33,z/28,116)
      let micro=.18*n(x/9,z/8,121)
      if(step<4)micro+=.079*n(x/3.8,z/4.3,120)*clamp(4/step-1)
      if(step<1.6)micro+=.036*n(x/1.5,z/1.9,122)*clamp(1.6/step-1)
      const shore=smooth(bank/2)
      const flat=field*smooth(bank/20)+1.6*smooth(bank/161)+.17*shore+micro*shore
      const terrace=bar?bars.terrace(x,z,bank,bar,flat,step):flat
      const land=smooth(bank/108)
      const base=high===level||land===1?high:mix(level,high,land)
      y=base+Math.max(0,terrace+rise*land)
      if(y-undercut>ceiling)return null
      if(ledges&&stage>=EXPOSED){
        exposed=ledges.amount(wall,bank)
        if(exposed)y=Math.max(base,y+exposed*ledges.offset(x,z,y,step))
        if(y>ceiling)return null
      }
    }
    if(stage<SURFACE)return y
    // Glaciers already carry and deposit their own stone. Give the
    // dry fan only the ground left free by permanent ice and till.
    let ice=iceDepth?iceDepth(x,z,y,bank,step,till,glacierBed):0
    let lift=till?.lift??0
    let coverTill=till?.cover??0
    const room=talus?1-(glacierBed?.scour??0):0
    let rubble=room?room*talus.lift(x,z,y,wall,bank,step):0
    y+=rubble
    // A glacier can swallow seasonal snow on the rock. Keep any deeper
    // remnant on top of it and leave authored platforms in control.
    let pack=snowDepth?snowDepth(x,z,y,bank,moisture,step,stain,ice):0
    y+=lift
    if(ice||lift)pack=Math.max(0,pack-ice-lift)
    for(const p of insets){
      const r=norm(x-p.centre[0],z-p.centre[1])
      if(r<p.radius){
        const weight=smooth((p.radius-r)/p.blend)
        y=mix(y,p.height,weight)
        pack*=1-weight
        ice*=1-weight
        coverTill*=1-weight
        lift*=1-weight
        rubble*=1-weight
      }
    }
    const unknown=weight*fracture*relief/1690
    out[0]=y+ice+pack
    if(drifts)out[9]=pack
    if(iceDepth)out[10]=ice
    if(till){out[11]=coverTill;out[12]=lift}
    if(stain)out[13]=stain.dust*ramp(0,.23,pack)
    // Leave the optional snow and ice channels absent when disabled.
    // A caller needing the loose surface can reuse its own scratch.
    if(soil){
      soil.talus=talusCover(rubble)*room
      soil.depth=rubble
      soil.cover=Math.max(coverTill,soil.talus)
      soil.moraine=Math.max(.82*coverTill,Math.min(1,(lift-.04)/.48))
    }
    out[1]=sq(unknown*.21*clamp(step/6))+(apron?sq(apron*foot.roughness*clamp(step*rate/5)):0)
    if(exposed)out[1]+=sq(exposed*ledges.roughness*clamp(step/5))
    out[2]=moisture
    const omitted=(bar?bars.omitted(bar,step):0)+(flanks?weight*flanks.omitted(step*rate):0)+(apron?apron*foot.omitted(step*rate):0)+
      (upper&&wall>.24?upper.omitted(step*rate):0)+(exposed?exposed*ledges.omitted(step):0)+
      (talus&&wall>.16&&bank>42&&step>.5?talus.depth:0)+
      (coverTill?8*climate.glaciers.moraine*clamp(step/1.5-1):0)+
      (loss&&coverTill?loss*clamp(step/1.25-1):0)+
      (iceDepth&&ice?36*climate.glaciers.fracture*clamp(step/1.5-1):0)+
      (drifts&&y>datum+climate.snowLine-640?4*drifts.depth*clamp(step/drifts.span-1):0)
    out[3]=Math.min(relief,step*(1.15+4.35*unknown)+omitted)
    out[4]=level
    out[5]=bank
    out[6]=lake
    out[7]=line
    out[8]=wall
    return out
  }
  const sample=(x,z,step=.5,soil=null)=>evaluate(x,z,step,false,SURFACE,soil)
  // The same, or null for a site that is certainly higher than the
  // ceiling. Above the tree line that takes a fifth of the work. An
  // authored inset can lower the ground, so look at those in full.
  const sampleBelow=(x,z,step,soil,ceiling)=>evaluate(x,z,step,false,SURFACE,soil,
    insets.some(p=>norm(x-p.centre[0],z-p.centre[1])<p.radius)?Infinity:ceiling)
  // The height at which a site has this climateHeight.
  const heightAtClimate=(x,z,cold,nz)=>cold+datum+115*nz-55*noise(x/185,z/177,seed+251)
  const site=(x,z)=>evaluate(x,z,0,true)
  const min=Math.min(datum-12000*grade-70,...insets.map(p=>p.height))
  const max=Math.max(datum+6000*grade+relief*(upper?4.1:flanks?3.6:2.7)+100+(drifts?4*drifts.depth:0)+(iceDepth?520:0)+(talus?.depth??0),...insets.map(p=>p.height))
  return {recipe,sample,sampleBelow,heightAtClimate,site,column,biome,shoreDistance,climateHeight,canBeHigh,watercourse,channelSlope,lakeDistance,range:[min,max],height:(x,z,step=.5)=>sample(x,z,step)[0]}
}
