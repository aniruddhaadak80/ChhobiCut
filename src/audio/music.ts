/**
 * Background music mixing (pure, worker-safe): loops the bed under the edit, applies the level,
 * fades and the speech-driven duck envelope, and adds it to every channel.
 */
import type { TimeRange } from '../engine/types'
import { duckEnvelope } from './duck'
import { dbToGain, type AudioPro } from './settings'

export interface MusicMixOptions {
  volumeDb: number
  fadeIn: number
  fadeOut: number
  /** Speech regions (edited seconds); empty = no ducking. */
  regions: readonly TimeRange[]
  duckDb: number
  /** Loop already wraps cleanly (built-in beds); otherwise a short dip hides the seam. */
  seamless?: boolean
}

export function musicOptions(m: AudioPro['music'], regions: readonly TimeRange[]): MusicMixOptions {
  return { volumeDb: m.volumeDb, fadeIn: m.fadeIn, fadeOut: m.fadeOut, regions: m.duck ? regions : [], duckDb: m.duck ? m.duckDb : 0 }
}

/** Fade multiplier at edited time `t` of an edit lasting `total` seconds. */
export function fadeAt(t: number, total: number, fadeIn: number, fadeOut: number): number {
  let g = 1
  if (fadeIn > 0 && t < fadeIn) g *= Math.max(0, t / fadeIn)
  if (fadeOut > 0 && t > total - fadeOut) g *= Math.max(0, (total - t) / fadeOut)
  return g
}

/** The music track (mono) for an edit of `length` samples: looped, levelled, faded and ducked. */
export function musicTrack(loop: Float32Array, length: number, sampleRate: number, o: MusicMixOptions): Float32Array {
  const out = new Float32Array(length)
  if (!loop.length || !length) return out
  const vol = dbToGain(o.volumeDb)
  const duck = duckEnvelope(o.regions, length, sampleRate, { depth: dbToGain(-Math.abs(o.duckDb)) })
  const total = length / sampleRate
  // Uploaded tracks rarely loop cleanly: a 30 ms dip at each repeat avoids a click.
  const xf = o.seamless ? 0 : Math.min(Math.round(0.03 * sampleRate), Math.floor(loop.length / 4))
  const n = loop.length
  for (let i = 0; i < length; i++) {
    const k = i % n
    let v = loop[k]
    if (xf) {
      if (i >= n && k < xf) v *= k / xf
      if (k >= n - xf && i + (n - k) < length) v *= (n - k) / xf
    }
    out[i] = v * vol * duck[i] * fadeAt(i / sampleRate, total, o.fadeIn, o.fadeOut)
  }
  return out
}

/** Mix the music under the voice (returns new channel arrays). */
export function mixMusic(channels: readonly Float32Array[], sampleRate: number, loop: Float32Array, o: MusicMixOptions): Float32Array[] {
  const len = channels[0]?.length ?? 0
  const m = musicTrack(loop, len, sampleRate, o)
  return channels.map((c) => {
    const out = new Float32Array(c)
    for (let i = 0; i < len; i++) out[i] += m[i]
    return out
  })
}
