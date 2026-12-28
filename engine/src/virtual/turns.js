// What comes faster than the frames of a game can take it in waits for its
// turn. Each frame lets in so much (most); what is larger than that goes in as
// a whole, and the frames after it let in less. While no frame is drawn (still)
// everything goes in at once: before the first picture, in a hidden page, in
// one that draws only when something happens.
export function inTurns(most,still,{every=300}={}){
  const waiting=[]
  let room=most,late=null
  function open(more){
    room=Math.min(room,0)+more
    while(waiting.length&&room>0){const {size,go}=waiting.shift();room-=size;go()}
    if(!waiting.length&&late!==null){clearInterval(late);late=null}
  }
  return {
    get waiting(){return waiting.length},
    // A new frame has begun.
    next(){open(most)},
    turn:size=>new Promise(go=>{
      if(!waiting.length&&still())return go()
      if(!waiting.length&&room>0){room-=size;return go()}
      waiting.push({size,go})
      late??=setInterval(()=>{if(still())open(Infinity)},every)
    })}
}
