// The skyline of a continuous height field seen from above, for squares of ground that come in order from the eye
// outwards: of two squares that one line of sight crosses the nearer one must come first (patch-choice.js).
//
// For each interval of directions a lower bound is kept on the slope up to which the ground seen so far hides what
// lies behind it. A square raises an interval only if it covers all of it, and is hidden only if it lies below the
// skyline in every interval it touches. Slopes are over the horizontal distance, since some are negative.
const intervals=2048,turn=intervals/4
// A direction as a number from -1 (towards -z) over 0 (+x), 1 (+z) and 2 (-x) to 3: it only has to grow with the
// angle, and this takes one division.
const bearing=(x,z)=>x>=0?z/(x+Math.abs(z)):2-z/(Math.abs(z)-x)

export function skyline(){
  const lines=new Float64Array(intervals)
  let near=0,far=0,left=0,right=0
  return {
    clear(){lines.fill(-Infinity)},
    // The square to be asked about or added next: its corner relative to the eye. Returns its horizontal distance.
    place(x,z,size){
      const u=x+size,v=z+size
      const dx=Math.max(x,0,-u),dz=Math.max(z,0,-v),ax=Math.max(-x,u),az=Math.max(-z,v)
      near=Math.sqrt(dx*dx+dz*dz)
      far=Math.sqrt(ax*ax+az*az)
      if(!near)return 0
      // The two corners it seems widest between.
      const a=bearing(z>0||v>=0&&u<0?u:x,x>0||u>=0&&z>0?z:v)
      let b=bearing(z>0||v>=0&&x>0?x:u,u<0||x<=0&&z>0?z:v)
      if(b<a)b+=4
      left=(a+1)*turn
      right=(b+1)*turn
      return near
    },
    // Whether everything up to this height above the eye is out of sight.
    hides(rise){
      const slope=rise/(rise>0?near:far),end=Math.ceil(right)
      for(let i=Math.floor(left);i<end;i++)if(slope>=lines[i&(intervals-1)])return false
      return true
    },
    // The ground of the square is at least this high above the eye everywhere.
    raise(rise){
      const slope=rise/(rise<0?near:far),end=Math.floor(right)
      for(let i=Math.ceil(left);i<end;i++){
        const k=i&(intervals-1)
        if(slope>lines[k])lines[k]=slope
      }
    }
  }
}
