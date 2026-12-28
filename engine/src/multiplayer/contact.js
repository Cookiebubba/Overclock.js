import { Quaternion } from "../../node_modules/three/build/three.webgpu.js"

// For a local push from rest. The worker may already be several ticks
// beyond the picture. Read those poses briefly, then let the ordinary
// display clock catch up. No extra simulation, orders or network traffic.
export function contactView(physics, body, options = {}) {
  let run, correction
  function begin(tick) {
    correction = null
    if (body.gone || Math.hypot(...body.speed) > .1) return
    run = { tick, poses:[{ tick, at:body.at, turn:body.turn }] }
  }

  // If the server left a resting object where it was, briefly ease the
  // picture back toward that spot as the follower corrects the real body.
  function settle(at) {
    if (!at || body.gone) { correction = null; return }
    const from = body.at
    correction = { at:[...at], start:physics.time, rise:0, peak:Math.hypot(...at.map((v,i) => v-from[i])) }
  }

  // The displayed pose can still be gliding when the actual body is at
  // rest. Ask once. A late reply cannot revive an old push or change one
  // that has already begun fading out.
  async function confirmRest(request) {
    request.checked = true
    let state
    try { state = await body.state() }
    catch { return }
    if (request!==correction || !body.asleep || state?.awake!==false || physics.time-request.start>=.4) return
    if (Math.hypot(...state.at.map((v,i) => v-request.at[i]))<.005) request.rested = true
  }

  function sample(active, next) {
    if (active.busy || next <= active.poses.at(-1).tick) return
    active.busy = true
    // Called AFTER physics.update, so this question follows the request
    // for that tick. A removed body or a restarted worker can end the read.
    body.state().then(state => {
      active.busy = false
      if (run !== active) return
      if (!state || body.gone || physics.tick !== next) { run = null; return }
      active.poses.push({ tick:next, at:state.at, turn:state.turn })
    }, () => { if (run === active) run = null })
  }

  // Approaching a short limit gradually keeps the object moving while
  // the drawing clock is still catching up to the instant of contact.
  function weight(delta,fade,{ maxDistance = .5, soft = false }) {
    const ratio = maxDistance>0 ? fade*Math.hypot(...delta)/maxDistance : Infinity
    return fade/(soft ? Math.hypot(1,ratio) : Math.max(1,ratio))
  }

  function preview(net, normal, settings) {
    if (!run) return normal
    const { tick, poses } = run
    if (!net.here || net.next < tick) { run = null; return normal }
    run.start ??= normal.tick
    // Give back a tick every three, with a hard limit on the duration.
    const lead = tick-run.start, elapsed = normal.tick-run.start
    const offset = lead-elapsed/3
    if (lead < 1 || lead > .1*physics.rate || elapsed < 0 || offset <= 0) {
      run = null
      return normal
    }
    sample(run,net.next)
    const target = Math.min(normal.tick+offset,poses.at(-1).tick)
    if (target <= normal.tick || poses.length < 2) return normal

    // Interpolate only between actual physics results. A delayed reply
    // may skip ticks. Never extrapolate beyond the last reply.
    while (poses.length>2 && poses[1].tick<=target) poses.shift()
    const [a,b] = poses
    const t = Math.max(0,(target-a.tick)/(b.tick-a.tick))
    const delta = a.at.map((v,i) => v+t*(b.at[i]-v)-normal.at[i])
    // Limit separation on a rollback. Ease back into the follower's own
    // correction glide over the last two ticks of offset.
    const amount = weight(delta,Math.min(1,offset/2),settings)
    const turn = []
    Quaternion.slerpFlat(turn,0,a.turn,0,b.turn,0,t)
    Quaternion.slerpFlat(turn,0,normal.turn,0,turn,0,amount)
    return { at:normal.at.map((v,i) => v+amount*delta[i]), turn,
      tick:normal.tick+amount*(target-normal.tick) }
  }

  // Different views of the same tick share the same completed poses.
  function pose(net, settings = options) {
    if (body.gone) { run = correction = null; return null }
    const normal = { at:body.at, turn:body.turn, tick:physics.time*physics.rate }
    const shown = preview(net,normal,settings)
    if (!correction) return shown
    const age = physics.time-correction.start
    const rested = correction.rested
    if (!net.here || age<0 || age>=(rested ? 1 : .5) || (rested && !body.asleep)) {
      correction = null
      return shown
    }
    if (settings.settle===false) return shown
    const delta = correction.at.map((v,i) => v-normal.at[i])
    // Only increase the correction as the ball gets farther away. Once
    // the follower itself is returning, shrink the offset with its error.
    const distance = Math.hypot(...delta)
    if (distance<.005) { correction = null; return shown }
    if (distance>=correction.peak) {
      correction.peak = distance
      correction.rise = age
    }
    let blend = Math.max(0,Math.min(1,correction.rise/.05,(.5-age)/.10))*distance/correction.peak
    if (settings.finishAtRest) {
      if (!correction.checked && !run?.busy && age<.4 && body.asleep &&
          correction.rise>0 && distance<correction.peak) confirmRest(correction)
      if (rested) {
        // Leave the fast part of the return alone. Take up the remaining
        // offset over the last two display limits, ending at the 5 mm cutoff.
        // Start on the first frame that sees the reply. The previous
        // frame's clock may still be current when a worker answers.
        correction.finishStart ??= physics.time
        const close = 2-distance/(settings.maxDistance ?? .5)
        const mix = Math.max(0,Math.min(1,close,(physics.time-correction.finishStart)/.10))
        blend += mix*mix*(1-.005/distance-blend)
      }
    }
    const amount = weight(delta,1,settings)
    return { ...shown, at:shown.at.map((v,i) => v+blend*(normal.at[i]+amount*delta[i]-v)) }
  }
  return { begin, pose, settle }
}
