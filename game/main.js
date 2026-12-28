import {three,world} from '../engine/browser.js'

const canvas=document.querySelector('canvas')
const status=document.querySelector('output')
const events=new AbortController()
const on=(target,name,listener)=>target.addEventListener(name,listener,{signal:events.signal})

async function start(){
  const [T,{createWorld,worldRenderer}]=await Promise.all([three(),world()])
  const scene=new T.Scene()
  const camera=new T.PerspectiveCamera(60,1,.05,2000)
  camera.rotation.order='YXZ'
  camera.position.set(0,2,6)
  camera.rotation.x=-.12
  const sun=new T.DirectionalLight(0xffedd6,3)
  sun.position.set(-15,12,-22)
  const fill=new T.HemisphereLight(0xc4e0ff,0xc7aa84,1)
  const field=new T.PlaneGeometry(1200,1200)
  // A faint two-metre grid makes movement and scale visible on empty ground.
  const tile=document.createElement('canvas')
  tile.width=tile.height=128
  const paint=tile.getContext('2d')
  paint.fillStyle='#879665'
  paint.fillRect(0,0,128,128)
  paint.fillStyle='#a3af82'
  paint.fillRect(0,0,1,128)
  paint.fillRect(0,0,128,1)
  const grid=new T.CanvasTexture(tile)
  grid.colorSpace=T.SRGBColorSpace
  grid.wrapS=grid.wrapT=T.RepeatWrapping
  grid.repeat.set(600,600)
  grid.anisotropy=4
  const surface=new T.MeshStandardMaterial({map:grid,roughness:1})
  const ground=new T.Mesh(field,surface)
  ground.rotation.x=-Math.PI/2
  ground.receiveShadow=true
  scene.add(sun,sun.target,fill,ground)

  const settings={atmosphere:'on',framequeue:2}
  const renderer=await worldRenderer({canvas,settings})
  let view
  function resize(){
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight)
    camera.aspect=w/h
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false)
    view?.resetHistory()
  }
  on(window,'resize',resize)
  resize()
  const keys=new Set()
  on(window,'keydown',e=>keys.add(e.code))
  on(window,'keyup',e=>keys.delete(e.code))
  on(window,'blur',()=>keys.clear())
  on(canvas,'pointerdown',e=>canvas.setPointerCapture(e.pointerId))
  on(canvas,'pointermove',e=>{
    if(!(e.buttons&1))return
    camera.rotation.y-=e.movementX*.003
    camera.rotation.x=T.MathUtils.clamp(camera.rotation.x-e.movementY*.003,-1.54,1.54)
  })
  function update(now,id,{delta}){
    const distance=5*Math.min(delta,.1)
    camera.translateX(distance*(keys.has('KeyD')-keys.has('KeyA')))
    camera.translateZ(distance*(keys.has('KeyS')-keys.has('KeyW')))
    camera.position.y=Math.max(.2,camera.position.y+distance*(keys.has('KeyE')-keys.has('KeyQ')))
  }
  function dispose(){
    events.abort()
    view?.dispose()
    field.dispose()
    surface.dispose()
    grid.dispose()
    renderer.dispose()
  }
  try{
    view=await createWorld({renderer,scene,camera,sun,fill,settings,update,onError:failed})
    on(window,'pagehide',e=>{if(!e.persisted)dispose()})
    status.textContent='Drag to look   ·   WASD to move   ·   Q / E down and up'
    view.start()
  }catch(error){dispose();throw error}
}
function failed(error){
  console.error(error)
  status.textContent='Could not draw the world. Use Chrome with WebGPU enabled on localhost. '+error.message
}
start().catch(failed)
