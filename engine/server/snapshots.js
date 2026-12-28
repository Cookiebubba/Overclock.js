import * as movementCodec from '../src/multiplayer/net/codec.js'

// Per-peer credit is based on the simulation clock, so accelerated tests and
// wall-clock servers allocate exactly the same bandwidth per match second.
export function snapshotStream(peer,rules,format=movementCodec) {
  const { codec, encodeDelta, encodeRoster, trim, fit } = format
  const rate=rules.snapshotBytesPerSecond ?? 18000
  const capacity=Math.max(4096,rate/4)
  const ordinary=Math.max(160,Math.floor(rate/rules.snapshotRate))
  let previousTick=0, credit=capacity, ack=-1, lastFull=-Infinity
  const sent=new Map()
  const stats={full:0,deltas:0,skipped:0,culled:0,bytes:0,mandatory:0}
  function acknowledge(tick) {
    if(tick===-1) ack=-1
    else if(sent.has(tick) && tick>ack) ack=tick
  }
  const bytes=packet=>Buffer.byteLength(JSON.stringify(packet))
  function send(packet,state) {
    credit=Math.min(capacity,credit+(state.tick-previousTick)*rate/rules.tickRate)
    previousTick=state.tick
    const required=!sent.size || state.phase==='finished'
    let outgoing=packet, ref=state
    const base=sent.get(ack)
    // A crowded keyframe may exceed the bucket even when deltas fit. Defer
    // that refresh until there is space without starving subsequent updates.
    const refresh=state.tick-lastFull>=rules.tickRate*2 && bytes(packet)+ordinary<=credit
    function wrap(data) {
      const result={...data,version:packet.version,id:peer.id,ticket:packet.ticket}
      trim?.(result,Math.min(ordinary,credit))
      return result
    }
    if(!required && !refresh){
      const delta=encodeDelta(state,base) || encodeRoster?.(state)
      if(delta) outgoing=wrap(delta)
    }
    let size=bytes(outgoing)
    const budget=outgoing.type===codec?Math.min(ordinary,credit):credit
    if(!required && size>budget && fit){
      const smaller=fit({ peer, state, outgoing, packet, base, budget, wrap })
      if(smaller){
        ref=smaller.ref
        outgoing=smaller.outgoing
        size=smaller.size
        stats.culled+=smaller.culled
      }
    }
    if(!required && size>credit) {
      stats.skipped++
      stats.firstDeferred??={tick:state.tick,bytes:size,credit:Math.floor(credit),type:outgoing.type}
      return false
    }
    if(required) stats.mandatory+=size
    else credit-=size
    if(outgoing.type===codec && !outgoing.key){
      stats.deltas++
    } else {stats.full++;lastFull=state.tick}
    stats.bytes+=size
    sent.set(state.tick,ref)
    while(sent.size>48) sent.delete(sent.keys().next().value)
    peer.transport.send(outgoing)
    return true
  }
  return {send,acknowledge,stats}
}
