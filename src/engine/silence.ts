import type { TimeRange, Transcript, Word } from './types'

export const SAMPLE_RATE = 16000

export interface SilenceOptions {
  /** Gaps shorter than this are kept (default 0.5 s). */
  minGapSec?: number
  /** Breathing room left on each side of a removed gap (default 0.1 s). */
  padSec?: number
  /** Sample rate of raw audio input (default 16000). */
  sampleRate?: number
  /** Audio only: frames quieter than this many dB below the loudest frame are silent (default -35). */
  thresholdDb?: number
  /** Audio only: analysis frame length in seconds (default 0.02). */
  frameSec?: number
}

/** Root-mean-square energy per frame. */
export function frameRms(audio: Float32Array, sampleRate = SAMPLE_RATE, frameSec = 0.02): Float32Array {
  const frame = Math.max(1, Math.round(sampleRate * frameSec))
  const n = Math.ceil(audio.length / frame)
  const out = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    const from = f * frame
    const to = Math.min(audio.length, from + frame)
    let sum = 0
    for (let i = from; i < to; i++) sum += audio[i] * audio[i]
    out[f] = Math.sqrt(sum / Math.max(1, to - from))
  }
  return out
}

function toDb(x: number): number {
  return 20 * Math.log10(Math.max(x, 1e-10))
}

/** Shrink each gap by `pad` on both sides and drop gaps shorter than `minGap` (measured before padding). */
function finalizeGaps(gaps: TimeRange[], minGap: number, pad: number, duration: number): TimeRange[] {
  const out: TimeRange[] = []
  for (const g of gaps) {
    if (g.end - g.start < minGap) continue
    // No padding at the very start/end of the media: nothing to breathe into.
    const start = g.start <= 0 ? 0 : g.start + pad
    const end = g.end >= duration ? duration : g.end - pad
    if (end - start > 1e-3) out.push({ start: round3(start), end: round3(end) })
  }
  return out
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000
}

function silencesFromAudio(audio: Float32Array, o: Required<SilenceOptions>): TimeRange[] {
  const rms = frameRms(audio, o.sampleRate, o.frameSec)
  const duration = audio.length / o.sampleRate
  let peak = 0
  for (const v of rms) peak = Math.max(peak, v)
  if (peak === 0) return duration > 0 ? [{ start: 0, end: round3(duration) }] : []
  const threshold = toDb(peak) + o.thresholdDb
  const gaps: TimeRange[] = []
  let runStart = -1
  for (let f = 0; f <= rms.length; f++) {
    const silent = f < rms.length && toDb(rms[f]) < threshold
    if (silent && runStart < 0) runStart = f
    if (!silent && runStart >= 0) {
      gaps.push({ start: runStart * o.frameSec, end: Math.min(duration, f * o.frameSec) })
      runStart = -1
    }
  }
  return finalizeGaps(gaps, o.minGapSec, o.padSec, duration)
}

function silencesFromTranscript(t: Transcript, o: Required<SilenceOptions>): TimeRange[] {
  const words = [...t.words].sort((a, b) => a.start - b.start)
  const duration = Math.max(t.durationSec, words.length ? words[words.length - 1].end : 0)
  if (!words.length) return duration > 0 ? [{ start: 0, end: round3(duration) }] : []
  const gaps: TimeRange[] = [{ start: 0, end: words[0].start }]
  let cursor = words[0].end
  for (let i = 1; i < words.length; i++) {
    if (words[i].start > cursor) gaps.push({ start: cursor, end: words[i].start })
    cursor = Math.max(cursor, words[i].end)
  }
  gaps.push({ start: cursor, end: duration })
  return finalizeGaps(gaps, o.minGapSec, o.padSec, duration)
}

/**
 * Find removable silences, either from raw 16 kHz mono samples (energy based) or from
 * the gaps between transcript words. Returned ranges are already padded (shrunk by padSec).
 */
export function detectSilences(input: Float32Array | Transcript, opts: SilenceOptions = {}): TimeRange[] {
  const o: Required<SilenceOptions> = {
    minGapSec: opts.minGapSec ?? 0.5,
    padSec: opts.padSec ?? 0.1,
    sampleRate: opts.sampleRate ?? SAMPLE_RATE,
    thresholdDb: opts.thresholdDb ?? -35,
    frameSec: opts.frameSec ?? 0.02,
  }
  return input instanceof Float32Array ? silencesFromAudio(input, o) : silencesFromTranscript(input, o)
}

/**
 * Whisper tends to stretch a word's end over the silence that follows it (most visibly the
 * last word of a window). Pull each word's end back to the last voiced frame inside it.
 */
export function tightenWordEnds(
  words: readonly Word[],
  audio: Float32Array,
  opts: { sampleRate?: number; thresholdDb?: number; minWordSec?: number } = {},
): Word[] {
  const sr = opts.sampleRate ?? SAMPLE_RATE
  const frameSec = 0.02
  const rms = frameRms(audio, sr, frameSec)
  let peak = 0
  for (const v of rms) peak = Math.max(peak, v)
  if (peak === 0) return words.map((w) => ({ ...w }))
  const threshold = toDb(peak) + (opts.thresholdDb ?? -35)
  const minWord = opts.minWordSec ?? 0.12
  return words.map((w) => {
    const first = Math.floor(w.start / frameSec)
    let last = Math.min(rms.length - 1, Math.ceil(w.end / frameSec) - 1)
    while (last > first && toDb(rms[last]) < threshold) last--
    const voicedEnd = (last + 1) * frameSec + 0.06 // small release tail
    const end = Math.max(w.start + minWord, Math.min(w.end, voicedEnd))
    return { ...w, end: round3(Math.min(end, w.end)) }
  })
}
