// Slice the mapped stem once per crown shape. The workers can then
// find the bark under a root at any height and bearing without a mesh
// or a scene. Bearings increase from +Z towards +X as in tree placement.
const turn=2*Math.PI
const width=96,rows=32,stride=8
const rays=Array.from({length:width},(_,i)=>[Math.sin(turn*i/width),Math.cos(turn*i/width)])

export function rootCollar(geometry,height,{radius,wrap=1}){
  const {index,attributes:{position:p,uv,normal:n,color:c}}=geometry
  if(!index||index.count%3||index.itemSize!==1||c&&c.itemSize<3||p?.itemSize!==3||uv?.itemSize!==2||n?.itemSize!==3||
    [uv,n,c].some(a=>a&&a.count!==p.count)||!Number.isFinite(height)||height<=0||
    !(radius>0&&radius<1)||!Number.isInteger(wrap)||wrap<1)
    throw TypeError('Expected an indexed stem with mapped bark and a root profile')
  const step=3*radius*height/rows,low=-step*6
  const table=new Float32Array(width*(rows+1)*stride)
  function edge(a,b,y){
    const t=(y-p.getY(a))/(p.getY(b)-p.getY(a))
    const at=(u,v)=>u+(v-u)*t
    const x=m=>at(m.getX(a),m.getX(b)),z=m=>at(m.getZ(a),m.getZ(b))
    return [x(p),z(p),x(uv),x(n),at(n.getY(a),n.getY(b)),z(n),
      c?x(c):1,c?at(c.getY(a),c.getY(b)):1,c?z(c):1]
  }
  for(let k=0;k<index.count;k+=3){
    const a=index.getX(k),b=index.getX(k+1),c=index.getX(k+2)
    const ya=p.getY(a),yb=p.getY(b),yc=p.getY(c)
    const start=Math.max(0,Math.floor((Math.min(ya,yb,yc)-low)/step))
    const end=Math.min(rows+1,1+Math.floor((Math.max(ya,yb,yc)-low)/step))
    for(let row=start;row<end;row++){
      const y=low+row*step,ab=(ya<=y)!==(yb<=y),bc=(yb<=y)!==(yc<=y)
      if(!ab&&!bc)continue
      const l=ab?edge(a,b,y):edge(c,a,y),r=bc?edge(b,c,y):edge(c,a,y)
      for(let i=0;i<width;i++){
        const [x,z]=rays[i]
        const u=l[0]*z-l[1]*x,v=r[0]*z-r[1]*x
        if(u*v>1e-15||u===v)continue
        const t=Math.max(0,Math.min(1,u/(u-v))),at=j=>l[j]+(r[j]-l[j])*t
        const d=at(0)*x+at(1)*z
        const j=(row*width+i)*stride
        if(d<=0||table[j]&&table[j]<=d)continue
        table[j]=d
        // Store only the error from an ideal cylinder, so interpolation
        // across both the chart cut and the last column stays continuous.
        const delta=at(2)-wrap*(i/width-.25)
        table[j+1]=delta-Math.round(delta)
        for(let q=2;q<stride;q++)table[j+q]=at(q+1)
      }
    }
  }
  if(!table.every((x,i)=>Number.isFinite(x)&&(i%stride||x>0)))
    throw Error('Root fit requires a closed trunk around the model origin through the collar')
  // A different scan can start at any phase, including half a tile.
  for(let j=stride+1;j<table.length;j+=stride){
    const prev=j-(j%(stride*width)===1?stride*width:stride)
    table[j]-=Math.round(table[j]-table[prev])
  }
  return {table,low,step,height,wrap}
}

// out = [radius, bark U, normal XYZ, stain RGB]. Bark V is height
// divided by scan size, as in stemMapping.
export function sampleCollar({table,low,step,wrap},angle,height,out){
  const x=(angle/turn-Math.floor(angle/turn))*width%width
  const y=Math.max(0,Math.min(rows,(height-low)/step))
  const i=Math.floor(x),j=Math.min(rows-1,Math.floor(y))
  const u=x-i,v=y-j
  const a=(j*width+i)*stride,b=(j*width+(i+1)%width)*stride
  const c=a+width*stride,d=b+width*stride
  for(let k=0;k<stride;k++)out[k]=(table[a+k]*(1-u)+table[b+k]*u)*(1-v)+
    (table[c+k]*(1-u)+table[d+k]*u)*v
  out[1]+=wrap*(angle/turn-.25)
  return out
}
