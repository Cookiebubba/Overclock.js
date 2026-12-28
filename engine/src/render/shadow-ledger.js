// What a kept sun map owes.
//
// It holds what stands still and is drawn again only where that has become
// untrue. Two things do that. Something there has changed, and whoever
// changed it says so. Or the eye has gone on: plants ease away at the end of
// their reach, stones sink into the ground, everything takes another level.
//
// The map is divided into cells that lie still in the world while it moves
// over them. Each remembers where the eye was when it was drawn. How wrong it
// is grows with the way the eye has gone since, for every pixel that reads
// it. What it owes is the share of the picture that these pixels are, times
// the square of that way. Drawing each as soon as it owes a certain amount
// makes the least of all errors that so many draws can make: a cell with a
// fourth of the pixels waits for twice the way.
//
// Cells are counted along the two axes of the map, the second one down, as
// its rows go.
const PARTS=4
// Lengths are meant for a near map 96 m wide, and change with its width.
// hurry: the metres of the eye's way that a change counts for which somebody
// has told of, and where it is seen so many more with every frame, so that
// nobody sees it for long. dull: those that a cell counts for in which
// everything was twice as coarse as now. unseen: a cell that no pixel reads
// counts for so much of the picture, for it may come into view at any time.
export const RATES={hurry:6,dull:10,unseen:1/5000}
// What was coarser by less than this does not count.
const ALIKE=1.15

const mod=(k,n)=>((k%n)+n)%n

export class ShadowLedger{
  constructor(grid){
    const side=this.side=grid*PARTS,n=this.n=side+1
    // Where the eye was when a cell was drawn, and how many times the usual
    // error the clusters of its picture had (0: not drawn yet, see `open`).
    this.from=new Float64Array(n*n*3)
    this.coarse=new Float64Array(n*n).fill(1)
    // The frame of the first change that it has not seen, or 0.
    this.changed=new Uint32Array(n*n)
    this.frame=1
    this.rates={...RATES}
    // The first cell that shows, and where in it the map begins.
    this.x=this.y=0;this.left=this.top=0
    // How long a cell is, and how long a metre of the rates.
    this.metres=this.unit=1
    this.eye=[0,0,0]
    this.allowed=1
    this.known=false
    // The share of the picture that reads a cell, once somebody has counted.
    this.read=null
    this.debt=new Float64Array(n*n)
    this.news=new Float64Array(n*n)
    this.found={x:0,y:0,score:0,news:0}
  }
  slot(x,y){return mod(x,this.n)+this.n*mod(y,this.n)}
  // Called when the map has its place for a frame. `camera` is that of the
  // map, `eye` a point in the world. What the map did not show before is
  // drawn with it.
  follow(camera,eye,allowed=1){
    const e=camera.matrixWorld.elements,{side}=this,metres=this.metres=(camera.right-camera.left)/camera.zoom/side
    const centre=(camera.right+camera.left)/2,middle=(camera.top+camera.bottom)/2,half=side*metres/2
    const along=k=>e[12]*e[k]+e[13]*e[k+1]+e[14]*e[k+2]
    const a=(along(0)+centre-half)/metres,b=-(along(4)+middle+half)/metres
    this.eye[0]=eye.x;this.eye[1]=eye.y;this.eye[2]=eye.z
    this.allowed=allowed
    this.frame++
    const x=Math.floor(a+1e-6),y=Math.floor(b+1e-6),{left,top,known}=this
    this.left=a;this.top=b;this.x=x;this.y=y
    if(!known||left===a&&top===b)return
    const gone=(k,from)=>k+1<=from+1e-6||k>=from+side-1e-6
    for(let j=y;j<=y+side;j++)for(let i=x;i<=x+side;i++)if(gone(i,left)||gone(j,top))this.#fresh(this.slot(i,j))
  }
  #fresh(k){
    this.from[3*k]=this.eye[0];this.from[3*k+1]=this.eye[1];this.from[3*k+2]=this.eye[2]
    this.coarse[k]=this.allowed
    this.changed[k]=0
  }
  // All of it has just been drawn.
  whole(){
    this.known=true
    for(let k=0;k<this.changed.length;k++)this.#fresh(k)
  }
  // Nothing of it has been drawn yet. It comes a tile of the grid at a time.
  open(){
    this.known=true
    this.coarse.fill(0);this.changed.fill(0)
  }
  // A cell that lies in two of these tiles is as old as the first of them.
  begun([i,j]){
    const a=this.left+i*PARTS,b=this.top+j*PARTS
    for(let q=Math.floor(b+1e-6);q<b+PARTS-1e-6;q++)for(let p=Math.floor(a+1e-6);p<a+PARTS-1e-6;p++){
      const k=this.slot(p,q)
      if(!this.coarse[k])this.#fresh(k)
    }
  }
  // Something is different, anywhere or in what lies above some cells. Returns
  // whether that is in the map.
  change(areas=null){
    const {x,y,side,changed,coarse,frame}=this
    let any=false
    for(const area of areas??[[x,y,x+side,y+side]])if(this.holds(area)){
      const [a,b,c,d]=area
      any=true
      for(let j=Math.max(y,Math.floor(b));j<=Math.min(y+side,Math.floor(d));j++)
        for(let i=Math.max(x,Math.floor(a));i<=Math.min(x+side,Math.floor(c));i++){
          const k=this.slot(i,j)
          // What is not there yet will have it.
          if(coarse[k])changed[k]||=frame
        }
    }
    return any
  }
  // Does the map show some of these cells?
  holds([a,b,c,d]){return c>this.left&&d>this.top&&a<this.left+this.side&&b<this.top+this.side}
  // The cells that a box of the world lies over, as [a, b, a, b].
  area(camera,{min,max}){
    const e=camera.matrixWorld.elements,out=[Infinity,Infinity,-Infinity,-Infinity]
    for(let k=0;k<8;k++){
      const p=k&1?max.x:min.x,q=k&2?max.y:min.y,r=k&4?max.z:min.z
      const a=(p*e[0]+q*e[1]+r*e[2])/this.metres,b=-(p*e[4]+q*e[5]+r*e[6])/this.metres
      out[0]=Math.min(out[0],a);out[1]=Math.min(out[1],b);out[2]=Math.max(out[2],a);out[3]=Math.max(out[3],b)
    }
    return out
  }
  shows(i,j){return this.x+i<this.left+this.side-1e-6&&this.y+j<this.top+this.side-1e-6}
  // How many cells wait for a change to be drawn.
  get waiting(){
    let n=0
    for(let j=0;j<=this.side;j++)for(let i=0;i<=this.side;i++)
      if(this.shows(i,j)&&this.changed[this.slot(this.x+i,this.y+j)])n++
    return n
  }
  // The tile whose drawing mends the most: where it begins, which can be any
  // cell, how much that is, and how much of it because something there has
  // changed that is seen. walks: does anything change with the eye?
  best(walks=true){
    const {n,side,x,y,debt,news,found,read,from,coarse,allowed,changed,frame,rates}=this,[ex,ey,ez]=this.eye
    const metre=1/(this.unit*this.unit),{unseen}=rates
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      let owed=0,told=0
      if(this.shows(i,j)){
        const k=this.slot(x+i,y+j)
        if(walks)owed=((ex-from[3*k])**2+(ey-from[3*k+1])**2+(ez-from[3*k+2])**2)*metre
        const dull=coarse[k]/allowed
        if(dull>ALIKE)owed+=(rates.dull*(dull-1))**2
        if(owed||changed[k]){
          const seen=read?read(x+i,y+j):1/(side*side)
          owed*=unseen+seen
          if(changed[k]){
            told=seen*(rates.hurry*Math.max(1,frame-changed[k]))**2
            owed+=told+unseen*rates.hurry**2
          }
        }
      }
      debt[i+n*j]=owed;news[i+n*j]=told
    }
    found.score=found.news=0
    for(let j=0;j+PARTS<=n;j++)for(let i=0;i+PARTS<=n;i++){
      let sum=0
      for(let q=j;q<j+PARTS;q++)for(let p=i;p<i+PARTS;p++)sum+=debt[p+n*q]
      if(sum>found.score){found.score=sum;found.x=x+i;found.y=y+j}
    }
    if(found.score)for(let q=0;q<PARTS;q++)for(let p=0;p<PARTS;p++)found.news+=news[found.x-x+p+n*(found.y-y+q)]
    return found
  }
  // Where a tile lies in a map of w × h texels, or null.
  rect({x,y},w,h){
    const {side,left,top}=this,at=(k,n)=>Math.max(0,Math.min(n,Math.round(k*n/side)))
    const x0=at(x-left,w),y0=at(y-top,h),x1=at(x+PARTS-left,w),y1=at(y+PARTS-top,h)
    return x1>x0&&y1>y0?[x0,y0,x1-x0,y1-y0]:null
  }
  drew({x,y}){
    for(let j=y;j<y+PARTS;j++)for(let i=x;i<x+PARTS;i++)
      if(i>=this.x&&j>=this.y&&i<=this.x+this.side&&j<=this.y+this.side)this.#fresh(this.slot(i,j))
  }
}
