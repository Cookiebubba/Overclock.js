import {waterChanges} from '../water/changes.js'
import {contact} from './contact.js'
import {climate} from './climate.js'

// The existing water change log already knows how to number, acknowledge,
// retry and deduplicate actions. Supply a different action consumer in its
// "floods" slot. Tracks are replayed from the start of a match, so there is
// no separate saved fluid state or predicted local action to reconcile.
export function groundChanges(ground){
  let follower=false,applied=0
  const inbox=new Map()
  const actions={
    check(record){
      const {n,time,do:event}=record
      if(!Number.isSafeInteger(n)||n<1||!Number.isSafeInteger(event.tick)||
         event.tick<1||time!==event.tick/ground.rate)throw RangeError('Invalid ground action')
      const payload=event.type==='weather'?climate(event):contact(event)
      return {...record,do:{...payload,tick:event.tick}}
    },
    past:()=>false,keeps:()=>true,save:()=>null,load(){},
    apply(record){
      if(follower&&record.n>applied)inbox.set(record.n,record.do)
    }
  }
  const log=waterChanges({},{floods:actions})
  function send(input,tick){
    if(follower)throw Error('Only the ground authority can send actions')
    const event=ground.send(input,tick)
    log.act(event,{time:event.tick/ground.rate})
    return event
  }
  function receive(message){
    if(!message)return false
    if(!follower&&log.have)throw Error('The ground authority cannot receive its own actions')
    follower=true
    const fresh=log.receive(message)
    // The two actions can affect the SAME sample and tick. Wait for a
    // contiguous prefix, even when a newer packet came over a faster link.
    while(applied<log.have){
      const next=applied+1
      if(!inbox.has(next))throw Error('Incomplete ground history')
      ground.send(inbox.get(next))
      inbox.delete(next)
      applied=next
    }
    return fresh
  }
  return {send,receive,news:log.news,get have(){return log.have}}
}
