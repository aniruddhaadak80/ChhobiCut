/**
 * Auto-ducking: the music dips under speech. Speech regions come from the transcript (edited
 * timeline); with no transcript, a simple energy detector on the voice track stands in.
 * Pure and worker-safe.
 */
import type { TimeRange, Word } from '../engine/types'
import { remapTranscript } from '../engine/cutlist'

export interface DuckOptions {
  /** Gain under speech (linear, 0..1). */
  depth: number
  /** Seconds the dip starts before a word (look-ahead, so the first syllable is never masked). */
  attack?: number
  /** Seconds to swell back after speech. */
  release?: number
}

/** Merge word spans into speech regions; gaps shorter than `bridge` stay ducked (no pumping). */
export function mergeSpeech(spans: readonly TimeRange[], bridge = 0.6): TimeRange[] {
  const sorted = [...spans].filter((s) => s.end > s.start).sort((a, b) => a.start - b.start)
  const out: TimeRange[] = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && s.start - last.end <= bridge) last.end = Math.max(last.end, s.end)
    else out.push({ start: s.start, end: s.end })
  }
  return out
}

/** Speech regions on the edited timeline from the (cut-filtered) caption words. */
export function speechRegions(words: readonly Word[], kept: readonly TimeRange[], bridge = 0.6): TimeRange[] {
  if (!words.length) return []
  const durationSec = Math.max(...words.map((w) => w.end))
  const t = kept.length ? remapTranscript({ language: 'en', words: [...words], durationSec }, kept) : { words }
  return mergeSpeech(
    t.words.map((w) => ({ start: w.start, end: w.end })),
    bridge,
  )
}

/** Fallback speech detection: 30 ms RMS above an adaptive floor. */
export function energyRegions(x: Float32Array, sampleRate: number, bridge = 0.6): TimeRange[] {
  const win = Math.max(1, Math.round(0.03 * sampleRate))
  const levels: number[] = []
  for (let s = 0; s < x.length; s += win) {
    let q = 0
    const e = Math.min(x.length, s + win)
    for (let i = s; i < e; i++) q += x[i] * x[i]
    levels.push(10 * Math.log10(q / Math.max(1, e - s) + 1e-12))
  }
  if (!levels.length) return []
  const sorted = [...levels].sort((a, b) => a - b)
  const floor = sorted[Math.floor(sorted.length * 0.1)]
  const loud = sorted[Math.floor(sorted.length * 0.95)]
  const thr = Math.max(-55, floor + 10, loud - 30)
  const spans: TimeRange[] = []
  for (let i = 0; i < levels.length; i++) if (levels[i] > thr) spans.push({ start: (i * win) / sampleRate, end: ((i + 1) * win) / sampleRate })
  // Drop isolated clicks shorter than 90 ms.
  return mergeSpeech(spans, bridge).filter((r) => r.end - r.start >= 0.09)
}

/** Duck gain (linear) at edited time `t`. Regions must be sorted. */
export function duckGainAt(regions: readonly TimeRange[], t: number, o: DuckOptions): number {
  const attack = o.attack ?? 0.15
  const release = o.release ?? 0.45
  let g = 1
  for (const r of regions) {
    if (r.start - attack > t) break
    if (r.end + release < t) continue
    let v: number
    if (t < r.start) v = 1 + (o.depth - 1) * ((t - (r.start - attack)) / attack)
    else if (t <= r.end) v = o.depth
    else v = o.depth + (1 - o.depth) * ((t - r.end) / release)
    if (v < g) g = v
  }
  return g
}

/** Per-sample duck envelope (control rate every 64 samples, linearly interpolated). */
export function duckEnvelope(regions: readonly TimeRange[], length: number, sampleRate: number, o: DuckOptions): Float32Array {
  const env = new Float32Array(length).fill(1)
  if (!regions.length || o.depth >= 1) return env
  const step = 64
  const attack = o.attack ?? 0.15
  const release = o.release ?? 0.45
  let first = 0
  let prev = duckGainAt(regions, 0, o)
  for (let s = 0; s < length; s += step) {
    const tNext = (s + step) / sampleRate
    while (first < regions.length && regions[first].end + release < s / sampleRate) first++
    const next = duckGainAt(regions.slice(first, first + 4), tNext, { ...o, attack, release })
    const e = Math.min(length, s + step)
    for (let i = s; i < e; i++) env[i] = prev + (next - prev) * ((i - s) / step)
    prev = next
  }
  return env
}
