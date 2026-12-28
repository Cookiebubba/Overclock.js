import { createHash } from 'node:crypto'

const limit = 4096
const decoder = new TextDecoder('utf-8', { fatal: true })

function frame(opcode, payload) {
  const length = payload.length
  const header = Buffer.alloc(length <= 125 ? 2 : length <= 65535 ? 4 : 10)
  header[0] = 0x80 | opcode
  if (header.length === 2) header[1] = length
  else if (header.length === 4) {
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header[1] = 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  return Buffer.concat([header, payload])
}

// Minimal local RFC 6455 endpoint. Accept masked UTF-8 JSON, including
// fragmented messages with interleaved ping/pong. No extension negotiation.
export function upgrade(req, socket, head, connect) {
  const key = req.headers['sec-websocket-key']
  if (req.method !== 'GET' || req.url !== '/play' || req.headers.upgrade?.toLowerCase() !== 'websocket' ||
      req.headers['sec-websocket-version'] !== '13' || typeof key !== 'string' ||
      !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) {
    socket.destroy()
    return
  }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  socket.setNoDelay(true)
  socket.write([
    'HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade',
    'Sec-WebSocket-Accept: ' + accept, '', ''
  ].join('\r\n'))
  let buffer = Buffer.alloc(0), fragments = null, closed = false
  let receive, onEnd
  function finish() {
    if (closed) return
    closed = true
    onEnd?.()
  }
  function close(code = 1000) {
    if (closed) return
    finish()
    const payload = Buffer.alloc(2)
    payload.writeUInt16BE(code)
    socket.end(frame(8, payload))
    socket.setTimeout(500, () => socket.destroy())
  }
  function send(packet) {
    if (closed) return
    if (socket.writableLength > 256 * 1024) return close(1008)
    socket.write(frame(1, Buffer.from(JSON.stringify(packet))))
  }
  function read(chunk) {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
    while (buffer.length >= 2 && !closed) {
      const final = buffer[0] & 128, opcode = buffer[0] & 15
      let length = buffer[1] & 127, offset = 2
      if ((buffer[0] & 112) || !(buffer[1] & 128) || (opcode >= 8 && (!final || length > 125))) return close(1002)
      if (length === 127) return close(1009)
      if (length === 126) {
        if (buffer.length < 4) return
        length = buffer.readUInt16BE(2)
        if (length <= 125) return close(1002)
        offset = 4
      }
      if (length > limit) return close(1009)
      const end = offset + 4 + length
      if (buffer.length < end) return
      let payload = buffer.subarray(offset + 4, end)
      for (let i = 0; i < length; i++) payload[i] ^= buffer[offset + (i & 3)]
      buffer = buffer.subarray(end)
      if (opcode === 8) return close()
      if (opcode === 9) { socket.write(frame(10, payload)); continue }
      if (opcode === 10) continue
      if (opcode === 2) return close(1003)
      if (opcode !== (fragments ? 0 : 1)) return close(1002)
      if (fragments) payload = Buffer.concat([fragments, payload])
      if (payload.length > limit) return close(1009)
      fragments = final ? null : payload
      if (!final) continue
      let packet
      try { packet = JSON.parse(decoder.decode(payload)) } catch { return close(1007) }
      receive(packet)
    }
  }
  socket.on('error', () => socket.destroy())
  socket.on('close', finish)
  socket.on('end', () => { finish(); socket.end() })
  socket.on('data', read)
  connect({ reliable: true, send, onMessage(fn) { receive = fn }, onClose(fn) { onEnd = fn }, close })
  if (head.length) read(head)
}
