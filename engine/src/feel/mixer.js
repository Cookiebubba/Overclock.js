// Audio thread and offline film share the same bounded voice mixer.
export function createMixer(rate,count=32){
  const bank=[],voices=Array.from({length:count},()=>({
    data:null,phase:0,actor:0,head:0,speed:1,length:0,age:0,end:0,loop:false,
    left:0,right:0,world:false,priority:0
  }))
  let duck=1,target=1,remain=0,peak=0
  const attack=1/Math.max(1,.004*rate),recover=1/(.055*rate),tail=.021*rate
  function command(c){
    const kind=c[0]
    if(kind===0){for(let i=0;i<count;i++)voices[i].data=null;remain=0;duck=target=1;return}
    if(kind===2){remain=Math.round(.109*rate);target=Math.min(target,c[1]);return}
    if(kind===3){
      for(let i=0;i<count;i++){
        const v=voices[i]
        if(v.actor===c[1]&&v.phase===c[2])v.end=Math.min(v.end,v.age+tail)
      }
      return
    }
    let pick=-1,rank=Infinity,age=-1
    for(let i=0;i<count;i++){
      const v=voices[i]
      if(!v.data){pick=i;break}
      if(v.priority<rank||v.priority===rank&&v.age>age){pick=i;rank=v.priority;age=v.age}
    }
    if(pick<0||voices[pick].data&&rank>c[9])return
    const v=voices[pick]
    v.data=bank[c[1]];v.head=v.age=0;v.speed=c[2];v.left=c[3];v.right=c[4]
    v.actor=c[5];v.phase=c[6];v.loop=!!c[7];v.priority=c[9];v.world=!!c[10]
    v.end=c[8]>0?Math.round(rate*c[8]):v.data.length/v.speed
  }
  function render(l,r){
    l.fill(0);r.fill(0)
    peak=0
    for(let pass=0;pass<2;pass++){
      for(let j=0;j<count;j++){
        const v=voices[j]
        if(!v.data||v.world!==(pass===0))continue
        const data=v.data,len=data.length
        for(let i=0;i<l.length;i++){
          if(v.head>=len&&v.loop)v.head-=len
          if(v.head>=len||v.age>=v.end){v.data=null;break}
          const a=v.head|0,b=a+1<len?a+1:v.loop?0:a
          const x=(data[a]+(data[b]-data[a])*(v.head-a))*Math.min(1,(v.end-v.age)/tail,
            v.age/(rate*(v.loop?.005:.0008)))
          l[i]+=v.left*x;r[i]+=v.right*x
          v.head+=v.speed;v.age++
        }
      }
      if(!pass)for(let i=0;i<l.length;i++){
        if(remain>0){remain--;duck=Math.max(target,duck-attack)}
        else{target=1;duck=Math.min(1,duck+recover)}
        l[i]*=duck;r[i]*=duck
      }
    }
    for(let i=0;i<l.length;i++){
      const gain=Math.min(1,.84/Math.max(1e-9,Math.abs(l[i]),Math.abs(r[i])))
      l[i]*=gain;r[i]*=gain
      peak=Math.max(peak,Math.abs(l[i]),Math.abs(r[i]))
    }
    return peak
  }
  return {bank,command,render}
}

if(typeof AudioWorkletProcessor!=='undefined'){
  class FeelBus extends AudioWorkletProcessor{
    constructor(){
      super()
      this.mixer=createMixer(sampleRate)
      this.probe=false
      this.port.onmessage=e=>{
        const d=e.data
        if(d.bufferData)this.mixer.bank[d.index]=d.bufferData
        else if(d.probe)this.probe=true
        else this.mixer.command(d)
      }
    }
    process(inputs,outputs){
      const peak=this.mixer.render(outputs[0][0],outputs[0][1])
      if(this.probe&&peak>.0008){
        this.probe=false
        const left=outputs[0][0],right=outputs[0][1]
        let i=0
        while(i<left.length&&Math.max(Math.abs(left[i]),Math.abs(right[i]))<=.0008)i++
        this.port.postMessage({onset:(currentFrame+i)/sampleRate,peak})
      }
      return true
    }
  }
  registerProcessor('astra-feel-bus',FeelBus)
}
