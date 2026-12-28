// What physics feels, drawn over what is seen: for whoever makes a game, to
// find out why somebody stops where nothing is to be seen, or walks through
// what is. Loaded only when it is asked for.
//
//   const outline=await physics.outline({radius:12})
//   scene.add(outline)
//   outline.look(camera.position)        // in every frame
//   await outline.now(camera.position)   // in place of that in a recording
//   scene.remove(outline);outline.dispose()
//
// It shows the forms themselves, as they are in the thread, not what the page
// believes them to be; where they are finer than `most` lines (20000) can show,
// without their shortest edges. Colours: grey what stands still, blue what is
// driven, orange what moves, dull orange what is asleep, green people, violet
// what only feels, red where two things press on each other, yellow joints.
// With by:'matter' each material has a colour of its own.
import {Box3,BufferAttribute,BufferGeometry,Color,LineBasicNodeMaterial,LineSegments,Sphere,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {LINES} from './sim.js'

export const COLOURS={still:0x9fb4c8,driven:0x4d8dff,awake:0xff9a2e,asleep:0x9a6a3c,walker:0x37d67a,feels:0xb05cff,touch:0xff2d2d,joint:0xffe14a}

export class Outline extends LineSegments{
  // ask(at,options): what sim.outline gives, and `joints`: [[x,y,z],..] in pairs.
  constructor(ask,{by='state',tick=()=>Infinity,...options}={}){
    if(by!=='state'&&by!=='matter')throw RangeError(`An outline is coloured by 'state' or by 'matter', not by "${by}"`)
    super(new BufferGeometry(),new LineBasicNodeMaterial({vertexColors:true,transparent:true,depthTest:false,depthWrite:false,toneMapped:false,fog:false}))
    this.name='physics outline';this.frustumCulled=false;this.renderOrder=1e4;this.castShadow=this.receiveShadow=false
    this.ask=ask;this.by=by;this.options=options;this.tick=tick;this.busy=false;this.next=[];this.count=0;this.room=0;this.rest=0
    // It is always drawn, so nobody has to look through it for its bounds.
    this.geometry.boundingBox=new Box3(new Vector3(-1e4,-1e4,-1e4),new Vector3(1e4,1e4,1e4));this.geometry.boundingSphere=new Sphere(new Vector3(),2e4)
    this.make(4096)
  }
  make(lines){
    this.room=lines
    this.geometry.setAttribute('position',new BufferAttribute(new Float32Array(lines*6),3))
    this.geometry.setAttribute('color',new BufferAttribute(new Uint8Array(lines*8),4,true))
  }
  // Around this place. It shows what was asked for as soon as the picture is
  // at that moment too. Where there is much to go through it asks more rarely,
  // so that the world is not late because of it.
  look(at){
    const now=this.tick(),began=performance.now()
    while(this.next.length&&(this.next[0].tick<=now||this.next.length>30))this.draw(this.next.shift())
    if(this.busy||this.next.length>2||began<this.rest)return this
    this.busy=true
    this.ask([at.x??at[0],at.y??at[1],at.z??at[2]],this.options).then(o=>{this.next.push(o)},e=>{this.failed=e}).finally(()=>{const now=performance.now();this.busy=false;this.rest=now-began>25?now+2*(now-began):0})
    return this
  }
  // The same where no moment may be left out: kept when it shows what is there now.
  async now(at){
    const all=await this.ask([at.x??at[0],at.y??at[1],at.z??at[2]],this.options)
    this.next.length=0;this.draw(all)
    return this
  }
  draw({at,bytes,joints,count}){
    const own=bytes.length/28,lines=own+joints.length/2,f=new Float32Array(bytes.buffer,bytes.byteOffset,own*7)
    if(lines>this.room){this.geometry.dispose();this.make(Math.ceil(lines*1.5))}
    const {position,color}=this.geometry.attributes,p=position.array,c=color.array
    const put=(i,[r,g,b])=>{c[i*8]=c[i*8+4]=r;c[i*8+1]=c[i*8+5]=g;c[i*8+2]=c[i*8+6]=b;c[i*8+3]=c[i*8+7]=255}
    for(let i=0;i<own;i++){
      for(let k=0;k<6;k++)p[i*6+k]=f[i*7+k]
      const is=bytes[i*28+24]
      put(i,this.by==='matter'&&is!==6?coloured(bytes[i*28+25]):SHADES[LINES[is]])
    }
    joints.forEach((q,i)=>{for(let k=0;k<3;k++)p[own*6+i*3+k]=q[k]-at[k]})
    for(let i=own;i<lines;i++)put(i,SHADES.joint)
    for(const a of [position,color]){a.clearUpdateRanges();a.addUpdateRange(0,lines*(a===position?6:8));a.needsUpdate=true}
    this.geometry.setDrawRange(0,lines*2)
    this.position.set(...at);this.updateMatrixWorld(true)
    this.count=lines;this.left=count-own
  }
  dispose(){this.geometry.dispose();this.material.dispose()}
}

// Bytes of a colour as the picture has them, before it is made darker or lighter.
const bytesOf=c=>[c.r,c.g,c.b].map(v=>Math.round(v*255))
const SHADES=Object.fromEntries(Object.entries(COLOURS).map(([k,v])=>[k,bytesOf(new Color(v))]))
const coloured=i=>PALETTE[i]??=bytesOf(new Color().setHSL(i*.381966%1,.75,i%2?.5:.62))
const PALETTE=[]
