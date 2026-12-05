/** Messages between the beat worker and the app, with strict validation of what the worker accepts. */
import type { BeatAnalysis, DetectOptions } from './detect'

export interface BeatRequest {
  type: 'analyze'
  id: number
  samples: Float32Array
  sampleRate: number
  options?: DetectOptions
}

export type BeatResponse = { type: 'result'; id: number; analysis: BeatAnalysis } | { type: 'error'; id: number; message: string }

const OPTION_RANGES: Record<keyof DetectOptions, [number, number]> = {
  preferBpm: [30, 300],
  minBpm: [30, 300],
  maxBpm: [30, 300],
  tightness: [0, 10000],
  sensitivity: [0, 1],
  maxSeconds: [1, 7200],
  beatsPerBar: [2, 8],
}

/** True only for a well-formed analyse request (anything else is ignored by the worker). */
export function isBeatRequest(m: unknown): m is BeatRequest {
  if (!m || typeof m !== 'object') return false
  const r = m as Record<string, unknown>
  if (r.type !== 'analyze' || typeof r.id !== 'number' || !Number.isFinite(r.id)) return false
  if (!(r.samples instanceof Float32Array)) return false
  if (typeof r.sampleRate !== 'number' || !Number.isFinite(r.sampleRate) || r.sampleRate < 8000 || r.sampleRate > 192000) return false
  if (r.options === undefined) return true
  if (!r.options || typeof r.options !== 'object' || Array.isArray(r.options)) return false
  for (const [k, v] of Object.entries(r.options)) {
    const range = OPTION_RANGES[k as keyof DetectOptions]
    if (!range || typeof v !== 'number' || !Number.isFinite(v) || v < range[0] || v > range[1]) return false
  }
  return true
}
