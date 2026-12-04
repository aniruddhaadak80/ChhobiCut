/**
 * Face-tracking auto-reframe: turn noisy per-frame face detections into a smooth, cinematic crop
 * path (pure, no DOM). The path stores the subject's centre in normalised *source* coordinates, so
 * the same track works for any output aspect; `focusForCenter` converts it to a Reframe focus.
 */

/** One raw detection sample (normalised 0..1 source coordinates). `score` 0 = no face. */
export interface FaceSample {
  t: number
  x: number
  y: number
  /** Face box size relative to the frame height (0 when no face). */
  size: number
  score: number
}

/** One keyframe of the smoothed path. */
export interface TrackPoint {
  t: number
  x: number
  y: number
}

export interface FaceTrack {
  points: TrackPoint[]
  /** Share of samples with a face (0..1). 0 means the fallback (centre) path. */
  coverage: number
  /** Sampling rate used for analysis. */
  fps: number
}

export interface SmoothOptions {
  /** Ignore subject moves smaller than this (fraction of the frame) to avoid jitter. */
  deadZone?: number
  /** Exponential smoothing time constant in seconds (applied forward and backward: zero lag). */
  tau?: number
  /** Max camera speed in frame-widths per second. */
  maxSpeed?: number
  /** Minimum detection confidence. */
  minScore?: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * Fill gaps (hold the last seen face, ease back to centre after a long gap), apply a dead zone,
 * zero-phase exponential smoothing and a speed limit.
 */
export function smoothTrack(samples: readonly FaceSample[], opts: SmoothOptions = {}): FaceTrack {
  const deadZone = opts.deadZone ?? 0.04
  const tau = opts.tau ?? 0.45
  const maxSpeed = opts.maxSpeed ?? 0.6
  const minScore = opts.minScore ?? 0.5
  const sorted = [...samples].filter((s) => Number.isFinite(s.t)).sort((a, b) => a.t - b.t)
  if (!sorted.length) return { points: [], coverage: 0, fps: 0 }
  const hits = sorted.filter((s) => s.score >= minScore)
  const coverage = hits.length / sorted.length
  const span = sorted[sorted.length - 1].t - sorted[0].t
  const fps = sorted.length > 1 && span > 0 ? (sorted.length - 1) / span : 0
  if (!hits.length) return { points: sorted.map((s) => ({ t: s.t, x: 0.5, y: 0.5 })), coverage: 0, fps }

  // 1. Gap fill: before the first face use the first face; hold the last face for up to 1.5 s, then drift to centre.
  const raw: TrackPoint[] = []
  let last: FaceSample | null = null
  for (const s of sorted) {
    if (s.score >= minScore) {
      last = s
      raw.push({ t: s.t, x: s.x, y: s.y })
    } else if (last) {
      const gap = s.t - last.t
      const k = gap <= 1.5 ? 0 : clamp01((gap - 1.5) / 1.5)
      raw.push({ t: s.t, x: last.x + (0.5 - last.x) * k, y: last.y + (0.5 - last.y) * k })
    } else {
      raw.push({ t: s.t, x: hits[0].x, y: hits[0].y })
    }
  }

  // 2. Dead zone: the camera only moves when the subject leaves a small window around it.
  const held: TrackPoint[] = []
  let cx = raw[0].x
  let cy = raw[0].y
  for (const p of raw) {
    if (Math.abs(p.x - cx) > deadZone) cx = p.x - Math.sign(p.x - cx) * deadZone
    if (Math.abs(p.y - cy) > deadZone) cy = p.y - Math.sign(p.y - cy) * deadZone
    held.push({ t: p.t, x: cx, y: cy })
  }

  // 3. Zero-phase exponential smoothing (forward then backward pass).
  const ema = (pts: TrackPoint[]) => {
    const out = pts.map((p) => ({ ...p }))
    for (let i = 1; i < out.length; i++) {
      const a = 1 - Math.exp(-Math.max(1e-3, out[i].t - out[i - 1].t) / tau)
      out[i].x = out[i - 1].x + (out[i].x - out[i - 1].x) * a
      out[i].y = out[i - 1].y + (out[i].y - out[i - 1].y) * a
    }
    for (let i = out.length - 2; i >= 0; i--) {
      const a = 1 - Math.exp(-Math.max(1e-3, out[i + 1].t - out[i].t) / tau)
      out[i].x = out[i + 1].x + (out[i].x - out[i + 1].x) * a
      out[i].y = out[i + 1].y + (out[i].y - out[i + 1].y) * a
    }
    return out
  }
  const smooth = ema(held)

  // 4. Speed limit.
  for (let i = 1; i < smooth.length; i++) {
    const dt = Math.max(1e-3, smooth[i].t - smooth[i - 1].t)
    const lim = maxSpeed * dt
    for (const k of ['x', 'y'] as const) {
      const d = smooth[i][k] - smooth[i - 1][k]
      if (Math.abs(d) > lim) smooth[i][k] = smooth[i - 1][k] + Math.sign(d) * lim
    }
  }
  const points = smooth.map((p) => ({ t: round(p.t), x: round(clamp01(p.x)), y: round(clamp01(p.y)) }))
  return { points, coverage, fps }
}

const round = (v: number) => Math.round(v * 1e4) / 1e4

/** Subject centre at time `t` (linear interpolation, clamped at the ends). Null without a track. */
export function trackAt(points: readonly TrackPoint[] | undefined, t: number): { x: number; y: number } | null {
  if (!points?.length) return null
  if (t <= points[0].t) return { x: points[0].x, y: points[0].y }
  const last = points[points.length - 1]
  if (t >= last.t) return { x: last.x, y: last.y }
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = points[lo]
  const b = points[hi]
  const k = (t - a.t) / Math.max(1e-6, b.t - a.t)
  // Smoothstep between keyframes keeps the camera from "ticking" at each sample.
  const e = k * k * (3 - 2 * k)
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e }
}

/**
 * Reframe focus (0..1, as used by drawVideoFrame in fill mode) that puts source point (cx, cy)
 * in the middle of the output crop. Falls back to 0.5 on an axis with nothing to pan.
 */
export function focusForCenter(
  cx: number,
  cy: number,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  zoom: number,
): { x: number; y: number } {
  if (!srcW || !srcH || !outW || !outH) return { x: 0.5, y: 0.5 }
  const s = Math.max(outW / srcW, outH / srcH) * Math.max(1, zoom)
  const visW = outW / s
  const visH = outH / s
  const fx = srcW - visW > 1e-6 ? (cx * srcW - visW / 2) / (srcW - visW) : 0.5
  const fy = srcH - visH > 1e-6 ? (cy * srcH - visH / 2) / (srcH - visH) : 0.5
  return { x: clamp01(fx), y: clamp01(fy) }
}

/** Pick the face to follow: the biggest confident one, preferring continuity with the previous centre. */
export function pickFace(
  faces: readonly { x: number; y: number; size: number; score: number }[],
  prev: { x: number; y: number } | null,
): { x: number; y: number; size: number; score: number } | null {
  let best: (typeof faces)[number] | null = null
  let bestScore = -Infinity
  for (const f of faces) {
    const dist = prev ? Math.hypot(f.x - prev.x, f.y - prev.y) : 0
    const v = f.size * 2 + f.score - dist * 1.5
    if (v > bestScore) {
      bestScore = v
      best = f
    }
  }
  return best
}
