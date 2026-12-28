import {Matrix4} from "../../node_modules/three/build/three.webgpu.js"
import {coverView,viewCode,VIEW_FLOATS} from './cover-outline.js'

// What the page says to the shaders that draw grass without triangles
// (cover-raster.js, cover-pixels.js): the lists to be drawn, and the picture.

// Two lists a batch at the most: the first of every batch, then the second.
export const LISTS=16,LIST_WORDS=8

// The lines are the leaves of a shoot and then its tips. `end` is where the
// second list starts to count backwards, 0 for a first one. `word` is where
// the commands of the batch say how many shoots the list has.
export const listCode=`
struct CvList { batch: u32, lines: u32, leaves: u32, rows: u32, end: u32, word: u32, distant: f32, spare: u32 }
`

// Which leaf a pixel shows, in 32 bits: the batch, the shoot, its leaf and the
// piece between two rows. A batch has at most 2^19 shoots (coverBatch), a
// shoot at most 6 leaves and 17 tips, a leaf at most 12 rows (groundCover).
export const nameCode=`
fn cvName(batch: u32, slot: u32, leaf: u32) -> u32 { return (batch << 28u) | (slot << 9u) | (leaf << 4u); }
// Batch, shoot, leaf and piece.
fn cvNamed(name: u32) -> vec4u {
  return vec4u(name >> 28u,(name >> 9u) & 0x7ffffu,(name >> 4u) & 31u,name & 15u);
}
`

// `view` is seen from the eye of the camera, which is `view.eye` in the space
// of the cover, and so is all that follows.
export const LOOK_FLOATS=64
export const lookCode=viewCode+`
struct CvLook {
  view: CvView,
  turn: vec4f,   // the eye that leaves turn to, and the distance of the near plane
  // The ray through a place in pixels, one metre away along the view, is
  // x*rayX+y*rayY+ray. The fourth: how leaves turn, fold and show veins.
  rayX: vec4f, rayY: vec4f, ray: vec4f,
  // Where a place in pixels is from -1 to 1 without the lens' own shift. Then
  // the same for a point of the picture before, seen from the eye in \`old\`.
  // Its fourth is 0 if no leaf has moved: the eye is the one of this picture.
  now: vec4f, wasX: vec4f, wasY: vec4f, wasW: vec4f, old: vec4f,
  wear: vec4f,   // the colour of dry tips, and how much there is of it
  more: vec4f,   // sparse light
}
`

const cross=(u,v)=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
const rows=new Float64Array(VIEW_FLOATS),earlier=new Matrix4()
// clip, eye: as for coverView. turn: the eye the leaves turn to, old: the same
// a picture ago, both in the space of the cover. motion: the node of the
// standard motion (motionOf in history.js), updated for this picture, or null
// where none is asked for. settings: bladeSettings.
export function coverLook(out,{camera,clip,eye,turn,width,height,old,motion,settings,sparse}){
  coverView(camera,clip,eye,width,height,rows)
  out.set(rows)
  const p=camera.projectionMatrix.elements,[a,b,c]=[0,4,8].map(i=>[rows[i],rows[i+1],rows[i+2]])
  out.set([turn.x-eye.x,turn.y-eye.y,turn.z-eye.z,p[14]/p[10]],20)
  // Of the rows above, which make pixels of points, the inverse.
  const inverse=[cross(b,c),cross(c,a),cross(a,b)],whole=a[0]*inverse[0][0]+a[1]*inverse[0][1]+a[2]*inverse[0][2]
  const {turn:turns,fold,veins,wear}=settings
  inverse.forEach((v,i)=>out.set([v[0]/whole,v[1]/whole,v[2]/whole,[turns,fold,veins][i]],24+4*i))
  out.fill(0,36,52)
  out[51]=1
  if(motion){
    // onScreen in history.js, for both pictures.
    const {lens:{value:l},oldLens:{value:o},oldShift:{value:s}}=motion,x=l.x/p[0],y=l.y/p[5]
    out.set([2/width*x,-2/height*y,(p[8]-1)*x-l.z,(p[9]+1)*y-l.w],36)
    const e=earlier.multiplyMatrices(motion.previousCameraViewMatrix.value,motion.previousModelWorldMatrix.value).elements
    const from=old.w>0?old:eye,row=i=>[e[i],e[i+4],e[i+8],e[i]*from.x+e[i+4]*from.y+e[i+8]*from.z+e[i+12]]
    const [u,v,w]=[0,1,2].map(row)
    for(let k=0;k<4;k++){
      out[40+k]=u[k]*o.x+w[k]*o.z
      out[44+k]=v[k]*o.y+w[k]*o.w
      out[48+k]=w[k]*s.z
    }
    out[43]+=s.x
    out[47]+=s.y
    out[51]+=s.w
  }
  out.set([old.x,old.y,old.z,old.w],52)
  out.set(wear?[...wear.tip,wear.amount]:[0,0,0,0],56)
  out.set([sparse,0,0,0],60)
  return out
}

// How far the farthest corner of the near plane is from the eye.
export const nearCorner=({elements:p})=>Math.abs(p[14]/p[10])*Math.hypot(1,(1+Math.abs(p[8]))/p[0],(1+Math.abs(p[9]))/p[5])
