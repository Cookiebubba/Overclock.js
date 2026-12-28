// Layers that show what rain and snow have left behind. A layer with
// weather:true is told by the weather and not by its own number: a soak by how
// wet the ground looks, a pool by how much water stands on it, a coat by how
// much snow lies. What it is told holds for open, level ground:
//
//   {wet: 0 to 1, water: millimetres, snow: centimetres}
//
// as world.wetAt(place) gives it (src/clouds).

// How high water has to stand for there to be so much of it, spread evenly over
// all of the ground: it runs into the lowest places first. heights: how high the
// ground is at places picked evenly, from low to high. All in metres.
export function standing(heights,water){
  let sum=0,level=-1
  for(let i=0;i<heights.length;i++){
    sum+=heights[i];level=(water*heights.length+sum)/(i+1)
    if(level<=heights[i+1])break
  }
  return level
}

// layers: as stackOf gives them. params: their numbers by name. heightAt: how
// high the ground is at a place without the layers from one of them on.
// Returns what tells them. It changes a number only when one could see that:
// whatever changes is worked out anew.
export function byWeather(layers,params,heightAt,{count=1500}={}){
  const told=layers.map((l,i)=>({l,i})).filter(({l})=>l.weather),known=new Map()
  const put=({name},key,v)=>{const p=params[name+'.'+key];if(p.value!==v)p.value=v}
  // Places that never lie in a row, over some repeats of the picture.
  const heightsUnder=i=>{
    if(!known.has(i)){
      const wide=4*([layers[0].size].flat()[0]??2),list=new Float32Array(count)
      for(let n=0;n<count;n++){const x=(n*.7548776662)%1*wide,z=(n*.5698402909)%1*wide;list[n]=heightAt({place:[x,0,z],normal:[0,1,0],uv:[x,z]},i)}
      known.set(i,list.sort())
    }
    return known.get(i)
  }
  const tell=({wet=0,water=0,snow=0}={})=>{
    for(const {l,i} of told){
      if(l.rule==='soak')put(l,'amount',l.amount*Math.round(Math.min(1,wet)*64)/64)
      else if(l.rule==='pool')put(l,'level',water<.05?-1:standing(heightsUnder(i),Math.round(water*20)/20000))
      else put(l,'thickness',Math.min(l.thickness,Math.round(snow*10)/1000))
    }
  }
  // The ground is another one now.
  tell.anew=()=>known.clear()
  return tell
}
