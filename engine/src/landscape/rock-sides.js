import {Fn,If,Loop,struct,select,mix,int,float,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {latticePattern,copyReads,noticed,tiling} from '../render/layer-sample.js'
import {anyOfBlock} from '../render/in-block.js'

// The scans of a rock, taken in loops over the three sides it is seen from and
// over its beds. Written out, the same steps stand in the shader once for every
// side of every bed, nine times over, and close to the eye that is more than a
// card can keep at hand: it then waits for its own program. What differs from
// turn to turn is a handful of numbers.
//
// How many numbers a shader holds at the same moment counts as much. A card
// works on as many groups of pixels at once as fit into its registers, and a
// shader that mostly waits for textures is as fast as there are others to turn
// to. The moment where it holds most decides for all of it. So a turn works out
// for itself what it needs, right where it needs it, and hands on nothing but
// sums. How a place moves from pixel to pixel is asked for inside the loops, and
// there the four pixels of a block go the same way (in-block.js).

const pick=(i,[a,b,c])=>select(i.equal(0),a,select(i.equal(1),b,c))
const parts=v=>[v.x,v.y,v.z]
const total=v=>v.x.add(v.y).add(v.z)

// Whether the scans are layers of one pair of pictures, so that the number of
// a layer can be chosen while the shader runs.
export function oneStack(scans){
  const same=k=>scans.every(l=>l[k]?.depthNode&&l[k].value===scans[0][k].value&&l[k].type===scans[0][k].type)
  return same('diffuse')&&same('normal')
}

// Where a place, (z, x, height across the beds), lies on each of its three sides.
const seen=place=>[vec2(place.x,place.z),vec2(place.y,place.x),vec2(place.y,place.z)]

// Goes round the three sides of a place and leaves out those that count for no
// more than `least` in the whole block.
// turn({side, w, st, tall, turned}): which one it is, how much it counts and
// where on it the place lies, a size along and up a side (v where it is the
// ground seen from above, which has no height), and a slope along the side
// turned into space. up: the direction across the beds.
export function eachSide({place,up,weights,least},turn){
  Loop({start:int(0),end:int(3),type:'int',condition:'<',name:'side'},({side})=>{
    const w=pick(side,parts(weights)).toVar()
    If(anyOfBlock(w.greaterThan(least)),()=>{
      const first=side.equal(0),second=side.equal(1)
      turn({side,w,
        st:vec2(select(first,place.x,place.y),select(second,place.x,place.z)).toVar(),
        tall:(u,v)=>vec2(u,select(second,float(u),float(v))),
        turned:t=>vec3(select(first,0,t.x),0,select(first,t.x,0)).add(select(second,vec3(0,0,1),up).mul(t.y))})
    })
  })
}

// A place on a side and how it moves to the next pixel, along and down.
const moving=place=>{const at=place.toVar();return [at,at.dFdx().toVar(),at.dFdy().toVar()]}
const kept=({weights,offsets})=>({weights:weights.toVar(),offsets:offsets.map(o=>o.toVar())})

// Reads a scan at the copies of a lattice where the pixel lies. amount: how much
// of the pixel it makes up. at: the place on the scan, as `moving` has it. Hands
// on the colour, the slope along the side and how high the normal stands, all
// times what each copy counts, and `n`, the sum of what they count.
function read(scan,{weights,offsets},amount,at){
  const each=noticed(weights.mul(amount),tiling.share).toVar(),[st,dx,dy]=at.map(v=>v.toVar())
  const [a,b]=copyReads(st,dx,dy,{offsets,weights:each})(scan.diffuse,scan.normal),n=total(each).toVar()
  return {colour:a.rgb,slope:b.xy.mul(2).sub(n),lift:b.z.mul(2).sub(n),n}
}

// place, up, weights: as above. parts: how much of the pixel each bed has.
// warp: what bends the broad scans at a place of a side.
// lattice: metres between their shifted copies.
// beds: [{scan:{diffuse,normal}, size, spacing, broad, tint}, …], three.
// exposed: a bool, where there is rock at all.
// wide: how much of a bed is its broad scan. The fine one is the rest. Without
//   it the broad scans are all.
// joints: cracks between the blocks of one bed, as {bed, scan, width, height,
//   strength, relief, tint, amount}.
const Beds=struct({colour:'vec3',slope:'vec4'})
export function rockBeds({place,up,weights,parts:shares,warp,lattice,beds,exposed,wide=null,joints=null}){
  const sum=Fn(()=>{
    const least=tiling.share
    const c=vec3(0).toVar(),s=vec4(0).toVar(),whole=float(0).toVar()
    // The number of a bed's layer, one for both pictures where it is the same.
    const numbers=k=>beds.map(b=>b.scan[k].depthNode),[pictures,normals]=['diffuse','normal'].map(numbers)
    const alike=pictures.every((n,i)=>n===normals[i]||n.isConstNode&&normals[i].isConstNode&&n.value===normals[i].value)
    If(anyOfBlock(exposed),()=>{
      // The bends of all sides are asked for together, so that the card waits
      // for them once. They are two numbers a side.
      const bends=seen(place).map(st=>warp(st).toVar())
      eachSide({place,up,weights,least},({side,w,st,tall,turned})=>{
        // Far off a bed is one scan, and how its place moves is asked for once
        // a side. Close by that would be eight more numbers to hold.
        const bent=st.add(pick(side,bends)).toVar(),far=wide?null:moving(bent)
        Loop({start:int(0),end:int(3),type:'int',condition:'<',name:'bed'},({bed})=>{
          const share=pick(bed,parts(shares)).mul(w).toVar()
          If(far?share.greaterThan(least):anyOfBlock(share.greaterThan(least)),()=>{
            const one=of=>pick(bed,beds.map(b=>float(of(b)))).toVar(),number=list=>pick(bed,list.map(n=>int(n))).toVar()
            const picture=number(pictures),relief=alike?picture:number(normals)
            const scan={diffuse:beds[0].scan.diffuse.depth(picture),normal:beds[0].scan.normal.depth(relief)}
            const tint=pick(bed,beds.map(b=>vec3(...b.tint))).toVar(),lines=vec2(0).toVar()
            // Retain the host's mineral grain. At the scale of metre-wide
            // blocks another scan supplies cracks and relief. Shorten its
            // vertical projection along the bedding, keeping ledges broad.
            if(joints)If(bed.equal(joints.bed),()=>{
              const at=moving(mix(st,bent,.21).mul(tall(1/joints.width,1/joints.height)))
              If(joints.amount.greaterThan(0),()=>{
                const r=read(joints.scan,latticePattern(st.div(joints.width*.72)),float(1),at)
                tint.mulAssign(mix(vec3(1),r.colour.mul(vec3(...joints.tint)).div(r.n).min(1.67),joints.amount.mul(joints.strength)))
                lines.assign(r.slope.div(r.n).mul(joints.amount.mul(joints.relief)))
              })
            })
            const lay=(at,amount,pattern)=>If(amount.greaterThan(least),()=>{
              const r=read(scan,pattern(),amount,at)
              c.addAssign(r.colour.mul(tint))
              s.addAssign(vec4(turned(r.slope.add(lines.mul(r.n))),r.lift))
              whole.addAssign(r.n)
            })
            // Move whole patches of the close scan along the folded bed.
            if(wide)lay(moving(st.mul(one(b=>1/b.size))),share.mul(wide.oneMinus()).toVar(),()=>latticePattern(st.mul(one(b=>1/b.spacing)),{sharp:true}))
            const size=one(b=>1/b.broad)
            lay(far?far.map(v=>v.mul(size)):moving(bent.mul(size)),wide?share.mul(wide).toVar():share,()=>latticePattern(st.div(lattice)))
          })
        })
      })
    })
    // What fell out is made good.
    const even=total(shares).div(whole.max(.001))
    return Beds(c.mul(even),s.mul(even))
  })()
  return {colour:sum.get('colour'),slope:sum.get('slope')}
}

// What shows on the rock only near the eye.
// chip: the grain of every bed, as {scan, size, spacing, amount, strength,
//   relief, light, least, most}: its brightness is measured with `light` and
//   kept between least and most.
// cracks: small joints across all beds, on the lattice of the grain, as {scan,
//   width, height, tint, amount, strength, relief}.
// slope: that of the rock so far. Hands on what becomes of it, and a tint.
const Close=struct({tint:'vec3',slope:'vec3'})
export function rockGrain({place,up,weights,exposed,chip,cracks=null,slope}){
  const sum=Fn(()=>{
    const s=slope.toVar(),bright=float(0).toVar(),whole=float(0).toVar(),veins=vec3(0).toVar()
    const any=cracks?chip.amount.max(cracks.amount):chip.amount
    If(anyOfBlock(exposed.and(any.greaterThan(0))),()=>eachSide({place,up,weights,least:tiling.share},({w,st,tall,turned})=>{
      const here=moving(st),pattern=kept(latticePattern(st.div(chip.size*chip.spacing)))
      const lay=(scan,size,amount,add)=>If(amount.greaterThan(0),()=>{add(read(scan,pattern,w,here.map(v=>v.mul(size))))})
      lay(chip.scan,1/chip.size,chip.amount,r=>{
        bright.addAssign(r.colour.dot(vec3(...chip.light)))
        whole.addAssign(r.n)
        s.addAssign(turned(r.slope).mul(chip.amount.mul(chip.relief)))
      })
      // Small joints cross the boundary between beds. Share the grain's
      // random translations but filter at the crack scale.
      if(cracks)lay(cracks.scan,tall(1/cracks.width,1/cracks.height),cracks.amount,r=>{
        veins.addAssign(r.colour.mul(vec3(...cracks.tint)).min(r.n.mul(2.1)))
        s.addAssign(turned(r.slope).mul(cracks.amount.mul(cracks.relief)))
      })
    }))
    const grain=mix(float(1),bright.div(whole.max(.001)).clamp(chip.least,chip.most),chip.amount.mul(chip.strength))
    return Close(cracks?mix(vec3(1),veins,cracks.amount.mul(cracks.strength)).mul(grain):vec3(grain),s)
  })()
  return {tint:sum.get('tint'),slope:sum.get('slope')}
}
