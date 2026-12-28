// Low-frequency radiance for rays that leave a scene. U follows
// equirectangular azimuth. V follows world height on the unit sphere,
// so every bin has equal solid angle, even at the poles.
export const SKY_COLUMNS=16,SKY_ROWS=8
const tau=2*Math.PI,area=2*tau/(SKY_COLUMNS*SKY_ROWS)

// Area average, including partial texels at bin boundaries. The image
// may be of any size. A linear ramp of latitude in the source is not a
// linear ramp of height on a sphere.
export function skyTable({data,width,height,flipY=false,decode=x=>x}){
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    data.length!==width*height*4)throw RangeError('Expected a complete RGBA sky')
  const y=new Float64Array(height+1)
  for(let i=0;i<=height;i++)y[i]=-Math.cos(Math.PI*i/height)
  const table=new Float32Array(SKY_COLUMNS*SKY_ROWS*4)
  for(let j=0;j<SKY_ROWS;j++){
    const bottom=2*j/SKY_ROWS-1,top=2*(j+1)/SKY_ROWS-1
    for(let i=0;i<SKY_COLUMNS;i++){
      const left=width*i/SKY_COLUMNS,right=width*(i+1)/SKY_COLUMNS
      let r=0,g=0,b=0
      for(let row=0;row<height;row++){
        const h=Math.min(top,y[row+1])-Math.max(bottom,y[row])
        if(h<=0)continue
        const offset=(flipY?height-1-row:row)*width
        for(let x=Math.floor(left);x<right;x++){
          const k=(offset+x)*4,w=h*(Math.min(right,x+1)-Math.max(left,x))
          r+=decode(data[k])*w;g+=decode(data[k+1])*w;b+=decode(data[k+2])*w
        }
      }
      const k=(i+j*SKY_COLUMNS)*4,scale=tau/(width*area)
      table[k]=r*scale;table[k+1]=g*scale;table[k+2]=b*scale
    }
  }
  if(!table.every(v=>Number.isFinite(v)&&v>=0))throw RangeError('Invalid sky radiance')
  return table
}

// Project the same piecewise-constant table read by the GPU onto its
// first four irradiance coefficients. Integrate the unit direction over
// each bin exactly. A narrow bright band should cast light sideways too.
const radial=y=>(Math.asin(y)+y*Math.sqrt(1-y*y))*.5
export function skyMoments(table){
  if(table.length!==4*SKY_COLUMNS*SKY_ROWS)throw RangeError('Invalid sky table')
  const a=[0,0,0],x=[0,0,0],y=[0,0,0],z=[0,0,0]
  for(let j=0;j<SKY_ROWS;j++){
    const lo=2*j/SKY_ROWS-1,hi=2*(j+1)/SKY_ROWS-1
    const r=radial(hi)-radial(lo)
    for(let i=0;i<SKY_COLUMNS;i++){
      const left=tau*(i/SKY_COLUMNS-.5),right=tau*((i+1)/SKY_COLUMNS-.5)
      const u=r*(Math.sin(right)-Math.sin(left)),v=r*(Math.cos(left)-Math.cos(right))
      for(let c=0;c<3;c++){
        const value=table[(i+j*SKY_COLUMNS)*4+c]
        a[c]+=value*area*.25
        x[c]+=value*u*.5
        y[c]+=value*area*(lo+hi)*.25
        z[c]+=value*v*.5
      }
    }
  }
  return {a,x,y,z}
}
