// One of the many things in a pack ({type:'many'}, shapes.js) as a thing of its
// own. A wall of bricks, a furnished room or a wood stands as one, and costs
// next to nothing, until somebody takes a part out of it:
//
//   const brick=sim.take(wall,17)        // it is not in the wall any more ..
//   sim.add({...brick,speed:[0,0,3]})    // .. and goes its own way from now on
//
// What take() gives is a description like any other: what the part is made of
// and where it is. `from` says what it was a part of, {thing, item}, and is
// enough of a description by itself. Whoever follows this world (follow.js) is
// told only that, and has the shape already.
import {nameOf} from './matter.js'
import {ROW,corners,threeOf} from './shapes.js'
import {spot,turned,turnTurn,turnVector,unit,vector} from './turns.js'

const ORIGIN=[0,0,0]
// What a pack says of all that is in it.
const OWN=['kind','group','part','friction','bounce','roll','density']

// How many items a shape has, or rows. 0: it is no pack.
export const countOf=shape=>shape?.type!=='many'?0:shape.of?Math.floor((shape.rows?.length??0)/ROW):shape.items?.length??0

// made: the description of the pack, thing: its number, at and turn: where it
// is now.
export function itemOf(made,thing,item,{at,turn}){
  const {shape}=made,one=shape.of?rowOf(shape,item):shape.items[item],{at:own,turn:bent,matter,...rest}=one.type==='many'?{...one,type:'pieces',pieces:one.items,items:undefined}:one
  const p=turnVector(turn,vector(own??ORIGIN,'at')),name=nameOf(matter)??nameOf(shape.matter)??nameOf(made.matter),out={}
  for(const key of OWN)if(made[key]!=null)out[key]=made[key]
  // A list says it of each triangle and stays with them.
  return {...out,shape:matter&&typeof matter==='object'?{...rest,matter}:rest,...name&&{matter:name},at:spot([at[0]+p[0],at[1]+p[1],at[2]+p[2]]),turn:unit(turnTurn(turn,turned(bent))),from:{thing,item}}
}

// A row as an item: as large as it is, and where it is in the pack.
function rowOf({of,rows},i){
  const [which,x,y,z,a,b,c,d,...size]=rows.slice(i*ROW,(i+1)*ROW),form=of[which],q=unit([a,b,c,d]),pieces=[]
  const add=(piece,at,turn)=>{
    const p=turnVector(turn,vector(piece.at??ORIGIN,'at')),place=[at[0]+p[0],at[1]+p[1],at[2]+p[2]],now=turnTurn(turn,turned(piece.turn)),parts=piece.pieces??piece.items
    if(parts)for(const part of parts)add({matter:piece.matter,...part},place,now)
    else pieces.push(larger(piece,place,now,size))
  }
  add(form,ORIGIN,[0,0,0,1])
  if(pieces.length>1)return {type:'pieces',...form.matter&&{matter:form.matter},pieces,at:[x,y,z],turn:asTurn(q)}
  const [{at,turn,...one}]=pieces,p=turnVector(q,at)
  return {...one,at:[x+p[0],y+p[1],z+p[2]],turn:asTurn(turnTurn(q,turned(turn)))}
}
const asTurn=([x,y,z,w])=>({x,y,z,w})

// A form that is stretched by k along the axes of what it lies in, at a place
// and with a turn, as rowPart in shapes.js puts it into a pack.
function larger({at:_,turn:__,stretch=1,...form},place,turn,k){
  const own=threeOf(stretch,'stretch').map((v,j)=>v*k[j]),out={...form,at:place.map((v,j)=>v*k[j]),turn:asTurn(turn)},[a,b,c]=own
  switch(form.type){
    case 'ball':return {...out,radius:form.radius*(k[0]+k[1]+k[2])/3}
    case 'capsule':{
      // Its ends go where they get to.
      const w=turnVector(turn,[0,1,0]),v=w.map((n,j)=>n*k[j]),l=Math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]),radius=form.radius*(k[0]*(1-w[0]*w[0])+k[1]*(1-w[1]*w[1])+k[2]*(1-w[2]*w[2]))/2
      const m=Math.sqrt(2+2*v[1]/l)
      return {...out,radius,height:2*(radius+Math.max(0,form.height/2-form.radius)*l),turn:asTurn(m>1e-6?[v[2]/l/m,0,-v[0]/l/m,m/2]:[1,0,0,0])}
    }
    case 'mesh':case 'hull':return {...out,stretch:own}
    case 'box':{const [w,h,d]=threeOf(form.size,'size');return {...out,size:[w*a,h*b,d*c]}}
    default:
      if(a===c)return {...out,radius:form.radius*a,height:form.height*b,...form.top!==undefined&&{top:form.top*a}}
      {const {radius,height,top,sides,...rest}=out;return {...rest,type:'hull',points:corners(form).map((v,j)=>v*own[j%3]),most:128}}
  }
}
