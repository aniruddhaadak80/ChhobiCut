import type { AspectId } from '../render/frame'
import type { Clip, MediaRef, Sequence, Timeline, Track, TrackKind } from './schema'

/** Random, short, URL-safe id with a readable prefix (`clp_k3x9a2mf`). */
export function nid(prefix: 'seq' | 'trk' | 'clp' | 'lnk' | 'med' | 'mrk'): string {
  const rnd =
    typeof crypto !== 'undefined' && 'getRandomValues' in crypto
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('')
      : Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36).slice(-4)}${rnd}`
}

/** What the evaluator needs from outside the timeline. */
export interface NleEnv {
  /** Length of the transcript edit of the main video (edited seconds). */
  mainDuration: number
}

/** Ids of the main sequence the inherited project is migrated into (deterministic, so migrations diff cleanly). */
export const MAIN_IDS = {
  sequence: 'seq_main',
  video: 'trk_v1',
  audio: 'trk_a1',
  videoClip: 'clp_main_v',
  audioClip: 'clp_main_a',
  link: 'lnk_main',
} as const

export function track(kind: TrackKind, id: string, name: string, clips: Clip[] = []): Track {
  return { id, kind, name, clips }
}

/** A sequence holding the main edit as one video clip with its linked audio, the length following the transcript edit. */
export function mainSequence(opts: { id?: string; name?: string; aspect?: AspectId | null; prefix?: string } = {}): Sequence {
  const p = opts.prefix ?? ''
  return {
    id: opts.id ?? MAIN_IDS.sequence,
    name: opts.name ?? 'Main',
    aspect: opts.aspect ?? null,
    tracks: [
      track('video', `${MAIN_IDS.video}${p}`, 'V1', [
        { id: `${MAIN_IDS.videoClip}${p}`, source: { type: 'main' }, start: 0, duration: 1, in: 0, follow: true, link: `${MAIN_IDS.link}${p}` },
      ]),
      track('audio', `${MAIN_IDS.audio}${p}`, 'A1', [
        { id: `${MAIN_IDS.audioClip}${p}`, source: { type: 'main' }, start: 0, duration: 1, in: 0, follow: true, link: `${MAIN_IDS.link}${p}` },
      ]),
    ],
    markers: [],
  }
}

export function defaultTimeline(): Timeline {
  return { media: [], sequences: [mainSequence()], activeSequenceId: MAIN_IDS.sequence }
}

export function getSequence(tl: Timeline, id?: string): Sequence {
  const s = tl.sequences.find((x) => x.id === (id ?? tl.activeSequenceId)) ?? tl.sequences[0]
  if (!s) throw new NleError('not_found', 'The timeline has no sequences')
  return s
}

export function findClip(seq: Sequence, clipId: string): { track: Track; clip: Clip; index: number } | null {
  for (const t of seq.tracks) {
    const index = t.clips.findIndex((c) => c.id === clipId)
    if (index >= 0) return { track: t, clip: t.clips[index], index }
  }
  return null
}

export function isVisualTrack(t: Pick<Track, 'kind'>): boolean {
  return t.kind !== 'audio'
}

/** Clip length on the timeline, resolving `follow` main clips against the current edit. */
export function clipDuration(c: Clip, env?: NleEnv): number {
  if (c.follow && c.source.type === 'main' && env) return Math.max(0.01, (env.mainDuration - c.in) / (c.speed ?? 1))
  return c.duration
}

export function clipEnd(c: Clip, env?: NleEnv): number {
  return c.start + clipDuration(c, env)
}

/** Seconds of source available to a clip (Infinity for text, colour and stills). */
export function sourceLength(c: Clip, media: readonly MediaRef[], env?: NleEnv): number {
  if (c.source.type === 'main') return env ? env.mainDuration : Infinity
  if (c.source.type === 'media') {
    const id = c.source.mediaId
    const m = media.find((x) => x.id === id)
    if (!m || m.kind === 'image' || !(m.duration > 0)) return Infinity
    return m.duration
  }
  return Infinity
}

export function sequenceDuration(seq: Sequence, env?: NleEnv): number {
  let end = 0
  for (const t of seq.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c, env))
  return end
}

/** Freeze `follow` main clips to their current length (before any manual edit of them). */
export function resolveFollow(seq: Sequence, env: NleEnv | undefined): Sequence {
  if (!env) return seq
  let changed = false
  const tracks = seq.tracks.map((t) => {
    if (!t.clips.some((c) => c.follow)) return t
    changed = true
    return { ...t, clips: t.clips.map((c) => (c.follow ? { ...withoutKey(c, 'follow'), duration: clipDuration(c, env) } : c)) }
  })
  return changed ? { ...seq, tracks } : seq
}

export function withoutKey<T extends object, K extends keyof T>(o: T, k: K): Omit<T, K> {
  const out: Record<PropertyKey, unknown> = { ...(o as Record<PropertyKey, unknown>) }
  delete out[k as PropertyKey]
  return out as Omit<T, K>
}

/** True for the default timeline: the main edit alone, untouched, so the classic captions renderer applies unchanged. */
export function isSimpleSequence(seq: Sequence): boolean {
  if (seq.aspect !== null) return false
  if (seq.background) return false
  const clips = seq.tracks.flatMap((t) => t.clips)
  if (seq.tracks.some((t) => t.hidden || t.muted || t.solo)) return false
  if (clips.length > 2) return false
  const video = clips.filter((c) => c.source.type === 'main' && seq.tracks.find((t) => t.clips.includes(c))?.kind === 'video')
  if (video.length !== 1) return false
  for (const c of clips) {
    if (c.source.type !== 'main' || !c.follow || c.start !== 0 || c.in !== 0) return false
    if ((c.speed ?? 1) !== 1 || c.transitionIn || (c.volume ?? 1) !== 1) return false
    if (c.keyframes && Object.values(c.keyframes).some((k) => k && k.length)) return false
    const tf = c.transform
    if (tf && (tf.x !== 0.5 || tf.y !== 0.5 || tf.scale !== 1 || tf.rotation !== 0 || tf.opacity !== 1)) return false
  }
  return true
}

export class NleError extends Error {
  override name = 'NleError'
  constructor(
    readonly code: 'locked' | 'not_found' | 'invalid' | 'overlap' | 'kind',
    message: string,
  ) {
    super(message)
  }
}

/** Sequence time where the main edit shows edited time `e` (first visual main clip covering it), or null. */
export function editedToSequenceTime(seq: Sequence, e: number, env?: NleEnv): number | null {
  let best: number | null = null
  for (const t of seq.tracks) {
    if (!isVisualTrack(t)) continue
    for (const c of t.clips) {
      if (c.source.type !== 'main') continue
      const speed = c.speed ?? 1
      const span = clipDuration(c, env) * speed
      if (e >= c.in - 1e-6 && e < c.in + span) {
        const at = c.start + (e - c.in) / speed
        if (best === null || at < best) best = at
      }
    }
  }
  return best
}
