// A log-polar heightfield centred on the playing area. Every row spans a
// full circle and has roughly the same apparent angular detail. Sampling
// continuous Cartesian noise keeps both sides of the wrap adjacent.
const tau=2*Math.PI
export const nearHill=242, farHill=4220
export const radiusAt=(i,rows)=>nearHill*(farHill/nearHill)**(i/(rows-1))

function noiseSource(){
  const values=new Float32Array(65536)
  let s=482132
  for(let i=0;i<values.length;i++){
    s=(Math.imul(1664525,s)+1013904223)>>>0
    values[i]=s/2147483648-1
  }
  const read=(i,j)=>values[(i&255)+256*(j&255)]
  return (x,z)=>{
    const i=Math.floor(x),j=Math.floor(z)
    const dx=x-i,dz=z-j
    const a=dx*dx*(3-2*dx),b=dz*dz*(3-2*dz)
    const l=read(i,j),r=read(i,j+1)
    return (l+(read(i+1,j)-l)*a)*(1-b)+(r+(read(i+1,j+1)-r)*a)*b
  }
}

export function ridges(width,rows){
  const height=new Float32Array(width*rows)
  const noise=noiseSource()
  const clamp=x=>Math.min(1,Math.max(0,x))
  const peak=x=>Math.max(0,1-Math.abs(x))
  const row=()=>new Float64Array(width)
  const pass=row(),hill=row(),mid=row(),high=row(),lower=row(),upper=row(),summit=row()
  const x=new Float32Array(width),z=new Float32Array(width)
  for(let j=0;j<width;j++){
    const angle=((j+.5)/width-.5)*tau
    x[j]=Math.cos(angle)
    z[j]=Math.sin(angle)
    const u=x[j],v=z[j]
    // Keep a lower pass around the break in the cloud deck.
    pass[j]=1-.79*clamp((u*.986-v*.164-.66)/.32)
    const spine=(a,b,falloff)=>peak(Math.hypot(u-a,v-b)/falloff)
    const range=Math.max(spine(-.70,-.714,.4)*.68,spine(-.215,-.977,.29)*.94,
      spine(.086,-.996,.173)*.7,spine(.55,-.835,.29)*.39,
      spine(-.988,.155,.49)*.44,spine(-.715,.7,.34)*.88,
      spine(-.148,.989,.35)*.47,spine(.377,.926,.44),
      spine(.859,.512,.34)*.6)
    hill[j]=.19-noise(u*4,v*4)*.058
    mid[j]=.51-noise(u*5+3,v*5)*.073
    high[j]=.84-noise(u*4-6,v*4)*.073
    lower[j]=.052+.03*noise(u*4+4,v*4)
    upper[j]=.096+.046*noise(u*6,v*6-18)
    summit[j]=.086+.183*range+.062*noise(u*12,v*12+17)
  }
  for(let i=0;i<rows;i++){
    const r=radiusAt(i,rows)
    const t=i/(rows-1),apron=clamp((t-.022)*6)
    for(let j=0;j<width;j++){
      const u=x[j],v=z[j],px=u*r,pz=v*r
      const foothills=peak((t-hill[j])/.168)
      const middle=peak((t-mid[j])/.21)
      const ridge=peak((t-high[j])/.262)
      const large=foothills*lower[j]+middle*upper[j]+ridge*summit[j]
      let a=px/439+noise(px/152,pz/152)*.13,b=pz/439+noise(px/193,pz/193)*.13
      let heightNoise=0,amplitude=1,weight=.91
      for(let k=0;k<8;k++){
        const h=1-Math.abs(noise(a,b))
        heightNoise+=(h*h-.52)*amplitude*weight
        weight=clamp(h*h*1.97)
        amplitude*=.529
        const next=a*1.592-b*1.27+4.83
        b=a*1.27+b*1.592-7.37
        a=next
      }
      const rough=heightNoise*(.018+.056*t)*apron
      const forest=clamp((.48-t)*7)*apron*(1.8+4.2*noise(px*.54,pz*.54))
      height[i*width+j]=Math.max(0,(large+rough+.018)*pass[j]*r+forest)
    }
  }
  // Return metre elevation, dH/d(arc length), dH/dr and a cavity
  // measure for the thin haze suspended between buttresses.
  const data=new Float32Array(width*rows*4)
  for(let i=0;i<rows;i++){
    const r=radiusAt(i,rows),lo=Math.max(0,i-1),hi=Math.min(rows-1,i+1)
    const across=2*tau*r/width,radial=radiusAt(hi,rows)-radiusAt(lo,rows)
    for(let j=0;j<width;j++){
      const n=i*width+j,at=k=>height[i*width+(j+width+k)%width]
      const gradient=(at(1)-at(-1))/across
      const slope=(height[hi*width+j]-height[lo*width+j])/radial
      const cavity=clamp(.5+((at(6)+at(-6))*.5-height[n])/(3*across))
      data[n*4]=height[n]
      data[n*4+1]=gradient
      data[n*4+2]=slope
      data[n*4+3]=cavity
    }
  }
  return data
}

// A circular height strip on each near ring. A single channel is
// sufficient because the distant slope below supplies the lighting.
export function forestRings(cols,steps){
  const data=new Uint8Array(cols*steps)
  let seed=1977
  const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  for(let row=0;row<steps;row++){
    const distance=radiusAt(row,steps)
    const metre=cols/(Math.PI*2*distance)
    if(distance<269||distance>965)continue
    const count=Math.round(cols/(metre*2.19))
    const phase=rnd()*Math.PI*2
    for(let n=0;n<count;n++){
      const u=(n+rnd())/count
      const angle=u*Math.PI*2
      const clearing=.44+.33*Math.sin(9*angle+phase)+.22*Math.cos(angle*17-phase)+.23*Math.sin(angle*31)
      if(rnd()>clearing)continue
      const envelope=Math.min(1,(distance-269)/96,(965-distance)/235)
      const height=(7+11*rnd())*envelope*(.76+.36*clearing)
      const half=metre*(1.31+1.3*rnd())
      const peak=u*cols
      for(let j=Math.ceil(peak-half);j<=Math.floor(peak+half);j++){
        const shape=1-Math.abs(j-peak)/half
        const k=row*cols+(j+cols)%cols
        data[k]=Math.max(data[k],Math.round(height*(.91+.18*rnd())*shape**.69*10))
      }
    }
  }
  return data
}
