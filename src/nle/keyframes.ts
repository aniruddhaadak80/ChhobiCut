import { DEFAULT_TRANSFORM, type Clip, type Easing, type Keyframe, type KeyframeProp, type Keyframes, type Transform } from './schema'

/** Cubic-bezier easing (CSS semantics: x1,y1,x2,y2 with fixed end points 0,0 and 1,1). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (p: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t
  const sy = (t: number) => ((ay * t + by) * t + cy) * t
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx
  return (p) => {
    if (p <= 0) return 0
    if (p >= 1) return 1
    // Newton first, bisection as a fallback.
    let t = p
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - p
      if (Math.abs(err) < 1e-6) return sy(t)
      const d = dx(t)
      if (Math.abs(d) < 1e-6) break
      t -= err / d
    }
    let lo = 0
    let hi = 1
    t = p
    for (let i = 0; i < 40; i++) {
      const x = sx(t)
      if (Math.abs(x - p) < 1e-6) break
      if (x < p) lo = t
      else hi = t
      t = (lo + hi) / 2
    }
    return sy(t)
  }
}

const PRESETS: Record<Exclude<Easing, { bezier: unknown }>, (p: number) => number> = {
  linear: (p) => p,
  'ease-in': cubicBezier(0.42, 0, 1, 1),
  'ease-out': cubicBezier(0, 0, 0.58, 1),
  'ease-in-out': cubicBezier(0.42, 0, 0.58, 1),
  hold: (p) => (p >= 1 ? 1 : 0),
}

/** Apply an easing to progress `p` in 0..1. */
export function ease(e: Easing | undefined, p: number): number {
  const x = Math.min(1, Math.max(0, p))
  if (!e) return x
  if (typeof e === 'string') return PRESETS[e](x)
  const [a, b, c, d] = e.bezier
  return cubicBezier(a, b, c, d)(x)
}

/**
 * Value of a keyframed property at clip-local time `t`. Before the first keyframe it holds the
 * first value, after the last it holds the last; between two keyframes it eases with the
 * earlier keyframe's easing. No keyframes → `fallback`.
 */
export function valueAt(kfs: readonly Keyframe[] | undefined, t: number, fallback: number): number {
  if (!kfs || !kfs.length) return fallback
  if (t <= kfs[0].t) return kfs[0].v
  const last = kfs[kfs.length - 1]
  if (t >= last.t) return last.v
  // Binary search for the segment [i, i+1] containing t.
  let lo = 0
  let hi = kfs.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (kfs[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = kfs[lo]
  const b = kfs[hi]
  const span = b.t - a.t
  if (span <= 0) return b.v
  return a.v + (b.v - a.v) * ease(a.ease, (t - a.t) / span)
}

/** Insert or replace (within 1 ms) a keyframe, keeping the list sorted. */
export function upsertKeyframe(kfs: readonly Keyframe[] | undefined, kf: Keyframe): Keyframe[] {
  const out = (kfs ?? []).filter((k) => Math.abs(k.t - kf.t) > 1e-3)
  out.push(kf.ease ? { t: kf.t, v: kf.v, ease: kf.ease } : { t: kf.t, v: kf.v })
  return out.sort((a, b) => a.t - b.t)
}

export function removeKeyframeAt(kfs: readonly Keyframe[] | undefined, t: number): Keyframe[] {
  return (kfs ?? []).filter((k) => Math.abs(k.t - t) > 1e-3)
}

/** Default (un-keyframed) value of a property on a clip. */
export function baseValue(clip: Pick<Clip, 'transform' | 'volume'>, prop: KeyframeProp): number {
  if (prop === 'volume') return clip.volume ?? 1
  return (clip.transform ?? DEFAULT_TRANSFORM)[prop]
}

/** The clip's transform at local time `t` (keyframes over static values). */
export function transformAt(clip: Pick<Clip, 'transform' | 'keyframes'>, t: number): Transform {
  const base = clip.transform ?? DEFAULT_TRANSFORM
  const k = clip.keyframes
  if (!k) return base
  return {
    x: valueAt(k.x, t, base.x),
    y: valueAt(k.y, t, base.y),
    scale: Math.max(0, valueAt(k.scale, t, base.scale)),
    rotation: valueAt(k.rotation, t, base.rotation),
    opacity: Math.min(1, Math.max(0, valueAt(k.opacity, t, base.opacity))),
  }
}

export function volumeAt(clip: Pick<Clip, 'volume' | 'keyframes'>, t: number): number {
  return Math.max(0, valueAt(clip.keyframes?.volume, t, clip.volume ?? 1))
}

/**
 * Split keyframes at local time `at`: the left half keeps keyframes before `at` plus one at `at`
 * with the interpolated value; the right half starts with that value at 0 and keeps the rest,
 * shifted. Properties without keyframes stay without.
 */
export function splitKeyframes(k: Keyframes | undefined, at: number, base: (p: KeyframeProp) => number): [Keyframes | undefined, Keyframes | undefined] {
  if (!k) return [undefined, undefined]
  const left: Keyframes = {}
  const right: Keyframes = {}
  for (const prop of Object.keys(k) as KeyframeProp[]) {
    const list = k[prop]
    if (!list?.length) continue
    const v = valueAt(list, at, base(prop))
    const i = list.findLastIndex((x) => x.t < at)
    const easeAt = i >= 0 ? list[i].ease : undefined
    left[prop] = [...list.filter((x) => x.t < at - 1e-6), { t: at, v }]
    right[prop] = [{ t: 0, v, ...(easeAt ? { ease: easeAt } : {}) }, ...list.filter((x) => x.t > at + 1e-6).map((x) => ({ ...x, t: x.t - at }))]
  }
  return [left, right]
}

/** Shift keyframes by `delta` seconds (a start trim), dropping ones that leave the clip but keeping the value at 0. */
export function shiftKeyframes(k: Keyframes | undefined, delta: number, base: (p: KeyframeProp) => number): Keyframes | undefined {
  if (!k || delta === 0) return k
  if (delta > 0) return splitKeyframes(k, delta, base)[1]
  const out: Keyframes = {}
  for (const prop of Object.keys(k) as KeyframeProp[]) {
    const list = k[prop]
    if (list) out[prop] = list.map((x) => ({ ...x, t: x.t - delta }))
  }
  return out
}
