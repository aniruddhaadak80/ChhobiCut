import { frameRms, SAMPLE_RATE } from '../engine/silence'

/** Loudness envelope used to judge delivery energy. */
export interface EnergyTrack {
  /** dBFS per frame. */
  db: Float32Array
  frameSec: number
  /** Prefix sums of `db` and `db²` over voiced frames, and voiced-frame counts (length n + 1). */
  sum: Float64Array
  sumSq: Float64Array
  count: Uint32Array
  /** Mean / std-dev of voiced frames over the whole media. */
  mean: number
  std: number
}

/** Frames quieter than this are treated as silence and ignored. */
export const VOICED_DB = -45

export function energyTrack(samples: Float32Array, sampleRate = SAMPLE_RATE, frameSec = 0.1): EnergyTrack {
  return energyFromRms(frameRms(samples, sampleRate, frameSec), frameSec)
}

export function energyFromRms(rms: Float32Array, frameSec: number): EnergyTrack {
  const n = rms.length
  const db = new Float32Array(n)
  const sum = new Float64Array(n + 1)
  const sumSq = new Float64Array(n + 1)
  const count = new Uint32Array(n + 1)
  for (let i = 0; i < n; i++) {
    const d = 20 * Math.log10(Math.max(rms[i], 1e-10))
    db[i] = d
    const voiced = d > VOICED_DB
    sum[i + 1] = sum[i] + (voiced ? d : 0)
    sumSq[i + 1] = sumSq[i] + (voiced ? d * d : 0)
    count[i + 1] = count[i] + (voiced ? 1 : 0)
  }
  const c = count[n]
  const mean = c ? sum[n] / c : VOICED_DB
  const std = c ? Math.sqrt(Math.max(0, sumSq[n] / c - mean * mean)) : 0
  return { db, frameSec, sum, sumSq, count, mean, std }
}

/** Mean and std-dev (dB) of voiced frames in [start, end), or null when the range is silent. */
export function rangeLoudness(track: EnergyTrack, start: number, end: number): { mean: number; std: number; voiced: number } | null {
  const n = track.db.length
  const a = Math.max(0, Math.min(n, Math.floor(start / track.frameSec)))
  const b = Math.max(a, Math.min(n, Math.ceil(end / track.frameSec)))
  const c = track.count[b] - track.count[a]
  if (!c) return null
  const mean = (track.sum[b] - track.sum[a]) / c
  const std = Math.sqrt(Math.max(0, (track.sumSq[b] - track.sumSq[a]) / c - mean * mean))
  return { mean, std, voiced: c / Math.max(1, b - a) }
}

/**
 * Energy score 0..1 for a range: how much louder than the speaker's average it is, plus a
 * little credit for dynamic (non-monotone) delivery.
 */
export function energyScore(track: EnergyTrack, start: number, end: number): number {
  const r = rangeLoudness(track, start, end)
  if (!r) return 0
  const spread = Math.max(track.std, 1.5)
  const z = (r.mean - track.mean) / spread
  const loud = 1 / (1 + Math.exp(-1.6 * z)) // 0.5 at the average
  const dynamic = Math.min(1, r.std / 9)
  return Math.max(0, Math.min(1, 0.8 * loud + 0.2 * dynamic))
}

/** Mean loudness (dB) of one word relative to the 2 s around it; positive = stressed. */
export function wordStress(track: EnergyTrack, start: number, end: number): number {
  const w = rangeLoudness(track, start, Math.max(end, start + track.frameSec))
  const ctx = rangeLoudness(track, start - 1, end + 1)
  if (!w || !ctx) return 0
  return w.mean - ctx.mean
}
