/** Minimal WAV reader (PCM 8/16/24/32-bit and float32), downmixed to mono. Worker- and Node-safe. */
export interface Mono {
  data: Float32Array
  sampleRate: number
}

export function parseWav(buf: ArrayBuffer): Mono {
  const v = new DataView(buf)
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
  if (buf.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file')
  let o = 12
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null
  while (o + 8 <= buf.byteLength) {
    const id = tag(o)
    const size = v.getUint32(o + 4, true)
    const body = o + 8
    if (id === 'fmt ') {
      fmt = { format: v.getUint16(body, true), channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) }
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt chunk')
      const bytes = fmt.bits / 8
      const frames = Math.floor(Math.min(size, buf.byteLength - body) / (bytes * fmt.channels))
      const out = new Float32Array(frames)
      const isFloat = fmt.format === 3
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < fmt.channels; c++) {
          const p = body + (i * fmt.channels + c) * bytes
          let s: number
          if (isFloat) s = v.getFloat32(p, true)
          else if (fmt.bits === 16) s = v.getInt16(p, true) / 32768
          else if (fmt.bits === 8) s = (v.getUint8(p) - 128) / 128
          else if (fmt.bits === 24) s = ((v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16)) as number) / 8388608
          else s = v.getInt32(p, true) / 2147483648
          sum += s
        }
        out[i] = sum / fmt.channels
      }
      return { data: out, sampleRate: fmt.rate }
    }
    o = body + size + (size & 1)
  }
  throw new Error('WAV has no data chunk')
}
