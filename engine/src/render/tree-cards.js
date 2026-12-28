import * as T from "../../node_modules/three/build/three.webgpu.js"
import {attribute,cameraFar,cameraNear,positionGeometry,positionView,positionWorld,viewZToOrthographicDepth,cameraPosition,cameraProjectionMatrix,cameraWorldMatrix,float,int,mix,
  smoothstep,texture,transformNormalToView,varying,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {perRender,perRenderArray} from './per-render.js'
import {treeTransition} from './tree-transition.js'
import {stipple} from './stipple.js'
import {leafMaterial} from './leaf.js'
import {surfaceGather} from './surface-gather.js'
import {staticPlacement} from './static-placement.js'

// One distant stem. The two attributes are the rows used by the
// placement worker. The sun looks up a silhouette from its own view.
// Work in absolute metres so neighbouring draws have identical roots.
//
// blend: no tree takes another shape at once. Near the angle where one
// captured view gives way to the next, each pixel shows one of the two, in
// shares that change with the angle: around the stem over TURN of the way
// from one view to the next, up and down over LEAN of it. Whatever the
// share, a pixel reads one place of the pictures. The card itself turns
// with the eye without steps, and is as high as the tree looks from there.
const TURN=.25,LEAN=.3
const share=(part,band)=>part.sub(.5-band).div(2*band).clamp()
function projection(atlas,{blend=false}={}){
  const {bounds,columns,rows,step}=atlas
  const boxes=perRenderArray(bounds.map(b=>new T.Vector4(b.width,b.height,b.offset,b.angle)),'vec4')
  const tree=attribute('treeSite','vec4'),variety=attribute('treeForm','vec4')
  const pivot=tree.xyz.add(vec3(0,tree.w.mul(.5),0))
  const sight=cameraPosition.sub(pivot)
  const ortho=cameraProjectionMatrix[3].w.greaterThan(.5)
  const ray=ortho.select(cameraWorldMatrix[2].xyz,sight)
  const horizontal=ray.xz.length().max(.00001)
  const axis=horizontal.greaterThan(.00002).select(ray.xz.div(horizontal),vec2(0,1))
  const turn=axis.x.atan(axis.y).div(2*Math.PI).sub(variety.x)
  const place=turn.add(.5/columns).fract().mul(columns).toVar(),column=place.floor()
  const level=ray.y.atan(horizontal).div(step).clamp(0,rows-1).toVar()
  const between=blend&&rows>1
  // The picture taken nearest to this height, or the two on either side.
  const low=(between?level.floor().min(rows-2):level.add(.5).floor().min(rows-1)).toVar()
  const row=variety.z.mul(rows).add(low)
  const first=boxes.element(int(row)).toVar(),next=between?boxes.element(int(row).add(1)).toVar():null
  let angle=first.w,high=first.y,offset=first.z
  if(between){
    // The outline of a turned solid grows as A cos + B sin of the angle.
    // These weights carry that exactly from two of its heights to the rest.
    const part=level.sub(low),weight=x=>x.mul(step).sin().div(Math.sin(step))
    const a=weight(part.oneMinus()).toVar(),b=weight(part).toVar()
    angle=level.mul(step)
    high=first.y.mul(a).add(next.y.mul(b))
    offset=first.z.mul(a).add(next.z.mul(b))
  }
  const c=angle.cos().toVar(),s=angle.sin().toVar()
  const right=vec3(axis.y,0,axis.x.negate()),facing=vec3(axis.x.mul(c),s,axis.y.mul(c))
  const up=vec3(axis.x.negate().mul(s),c,axis.y.negate().mul(s))
  const point=attribute('position','vec3').xy
  const width=first.x.mul(variety.y),depthScale=mix(1,variety.y,c.mul(c))
  const flat=right.mul(point.x.mul(width)).add(up.mul(point.y.mul(high).add(offset).mul(mix(1,variety.y,s.mul(s)))))
  const position=pivot.add(flat.mul(tree.w))
  const own=vec2(point.x.add(.5),float(.5).sub(point.y)).add(vec2(column,row)).div(vec2(columns,bounds.length))
  const moved=[]
  let texel,upper=null
  if(blend&&columns>1){
    const part=place.sub(column).sub(.5),beside=column.add(part.sign()).add(columns).mod(columns)
    const all=varying(vec4(own,share(part.abs(),TURN),beside.sub(column).div(columns)))
    texel=all.xy
    moved.push(vec2(stipple(1).lessThan(all.z).select(all.w,0),0))
  }else texel=varying(own)
  if(between){
    upper=stipple(2).lessThan(varying(share(level.sub(low),LEAN))).toVar()
    moved.push(vec2(0,upper.select(1/bounds.length,0)))
  }
  // The level of detail comes from the tree, not from its neighbour view.
  const at=moved.reduce((a,b)=>a.add(b),texel)
  const sample=map=>at===texel?texture(map,texel):texture(map,at).grad(texel.dFdx(),texel.dFdy())
  const pigment=sample(atlas.colour)
  const alpha=pigment.a
  const inverse=alpha.max(.05).reciprocal()
  const shape=sample(atlas.shape).mul(inverse).mul(2).sub(1)
  // What belongs to the picture that a pixel shows: how high on the stem
  // it lies, the sine and cosine of the angle it was taken at, and how far
  // it lies from the stem, away from the eye, in widths of the tree.
  const seen=box=>{
    const rise=point.y.mul(box.y).add(box.z).toVar(),s=box.w.sin(),c=box.w.cos()
    return varying(vec4(rise.mul(c).add(.5),s,c,rise.mul(s).mul(mix(1,variety.y,s.mul(s))).div(width)))
  }
  const shown=()=>between?upper.select(seen(next),seen(first)).toVar():seen(first)
  const around=()=>varying(vec4(axis,point.x,depthScale.div(width)))
  return {tree,variety,pivot,sight,facing,position,pigment,alpha,inverse,shape,depthScale,shown,around}
}

// A large shadow map sees the captured tree from the light direction,
// including the offset of the first branch towards the light. Take the
// entire resident stand. Near receivers use the regular caster maps.
export function treeShadowMaterial(atlas){
  const {tree,depthScale,position,alpha,shape}=projection(atlas)
  const material=new T.MeshBasicNodeMaterial({side:T.DoubleSide,toneMapped:false,fog:false})
  material.positionNode=position
  material.maskNode=alpha.greaterThan(.29)
  const depth=shape.w.mul(varying(tree.w.mul(depthScale)))
  material.depthNode=viewZToOrthographicDepth(positionView.z.add(depth),cameraNear,cameraFar)
  return material
}

export function crownLighting(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid crown lighting')
  const {roundness=.7,shelter=.6,pigmentShelter=shelter,specular=.2,branchShadows=false,
    cool=[.62,.81,.71],warm=[1.1,1.32,.69]}=input
  const tint=v=>Array.isArray(v)&&v.length===3&&[...v].every(x=>Number.isFinite(x)&&x>=0&&x<=3)
  const unit=x=>Number.isFinite(x)&&x>=0&&x<=1
  const ramp=Array.isArray(pigmentShelter)
  const validPigment=ramp?pigmentShelter.length===2&&unit(pigmentShelter[0])&&unit(pigmentShelter[1]):unit(pigmentShelter)
  if(typeof branchShadows!=='boolean'||!tint(cool)||!tint(warm)||!validPigment||
    ![roundness,shelter,specular].every(unit))throw RangeError('Invalid crown lighting')
  const profile={roundness,shelter,pigmentShelter:ramp?[...pigmentShelter]:pigmentShelter,
    specular,branchShadows,cool:[...cool],warm:[...warm]}
  if(input.farShelter!==undefined){
    const {start,end,strength}=input.farShelter??{}
    if(!Number.isFinite(start)||start<0||!Number.isFinite(end)||end<=start||!unit(strength))
      throw RangeError('Invalid distant crown shelter')
    profile.farShelter={start,end,strength}
  }
  return profile
}

// How a place in a crown lies in it. rise: its height, as a share of the
// tree's. branch: its way from the stem, in widths of the tree. Near a
// treetop the same way reaches further into the open.
function inCrown(rise,branch,shelter=0){
  const sky=smoothstep(.02,.95,rise),outside=smoothstep(.04,.83,branch.length().mul(2).div(sky.mul(.69).oneMinus()))
  const inner=outside.oneMinus().mul(sky.mul(.49).oneMinus()),within=inner.mul(shelter)
  // within: how deep it lies under the rest of the tree. open: how much of
  // the sky that leaves.
  return {sky,outside,inner,within,open:mix(.76,.95,sky).mul(within.oneMinus())}
}
// How much of the sky each vertex of a tree sees, for a tree that stands
// further away than the light of its surroundings is known. By the same rule
// as its picture has, so that one can take over from the other.
export function crownSky(height,width,{crowns,skyView}){
  const {open}=inCrown(positionGeometry.y.div(height),positionGeometry.xz.div(width),crownLighting(crowns).shelter)
  return varying(open).mul(skyView??1)
}

// The light and the tints given to a crown are those of a forest far away.
// Where a picture takes over from a tree that is seen beside it, it has to
// look like that tree instead: its own pigment, the light on its leaves as
// they were captured, and their shadow. With near.band.alike at 1 the
// pictures start like that and come into their own over the next BEYOND
// metres, too slowly to be seen.
const BEYOND=220
// tints: the colour of each kind of tree far away, beside its own pigment.
export function treeCardMaterial(atlas,{radius,skyView,near,crowns,tints=null,light={}}){
  const {indirect=false,screenWeight=1,filter='load'}=light
  const card=projection(atlas,{blend:true})
  const {tree,variety,pivot,sight,facing,position,pigment,alpha,inverse,shape}=card
  // Thin the outer fringe gradually with a stable, independent key.
  const range=sight.xz.length()
  let visible=range.lessThan(float(radius).mul(variety.x.mul(.18).add(.82)))
  let mask=alpha.greaterThan(.33),alike=null,rootDistance
  // The range can change while the forest is drawn (forest-meshes.js).
  if(near?.band||near?.detail.fade){
    const {distance,start,distant}=treeTransition(tree.xyz,tree.w,near.focus,near.band??near.detail)
    rootDistance=distance
    visible=visible.and(distance.greaterThanEqual(start))
    mask=mask.and(distant)
    if(near.band?.alike){
      const {fade,alike:on}=near.band,end=start.add(fade)
      // How far its surface can lie from the plane through the stem, towards
      // the eye, and the share of the tree in how the picture looks.
      alike=varying(vec4(facing.mul(tree.w.mul(card.depthScale)),smoothstep(end,end.add(BEYOND),distance).oneMinus()).mul(on))
    }
  }else if(near){
    const {minimum,ratio,maximum}=near.detail
    rootDistance=perRender(near.focus).sub(tree.xyz).length()
    visible=visible.and(rootDistance.greaterThanEqual(tree.w.mul(ratio).clamp(minimum,maximum)))
  }
  const decoded=pigment.rgb.mul(inverse).clamp()
  // From the directions of the picture to those of the world.
  const shown=card.shown(),around=card.around()
  const axis=around.xy,s=shown.y,c=shown.z
  const own=(far,near)=>alike?mix(far,near,alike.w):far
  const deep=shape.z.mul(own(float(.57),1))
  const lying=deep.mul(c).sub(shape.y.mul(s))
  const raw=vec3(axis.y.mul(shape.x).add(axis.x.mul(lying)),shape.y.mul(c).add(deep.mul(s)),
    axis.y.mul(lying).sub(axis.x.mul(shape.x)))
  const profile=crowns==null?null:crownLighting(crowns)
  const palette=profile??{cool:[.62,.81,.71],warm:[1.1,1.32,.69]}
  const kind=tints&&perRenderArray(tints.map(t=>new T.Vector3(...t)),'vec3').element(int(variety.z))
  const wide=mix(vec3(...palette.cool),vec3(...palette.warm),variety.w),colour=kind?wide.mul(kind):wide
  // Carry one shelter weight per stem in the tint's fourth component.
  // Use the same visitor as the mesh transition, even in other views.
  const far=profile?.farShelter
  const tint=far?varying(vec4(colour,smoothstep(far.start,far.end,rootDistance??cameraPosition.sub(tree.xyz).length()))):
    varying(colour)
  const strengthAt=value=>far?mix(value,far.strength,tint.w):value
  // Recover each branch's offset from the trunk using the depth stored with
  // the capture. At broad angles some of the height also projects onto the
  // picture plane.
  const branch=vec2(axis.y,axis.x.negate()).mul(around.z)
    .add(axis.mul(c.mul(around.w).mul(shape.w).sub(shown.w)))
  const {sky,outside,inner,within,open}=inCrown(shown.x.add(shape.w.mul(s)),branch,strengthAt(profile?.shelter))
  const m=leafMaterial(profile?new T.MeshPhysicalMaterial({roughness:1,specularIntensity:profile.specular}):
    new T.MeshStandardMaterial({roughness:1}),{filter:[.48,.57,.35],indirect})
  // Light the captured pigment at draw time. A shaded crown can
  // still receive diffuse light through the back of its needles.
  if(screenWeight!==1||filter!=='load')surfaceGather(m,screenWeight,{filter})
  let normal=raw.add(vec3(0,sky.mul(.24).add(.16),0)).normalize()
  let pigmentLight=mix(.74,.94,sky)
  if(profile){
    m.userData.crowns=profile
    const facingUp=sky.mul(.2).add(.11)
    const radial=vec3(branch.x,branch.length().mul(facingUp).add(.013),branch.y).normalize()
    const follow=outside.mul(.61).add(.39).mul(profile.roundness)
    normal=mix(normal,radial,follow).normalize()
    // Occlusion affects indirect light. Darkening pigment also dims
    // direct and transmitted light, even on branches that see the sun.
    const {shelter,pigmentShelter}=profile
    if(pigmentShelter||far){
      const strength=Array.isArray(pigmentShelter)?mix(pigmentShelter[0],pigmentShelter[1],sky):pigmentShelter
      const dim=strength===shelter?within.oneMinus():inner.mul(strengthAt(strength)).oneMinus()
      pigmentLight=pigmentLight.mul(dim)
    }
    pigmentLight=pigmentLight.mul(outside.mul(.43).add(.91))
  }
  m.positionNode=staticPlacement(visible.select(position,pivot))
  m.maskNode=mask
  m.colorNode=vec4(decoded.mul(decoded).mul(own(tint.xyz.mul(pigmentLight),1)),1)
  m.normalNode=transformNormalToView(own(normal,raw).normalize())
  const occlusion=open.mul(skyView??1)
  m.aoNode=own(occlusion,1)
  if(alike){
    // The tree has the light of the probes for as far as they reach.
    m.skyBeyond=own(1,occlusion)
    // The shorter the mean of what was captured, the more ways its leaves face.
    m.leafSpread=shape.xyz.length().clamp().oneMinus().mul(alike.w)
    // With backlighting enabled the whole card receives it, including beyond the blend.
    if(!indirect)m.leafIndirect=alike.w
  }
  if(alike||profile?.branchShadows){
    // Share the transition's depth vector when the nearby mesh is also drawn.
    const offset=alike?.xyz??varying(facing.mul(tree.w.mul(card.depthScale)))
    m.receivedShadowPositionNode=positionWorld.add(offset.mul(shape.w))
  }
  return m
}
