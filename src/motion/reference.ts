/**
 * "Edit mine like this": measure a reference video's pacing and look (cut rate, on-screen text
 * density, brightness, contrast, saturation, warmth), then translate it into settings for the
 * user's own edit: the closest style pack, a grade nudged towards the reference colour, transition
 * length, silence-cut tightness and punch-in intensity. Analysis runs on-device on small frames.
 */
import type { CutSettings } from '../state/project'
import { STYLE_PACKS, type StylePack } from './packs'
import type { Grade, TransitionKind } from './types'

export interface SampleFrame {
  /** Seconds into the reference. */
  t: number
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface StyleProfile {
  duration: number
  cuts: number[]
  cutsPerMinute: number
  avgShotSec: number
  /** Share of frames with caption-like text, 0..1. */
  textCoverage: number
  /** Means over the frames, 0..1 (warmth -1..1). */
  brightness: number
  contrast: number
  saturation: number
  warmth: number
}

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

function hist(f: SampleFrame): Float32Array {
  // 4×4×4 RGB histogram, normalised.
  const h = new Float32Array(64)
  const n = f.width * f.height
  for (let i = 0; i < f.data.length; i += 4) h[((f.data[i] >> 6) << 4) | ((f.data[i + 1] >> 6) << 2) | (f.data[i + 2] >> 6)]++
  for (let i = 0; i < 64; i++) h[i] /= n
  return h
}

/** Mean absolute luma difference between two frames of the same size, 0..1. */
function lumaDiff(a: SampleFrame, b: SampleFrame): number {
  if (a.data.length !== b.data.length) return 1
  let s = 0
  for (let i = 0; i < a.data.length; i += 4) s += Math.abs(lum(a.data[i], a.data[i + 1], a.data[i + 2]) - lum(b.data[i], b.data[i + 1], b.data[i + 2]))
  return s / (a.data.length / 4) / 255
}

/**
 * Hard cuts: a jump in colour histogram (chi-like distance) together with a jump in luma that
 * stands well above the local motion level.
 */
export function detectCuts(frames: readonly SampleFrame[]): number[] {
  if (frames.length < 2) return []
  const hs = frames.map(hist)
  const score: number[] = [0]
  for (let i = 1; i < frames.length; i++) {
    let d = 0
    for (let k = 0; k < 64; k++) d += Math.abs(hs[i][k] - hs[i - 1][k])
    score.push(0.5 * d + lumaDiff(frames[i], frames[i - 1]))
  }
  const cuts: number[] = []
  for (let i = 1; i < frames.length; i++) {
    const win = score.slice(Math.max(1, i - 4), i).concat(score.slice(i + 1, i + 5))
    const local = win.length ? win.reduce((a, b) => a + b, 0) / win.length : 0
    if (score[i] > 0.3 && score[i] > local * 2.5 + 0.08) {
      if (!cuts.length || frames[i].t - cuts[cuts.length - 1] > 0.35) cuts.push(frames[i].t)
    }
  }
  return cuts
}

/** Does this frame carry caption-like text? Dense, high-contrast horizontal edges in a band. */
export function hasTextBand(f: SampleFrame): boolean {
  const { width: w, height: h, data } = f
  const bands = 8
  for (let band = 1; band < bands - 1; band++) {
    const y0 = Math.floor((band / bands) * h)
    const y1 = Math.floor(((band + 1) / bands) * h)
    let edges = 0
    let total = 0
    for (let y = y0; y < y1; y++)
      for (let x = Math.floor(w * 0.12); x < Math.floor(w * 0.88) - 1; x++) {
        const i = (y * w + x) * 4
        const a = lum(data[i], data[i + 1], data[i + 2])
        const b = lum(data[i + 4], data[i + 5], data[i + 6])
        if (Math.abs(a - b) > 110) edges++
        total++
      }
    if (total && edges / total > 0.06) return true
  }
  return false
}

export function analyzeReference(frames: readonly SampleFrame[]): StyleProfile {
  const duration = frames.length ? frames[frames.length - 1].t - frames[0].t : 0
  const cuts = detectCuts(frames)
  let bright = 0
  let contrast = 0
  let sat = 0
  let warm = 0
  let text = 0
  for (const f of frames) {
    let s = 0
    let s2 = 0
    let c = 0
    let wm = 0
    const n = f.data.length / 4
    for (let i = 0; i < f.data.length; i += 4) {
      const r = f.data[i] / 255
      const g = f.data[i + 1] / 255
      const b = f.data[i + 2] / 255
      const l = lum(r, g, b)
      s += l
      s2 += l * l
      c += Math.max(r, g, b) - Math.min(r, g, b)
      wm += r - b
    }
    const mean = s / n
    bright += mean
    contrast += Math.sqrt(Math.max(0, s2 / n - mean * mean))
    sat += c / n
    warm += wm / n
    if (hasTextBand(f)) text++
  }
  const k = Math.max(1, frames.length)
  const shots = cuts.length + 1
  return {
    duration,
    cuts,
    cutsPerMinute: duration > 0 ? (cuts.length / duration) * 60 : 0,
    avgShotSec: duration / shots,
    textCoverage: text / k,
    brightness: bright / k,
    contrast: contrast / k,
    saturation: sat / k,
    warmth: Math.max(-1, Math.min(1, (warm / k) * 4)),
  }
}

/** Rough profile a pack produces, for nearest-pack matching. */
function packProfile(p: StylePack): { pace: number; text: number; sat: number; warm: number; contrast: number } {
  const g = p.grade
  const fastT: TransitionKind[] = ['whip', 'glitch', 'flash', 'zoom']
  return {
    pace: p.music.mood === 'upbeat' || fastT.includes(p.look.transition.kind) ? 1 : p.music.mood === 'lofi' ? 0.3 : 0.5,
    text: Math.min(1, p.graphics.reduce((n, r) => n + (r.max ?? 1), 0) / 8),
    sat: Math.min(1, (g.saturation ?? 1) / 1.4),
    warm: g.temperature ?? 0,
    contrast: g.contrast ?? 0,
  }
}

export interface ReferenceMatch {
  packId: string
  /** Grade fields nudged towards the reference. */
  grade: Partial<Grade>
  transition: { kind: TransitionKind; duration: number }
  cutSettings: Pick<CutSettings, 'minGapSec' | 'padSec'>
  /** AI auto-zoom intensity 0..1 (punch-ins add pace to a single-shot talking head). */
  zoom: number
  /** 0..1 how sure we are. */
  confidence: number
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))

/**
 * Translate a reference profile into settings for the user's edit. `own` is the profile of the
 * user's footage (so the grade moves their colour towards the reference, not on top of it).
 */
export function matchReference(ref: StyleProfile, own?: Pick<StyleProfile, 'brightness' | 'contrast' | 'saturation' | 'warmth'>): ReferenceMatch {
  const pace = clamp(ref.cutsPerMinute / 30, 0, 1)
  const target = { pace, text: ref.textCoverage, sat: clamp(ref.saturation / 0.45, 0, 1), warm: ref.warmth, contrast: clamp((ref.contrast - 0.2) * 3, -1, 1) }
  let best = STYLE_PACKS[0]
  let bestD = Infinity
  for (const p of STYLE_PACKS) {
    const q = packProfile(p)
    const d = 2 * (q.pace - target.pace) ** 2 + (q.text - target.text) ** 2 + 1.5 * (q.sat - target.sat) ** 2 + (q.warm - target.warm) ** 2 + 0.5 * (q.contrast - target.contrast) ** 2
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  const base = own ?? { brightness: 0.45, contrast: 0.22, saturation: 0.3, warmth: 0 }
  const grade: Partial<Grade> = {
    exposure: Math.round(clamp(Math.log2(Math.max(0.05, ref.brightness) / Math.max(0.05, base.brightness)) * 1.2, -1.5, 1.5) * 100) / 100,
    contrast: Math.round(clamp((ref.contrast - base.contrast) * 3, -0.6, 0.6) * 100) / 100,
    saturation: Math.round(clamp(ref.saturation / Math.max(0.02, base.saturation), 0, 1.8) * 100) / 100,
    temperature: Math.round(clamp((ref.warmth - base.warmth) * 1.5, -1, 1) * 100) / 100,
  }
  // Fast references: snappy, short transitions and tight cuts. Slow ones: longer dissolves, breathing room.
  const shot = ref.avgShotSec || 10
  const transition = { kind: best.look.transition.kind, duration: Math.round(clamp(shot * 0.08, 0.15, 0.6) * 100) / 100 }
  const cutSettings = { minGapSec: Math.round(clamp(0.15 + shot * 0.06, 0.2, 0.8) * 100) / 100, padSec: Math.round(clamp(0.03 + shot * 0.01, 0.04, 0.15) * 100) / 100 }
  const zoom = Math.round(clamp(pace * 1.1, 0, 1) * 100) / 100
  const confidence = clamp(ref.duration / 20, 0.2, 1) * clamp(1 - bestD, 0.3, 1)
  return { packId: best.id, grade, transition, cutSettings, zoom, confidence }
}
