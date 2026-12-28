// Optional protocol-v1 extension. Keyframes, joins and results stay ordinary
// JSON. A delta names its exact acknowledged reference and is independently
// decodable against that reference, even when intervening packets are lost.
export const codec='m1'

// Compact scene clients send one intent per tick. Omit repeated property
// names without quantizing controls. Keep rewind and scene receipts optional.
export function encodeInput({ input, base, scene, seen, view }) {
  const { seq, x, z, aimX, aimZ, fire, special } = input
  const fields = ['i1',seq,x,z,aimX,aimZ,(fire ? 1 : 0) + (special ? 2 : 0),base]
  if (scene || seen !== undefined) fields.push(scene ?? null)
  if (seen !== undefined) fields.push(seen,view)
  return fields
}

export function decodeInput(fields) {
  const [tag,seq,x,z,aimX,aimZ,flags,base,scene,seen,view] = fields
  if (tag !== 'i1' || ![8,9,11].includes(fields.length) ||
      !Number.isInteger(flags) || flags < 0 || flags > 3) return null
  // The simulation validates sequence, direction and aim as for long form.
  return { type:'input', base, scene, seen, view,
    input:{ seq,x,z,aimX,aimZ,fire:!!(flags&1),special:!!(flags&2) } }
}

const position=256, direction=4096
const quantize=(x,k)=>Math.round(x*k)
const fields=[
  ['x',position],['y',position],['z',position],['aimX',direction],['aimZ',direction],
  ['ack',1],['offline',1]
]
function number(p,key,k) {
  if (!k) return p[key] ?? -1
  if (key==='offline') return Number(!!p.offline)
  return k===1?p[key]:quantize(p[key],k)
}

// Signed differences use zigzag followed by base-128 varints. The player
// masks, piecewise coordinate deltas and optional fields share one bit stream.
export class Writer {
  data=[]
  length=0
  bits(value,count) {
    while(count>0) {
      const shift=this.length%8, n=Math.min(count,8-shift)
      if(!shift) this.data.push(0)
      this.data[this.data.length-1]|=(value&((1<<n)-1))<<shift
      value>>>=n
      this.length+=n
      count-=n
    }
  }
  uint(n) {
    if(!Number.isSafeInteger(n)||n<0||n>0xffffffff) throw new RangeError('unrepresentable delta')
    while(n>=128) {this.bits((n&127)|128,8);n>>>=7}
    this.bits(n,8)
  }
  signed(n){
    if(!Number.isSafeInteger(n)) throw new RangeError('fractional stat')
    this.uint(n>=0?2*n:-2*n-1)
  }
  text(){return btoa(String.fromCharCode(...this.data))}
}

export class Reader {
  cursor=0
  constructor(text){this.data=atob(text)}
  bits(count) {
    if(this.cursor+count>this.data.length*8) throw new Error('truncated delta')
    let result=0, index=0
    while(count>0) {
      const shift=this.cursor%8,n=Math.min(count,8-shift)
      result|=((this.data.charCodeAt(this.cursor>>3)>>>shift)&((1<<n)-1))<<index
      index+=n
      this.cursor+=n
      count-=n
    }
    return result
  }
  uint(){
    let value=0
    for(let shift=0;shift<35;shift+=7){
      const part=this.bits(8)
      value+=(part&127)*2**shift
      if(part<128 && value<=0xffffffff) return value
    }
    throw new Error('invalid delta integer')
  }
  signed(){const n=this.uint();return n%2?-(n+1)/2:n/2}
}

export function writePlayers(w,state,base,fields) {
  for(const [i,p] of state.players.entries()) {
    const previous=base.players[i]
    let mask=0
    const changes=[]
    for(const [j,[key,k]] of fields.entries()){
      const delta=number(p,key,k)-number(previous,key,k)
      if(delta!==0){mask|=1<<j;changes.push(delta)}
    }
    w.bits(mask,fields.length)
    for(const delta of changes) w.signed(delta)
  }
}

export function readPlayers(r,base,fields) {
  return base.players.map(previous=>{
    const p={...previous},mask=r.bits(fields.length)
    for(const [j,[key,k]] of fields.entries()) if(mask&(1<<j)){
      const value=number(previous,key,k)+r.signed()
      if(key==='offline') {if(value)p.offline=true;else delete p.offline}
      else if(!k) p[key]=value===-1?null:value
      else p[key]=value/k
    }
    return p
  })
}

export function encodeDelta(state,base) {
  if (!base || state.tick <= base.tick || state.phase !== base.phase ||
      state.players.length !== base.players.length || state.players.some((p,i) =>
        p.id !== base.players[i].id || p.slot !== base.players[i].slot)) return null
  const w = new Writer()
  try {
    writePlayers(w,state,base,fields)
    return { type:codec, base:base.tick, tick:state.tick, data:w.text() }
  } catch (error) {
    // Very large coordinates and gaps in the sequence use full precision.
    if (error instanceof RangeError) return null
    throw error
  }
}

export function decodeDelta(packet,base) {
  if (!base || packet.base !== base.tick || packet.tick <= base.tick) return null
  const r = new Reader(packet.data)
  const players = readPlayers(r,base,fields)
  if (Math.ceil(r.cursor/8) !== r.data.length) throw Error('Invalid delta length')
  return { ...base, tick:packet.tick, players }
}
