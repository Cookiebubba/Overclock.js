export function createHUD(parent){
  const $=name=>parent.querySelector('#'+name)
  parent.innerHTML='<svg viewBox="-46 -46 92 92" style="position:absolute;width:92px;height:92px;top:50%;left:50%;transform:translate(-50%,-50%);filter:drop-shadow(0 1px 2px #10141c)" fill="none" stroke="#fff6dc" stroke-width="2"><circle r="1.6"/><circle r="16" id="press" stroke-width="2.4"/><circle r="22" id="charge" stroke-dasharray="22.1 12.45"/><path id="marker" d="M-6 -6l-8 -8M6 6l8 8M6 -6l8 -8M-6 6l-8 8" stroke-width="3"/><path stroke="#ffb55b" stroke-width="3" id="kill" d="M0 -20L20 0 0 20 -20 0Z"/></svg>'
  const levels=Array.from({length:101},(_,i)=>String(i/100))
  const nodes=['press','charge','marker','kill'].map($)
  const last=new Int16Array(4).fill(-1)
  function set(i,v){
    const code=Math.min(100,Math.round(v*100))
    if(code!==last[i]){nodes[i].style.opacity=levels[code];last[i]=code}
  }
  function update(o){set(0,o.press);set(1,o.charge);set(2,o.marker);set(3,o.kill)}
  for(let i=0;i<4;i++)set(i,0)
  return {press(v){set(0,v)},update,dispose(){parent.replaceChildren()}}
}
