// Only x and z of the buried vertex choose its group. Keep both ends
// of its displacement in that group, even if it crosses a page edge.
// The worker does the vertex scan once. A custom mesh with no page
// extent can use a single group.
export function liftedBoxes({position,rise},x0=0,z0=0,size=0){
  if(!position.length)return new Float64Array(0)
  const side=size?8:1,scale=size?side/size:0
  const boxes=new Float64Array(side*side*6)
  for(let k=0;k<boxes.length;k+=6){
    boxes[k]=boxes[k+1]=boxes[k+2]=Infinity
    boxes[k+3]=boxes[k+4]=boxes[k+5]=-Infinity
  }
  const cell=d=>Math.max(0,Math.min(side-1,Math.floor(d*scale)))
  for(let i=0;i<position.length;i+=3){
    const x=position[i],y=position[i+1],z=position[i+2]
    const a=x+rise[i],b=y+rise[i+1],c=z+rise[i+2]
    const k=6*(cell(x-x0)+side*cell(z-z0))
    boxes[k]=Math.min(boxes[k],x,a)
    boxes[k+1]=Math.min(boxes[k+1],y,b)
    boxes[k+2]=Math.min(boxes[k+2],z,c)
    boxes[k+3]=Math.max(boxes[k+3],x,a)
    boxes[k+4]=Math.max(boxes[k+4],y,b)
    boxes[k+5]=Math.max(boxes[k+5],z,c)
  }
  let end=0
  for(let k=0;k<boxes.length;k+=6){
    if(boxes[k]===Infinity)continue
    if(end!==k)boxes.copyWithin(end,k,k+6)
    end+=6
  }
  return end===boxes.length?boxes:boxes.slice(0,end)
}
