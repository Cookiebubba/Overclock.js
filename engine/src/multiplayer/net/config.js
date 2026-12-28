export const protocolVersion = 1

// Both sides must use the same settings. Sessions run until the last seat leaves.
export const defaultNetworkRules = Object.freeze({
  tickRate:60, snapshotRate:20, reconnectSeconds:10, snapshotBytesPerSecond:18000,
  speed:5, maxPlayers:16, maxRewindMs:200
})

export function validateRules(rules) {
  function positive(value) {
    if (!Number.isFinite(value) || value <= 0) throw new Error('Expected a positive rule value')
  }
  for (const key of ['tickRate', 'snapshotRate']) {
    if (!Number.isSafeInteger(rules[key])) throw new Error('Expected integer ' + key)
    positive(rules[key])
  }
  if (rules.snapshotRate > rules.tickRate) throw new Error('Snapshot rate exceeds tick rate')
  if (rules.playerSpacing !== undefined) positive(rules.playerSpacing)
  if (rules.snapshotBytesPerSecond !== undefined) positive(rules.snapshotBytesPerSecond)
  if (rules.reconnectSeconds !== undefined &&
      (!Number.isFinite(rules.reconnectSeconds) || rules.reconnectSeconds < 0)) throw new Error('Invalid reconnect grace')
  if (rules.maxRewindMs !== undefined &&
      (!Number.isFinite(rules.maxRewindMs) || rules.maxRewindMs < 0 || rules.maxRewindMs > 250)) {
    throw new Error('Rewind window must be between 0 and 250 ms')
  }
}

export function networkRules(options) {
  const rules = { ...defaultNetworkRules, ...options }
  validateRules(rules)
  if (!Number.isFinite(rules.speed) || rules.speed < 0) throw RangeError('Invalid player speed')
  if (!Number.isSafeInteger(rules.maxPlayers) || rules.maxPlayers < 1) throw RangeError('Invalid room size')
  return rules
}
