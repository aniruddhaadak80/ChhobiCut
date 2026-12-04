/**
 * Subject-aware reframing for any subject, not only faces, and caption placement that keeps
 * captions off the subject (pure, no DOM).
 *
 * - `salientSubject` finds the main subject in a frame without a model: a saliency map built from
 *   motion (difference to the previous frame), local contrast and a soft centre prior, then the
 *   weighted centroid and spread of its strongest cells.
 * - `mergeSubject` prefers a detected face, then the salient subject.
 * - `chooseCaptionY` picks the caption height that covers the subject the least over time.
 */
import type { Reframe } from '../render/frame'
import type { FrameSig } from './shots'

/** A subject box in normalised source coordinates (centre + size, 0..1). */
export interface SubjectBox {
  x: number
  y: number
  w: number
  h: number
  /** Confidence 0..1. */
  score: number
  kind: 'face' | 'salient'
}

export interface SalientOptions {
  /** Weight of motion vs. contrast (default 0.6). */
  motionWeight?: number
  /** Strength of the centre prior 0..1 (default 0.35). */
  centerBias?: number
  /** Share of the strongest cells used for the centroid (default 0.12). */
  topShare?: number
}

/**
 * Main subject from a frame signature (and the previous one, for motion). Returns null when the
 * frame is flat (nothing stands out), so the caller can hold the last subject or centre.
 */
export function salientSubject(cur: FrameSig, prev: FrameSig | null, opts: SalientOptions = {}): SubjectBox | null {
  const { w, h, luma } = cur
  const mw = prev && prev.luma.length === luma.length ? (opts.motionWeight ?? 0.6) : 0
  const bias = opts.centerBias ?? 0.35
  const sal = new Float32Array(w * h)
  let maxMotion = 0
  let maxContrast = 0
  const motion = new Float32Array(w * h)
  const contrast = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (mw) motion[i] = Math.abs(luma[i] - (prev as FrameSig).luma[i])
      let s = 0
      let c = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if ((dx || dy) && xx >= 0 && yy >= 0 && xx < w && yy < h) {
            s += Math.abs(luma[i] - luma[yy * w + xx])
            c++
          }
        }
      }
      contrast[i] = c ? s / c : 0
      if (motion[i] > maxMotion) maxMotion = motion[i]
      if (contrast[i] > maxContrast) maxContrast = contrast[i]
    }
  }
  if (maxContrast < 0.02 && maxMotion < 0.02) return null
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const m = maxMotion > 0.02 ? motion[i] / maxMotion : 0
      const c = maxContrast > 0 ? contrast[i] / maxContrast : 0
      const dx = (x + 0.5) / w - 0.5
      const dy = (y + 0.5) / h - 0.5
      const prior = 1 - bias * Math.min(1, Math.sqrt(dx * dx + dy * dy) * 1.6)
      sal[i] = ((maxMotion > 0.02 ? mw : 0) * m + (1 - (maxMotion > 0.02 ? mw : 0)) * c) * prior
    }
  }
  const order = Array.from(sal.keys()).sort((a, b) => sal[b] - sal[a])
  const take = Math.max(4, Math.round(order.length * (opts.topShare ?? 0.12)))
  let sx = 0
  let sy = 0
  let sw = 0
  for (let k = 0; k < take; k++) {
    const i = order[k]
    const wt = sal[i]
    sx += ((i % w) + 0.5) * wt
    sy += (Math.floor(i / w) + 0.5) * wt
    sw += wt
  }
  if (sw <= 0) return null
  const cx = sx / sw
  const cy = sy / sw
  let vx = 0
  let vy = 0
  for (let k = 0; k < take; k++) {
    const i = order[k]
    const wt = sal[i]
    vx += ((i % w) + 0.5 - cx) ** 2 * wt
    vy += (Math.floor(i / w) + 0.5 - cy) ** 2 * wt
  }
  const bw = Math.min(1, Math.max(0.12, (Math.sqrt(vx / sw) * 4) / w))
  const bh = Math.min(1, Math.max(0.12, (Math.sqrt(vy / sw) * 4) / h))
  // Confidence: how much the top cells stand out from the average.
  let mean = 0
  for (let i = 0; i < sal.length; i++) mean += sal[i]
  mean /= sal.length
  const peak = sal[order[0]]
  const score = peak > 0 ? Math.max(0, Math.min(1, (sw / take - mean) / peak + 0.2)) : 0
  return { x: cx / w, y: cy / h, w: bw, h: bh, score, kind: 'salient' }
}

/** Prefer the most confident face (faces are what viewers look at), else the salient subject. */
export function mergeSubject(faces: readonly SubjectBox[], salient: SubjectBox | null): SubjectBox | null {
  const face = [...faces].filter((f) => f.score >= 0.5).sort((a, b) => b.score * b.h - a.score * a.h)[0]
  if (face) return face
  return salient && salient.score >= 0.25 ? salient : null
}

/** A rectangle in output pixels. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Where a source-normalised box lands in the output frame for a given (fill) reframe. */
export function sourceToOutput(box: Pick<SubjectBox, 'x' | 'y' | 'w' | 'h'>, r: Reframe, srcW: number, srcH: number, outW: number, outH: number): Rect {
  let s: number
  let dx: number
  let dy: number
  if (r.fit === 'blur') {
    s = Math.min(outW / srcW, outH / srcH) * r.zoom
    const dw = srcW * s
    const dh = srcH * s
    dx = dw > outW ? (outW - dw) * r.x : (outW - dw) / 2
    dy = dh > outH ? (outH - dh) * r.y : (outH - dh) / 2
  } else {
    s = Math.max(outW / srcW, outH / srcH) * r.zoom
    dx = (outW - srcW * s) * r.x
    dy = (outH - srcH * s) * r.y
  }
  const w = box.w * srcW * s
  const h = box.h * srcH * s
  return { x: dx + box.x * srcW * s - w / 2, y: dy + box.y * srcH * s - h / 2, w, h }
}

/** Area of the intersection of two rectangles. */
export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** Share of `subject` covered by `cover` (0..1). */
export function coverage(subject: Rect, cover: Rect): number {
  const a = subject.w * subject.h
  return a > 0 ? overlapArea(subject, cover) / a : 0
}

export interface CaptionPlacement {
  /** Caption centre as a fraction of the frame height (brand.positionY). */
  positionY: number
  /** Mean share of the subject covered at this height (0..1). */
  cover: number
}

export interface CaptionAvoidOptions {
  /** Caption block height as a fraction of the frame height (default 0.16). */
  captionH?: number
  /** Caption block width as a fraction of the frame width (default 0.86). */
  captionW?: number
  /** Allowed caption centres (fractions of the frame height). Default 0.2..0.82. */
  candidates?: number[]
  /** The user's current height: kept when it is (nearly) as good. */
  current?: number
  /** Viewers expect lower-third captions: small bias towards these heights. */
  prefer?: number
}

/**
 * Pick the caption height (centre, fraction of frame height) that covers the subject least.
 * `subjects` are rectangles in output pixels, one per sampled moment (empty moments are skipped).
 */
export function chooseCaptionY(subjects: readonly (Rect | null)[], outW: number, outH: number, opts: CaptionAvoidOptions = {}): CaptionPlacement {
  const ch = (opts.captionH ?? 0.16) * outH
  const cw = (opts.captionW ?? 0.86) * outW
  const candidates = opts.candidates ?? [0.2, 0.26, 0.32, 0.4, 0.5, 0.6, 0.66, 0.72, 0.78, 0.82]
  const prefer = opts.prefer ?? 0.72
  const live = subjects.filter((s): s is Rect => !!s && s.w > 0 && s.h > 0)
  const costOf = (y: number) => {
    if (!live.length) return 0
    const cap: Rect = { x: (outW - cw) / 2, y: y * outH - ch / 2, w: cw, h: ch }
    return live.reduce((s, r) => s + coverage(r, cap), 0) / live.length
  }
  let best: CaptionPlacement = { positionY: opts.current ?? prefer, cover: costOf(opts.current ?? prefer) }
  if (!live.length) return best
  let bestScore = best.cover + Math.abs(best.positionY - prefer) * 0.05 - 0.02
  for (const y of candidates) {
    const cover = costOf(y)
    const score = cover + Math.abs(y - prefer) * 0.05
    if (score < bestScore - 1e-9) {
      best = { positionY: y, cover }
      bestScore = score
    }
  }
  return best
}
