/**
 * Shot / scene-change and black-frame detection on small sampled frames (pure, worker-safe).
 *
 * Every sampled frame is reduced to a `FrameSig`: a tiny luma thumbnail plus a coarse colour
 * histogram. A hard cut shows up as a spike in the histogram distance that stands well above the
 * local median (adaptive threshold, so a shaky handheld shot does not split into dozens of
 * pieces); a fade shows up as a run of moderate changes going to or from black.
 */
import type { TimeRange } from '../engine/types'

/** Per-frame signature. */
export interface FrameSig {
  t: number
  /** Downscaled luma, 0..1, `w * h` values. */
  luma: Float32Array
  w: number
  h: number
  /** Normalised HSV-ish histogram (HUE_BINS * SAT_BINS + VAL_BINS bins, sums to 2). */
  hist: Float32Array
  /** Mean / std-dev of luma (0..1). */
  mean: number
  std: number
}

export const SIG_W = 32
export const SIG_H = 18
const HUE_BINS = 8
const SAT_BINS = 3
const VAL_BINS = 8
export const HIST_LEN = HUE_BINS * SAT_BINS + VAL_BINS

/** Build a signature from RGBA pixels (any size; sampled down to SIG_W × SIG_H for luma). */
export function frameSignature(t: number, rgba: ArrayLike<number>, width: number, height: number): FrameSig {
  const w = SIG_W
  const h = SIG_H
  const luma = new Float32Array(w * h)
  const counts = new Uint32Array(w * h)
  const hist = new Float32Array(HIST_LEN)
  let sum = 0
  let sumSq = 0
  let n = 0
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 4096)))
  for (let y = 0; y < height; y += step) {
    const gy = Math.min(h - 1, Math.floor((y / height) * h))
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4
      const r = rgba[i] / 255
      const g = rgba[i + 1] / 255
      const b = rgba[i + 2] / 255
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const gx = Math.min(w - 1, Math.floor((x / width) * w))
      luma[gy * w + gx] += l
      counts[gy * w + gx]++
      sum += l
      sumSq += l * l
      n++
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const c = max - min
      const s = max > 0 ? c / max : 0
      let hue = 0
      if (c > 1e-6) {
        if (max === r) hue = ((g - b) / c + 6) % 6
        else if (max === g) hue = (b - r) / c + 2
        else hue = (r - g) / c + 4
      }
      const hb = Math.min(HUE_BINS - 1, Math.floor((hue / 6) * HUE_BINS))
      const sb = Math.min(SAT_BINS - 1, Math.floor(s * SAT_BINS))
      // Near-grey pixels have no meaningful hue: put them all in the lowest saturation band of hue 0.
      hist[sb === 0 ? 0 : hb * SAT_BINS + sb]++
      hist[HUE_BINS * SAT_BINS + Math.min(VAL_BINS - 1, Math.floor(max * VAL_BINS))]++
    }
  }
  for (let i = 0; i < luma.length; i++) luma[i] = counts[i] ? luma[i] / counts[i] : 0
  // Fill any empty cell (tiny inputs) from its left neighbour.
  for (let i = 1; i < luma.length; i++) if (!counts[i]) luma[i] = luma[i - 1]
  if (n) for (let i = 0; i < hist.length; i++) hist[i] /= n
  const mean = n ? sum / n : 0
  const std = n ? Math.sqrt(Math.max(0, sumSq / n - mean * mean)) : 0
  return { t, luma, w, h, hist, mean, std }
}

/** Histogram distance 0..1 (half the L1 distance of the two normalised histograms). */
export function histDistance(a: FrameSig, b: FrameSig): number {
  let s = 0
  for (let i = 0; i < a.hist.length; i++) s += Math.abs(a.hist[i] - b.hist[i])
  return Math.min(1, s / 4)
}

/** Mean absolute luma difference 0..1 (motion / pixel change). */
export function lumaDistance(a: FrameSig, b: FrameSig): number {
  const n = Math.min(a.luma.length, b.luma.length)
  if (!n) return 0
  let s = 0
  for (let i = 0; i < n; i++) s += Math.abs(a.luma[i] - b.luma[i])
  return s / n
}

/** Combined change score between consecutive frames (0 identical .. 1 completely different). */
export function frameChange(a: FrameSig, b: FrameSig): number {
  return Math.min(1, 0.6 * histDistance(a, b) + 0.4 * Math.min(1, lumaDistance(a, b) * 2.5))
}

export interface BlackOptions {
  /** Max mean luma for a black frame (default 0.08). */
  maxMean?: number
  /** Max luma std-dev (a dark but detailed night shot is not black). */
  maxStd?: number
  /** Shortest black run to report, seconds (default 0: any sampled black frame). */
  minSec?: number
}

export function isBlack(sig: Pick<FrameSig, 'mean' | 'std'>, opts: BlackOptions = {}): boolean {
  return sig.mean <= (opts.maxMean ?? 0.08) && sig.std <= (opts.maxStd ?? 0.05)
}

/** Ranges of consecutive black samples. Each range spans half a sample interval either side. */
export function detectBlackRanges(sigs: readonly FrameSig[], opts: BlackOptions = {}): TimeRange[] {
  const out: TimeRange[] = []
  const dt = sigs.length > 1 ? (sigs[sigs.length - 1].t - sigs[0].t) / (sigs.length - 1) : 0
  let start: number | null = null
  let last = 0
  for (const s of sigs) {
    if (isBlack(s, opts)) {
      if (start === null) start = s.t
      last = s.t
    } else if (start !== null) {
      out.push({ start: Math.max(0, start - dt / 2), end: last + dt / 2 })
      start = null
    }
  }
  if (start !== null) out.push({ start: Math.max(0, start - dt / 2), end: last + dt / 2 })
  const minSec = opts.minSec ?? 0
  return out.filter((r) => r.end - r.start >= minSec)
}

export type ShotBoundaryKind = 'cut' | 'fade'

export interface ShotBoundary {
  /** Time of the first frame of the new shot. */
  t: number
  kind: ShotBoundaryKind
  /** Change strength 0..1. */
  strength: number
}

export interface Shot {
  start: number
  end: number
  /** How this shot begins (the first shot starts with 'start'). */
  from: ShotBoundaryKind | 'start'
}

export interface ShotOptions {
  /** Absolute floor for a cut (default 0.32). */
  minChange?: number
  /** A cut must exceed the local median change by this factor (default 3). */
  ratio?: number
  /** Samples either side used for the local median (default 6). */
  window?: number
  /** Shots shorter than this are merged into the previous one (default 0.6 s). */
  minShotSec?: number
}

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Change score between each frame and the previous one (index 0 is 0). */
export function changeSeries(sigs: readonly FrameSig[]): number[] {
  return sigs.map((s, i) => (i ? frameChange(sigs[i - 1], s) : 0))
}

/** Detect hard cuts and fades through black. */
export function detectBoundaries(sigs: readonly FrameSig[], opts: ShotOptions = {}): ShotBoundary[] {
  const minChange = opts.minChange ?? 0.32
  const ratio = opts.ratio ?? 3
  const win = opts.window ?? 6
  const minShot = opts.minShotSec ?? 0.6
  const d = changeSeries(sigs)
  const out: ShotBoundary[] = []
  const push = (b: ShotBoundary) => {
    const prev = out[out.length - 1]
    if (prev && b.t - prev.t < minShot) {
      if (b.strength > prev.strength) out[out.length - 1] = b
      return
    }
    if (b.t - (sigs[0]?.t ?? 0) < minShot * 0.5) return
    out.push(b)
  }
  for (let i = 1; i < sigs.length; i++) {
    const local: number[] = []
    for (let j = Math.max(1, i - win); j <= Math.min(sigs.length - 1, i + win); j++) if (j !== i) local.push(d[j])
    const m = median(local)
    // A cut *into* black is not a new shot: the black run is reported on its own and the shot
    // boundary goes to the first frame after it (see fades below).
    if (isBlack(sigs[i])) continue
    if (d[i] >= minChange && d[i] >= m * ratio + 0.02 && d[i] >= (d[i - 1] ?? 0) && d[i] >= (d[i + 1] ?? 0)) {
      push({ t: sigs[i].t, kind: 'cut', strength: d[i] })
    }
  }
  // Fades: a black run between two non-black frames whose content differs = new shot after the fade.
  const blacks = sigs.map((s) => isBlack(s))
  for (let i = 1; i < sigs.length; i++) {
    if (blacks[i] || !blacks[i - 1]) continue
    let a = i - 1
    while (a > 0 && blacks[a]) a--
    if (blacks[a]) continue
    if (out.some((b) => Math.abs(b.t - sigs[i].t) < minShot)) continue
    push({ t: sigs[i].t, kind: 'fade', strength: Math.max(0.5, histDistance(sigs[a], sigs[i])) })
  }
  return out.sort((a, b) => a.t - b.t)
}

/** Turn boundaries into contiguous shots covering [0, duration). */
export function shotsFromBoundaries(boundaries: readonly ShotBoundary[], duration: number): Shot[] {
  const shots: Shot[] = []
  let start = 0
  let from: Shot['from'] = 'start'
  for (const b of [...boundaries].sort((x, y) => x.t - y.t)) {
    if (b.t <= start || b.t >= duration) continue
    shots.push({ start, end: b.t, from })
    start = b.t
    from = b.kind
  }
  if (duration > start) shots.push({ start, end: duration, from })
  return shots
}

export function detectShots(sigs: readonly FrameSig[], duration: number, opts: ShotOptions = {}): Shot[] {
  return shotsFromBoundaries(detectBoundaries(sigs, opts), duration)
}

/** Motion per sample (luma change from the previous sample, 0..1), ignoring the jump at shot cuts. */
export function motionSeries(sigs: readonly FrameSig[], boundaries: readonly ShotBoundary[] = []): Float32Array {
  const cuts = new Set(boundaries.map((b) => b.t))
  const out = new Float32Array(sigs.length)
  for (let i = 1; i < sigs.length; i++) out[i] = cuts.has(sigs[i].t) ? out[i - 1] : Math.min(1, lumaDistance(sigs[i - 1], sigs[i]) * 4)
  return out
}
