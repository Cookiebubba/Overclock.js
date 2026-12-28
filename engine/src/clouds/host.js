import {cloudCrew} from './core.js'
import {cloudRequest} from './weather-state.js'
import {weatherAnswers,weatherDesk} from './answers.js'
import {landLevel} from './bolt.js'
export {weatherModule} from './core.js'

// The weather of a game's server. It takes what a world takes as
// "cloudlayer", draws nothing, and answers like the world of every player.
//   clock  gives the shared time in seconds and the hour, {time,hour}
//   bytes  the file "weatherModule", unless it can be fetched
//   land   the heights {heights,nx,nz,origin,cell}, as for the world
//   datum  from where heights count, if the haze of the world names it
export async function weatherHost(input='fair',{clock,land=null,datum:named=null,bytes=null}={}){
  if(typeof clock!=='function')throw RangeError('The weather of a server needs the shared clock')
  const {weather,terrain}=cloudRequest(input),ground=land??terrain??null,datum=named??landLevel(ground)
  const core=await cloudCrew({bytes,worker:false}),answers=weatherAnswers({core,weather,land:ground,datum})
  if(ground)core.setLand(ground,datum)
  let last={}
  function here(){
    const {time,hour=null}=clock(),{changes}=weather
    // While the clock rests somebody may still change the weather.
    if(time!==last.time||hour!==last.hour||changes!==last.changes){
      core.tell(answers.moment(time,hour,!(Math.abs(time-last.time)<45)),time)
      last={time,hour,changes}
    }
    return {time}
  }
  return {weather,...weatherDesk({weather,datum,here,asks(){here();return answers}}),dispose:core.dispose}
}
