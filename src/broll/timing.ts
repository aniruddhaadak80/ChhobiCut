import type { TimeRange } from '../engine/types'
import { TRANSITION_SEC, type BrollClip } from './types'

/**
 * Edited-timeline position of a source time, clamped: inside a removed range it sticks to the
 * end of the previous kept range. Monotonic and never null, so B-roll keeps playing smoothly
 * across cuts and the preview and the exporter agree on every frame.
 */
export function editedAt(t: number, kept: readonly TimeRange[]): number {
  if (!kept.length) return Math.max(0, t)
  let acc = 0
  for (const r of kept) {
    if (t <= r.start) break
    acc += Math.min(t, r.end) - r.start
  }
  return acc
}

export function clipActive(c: BrollClip, t: number): boolean {
  return t >= c.start && t < c.end
}

/** Seconds into the clip (edited timeline) and the clip's edited length. */
export function clipClock(c: BrollClip, t: number, kept: readonly TimeRange[]): { local: number; length: number } {
  const a = editedAt(c.start, kept)
  return { local: Math.max(0, editedAt(t, kept) - a), length: Math.max(0.001, editedAt(c.end, kept) - a) }
}

/** Time inside a video asset for a clip-local time (adds the clip's in-point). */
export function mediaLocal(c: Pick<BrollClip, 'srcIn'>, local: number): number {
  return local + Math.max(0, c.srcIn ?? 0)
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3)

/** Opacity and scale from the in/out transition. */
export function transitionState(c: BrollClip, local: number, length: number): { alpha: number; scale: number } {
  if (c.transition === 'cut') return { alpha: 1, scale: 1 }
  const d = Math.min(TRANSITION_SEC, length / 3)
  const k = Math.min(easeOut(local / d), easeOut((length - local) / d))
  if (c.transition === 'fade') return { alpha: k, scale: 1 }
  return { alpha: k, scale: 1 + 0.18 * (1 - k) }
}

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Ken Burns zoom and pan (fractions of the overflow) at a point 0..1 through the clip; the direction is seeded by the clip id. */
export function kenBurns(c: BrollClip, progress: number): { zoom: number; fx: number; fy: number } {
  const h = hash(c.id)
  const p = clamp01(progress)
  const zoomIn = (h & 1) === 0
  const zoom = zoomIn ? 1 + 0.14 * p : 1.14 - 0.14 * p
  const dir = (h >> 1) % 4
  const pan = (p - 0.5) * 0.8
  const fx = 0.5 + (dir === 0 ? pan : dir === 1 ? -pan : 0)
  const fy = 0.5 + (dir === 2 ? pan : dir === 3 ? -pan : 0)
  return { zoom, fx, fy }
}

/** Picture-in-picture rectangle in pixels, keeping the media aspect and staying inside the frame. */
export function pipRect(c: BrollClip, W: number, H: number, aspect: number): { x: number; y: number; w: number; h: number } {
  let w = Math.max(0.12, Math.min(1, c.w)) * W
  let h = w / Math.max(0.05, aspect)
  if (h > H * 0.9) {
    h = H * 0.9
    w = h * aspect
  }
  const x = Math.max(0, Math.min(W - w, c.x * W - w / 2))
  const y = Math.max(0, Math.min(H - h, c.y * H - h / 2))
  return { x, y, w, h }
}

/** Split layout: the B-roll half and the speaker half (top/bottom on portrait, left/right on landscape). */
export function splitRects(W: number, H: number): { broll: { x: number; y: number; w: number; h: number }; speaker: { x: number; y: number; w: number; h: number } } {
  const half = (n: number) => Math.round(n / 2)
  if (H >= W) return { broll: { x: 0, y: 0, w: W, h: half(H) }, speaker: { x: 0, y: half(H), w: W, h: H - half(H) } }
  return { broll: { x: 0, y: 0, w: half(W), h: H }, speaker: { x: half(W), y: 0, w: W - half(W), h: H } }
}
