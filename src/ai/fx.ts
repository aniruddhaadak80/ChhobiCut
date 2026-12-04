/**
 * AI motion effects shared by the preview and the exporter (pure, worker-safe):
 * - auto-zoom: smooth keyframed punch-ins on emphasised words and hook lines;
 * - face-tracking reframe: the crop follows a precomputed, smoothed face path.
 *
 * Everything is computed once into a structured-clonable `FxPlan`; `reframeAt` turns it into the
 * Reframe used for one frame, so the worker renders exactly what the preview shows.
 */
import type { WordMeta } from '../captions/types'
import { isKeyword } from '../captions/keywords'
import type { Word } from '../engine/types'
import type { Reframe } from '../render/frame'
import { focusForCenter, trackAt, type FaceTrack, type TrackPoint } from '../reframe/track'
import { hookScore } from './clips'
import { splitSegments } from './segments'

/** Per-project AI effect settings (persisted on the project). */
export interface AiFx {
  zoom: { enabled: boolean; /** 0..1 */ intensity: number }
  sfx: { enabled: boolean; /** 0..1 */ volume: number }
  /** Follow the detected face when cropping (needs `track`). */
  faceTrack: boolean
  /** Smoothed face path from the last analysis (source seconds, normalised source coordinates). */
  track?: FaceTrack | null
}

export const DEFAULT_FX: AiFx = {
  zoom: { enabled: false, intensity: 0.5 },
  sfx: { enabled: false, volume: 0.6 },
  faceTrack: false,
  track: null,
}

export function fxOf(p: { fx?: AiFx }): AiFx {
  const f = p.fx
  if (!f) return DEFAULT_FX
  return { ...DEFAULT_FX, ...f, zoom: { ...DEFAULT_FX.zoom, ...f.zoom }, sfx: { ...DEFAULT_FX.sfx, ...f.sfx } }
}

/** One punch-in (source seconds). Scale ramps up over `attack`, holds, then eases back over `release`. */
export interface ZoomEvent {
  start: number
  end: number
  attack: number
  release: number
  /** Peak extra zoom (1.12 = 12 % punch-in). */
  scale: number
  /** Small pan at the peak, in focus units (-..+). */
  panX: number
  panY: number
  kind: 'emphasis' | 'hook'
  /** Word / sentence that triggered it (for SFX and tests). */
  wordId: string
}

/** Everything the renderer needs for AI motion; structured-clonable. */
export interface FxPlan {
  zooms: ZoomEvent[]
  /** Face path, when face tracking is on. */
  track: TrackPoint[] | null
}

export interface ZoomOptions {
  intensity: number
  meta: Record<string, WordMeta>
  /** Treat automatic keywords as emphasised (the style's own emphasis), when nothing is marked by hand. */
  styleEmphasis?: boolean
  spaced?: boolean
  /** Minimum seconds between two punch-ins (keeps it from feeling seasick). */
  minGap?: number
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)

/** Punch-in events for the caption words (already cut-filtered, source time). */
export function buildZooms(words: readonly Word[], opts: ZoomOptions): ZoomEvent[] {
  const k = clamp(opts.intensity, 0, 1)
  if (!words.length || k <= 0) return []
  const minGap = opts.minGap ?? 1.8
  const explicit = words.some((w) => opts.meta[w.id]?.emphasis === true)
  const emphasised = (w: Word) => {
    const m = opts.meta[w.id]?.emphasis
    if (m !== undefined) return m
    return !explicit && !!opts.styleEmphasis && isKeyword(w.text)
  }
  const candidates: ZoomEvent[] = []
  // Hooks: a slow push-in over the opening of a strong sentence.
  for (const seg of splitSegments(words, { spaced: opts.spaced ?? true })) {
    const h = hookScore(seg.text)
    if (h.score < 0.6) continue
    const first = words[seg.from]
    const hold = Math.min(2.2, Math.max(0.9, seg.end - seg.start))
    candidates.push({
      start: first.start - 0.05,
      end: first.start + hold,
      attack: Math.min(0.9, hold * 0.6),
      release: 0.45,
      scale: 1 + 0.1 + 0.16 * k,
      panX: 0,
      panY: -0.04 * k,
      kind: 'hook',
      wordId: first.id,
    })
  }
  // Emphasis: a quick punch on the word itself, alternating a slight pan for energy.
  let flip = 1
  for (const w of words) {
    if (!emphasised(w)) continue
    const hold = Math.max(0.45, w.end - w.start + 0.25)
    candidates.push({
      start: w.start - 0.06,
      end: w.start - 0.06 + hold,
      attack: 0.14,
      release: 0.3,
      scale: 1 + 0.04 + 0.12 * k,
      panX: 0.05 * k * flip,
      panY: -0.03 * k,
      kind: 'emphasis',
      wordId: w.id,
    })
    flip = -flip
  }
  // Hooks win ties; then keep events spaced at least `minGap` apart.
  candidates.sort((a, b) => a.start - b.start || (a.kind === 'hook' ? -1 : 1))
  const out: ZoomEvent[] = []
  for (const c of candidates) {
    const prev = out[out.length - 1]
    if (prev && c.start - prev.start < minGap) {
      if (c.kind === 'hook' && prev.kind === 'emphasis' && c.start - prev.start < 0.3) out[out.length - 1] = c
      continue
    }
    out.push({ ...c, start: Math.max(0, c.start) })
  }
  return out
}

const easeOut = (x: number) => 1 - Math.pow(1 - x, 3)
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

/** 0..1 envelope of one event at `t`. */
export function envelope(e: ZoomEvent, t: number): number {
  if (t <= e.start || t >= e.end + e.release) return 0
  if (t < e.start + e.attack) return (e.kind === 'hook' ? easeInOut : easeOut)((t - e.start) / e.attack)
  if (t <= e.end) return 1
  return 1 - easeInOut((t - e.end) / e.release)
}

/** Combined zoom and pan at `t` (the strongest active event wins). */
export function zoomAt(zooms: readonly ZoomEvent[], t: number): { scale: number; panX: number; panY: number } {
  let best = { scale: 1, panX: 0, panY: 0 }
  // Events are sorted by start; only a few can be active, scan the neighbourhood.
  let lo = 0
  let hi = zooms.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (zooms[mid].start < t - 4) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < zooms.length && zooms[i].start < t; i++) {
    const e = zooms[i]
    const v = envelope(e, t)
    if (!v) continue
    const scale = 1 + (e.scale - 1) * v
    if (scale > best.scale) best = { scale, panX: e.panX * v, panY: e.panY * v }
  }
  return best
}

/** The Reframe to use for one frame, with face tracking and auto-zoom applied. */
export function reframeAt(base: Reframe, fx: FxPlan | null | undefined, t: number, srcW: number, srcH: number, outW: number, outH: number): Reframe {
  if (!fx || (!fx.zooms.length && !fx.track?.length)) return base
  const z = fx.zooms.length ? zoomAt(fx.zooms, t) : { scale: 1, panX: 0, panY: 0 }
  const zoom = base.zoom * z.scale
  let x = base.x
  let y = base.y
  const c = base.fit === 'fill' ? trackAt(fx.track ?? undefined, t) : null
  if (c) ({ x, y } = focusForCenter(c.x, c.y, srcW, srcH, outW, outH, zoom))
  if (z.scale === 1 && !c) return base
  return { ...base, zoom, x: clamp(x + z.panX, 0, 1), y: clamp(y + z.panY, 0, 1) }
}

/** Build the motion plan for an edit. Returns undefined when no AI motion is on. */
export function buildFxPlan(input: {
  fx: AiFx
  words: readonly Word[]
  meta: Record<string, WordMeta>
  styleEmphasis: boolean
  spaced: boolean
}): FxPlan | undefined {
  const { fx } = input
  const zooms = fx.zoom.enabled ? buildZooms(input.words, { intensity: fx.zoom.intensity, meta: input.meta, styleEmphasis: input.styleEmphasis, spaced: input.spaced }) : []
  const track = fx.faceTrack && fx.track?.points.length ? fx.track.points : null
  if (!zooms.length && !track) return undefined
  return { zooms, track }
}
