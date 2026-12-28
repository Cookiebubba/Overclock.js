// Used by planting workers and by model preparation. No scene or GPU
// objects are needed to validate an authored silhouette.
export function crownProfile({spread=1,lift=0,taper=0,tip,sweep,floorOffset}={}){
  if(!(Number.isFinite(spread)&&spread>=.25&&spread<=1.5&&Number.isFinite(lift)&&lift>=0&&lift<=.75&&
    Number.isFinite(taper)&&taper>=0&&taper<=.85))throw RangeError('Invalid crown dimensions')
  const form={spread,lift,taper}
  if(tip!==undefined){
    const {drop=0,turn=0}=tip??{}
    if(!tip||typeof tip!=='object'||Array.isArray(tip)||
       !Number.isFinite(drop)||drop<0||drop>.65||!Number.isFinite(turn)||Math.abs(turn)>.25)
      throw RangeError('Invalid crown tip')
    if(drop||turn)form.tip={drop,turn}
  }
  if(floorOffset!==undefined){
    if(!Array.isArray(floorOffset)||floorOffset.length!==2||!Array.from(floorOffset).every(Number.isFinite)||
       Math.hypot(...floorOffset)>1)throw RangeError('Invalid crown floor offset')
    form.floorOffset=[...floorOffset]
  }
  if(sweep===undefined)return form
  const {lean=0,flag=0,curl=0,bare=0}=sweep??{}
  if(!sweep||typeof sweep!=='object'||Array.isArray(sweep)||
    !Number.isFinite(lean)||lean<0||lean>.6||
    !Number.isFinite(flag)||flag<0||flag>.75||
    !Number.isFinite(curl)||Math.abs(curl)>.12||!Number.isFinite(bare)||bare<0||bare>1)
    throw RangeError('Invalid crown sweep')
  return {...form,sweep:{lean,flag,curl,bare}}
}
