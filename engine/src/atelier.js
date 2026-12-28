// Four square room surfaces share one colour layer. Coordinates in the
// drawing are in a 1K square, top to bottom. Mips soften distant interiors.
export function walls(size){
  const tile=size/2
  const canvas=new OffscreenCanvas(2*tile,2*tile)
  const c=canvas.getContext('2d',{alpha:false})
  c.scale(tile/1024,tile/1024)
  let state=3918
  const rnd=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296)
  const fill=(color,x,y,w,h)=>{c.fillStyle=color;c.fillRect(x,y,w,h)}
  const grad=(x,y,u,v,...colors)=>{
    const g=c.createLinearGradient(x,y,u,v)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  const wood=(x,y,w,h)=>{
    fill('#140e0a',x-3,y-1,w+6,h+5)
    fill(grad(x,y,x+(w<h?w:0),y+(w<h?0:h),'#482819','#291911','#201410'),x,y,w,h)
    for(let k=0;k<(w<h?w:h)*.72;k++){
      const u=rnd(),v=rnd(),s=.28*rnd()
      const tone=rnd()<.5?'#b6875730':'#10080a52'
      if(w<h)fill(tone,x+w*u,y+h*v,1.7,h*Math.min(1-v,s))
      else fill(tone,x+w*u,y+h*v,w*Math.min(1-u,s),1.7)
    }
    fill('#9c6442',x,y,w,2)
    fill('#482b1f',x,y+h-3,w,2)
  }
  const plaster=()=>{
    fill(grad(0,0,0,755,'#3d3024','#ecd4ad','#cda575','#64402b'),0,0,1024,1024)
    for(let i=0;i<860;i++){
      const r=rnd()*49
      fill(rnd()<.5?'#6624000c':'#f5e3d410',rnd()*1024,rnd()*1024,r*rnd(),r)
    }
    for(let x=0;x<1024;x+=128)wood(x,703,125,321)
    wood(0,712,1024,46)
    wood(0,691,1024,18)
    wood(0,958,1024,60)
    for(const x of [27,944])wood(x,0,53,1024)
    wood(0,25,1024,62)
  }
  const shelf=x=>{
    fill('#170f0b',x,140,370,842)
    wood(x,105,19,867)
    wood(x+351,105,19,867)
    for(let y=958;y>126;y-=136){
      for(let a=x+27;a<x+335;){
        const w=11+rnd()*19,h=57+rnd()*56
        const spine=['#714333','#845034','#444535','#321d1a','#725f46','#3f3331'][Math.floor(6*rnd())]
        c.save()
        c.translate(a,y)
        c.rotate((rnd()-.5)*.074)
        fill(grad(0,0,w,0,'#231812',spine,'#180f09'),0,-h,w,h)
        fill('#c59e60',2,-h+10,w-4,2)
        fill('#ba794a99',2,-h+14,w-4,2)
        fill('#cb945566',2,-h+22,w-4,7)
        fill('#81582f',2,-13,w-4,3)
        c.restore()
        a+=w+1
      }
      wood(x-3,y,376,16)
      fill(grad(0,y+15,0,y+60,'#100805cc','#1b0e0800'),x+18,y+15,334,45)
    }
    wood(x-12,98,394,36)
  }
  const painting=()=>{
    for(const [i,color] of ['#180f0a','#97612a','#d6a055','#492818','#9c713a','#543919','#daab68'].entries())
      fill(color,260+i*6,137+i*6,504-i*12,355-i*12)
    fill(grad(0,179,0,443,'#3e352d','#d8b775','#524739'),302,179,420,271)
    for(let j=0;j<4;j++){
      let y=312+j*23
      for(let x=302;x<722;x+=2){
        y+=rnd()*8-4
        const a=Math.max(182,Math.min(445,y+22*Math.sin(x*.024+3*j)))
        fill(['#736046','#594533','#372d25','#161819'][j],x,a,2,450-a)
      }
    }
  }
  const hearth=()=>{
    for(let j=0;j<6;j++)for(let i=0;i<4;i++){
      const x=207+153*i
      fill(grad(x,0,x+156,0,'#564336','#765d4b','#594638'),x,568+j*70,150,68)
    }
    wood(175,527,674,42)
    wood(195,565,634,19)
    fill('#180e08',312,624,400,378)
    const g=c.createRadialGradient(512,936,14,512,931,244)
    g.addColorStop(0,'#fffadc')
    g.addColorStop(.4,'#ff8321')
    g.addColorStop(1,'#110a06')
    fill(g,320,636,384,344)
    for(let i=0;i<18;i++){
      c.save()
      c.translate(392+242*rnd(),969)
      c.rotate(rnd()*.53-.27)
      fill('#29150e',0,0,14,-82*rnd())
      c.restore()
    }
  }
  for(let i=0;i<4;i++){
    c.save()
    c.translate(i%2*1024,i>=2?1024:0)
    c.beginPath();c.rect(0,0,1024,1024);c.clip()
    if(i!==3)plaster()
    if(i===0){painting();hearth()}
    if(i===1){shelf(105);shelf(550)}
    if(i===2){
      wood(478,0,66,1024)
      for(const side of [-1,1]){
        c.save()
        c.translate(511,187)
        c.rotate(side*.84)
        wood(-24,-158,48,180)
        c.restore()
      }
    }
    if(i===3){
      for(let j=0;j<16;j++)wood(0,j*64,1024,62)
      for(let j=0;j<4;j++)wood(116+j*256,0,36,1024)
    }
    for(const [x,y] of [[0,1],[1,0]]){
      const fall=grad(0,0,1024*x,1024*y,'#100909a6','#160d0800','#150d0900','#10080899')
      fill(fall,0,0,1024,1024)
    }
    c.restore()
  }
  return c.getImageData(0,0,size,size).data
}
