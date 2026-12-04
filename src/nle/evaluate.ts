/**
 * What is on screen and in the speakers at a sequence time. Pure and shared by the preview and
 * the exporter, which is what keeps the two in step (preview ↔ export parity).
 */
import { ease, transformAt, volumeAt } from './keyframes'
import { clipDuration, isVisualTrack, sourceLength, type NleEnv } from './model'
import type { Clip, MediaRef, Sequence, Track, Transform, Transition } from './schema'

export interface LayerState {
  clip: Clip
  track: Track
  /** Clip-local time (can run past the clip edges inside a transition: the handle). */
  local: number
  /** Source time (media seconds; edited seconds for `main` clips). */
  source: number
  transform: Transform
}

export interface TransitionState {
  type: Transition['type']
  /** Eased progress 0 → 1. */
  p: number
  direction: NonNullable<Transition['direction']>
  color: string
  /** Outgoing clip (null when the clip transitions in from empty). */
  from: LayerState | null
  to: LayerState
}

/** One visual track's contribution at a time: a single layer or a transition between two. */
export type VisualItem = { track: Track; layer: LayerState; transition?: undefined } | { track: Track; transition: TransitionState; layer?: undefined }

export interface AudioItem {
  clip: Clip
  track: Track
  source: number
  gain: number
}

/** Tracks that play: not hidden/muted, and when any track of the group is solo'd, only solo tracks. */
export function audibleTracks(seq: Sequence): Track[] {
  const audio = seq.tracks.filter((t) => t.kind === 'audio')
  const solo = audio.some((t) => t.solo)
  return audio.filter((t) => !t.muted && (!solo || t.solo))
}

export function visibleTracks(seq: Sequence): Track[] {
  const visual = seq.tracks.filter(isVisualTrack)
  const solo = visual.some((t) => t.solo)
  return visual.filter((t) => !t.hidden && (!solo || t.solo))
}

function layer(clip: Clip, track: Track, t: number, media: readonly MediaRef[], env?: NleEnv): LayerState {
  const dur = clipDuration(clip, env)
  const local = t - clip.start
  const len = sourceLength(clip, media, env)
  const raw = clip.in + local * (clip.speed ?? 1)
  const source = Math.max(0, Number.isFinite(len) ? Math.min(raw, Math.max(0, len - 1e-3)) : raw)
  return { clip, track, local, source, transform: transformAt(clip, Math.max(0, Math.min(dur, local))) }
}

interface Window {
  start: number
  end: number
  from: Clip | null
  to: Clip
  tr: Transition
}

/** Transition windows on a track: centred on the cut between two touching clips, or the head of a clip after a gap. */
export function transitionWindows(track: Track, env?: NleEnv): Window[] {
  const out: Window[] = []
  const clips = [...track.clips].sort((a, b) => a.start - b.start)
  for (let i = 0; i < clips.length; i++) {
    const b = clips[i]
    const tr = b.transitionIn
    if (!tr) continue
    const bd = clipDuration(b, env)
    const prev = i > 0 ? clips[i - 1] : null
    const a = prev && Math.abs(prev.start + clipDuration(prev, env) - b.start) < 0.02 ? prev : null
    if (a) {
      const half = Math.min(tr.duration / 2, clipDuration(a, env), bd)
      out.push({ start: b.start - half, end: b.start + half, from: a, to: b, tr })
    } else out.push({ start: b.start, end: b.start + Math.min(tr.duration, bd), from: null, to: b, tr })
  }
  return out
}

function activeClip(track: Track, t: number, env?: NleEnv): Clip | null {
  // Later clips win when two overlap by rounding.
  let hit: Clip | null = null
  for (const c of track.clips) if (t >= c.start && t < c.start + clipDuration(c, env)) hit = c
  return hit
}

/** Visual layers at time `t`, bottom to top. */
export function evaluateVisual(seq: Sequence, t: number, media: readonly MediaRef[], env?: NleEnv): VisualItem[] {
  const out: VisualItem[] = []
  for (const track of visibleTracks(seq)) {
    const w = transitionWindows(track, env).find((x) => t >= x.start && t < x.end)
    if (w) {
      const raw = (t - w.start) / Math.max(1e-6, w.end - w.start)
      out.push({
        track,
        transition: {
          type: w.tr.type,
          p: ease(w.tr.ease ?? 'linear', raw),
          direction: w.tr.direction ?? 'left',
          color: w.tr.color ?? '#000000',
          from: w.from ? layer(w.from, track, t, media, env) : null,
          to: layer(w.to, track, t, media, env),
        },
      })
      continue
    }
    const c = activeClip(track, t, env)
    if (c) out.push({ track, layer: layer(c, track, t, media, env) })
  }
  return out
}

/** Gains of the outgoing/incoming clip of an audio transition at progress p. */
export function crossfadeGains(type: Transition['type'], p: number): [number, number] {
  if (type === 'dip') return [Math.max(0, 1 - 2 * p), Math.max(0, 2 * p - 1)]
  // Equal-power crossfade for everything else.
  return [Math.cos((p * Math.PI) / 2), Math.sin((p * Math.PI) / 2)]
}

/** Audio sources at time `t` with their gains (volume keyframes × transitions). */
export function evaluateAudio(seq: Sequence, t: number, media: readonly MediaRef[], env?: NleEnv): AudioItem[] {
  const out: AudioItem[] = []
  for (const track of audibleTracks(seq)) {
    const w = transitionWindows(track, env).find((x) => t >= x.start && t < x.end)
    if (w) {
      const p = ease(w.tr.ease ?? 'linear', (t - w.start) / Math.max(1e-6, w.end - w.start))
      const [ga, gb] = w.from ? crossfadeGains(w.tr.type, p) : [0, p]
      for (const [c, g] of [
        [w.from, ga],
        [w.to, gb],
      ] as const) {
        if (!c || g <= 0) continue
        const l = layer(c, track, t, media, env)
        out.push({ clip: c, track, source: l.source, gain: g * volumeAt(c, Math.max(0, Math.min(clipDuration(c, env), l.local))) })
      }
      continue
    }
    const c = activeClip(track, t, env)
    if (!c) continue
    const l = layer(c, track, t, media, env)
    out.push({ clip: c, track, source: l.source, gain: volumeAt(c, l.local) })
  }
  return out
}

/** The `main` clip drawn on top at time t (its source time drives captions). */
export function topMainLayer(items: readonly VisualItem[]): LayerState | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    const l = it.layer ?? (it.transition.p < 0.5 && it.transition.from ? it.transition.from : it.transition.to)
    if (l.clip.source.type === 'main') return l
  }
  return null
}

/** Every layer an item draws (both clips of a transition). */
export function layersOf(items: readonly VisualItem[]): LayerState[] {
  const out: LayerState[] = []
  for (const it of items) {
    if (it.layer) out.push(it.layer)
    else {
      if (it.transition.from) out.push(it.transition.from)
      out.push(it.transition.to)
    }
  }
  return out
}
