import {BufferGeometry,Float32BufferAttribute,Group,Mesh,NodeMaterial,Scene,StorageBufferAttribute} from "../../node_modules/three/build/three.webgpu.js"
import {context,instanceIndex,mrt,normalFlat,normalize,overrideNodes,positionGeometry,positionLocal,positionPrevious,positionView,positionViewDirection,
  positionWorld,screenCoordinate,storage,textureLoad,varying,vec4} from "../../node_modules/three/build/three.tsl.js"
import {colourPass,compiling,recordingPass} from '../render/three-adapter.js'
import {HIDES,tellDepth} from '../render/depth-ahead.js'
import {blockFallback,shadeBlocks} from '../render/shade-blocks.js'
import {materialRecord,wholeClone} from '../render/material-record.js'
import {PATCH_FLOATS} from './pyramid.js'

// The ground, shaded once a pixel (shade-blocks.js says why and how).
//
// Its cells are a few pixels wide and much flatter than that at a distance. All
// its material needs of them is where a point lies on its two height tiles and
// how far the patch has turned into the next coarser one. Both follow from the
// position, the patch and one weight, so the picture drawn first keeps those.
//
// The materials stay as they are. They are evaluated with the same nodes, only
// that what used to come from the vertices (`inputs`) is supplied at the pixel.
//
// geometry, materials: the patch grid with its records as instance attributes,
// and the material of each list of patches, in the order the lists come in.
// apart: work out the materials first and light them in shaders of their own
// (material-record.js says why).
export function patchLight(renderer,{geometry,materials,inputs,apart=false}){
  const {backend}=renderer,{device}=backend,U=GPUBufferUsage,states=new Map()
  const whole=new BufferGeometry()
  whole.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  // The ground of a large landscape reads some twenty textures, and this two more.
  const narrow=device.limits.maxSampledTexturesPerShaderStage<28?'Too few textures for a material':null
  let shown=null,fallback=null,on=true

  function create(){
    const blocks=shadeBlocks(renderer,{kinds:materials.length,name:'ground'})
    const group=new Group(),scene=new Scene(),grid=geometry.clone()
    // One buffer holds the patches both for the vertices and for the pixels.
    const rows=grid.getAttribute('lsPatch').data
    const buffer=device.createBuffer({label:'ground patches',size:rows.array.byteLength,usage:U.VERTEX|U.STORAGE|U.COPY_DST})
    // What the buffer holds, as raw words: signs of zeros and addresses count.
    const words=new Uint32Array(rows.array.buffer,rows.array.byteOffset,rows.array.length).fill(0)
    const table=new StorageBufferAttribute(new Float32Array(4),4)
    backend.get(rows).buffer=backend.get(table).buffer=buffer
    const records=storage(table,'vec4').toReadOnly(),field=i=>records.element(blocks.record.mul(PATCH_FLOATS/4).add(i))

    const bare=new NodeMaterial()
    bare.name='ground surface'
    bare.positionNode=materials[0].positionNode
    bare.side=materials[0].side
    bare.lights=bare.fog=false
    const surface=new Mesh(grid,bare),layout=blocks.layout(instanceIndex,varying(inputs.k))
    surface.name='Ground surface'
    surface.frustumCulled=false
    scene.name='Ground surface'
    scene.add(surface)

    const depth=new NodeMaterial(),z=textureLoad(blocks.target.depthTexture,screenCoordinate.xy).x
    depth.name='ground depth'
    depth.lights=depth.fog=depth.colorWrite=false
    depth.vertexNode=vec4(positionGeometry.xy,0,1)
    depth.depthNode=z
    depth.maskNode=z.lessThan(1)
    depth.mrtNode=mrt({velocity:vec4(0)})
    depth.contextNode=context({invariant:true})
    const twin=new Mesh(whole,depth)
    twin.name='ground light:depth'
    twin.frustumCulled=false
    twin.renderOrder=HIDES
    twin.raycast=()=>{}
    twin.userData={noField:true,noDag:true,noMerge:true,depthOnly:true}
    group.add(twin)

    const at=blocks.world
    const here=[[positionWorld,at],[positionLocal,at],[positionPrevious,at],[positionView,blocks.view],
      [positionViewDirection,normalize(blocks.view.negate())],[normalFlat,blocks.plane],[inputs.xz,at.xz],[inputs.k,blocks.weight],
      [inputs.a,field(1)],[inputs.b,field(2)],[inputs.step,field(3)]],contextNode=overrideNodes(here,null,'fragment')
    let planned=true,firsts=[],watcher=null
    // The draws of all materials: each with its light in it, or the light
    // after them. Only what is asked for is made.
    const made=[null,null]
    function drawing(apart){
      if(made[+apart])return made[+apart]
      const record=apart?materialRecord('ground'):null,first=new Scene()
      first.name='Ground material'
      const lights=materials.map((source,kind)=>{
        const own={positionNode:null,emissiveNode:null,vertexNode:blocks.corner(kind),maskNode:blocks.owns,depthTest:false,depthWrite:false}
        if(record)first.add(blocks.mesh(kind,record.write(source,{...own,contextNode})))
        const lit={...own,receiverNormal:blocks.worldPlane}
        const m=record?record.light(source,lit,{at:blocks.source,here}):wholeClone(source,{...lit,contextNode})
        m.name='ground light'
        const mesh=blocks.mesh(kind,m)
        // After every depth that is laid first, before any other colour.
        mesh.renderOrder=-.5
        mesh.onBeforeRender=(r,world,camera)=>{
          const write=record&&(()=>colourPass(r,()=>{
            r.setRenderTarget(record.target)
            r.setMRT(record.layout)
            r.render(first,camera)
          }))
          if(compiling(r)){if(recordingPass(r)&&mesh===lights[0])write?.();return}
          if(planned)return
          planned=true
          blocks.plan(watcher,firsts,write)
        }
        group.add(mesh)
        return mesh
      })
      return made[+apart]={lights,record,first}
    }
    twin.onBeforeRender=(r,world,camera)=>{
      if(compiling(r)&&!recordingPass(r))return
      watcher=camera
      planned=false
      colourPass(r,()=>{
        r.setRenderTarget(blocks.target)
        r.setMRT(layout)
        r.render(scene,camera)
      })
      tellDepth(r,blocks.target.depthTexture)
    }
    return {group,blocks,get bytes(){return blocks.bytes+(made[1]?.record.bytes??0)},
      // The lists one after the other, so that a number says which one it is in.
      fill(object,draws,warm){
        const {width,height}=renderer.getRenderTarget()
        const {lights,record,first:before}=drawing(apart)
        blocks.resize(width,height)
        record?.target.setSize(width,height)
        for(const mesh of made[+!apart]?.lights??[])mesh.visible=false
        firsts=[]
        let n=0,first=Infinity,end=0
        for(const [k,{words:list,length}] of draws.entries()){
          if(k)firsts.push(n/PATCH_FLOATS)
          for(let i=0;i<length;i++,n++)if(words[n]!==list[i]){
            words[n]=list[i]
            if(n<first)first=n
            end=n+1
          }
          lights[k].visible=length>0||warm
          lights[k].receiveShadow=object.receiveShadow
          if(record){
            before.children[k].visible=lights[k].visible
            before.children[k].layers.mask=object.layers.mask
          }
        }
        if(end)device.queue.writeBuffer(buffer,first*4,words,first,end-first)
        grid.instanceCount=n/PATCH_FLOATS
        for(const o of group.children)o.layers.mask=object.layers.mask
        group.visible=n>0||warm
      },
      dispose(){
        group.removeFromParent()
        blocks.dispose()
        grid.dispose()
        buffer.destroy()
        bare.dispose();depth.dispose()
        for(const d of made)if(d){
          for(const {material} of [...d.lights,...d.first.children])material.dispose()
          d.record?.dispose()
        }
      }}
  }

  return {
    // Off draws the ground the ordinary way again, to compare.
    get on(){return on},set on(v){on=!!v},
    get apart(){return apart},set apart(v){apart=!!v},
    hide(){if(shown)shown.group.visible=false;shown=null},
    // Whether this camera's ground is drawn here. The lists may be empty.
    show(object,camera,draws,warm){
      if(!on)return false
      const e=object.matrixWorld.elements
      const why=!camera.isPerspectiveCamera||camera.isArrayCamera||draws.length!==materials.length?'Expected one perspective eye':
        e.some((v,i)=>v!==(i%5?0:1))?'Expected ground that is not moved or turned':narrow??blockFallback(renderer)
      if(why){if(camera.isPerspectiveCamera)fallback=why;return false}
      fallback=null
      if(!states.has(camera)){
        const state=create()
        states.set(camera,state)
        object.add(state.group)
      }
      shown=states.get(camera)
      shown.fill(object,draws,warm)
      return true
    },
    release(camera){
      if(shown===states.get(camera))shown=null
      states.get(camera)?.dispose()
      states.delete(camera)
    },
    // The blocks listed for each camera in the last frame. Waits for the card.
    audit:()=>Promise.all([...states.values()].map(s=>s.blocks.audit())),
    stats:()=>({groundShade:on?'pixels':'triangles',groundLight:apart?'apart':'whole',groundShadeFallback:fallback,groundShadeMB:+([...states.values()].reduce((n,s)=>n+s.bytes,0)/1048576).toFixed(1)}),
    dispose(){for(const c of [...states.keys()])this.release(c);whole.dispose()}
  }
}
