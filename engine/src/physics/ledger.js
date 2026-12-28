// What lies beside the module's memory, what things and joints were made from,
// can be put back too: every change is written down with what was there
// before, for as long as somebody keeps a history (history.js).
export function createLedger(){
  // Lines are counted from the beginning, those before `first` are forgotten.
  const lines=[]
  let first=0,keeping=false,life=0
  return {
    set(map,key,value){
      if(keeping)lines.push([map,key,map.has(key),map.get(key)])
      map.set(key,value)
    },
    unset(map,key){
      if(keeping&&map.has(key))lines.push([map,key,true,map.get(key)])
      map.delete(key)
    },
    // From now on changes are written down. Gives the number of the next line.
    keep(){keeping=true;first+=lines.length;lines.length=0;return first},
    get line(){return first+lines.length},
    // Another world has been loaded. Nothing from before leads to it.
    anew(){life++;first+=lines.length;lines.length=0},
    get life(){return life},
    // Undoes everything from a line on.
    back(line){
      while(first+lines.length>line&&lines.length){
        const [map,key,had,before]=lines.pop()
        if(had)map.set(key,before);else map.delete(key)
      }
    },
    forget(line){const n=Math.min(lines.length,line-first);if(n>256||n===lines.length&&n){lines.splice(0,n);first+=n}}
  }
}
