import type { Mono } from './wav'
import { SFX_PEAK, type SfxEvent, type SfxKind } from './events'

export type SfxBank = Record<SfxKind, Mono>

/**
 * Mix SFX into the (already spliced) edit audio in place-safe fashion: returns new channel arrays.
 * Samples are resampled linearly to the target rate; the mix is soft-limited so it never clips.
 */
export function mixSfx(channels: readonly Float32Array[], sampleRate: number, events: readonly SfxEvent[], bank: SfxBank, volume: number): Float32Array[] {
  const out = channels.map((c) => new Float32Array(c))
  if (!out.length || volume <= 0) return out
  const len = out[0].length
  for (const e of events) {
    const s = bank[e.kind]
    if (!s?.data.length) continue
    const ratio = s.sampleRate / sampleRate
    const n = Math.floor(s.data.length / ratio)
    const begin = Math.round((e.t - SFX_PEAK[e.kind]) * sampleRate)
    const g = volume * e.gain
    for (let i = Math.max(0, -begin); i < n; i++) {
      const o = begin + i
      if (o >= len) break
      const p = i * ratio
      const a = Math.floor(p)
      const f = p - a
      const v = (s.data[a] * (1 - f) + (s.data[a + 1] ?? 0) * f) * g
      for (const ch of out) ch[o] += v
    }
  }
  for (const ch of out) for (let i = 0; i < ch.length; i++) {
    const x = ch[i]
    if (x > 0.95 || x < -0.95) ch[i] = Math.tanh(x)
  }
  return out
}
