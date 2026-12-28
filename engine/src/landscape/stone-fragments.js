// Short, broken plates with a buried skirt, a tilted top and a mixture
// of the local stone colour and darker soil. Use the slope under each
// piece. The buried edge is darker even between shadow samples.
export function fragments(height,{fine=false,print=null}={}){
  const position=[],normal=[],color=[],index=[],burial=[],uv=[]
  let count=0,support=0
  function soil(bed,edge){
    support+=bed.build({position,normal,color,burial,index,uv},height,edge)
  }
  function add(x,z,r,depth,tint,draw,bed,richness=1){
    const lift=bed?.lift(x,z)??0
    const y=height(x,z)+lift
    const dx=(height(x+r,z)-height(x-r,z))/(2*r),dz=(height(x,z+r)-height(x,z-r))/(2*r)
    if(dx*dx+dz*dz>1.48)return
    // Exposed fines include sharper, freshly broken wedges. The chips
    // lodged in a boulder bed retain their more rounded, worn profile.
    const n=fine?4+Math.floor(draw(4)*2.32):draw(4)<.54?5:6
    const start=burial.length,begin=index.length
    const yaw=draw(5)*2*Math.PI,c=Math.cos(yaw),s=Math.sin(yaw)
    const w=r*(fine ? .34+.65*draw(6) : .47+.51*draw(6))
    const h=w*(fine ? .29+.72*draw(7) : .27+.59*draw(7)),drop=.014+3*r+lift
    const mineral=fine?richness*draw(8)**.42:draw(8)**.74,soil=1-mineral
    const value=fine ? .14+1.88*draw(9)**1.53 : (.62+1.02*draw(9))*(.93+.07*depth)
    const warmth=fine ? .22*(draw(32)-.63) : 0
    const red=value*(1+warmth)*(.081*soil+.164*tint[0]*mineral)
    const green=value*(.067*soil+.151*tint[1]*mineral)
    const blue=value*(1-.83*warmth)*(.045*soil+.132*tint[2]*mineral)
    const tx=dx+.36*(draw(10)-.5),tz=dz+.36*(draw(11)-.5)
    function point(u,v,b,nx,ny,nz,shade){
      position.push(Math.fround(x+u),y+dx*u+dz*v+b,Math.fround(z+v))
      const scale=1/Math.sqrt(nx*nx+ny*ny+nz*nz)
      normal.push(nx*scale,ny*scale,nz*scale)
      color.push(red*shade,green*shade,blue*shade)
      uv.push(0,0)
      burial.push(drop)
    }
    for(let k=0;k<n;k++){
      const angle=(k+.46*(draw(12+3*k)-.5))*(2*Math.PI/n)
      const a=Math.cos(angle),b=-Math.sin(angle)
      const length=fine ? .73+.27*draw(35+k) : 1
      const u=length*(r*a*c-w*b*s),v=length*(r*a*s+w*b*c)
      const nx=a*c-b*s,nz=a*s+b*c
      const cap=fine ? .34+.58*draw(13+3*k) : .38+.43*draw(13+3*k)
      const base=Math.min(-lift,height(x+u,z+v)-y-dx*u-dz*v)
      const high=fine ? .24+.9*draw(14+3*k) : .47+.5*draw(14+3*k)
      const slope=fine ? 1.41-.89*high : .65
      point(u,v,base-(fine ? .09 : .42)*h,nx,.21,nz,fine ? .04 : .45)
      point(u*cap,v*cap,h*high,slope*nx-tx,1,slope*nz-tz,fine ? .39+.72*high : 1)
      const i=start+2*k,j=start+2*((k+1)%n)
      index.push(i,j,j+1,i,j+1,i+1)
    }
    const centre=burial.length
    point(0,0,h,-tx,1,-tz,fine?1.28:1.16)
    // Very small plates can collapse after rounding world coordinates
    // to vertex precision. Drop the whole grain instead of leaving a hole.
    const cx=position[3*centre],cz=position[3*centre+2]
    for(let k=0;k<n;k++){
      const i=start+2*k+1,j=start+2*((k+1)%n)+1
      const area=(position[3*i+2]-cz)*(position[3*j]-cx)-(position[3*j+2]-cz)*(position[3*i]-cx)
      if(area<=0){
        position.length=normal.length=color.length=3*start
        uv.length=2*start;burial.length=start;index.length=begin
        return
      }
      index.push(centre,i,j)
    }
    print?.chip(position,3*start,3*centre,h)
    count++
  }
  function finish(){
    if(!count&&!support)return []
    const Index=burial.length>65535?Uint32Array:Uint16Array
    return [{asset:'grit',grains:count,support,index:new Index(index),position:new Float32Array(position),
      normal:new Float32Array(normal),color:new Float32Array(color),uv:new Float32Array(uv),burial:new Float32Array(burial)}]
  }
  return {add,soil,finish}
}
