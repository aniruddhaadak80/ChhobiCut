/**
 * Dub timing and mixing (pure, worker- and Node-safe). Each synthesised line is fitted to the
 * slot its source sentence occupied: sped up (pitch kept, WSOLA) when it runs long, never
 * slowed down, trimmed with a short fade only when even the speed cap is not enough. The
 * original audio is ducked under the dub so the new voice sits on top of music and ambience.
 */
import type { TimeRange } from '../engine/types'
import { duckEnvelope, mergeSpeech } from '../audio/duck'

export interface DubLine {
  /** Where the source sentence starts / ends (seconds, source timeline). */
  start: number
  end: number
  /** Latest time the dub may run to (next sentence's start, or the media end). */
  limit: number
  /** Synthesised speech for the line, mono at `sampleRate`. */
  audio: Float32Array
}

export interface FitOptions {
  sampleRate: number
  /** Fastest allowed speed-up (default 1.35; above that speech gets hard to follow). */
  maxRate?: number
  /** Fade applied when a line still overflows its slot (seconds, default 0.04). */
  fadeSec?: number
}

export interface FittedLine {
  start: number
  end: number
  /** Playback speed applied (1 = untouched). */
  rate: number
  /** Seconds cut off the end because the slot was too short even at `maxRate`. */
  trimmedSec: number
  audio: Float32Array
}

/**
 * Pitch-preserving time stretch (WSOLA). `rate` > 1 makes the audio shorter. Good for
 * 0.7–1.6x on speech; returns the input untouched for rates within 1 %.
 */
export function timeStretch(x: Float32Array, rate: number, sampleRate: number): Float32Array {
  if (!(rate > 0) || Math.abs(rate - 1) < 0.01 || x.length === 0) return x
  const frame = Math.max(64, Math.round(sampleRate * 0.03))
  const hop = frame >> 1
  const search = Math.round(sampleRate * 0.008)
  const outLen = Math.max(1, Math.round(x.length / rate))
  const out = new Float32Array(outLen + frame)
  const norm = new Float32Array(outLen + frame)
  const win = new Float32Array(frame)
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1))
  let prevIn = 0
  for (let outPos = 0; outPos < outLen; outPos += hop) {
    const nominal = Math.round(outPos * rate)
    let best = Math.min(nominal, Math.max(0, x.length - frame))
    if (outPos > 0) {
      // Pick the offset whose start best continues the previous frame's natural successor.
      const target = prevIn + hop
      let bestScore = -Infinity
      const lo = Math.max(0, nominal - search)
      const hi = Math.min(x.length - frame, nominal + search)
      for (let c = lo; c <= hi; c += 2) {
        let s = 0
        for (let k = 0; k < hop; k += 4) {
          const a = target + k < x.length ? x[target + k] : 0
          s += a * x[c + k]
        }
        if (s > bestScore) {
          bestScore = s
          best = c
        }
      }
    }
    for (let k = 0; k < frame; k++) {
      const src = best + k
      if (src >= x.length) break
      out[outPos + k] += x[src] * win[k]
      norm[outPos + k] += win[k]
    }
    prevIn = best
  }
  const y = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) y[i] = norm[i] > 1e-3 ? out[i] / norm[i] : out[i]
  return y
}

/** Trim leading/trailing near-silence that TTS models pad lines with. */
export function trimSilence(x: Float32Array, sampleRate: number, threshold = 0.01): Float32Array {
  let a = 0
  let b = x.length
  while (a < b && Math.abs(x[a]) < threshold) a++
  while (b > a && Math.abs(x[b - 1]) < threshold) b--
  const pad = Math.round(sampleRate * 0.02)
  return x.subarray(Math.max(0, a - pad), Math.min(x.length, b + pad))
}

/** Fit every line into its slot. Lines are placed at their source start time. */
export function fitLines(lines: readonly DubLine[], o: FitOptions): FittedLine[] {
  const maxRate = Math.max(1, o.maxRate ?? 1.35)
  const fade = Math.round(o.sampleRate * (o.fadeSec ?? 0.04))
  return lines.map((l) => {
    const slot = Math.max(0.05, l.limit - l.start)
    const dur = l.audio.length / o.sampleRate
    const need = dur / slot
    const rate = need > 1.01 ? Math.min(maxRate, need) : 1
    let audio = rate === 1 ? l.audio : timeStretch(l.audio, rate, o.sampleRate)
    const maxLen = Math.round(slot * o.sampleRate)
    let trimmedSec = 0
    if (audio.length > maxLen) {
      trimmedSec = (audio.length - maxLen) / o.sampleRate
      audio = audio.slice(0, maxLen)
      const f = Math.min(fade, audio.length)
      for (let i = 0; i < f; i++) audio[audio.length - 1 - i] *= i / f
    }
    return { start: l.start, end: l.start + audio.length / o.sampleRate, rate, trimmedSec, audio }
  })
}

/** Lay the fitted lines onto one mono track of `length` samples. */
export function renderTrack(lines: readonly FittedLine[], length: number, sampleRate: number): Float32Array {
  const out = new Float32Array(length)
  for (const l of lines) {
    const at = Math.round(l.start * sampleRate)
    for (let i = 0; i < l.audio.length && at + i < length; i++) if (at + i >= 0) out[at + i] += l.audio[i]
  }
  return out
}

export interface MixOptions {
  sampleRate: number
  /** Gain on the original audio while the dub speaks (linear 0..1, default 0.15 ≈ -16 dB). */
  duck?: number
  /** Dub gain (linear, default 1). */
  dubGain?: number
}

/** Original audio ducked under the dub, plus the dub; peaks kept under 0 dBFS. */
export function mixDub(original: Float32Array, dub: Float32Array, lines: readonly Pick<FittedLine, 'start' | 'end'>[], o: MixOptions): Float32Array {
  const len = Math.max(original.length, dub.length)
  const regions: TimeRange[] = mergeSpeech(lines.map((l) => ({ start: l.start, end: l.end })), 0.4)
  const env = duckEnvelope(regions, len, o.sampleRate, { depth: Math.max(0, Math.min(1, o.duck ?? 0.15)), attack: 0.12, release: 0.35 })
  const g = o.dubGain ?? 1
  const out = new Float32Array(len)
  let peak = 0
  for (let i = 0; i < len; i++) {
    const v = (original[i] ?? 0) * env[i] + (dub[i] ?? 0) * g
    out[i] = v
    const a = Math.abs(v)
    if (a > peak) peak = a
  }
  if (peak > 0.98) {
    const k = 0.98 / peak
    for (let i = 0; i < len; i++) out[i] *= k
  }
  return out
}

/** 16-bit PCM mono WAV. */
export function encodeWavMono(x: Float32Array, sampleRate: number): Uint8Array {
  const buf = new ArrayBuffer(44 + x.length * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + x.length * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, x.length * 2, true)
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), true)
  return new Uint8Array(buf)
}
