// Sample with elapsed game seconds. Rate changes preserve the last sample.
export function weatherClock({start=0,pace=1}={}){
  let from=0,now=0,base=start,rate=pace
  if(!Number.isFinite(base)||!Number.isFinite(rate)||!(rate>=0&&rate<=1e5))
    throw RangeError('Expected start in seconds and pace in 0..100000')
  return {
    at(time){now=time;return (time-from)*rate+base},
    get:()=>rate,
    get now(){return now},
    set(next){
      if(!Number.isFinite(next)||!(next>=0&&next<=1e5))throw RangeError('The weather runs 0 to 100000 times as fast')
      base+=(now-from)*rate;from=now;rate=next
    }
  }
}
