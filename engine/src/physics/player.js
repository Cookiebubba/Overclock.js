// The page's side of a world that follows a server (physics.follow): what
// tick it is there, and which thing has which number.
//
// Nobody can tell the page what tick it is on the server now. What it can see
// is how old the newest news are when the next ones get here: who only looks
// on stays that far behind them, and so has them in time. And who plays ahead
// of the server hears from it what tick it was there when his messages came:
// that far ahead he does what he does.
import {headOf} from './wire.js'

// In ticks. What is nearer to where it should be than JUMP gets there by going
// a little faster or slower, everything else at once. AHEAD, BEHIND: of the
// first news, as long as nothing is known. SAFE: more than what was measured.
const JUMP=30,AHEAD=10,BEHIND=9,SAFE=1
// ms after which a world that was made anew is shown even though not
// everything has been told yet.
const ALL=5000

// The largest of the last so many numbers, but for a few.
function lately(size,but){
  const list=[]
  let at=0,value=null
  return {
    add(v){list[at++%size]=v;value=null},
    get value(){return value??=[...list].sort((a,b)=>b-a)[Math.min(but,list.length-1)]??null}
  }
}

export function createPlayer(page,{ahead=true,now=()=>performance.now()}={}){
  const began=now(),passed=()=>(now()-began)/1000*page.rate,theirs=new Map()
  // The server's tick when a message comes there, less the time here when it
  // was sent. And the time here when news come, less the tick known until then.
  const there=lately(64,2),here=lately(64,1)
  let newest=0,first=-Infinity,seen=now(),went=seen,state={have:[0,0],again:0,whole:false}
  // How often the world here was made anew, since when it waits to be told
  // everything once more, whether it has been told anything since, and the
  // newest tick that was known when it had been told all.
  let life=0,since=0,any=false,all=0

  function heard(tick){
    const at=passed()
    if(newest)here.add(at-newest);else for(let i=0;i<2;i++)here.add(at-tick+BEHIND)
    first=Math.max(first,tick-at);newest=Math.max(newest,tick)
  }
  const net={
    // Whether the world here is where the server is, or on its way there.
    here:false,busy:false,
    get newest(){return newest},get life(){return life},
    // Whether enough is known to go to where the server is. Who was there
    // before sees everything as it was last until all has been told, not how
    // the level was at the beginning. The next news after that say once more
    // how things are that move fast. And who only looks on has to wait until
    // he has come to the tick at which all was told.
    ready:early=>any&&(!life||all&&newest>all&&net.aim(early)+early>=all||now()-since>ALL),
    // Another thread, which knows nothing yet (physics.js).
    again(){life++;all=0;since=now();any=net.here=net.busy=false;state={have:[0,0],again:0,whole:false}},
    // The tick to be shown now, when the thread runs so many ahead of that.
    aim:early=>passed()-early+(ahead?(there.value??first+AHEAD-SAFE)+SAFE:-here.value-SAFE),
    // By how much faster time has to go to get there, or null: at once.
    haste:miss=>Math.abs(miss)>JUMP?null:1+Math.max(-.5,Math.min(1,miss*.05)),
    // From the thread, after every run: how it goes, and what became the
    // server's.
    took(m,paired){
      state=m;if(m.whole)all||=newest
      if(m.late!==null)there.add(m.late/16)
      // What the server has is not of the making of any rules here.
      for(const [ref,number] of paired){const t=page.thing(ref);if(t){t.theirs=number;theirs.set(number,t);if(!t.level)t.ruled=false}}
    },
    lose(t){if(theirs.get(t.theirs)===t)theirs.delete(t.theirs)},
    frame(){seen=went=now()},

    // What the game gets.
    face:{
      // What share.news() gave on the server, whole, in any order.
      receive(bytes){
        if(!page.follows(net))return
        const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),head=headOf(data)
        heard(head.tick)
        // Some may still be on their way for the world there was before.
        if(head.life===(life&3)){any=true;page.order({do:'receive',bytes:data})}
        // A page that nobody looks at is not drawn. It goes along all the same.
        if(now()-seen>250){const s=(now()-went)/1000;went=now();page.go(s)}
      },
      // For share.have() on the server, with every message or at least ten
      // times a second: what has come here, what time it is, and how often the
      // world here had to be made anew.
      get have(){return [...state.have,Math.round(passed()*16),life]},
      // The tick before which what is said now is done here. The server is to
      // do it before that tick too, or at once if it is late.
      get next(){return page.asked},
      // What has this number on the server, or null; and which one a thing has
      // there, 0 for what is only here.
      thing(number){const t=theirs.get(number);return t?.slot>=0?t:null},
      number:t=>t.theirs??0,
      // Whether the world is where the server is: not before all that is not as
      // it was at first has been told, and not for a moment after a page was
      // away.
      get here(){return net.here&&!net.busy&&state.whole},
      // How it goes: so many ticks before the newest that is known of the
      // server, so many ms for a message to get there and an answer to come
      // back, and so many ticks played again by the last run of the thread.
      get ahead(){return page.latest-newest},
      get trip(){return there.value===null?null:Math.max(0,(there.value-first)/page.rate*1000)},
      get again(){return state.again},
      // The world goes its own way from here on.
      stop(){page.stop(net)}
    }
  }
  return net
}
