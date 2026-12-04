/**
 * Highlights finder (pure): ranks 15–90 s moments by combining what you hear, what is said and
 * what you see:
 *
 * | signal   | source                                                  |
 * |----------|---------------------------------------------------------|
 * | audio    | loudness vs. the speaker's average (energy track)       |
 * | words    | transcript keywords + hook strength of the opening line |
 * | motion   | luma change between sampled frames                      |
 * | novelty  | visual novelty (CLIP embedding drift, else histograms)  |
 * | shots    | cutting rhythm: a few shot changes keep a clip lively    |
 *
 * Works with any subset: a silent drone reel ranks by motion + novelty, a podcast by words + audio.
 * Clip edges snap to shot boundaries and sentence ends so a highlight never starts mid-word.
 */
import { hookScore, keywordDensity } from '../ai/clips'
import { energyScore, type EnergyTrack } from '../ai/energy'
import { splitSegments } from '../ai/segments'
import type { Word } from '../engine/types'

export interface HighlightSignals {
  duration: number
  /** Sample times (seconds) shared by `motion` and `novelty`. */
  times?: readonly number[]
  motion?: ArrayLike<number> | null
  novelty?: ArrayLike<number> | null
  energy?: EnergyTrack | null
  words?: readonly Word[]
  /** Shot start times (excluding 0). */
  cuts?: readonly number[]
  /** Removed ranges never become highlights (black frames, deleted words). */
  avoid?: readonly { start: number; end: number }[]
}

export interface HighlightBreakdown {
  audio: number | null
  words: number | null
  motion: number | null
  novelty: number | null
  shots: number | null
}

export interface Highlight {
  id: string
  start: number
  end: number
  /** 0–100. */
  score: number
  breakdown: HighlightBreakdown
  /** Strongest signal, for the UI label. */
  top: keyof HighlightBreakdown
  /** Opening line (empty without a transcript). */
  text: string
}

export interface HighlightOptions {
  minSec?: number
  maxSec?: number
  maxClips?: number
  /** Max overlap with a better clip, as a share of the shorter clip (default 0.25). */
  maxOverlap?: number
}

export const HIGHLIGHT_WEIGHTS: Record<keyof HighlightBreakdown, number> = { audio: 0.25, words: 0.3, motion: 0.15, novelty: 0.2, shots: 0.1 }

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)

/** Mean of a series over [a, b) using its sample times. Null when no sample falls inside. */
export function seriesMean(times: readonly number[], values: ArrayLike<number>, a: number, b: number): number | null {
  let s = 0
  let n = 0
  for (let i = 0; i < times.length; i++) {
    if (times[i] < a) continue
    if (times[i] >= b) break
    s += values[i]
    n++
  }
  return n ? s / n : null
}

/** 95th percentile, for normalising a series to 0..1 without one outlier flattening everything. */
export function p95(values: ArrayLike<number>): number {
  const s = Array.from(values).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] : 0
}

/** Combine available components (missing ones redistribute their weight). 0..100. */
export function combineHighlight(b: HighlightBreakdown): number {
  let total = 0
  let weight = 0
  for (const k of Object.keys(HIGHLIGHT_WEIGHTS) as (keyof HighlightBreakdown)[]) {
    const v = b[k]
    if (v == null) continue
    total += v * HIGHLIGHT_WEIGHTS[k]
    weight += HIGHLIGHT_WEIGHTS[k]
  }
  return weight ? Math.round((total / weight) * 100) : 0
}

/** Shot rhythm 0..1: one shot change every 3–8 s is ideal; none is fine but flat; strobing is bad. */
export function shotRhythm(cuts: readonly number[], a: number, b: number): number {
  const n = cuts.filter((t) => t > a && t < b).length
  const per = n / Math.max(1, b - a)
  if (n === 0) return 0.35
  if (per <= 1 / 3 && per >= 1 / 8) return 1
  if (per < 1 / 8) return 0.6
  return clamp01(1 - (per - 1 / 3) * 1.5)
}

function overlapShare(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const o = Math.min(a.end, b.end) - Math.max(a.start, b.start)
  return o > 0 ? o / Math.min(a.end - a.start, b.end - b.start) : 0
}

/** Candidate edges: shot starts and sentence starts (or a regular grid without either). */
function edges(sig: HighlightSignals, stride: number): { starts: number[]; ends: number[] } {
  const starts = new Set<number>([0])
  const ends = new Set<number>([sig.duration])
  for (const c of sig.cuts ?? []) {
    starts.add(c)
    ends.add(c)
  }
  if (sig.words?.length) {
    for (const seg of splitSegments(sig.words)) {
      starts.add(Math.max(0, seg.start - 0.15))
      ends.add(Math.min(sig.duration, seg.end + 0.25))
    }
  }
  if (starts.size < 4 || !sig.words?.length) {
    for (let t = 0; t < sig.duration; t += stride) {
      starts.add(t)
      ends.add(Math.min(sig.duration, t + stride))
    }
  }
  const s = [...starts].filter((t) => t >= 0 && t < sig.duration).sort((x, y) => x - y)
  const e = [...ends].filter((t) => t > 0 && t <= sig.duration).sort((x, y) => x - y)
  return { starts: s, ends: e }
}

/** Precomputed lookups so scoring thousands of windows stays fast on long media. */
interface Prepared {
  times: readonly number[]
  motionSum: Float64Array | null
  noveltySum: Float64Array | null
  wordStarts: number[]
  wordEnds: number[]
  strongSum: Uint32Array
  segs: { start: number; end: number; hook: number; text: string }[]
  segStarts: number[]
  norms: { motion: number; novelty: number }
}

function prefix(values: ArrayLike<number> | null | undefined): Float64Array | null {
  if (!values) return null
  const out = new Float64Array(values.length + 1)
  for (let i = 0; i < values.length; i++) out[i + 1] = out[i] + values[i]
  return out
}

/** First index with `arr[i] >= x`. */
function lowerBound(arr: readonly number[], x: number): number {
  let lo = 0
  let hi = arr.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (arr[m] < x) lo = m + 1
    else hi = m
  }
  return lo
}

function prepare(sig: HighlightSignals): Prepared {
  const words = sig.words ?? []
  const strongSum = new Uint32Array(words.length + 1)
  words.forEach((w, i) => (strongSum[i + 1] = strongSum[i] + (keywordDensity([w]).score > 0 ? 1 : 0)))
  const segs = words.length ? splitSegments(words).map((s) => ({ start: s.start, end: s.end, hook: hookScore(s.text).score, text: s.text })) : []
  return {
    times: sig.times ?? [],
    motionSum: sig.times?.length ? prefix(sig.motion) : null,
    noveltySum: sig.times?.length ? prefix(sig.novelty) : null,
    wordStarts: words.map((w) => w.start),
    wordEnds: words.map((w) => w.end),
    strongSum,
    segs,
    segStarts: segs.map((s) => s.start),
    norms: { motion: sig.motion ? p95(sig.motion) : 1, novelty: sig.novelty ? p95(sig.novelty) : 1 },
  }
}

function rangeMean(p: Prepared, sums: Float64Array | null, a: number, b: number): number | null {
  if (!sums) return null
  const i = lowerBound(p.times as number[], a)
  const j = lowerBound(p.times as number[], b)
  return j > i ? (sums[j] - sums[i]) / (j - i) : null
}

function scorePrepared(sig: HighlightSignals, p: Prepared, start: number, end: number): { breakdown: HighlightBreakdown; text: string } {
  let words: number | null = null
  let text = ''
  if (sig.words?.length) {
    const i = lowerBound(p.wordStarts, start)
    // Words fully inside: start >= start and end <= end (ends are monotonic for a transcript).
    const j = lowerBound(p.wordEnds, end + 1e-9)
    const n = Math.max(0, j - i)
    const seg = p.segs[lowerBound(p.segStarts, start)]
    if (seg && seg.start < end) text = seg.text
    if (n < 3) words = 0
    else words = clamp01(0.55 * clamp01((p.strongSum[j] - p.strongSum[i]) / n / 0.22) + 0.45 * (seg && seg.start < end ? seg.hook : 0))
  }
  const motionRaw = rangeMean(p, p.motionSum, start, end)
  const noveltyRaw = rangeMean(p, p.noveltySum, start, end)
  return {
    text,
    breakdown: {
      audio: sig.energy ? energyScore(sig.energy, start, end) : null,
      words,
      motion: motionRaw == null ? null : clamp01(motionRaw / Math.max(1e-3, p.norms.motion)),
      novelty: noveltyRaw == null ? null : clamp01(noveltyRaw / Math.max(1e-3, p.norms.novelty)),
      shots: sig.cuts && p.times.length ? shotRhythm(sig.cuts, start, end) : null,
    },
  }
}

/** Score one window (convenience wrapper; `findHighlights` reuses the prepared lookups). */
export function scoreWindow(sig: HighlightSignals, start: number, end: number): HighlightBreakdown {
  return scorePrepared(sig, prepare(sig), start, end).breakdown
}

/** Ranked highlight clips, best first, with little overlap. */
export function findHighlights(sig: HighlightSignals, opts: HighlightOptions = {}): Highlight[] {
  const maxSec = Math.min(opts.maxSec ?? 90, sig.duration)
  const minSec = Math.min(opts.minSec ?? 15, maxSec)
  const maxClips = opts.maxClips ?? 6
  const maxOverlap = opts.maxOverlap ?? 0.25
  if (sig.duration <= 0 || maxSec <= 0) return []
  const prep = prepare(sig)
  let { starts, ends } = edges(sig, Math.max(2.5, minSec / 3))
  // Keep the search bounded on very long media: thin the candidate edges evenly.
  const thin = (xs: number[], max: number) => (xs.length <= max ? xs : xs.filter((_, i) => i % Math.ceil(xs.length / max) === 0))
  starts = thin(starts, 600)
  ends = thin(ends, 1200)
  const avoid = sig.avoid ?? []
  const candidates: Highlight[] = []
  const lengthFit = (sec: number) => (sec >= 20 && sec <= 60 ? 1 : 0.92)
  for (const a of starts) {
    let tried = 0
    for (let k = lowerBound(ends, a + minSec - 1e-6); k < ends.length; k++) {
      const b = ends[k]
      if (b - a > maxSec + 1e-6 || tried++ > 24) break
      const blocked = avoid.reduce((s, r) => s + Math.max(0, Math.min(b, r.end) - Math.max(a, r.start)), 0)
      if (blocked > (b - a) * 0.2) continue
      const { breakdown, text } = scorePrepared(sig, prep, a, b)
      const score = Math.round(combineHighlight(breakdown) * lengthFit(b - a))
      const comps = (Object.keys(breakdown) as (keyof HighlightBreakdown)[]).filter((c) => breakdown[c] != null)
      const top = comps.sort((x, y) => (breakdown[y] ?? 0) * HIGHLIGHT_WEIGHTS[y] - (breakdown[x] ?? 0) * HIGHLIGHT_WEIGHTS[x])[0] ?? 'motion'
      candidates.push({ id: `h${Math.round(a * 10)}-${Math.round(b * 10)}`, start: a, end: b, score, breakdown, top, text })
    }
  }
  candidates.sort((x, y) => y.score - x.score || x.start - y.start)
  const out: Highlight[] = []
  for (const c of candidates) {
    if (out.length >= maxClips) break
    if (out.some((o) => overlapShare(o, c) > maxOverlap)) continue
    out.push(c)
  }
  return out
}
