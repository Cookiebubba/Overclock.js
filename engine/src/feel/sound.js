const phases=['windup','release','travel','impact','active','arm','return','kill','confirm','hurt','absorb','cancel','burn','intercept','queue']
export async function createSound({context,manifestURL,destination=context.destination,capacity=10,random=Math.random,trace,eventKey=(id,phase)=>id+'.'+phase}){
  const url=new URL(manifestURL,location.href)
  const [manifest]=await Promise.all([fetch(url).then(r=>r.json()),
    context.audioWorklet.addModule(new URL('./mixer.js',import.meta.url))])
  const node=new AudioWorkletNode(context,'astra-feel-bus',{outputChannelCount:[2]})
  node.connect(destination)
  const mix=manifest.mix,trim=10**(mix.masterTrimDB/20)
  const table=Object.create(null),cache=new Map(),files=[],cmd=new Float64Array(11)
  const pan=new Float32Array(capacity),distance=new Float32Array(capacity)
  const pending=[]

  function load(key){
    if(cache.has(key))return cache.get(key)
    const e=manifest.events[key]
    if(!e)return
    const n=e.variations.length
    const entry={e,key,first:files.length,n,seen:new Int8Array(capacity).fill(-1),
      older:new Int8Array(capacity).fill(-1),bag:new Int32Array(capacity),ready:0}
    cache.set(key,entry)
    for(const v of e.variations){
      const index=files.length
      files.push(v.wav)
      pending.push(async()=>{
        async function decode(path){
          const r=await fetch(new URL(path,url))
          if(!r.ok)throw Error(path)
          return context.decodeAudioData(await r.arrayBuffer())
        }
        const b=await decode(v.web).catch(()=>decode(v.wav))
        const bufferData=b.getChannelData(0).slice()
        node.port.postMessage({index,bufferData},[bufferData.buffer])
        entry.ready++
      })
    }
    return entry
  }
  async function preload(ids){
    for(const id of ids){
      const row=table[id]=Object.create(null)
      for(const phase of phases){
        row[phase]=load(eventKey(id,phase,manifest))
      }
    }
    await Promise.all(Array.from({length:6},async()=>{while(pending.length)await pending.shift()()}))
  }
  function choose(e,i){
    const n=e.n
    if(!e.bag[i])e.bag[i]=(1<<n)-1
    let bits=e.bag[i]
    if(n>1&&e.seen[i]>=0)bits&=~(1<<e.seen[i])
    if(n>3&&e.older[i]>=0)bits&=~(1<<e.older[i])
    if(!bits)bits=e.bag[i]
    let take=Math.floor(random()*n)
    for(let j=0;j<n;j++){
      if(bits&(1<<take))break
      take=(take+1)%n
    }
    e.bag[i]&=~(1<<take);e.older[i]=e.seen[i];e.seen[i]=take
    return take
  }
  function send(){
    node.port.postMessage(cmd)
    if(trace)trace(cmd,files[cmd[1]])
  }
  function play(i,id,phase,gain=1,pitch=0,duration=0){
    const entry=table[id]?.[phase]
    if(!entry||entry.ready!==entry.n||i<0||i>=capacity)return
    const e=entry.e,idx=choose(entry,i)
    const local=i===0,field=phase==='active'||phase==='travel',owner=phase==='kill'
    const center=local||owner||e.pan==='center'
    const theta=(center?1:1+pan[i])*Math.PI*.25
    const fit=phase==='windup'&&duration>0
    const volume=e.volume*trim*(owner?1:gain)*(center?1:Math.min(1,4/Math.max(1,distance[i])))
    cmd[0]=1;cmd[1]=entry.first+idx
    cmd[2]=fit?e.variations[idx].frames/manifest.sampleRate/duration:1+(2*random()-1)*pitch
    cmd[3]=volume*Math.cos(theta);cmd[4]=volume*Math.sin(theta);cmd[5]=i;cmd[6]=phases.indexOf(phase)
    cmd[7]=+e.loop;cmd[8]=duration;cmd[9]=owner?4:local&&!field?3:local?2:field?0:1
    cmd[10]=+(!local||field)
    send()
  }
  function stop(i,phase){cmd[0]=3;cmd[1]=i;cmd[2]=phases.indexOf(phase);send()}
  function clear(){cmd[0]=0;send()}
  function duck(db){cmd[0]=2;cmd[1]=10**(-db/20);send()}
  function place(i,metres,x){distance[i]=metres;pan[i]=Math.max(-1,Math.min(1,x))}
  return {preload,play,stop,clear,duck,place,node,files,
    dispose(){clear();node.disconnect();node.port.close()}}
}
