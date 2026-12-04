/**
 * Public, pure timeline operations. Every op takes a Timeline and returns a new one (inputs are
 * never mutated), so they compose with undo/redo and can be called by the UI, the agent and the
 * MCP server alike. Ops throw `NleError` on invalid input (locked track, unknown id, wrong kind).
 *
 * `env` (the current length of the transcript edit) is optional; pass it whenever the sequence
 * holds `main` clips so their length can be resolved. See docs/NLE.md for the full API.
 */
import type { AspectId } from '../render/frame'
import { baseValue, removeKeyframeAt, shiftKeyframes, splitKeyframes, upsertKeyframe } from './keyframes'
import {
  clipDuration,
  findClip,
  getSequence,
  isVisualTrack,
  mainSequence,
  NleError,
  nid,
  sourceLength,
  track as makeTrack,
  withoutKey,
  type NleEnv,
} from './model'
import type { Clip, ClipSource, Easing, KeyframeProp, Marker, MediaRef, Sequence, Timeline, Track, TrackKind, Transform, Transition } from './schema'
import { snapTime, snapPoints, type SnapOptions } from './snap'

const EPS = 1e-6
const r6 = (n: number) => Math.round(n * 1e6) / 1e6

// ── helpers ─────────────────────────────────────────────────────────────

function mapSequence(tl: Timeline, seqId: string | undefined, fn: (s: Sequence) => Sequence): Timeline {
  const target = getSequence(tl, seqId)
  return { ...tl, sequences: tl.sequences.map((s) => (s.id === target.id ? fn(s) : s)) }
}

function mapTrack(seq: Sequence, trackId: string, fn: (t: Track) => Track): Sequence {
  if (!seq.tracks.some((t) => t.id === trackId)) throw new NleError('not_found', `No track ${trackId}`)
  return { ...seq, tracks: seq.tracks.map((t) => (t.id === trackId ? fn(t) : t)) }
}

function requireTrack(seq: Sequence, trackId: string): Track {
  const t = seq.tracks.find((x) => x.id === trackId)
  if (!t) throw new NleError('not_found', `No track ${trackId}`)
  return t
}

function assertUnlocked(t: Track): void {
  if (t.locked) throw new NleError('locked', `Track ${t.name} is locked`)
}

function requireClip(seq: Sequence, clipId: string) {
  const f = findClip(seq, clipId)
  if (!f) throw new NleError('not_found', `No clip ${clipId}`)
  return f
}

const sortClips = (clips: Clip[]) => clips.sort((a, b) => a.start - b.start)

/** A `follow` main clip becomes an ordinary clip with its current length the moment it is edited. */
function freeze(c: Clip, env?: NleEnv): Clip {
  if (!c.follow) return c
  return { ...withoutKey(c, 'follow'), duration: r6(clipDuration(c, env)) }
}

/** Ids of a clip and every clip linked to it (unless `unlinked`). */
function group(seq: Sequence, clipId: string, unlinked?: boolean): Set<string> {
  const { clip } = requireClip(seq, clipId)
  const ids = new Set([clip.id])
  if (clip.link && !unlinked) for (const t of seq.tracks) for (const c of t.clips) if (c.link === clip.link) ids.add(c.id)
  return ids
}

const base = (c: Clip) => (p: KeyframeProp) => baseValue(c, p)

/** Cut the right part off a clip so it ends at `end` (timeline time). */
function cutTail(c: Clip, end: number, env?: NleEnv): Clip {
  const f = freeze(c, env)
  return { ...f, duration: r6(Math.max(0.01, end - f.start)) }
}

/** Cut the left part off a clip so it starts at `start` (timeline time). */
function cutHead(c: Clip, start: number, env?: NleEnv): Clip {
  const f = freeze(c, env)
  const d = start - f.start
  const out: Clip = {
    ...f,
    start: r6(start),
    in: r6(f.in + d * (f.speed ?? 1)),
    duration: r6(Math.max(0.01, f.duration - d)),
    keyframes: shiftKeyframes(f.keyframes, d, base(f)),
  }
  if (!out.keyframes) delete out.keyframes
  // A transition at the old head no longer has a partner.
  delete out.transitionIn
  return out
}

/**
 * Overwrite edit: make room for [start, end) on a track by trimming, splitting or removing the
 * clips that overlap it (except `keep`).
 */
function clearRange(clips: readonly Clip[], start: number, end: number, keep: Set<string>, env?: NleEnv, ids: () => string = () => nid('clp')): Clip[] {
  const out: Clip[] = []
  for (const c of clips) {
    if (keep.has(c.id)) {
      out.push(c)
      continue
    }
    const cs = c.start
    const ce = c.start + clipDuration(c, env)
    if (ce <= start + EPS || cs >= end - EPS) out.push(c)
    else if (cs >= start - EPS && ce <= end + EPS) continue
    else if (cs < start && ce > end) {
      out.push(cutTail(c, start, env))
      out.push({ ...cutHead(c, end, env), id: ids(), ...(c.link ? { link: undefined } : {}) })
    } else if (cs < start) out.push(cutTail(c, start, env))
    else out.push(cutHead(c, end, env))
  }
  return sortClips(out.map(stripUndefined))
}

function stripUndefined<T extends object>(o: T): T {
  const out: Record<string, unknown> = { ...(o as Record<string, unknown>) }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]
  return out as T
}

function defaultTrackName(seq: Sequence, kind: TrackKind): string {
  const prefix = kind === 'video' ? 'V' : kind === 'audio' ? 'A' : 'T'
  let n = seq.tracks.filter((t) => t.kind === kind).length + 1
  while (seq.tracks.some((t) => t.name === `${prefix}${n}`)) n++
  return `${prefix}${n}`
}

function sourceKindOk(kind: TrackKind, source: ClipSource, media: readonly MediaRef[]): boolean {
  if (kind === 'audio') {
    if (source.type === 'main') return true
    if (source.type !== 'media') return false
    const m = media.find((x) => x.id === source.mediaId)
    return !!m && m.kind !== 'image'
  }
  if (kind === 'text') return source.type === 'text' || source.type === 'color'
  if (source.type === 'media') {
    const m = media.find((x) => x.id === source.mediaId)
    return !!m && m.kind !== 'audio'
  }
  return true
}

// ── sequences ───────────────────────────────────────────────────────────

export interface AddSequenceArgs {
  id?: string
  name: string
  aspect: AspectId | null
  fps?: number | null
  /** Copy the tracks and clips of this sequence (new ids, same media): a 9:16 short from the 16:9 main. */
  from?: string
  /** Start from the main edit (V1 main clip + A1 audio) instead of empty tracks. */
  withMain?: boolean
}

export function addSequence(tl: Timeline, args: AddSequenceArgs): Timeline {
  const id = args.id ?? nid('seq')
  if (tl.sequences.some((s) => s.id === id)) throw new NleError('invalid', `Sequence ${id} exists`)
  let seq: Sequence
  if (args.from) {
    const src = getSequence(tl, args.from)
    const links = new Map<string, string>()
    const relink = (l: string | undefined) => {
      if (!l) return undefined
      if (!links.has(l)) links.set(l, nid('lnk'))
      return links.get(l)
    }
    seq = {
      ...structuredClone(src),
      id,
      name: args.name,
      aspect: args.aspect,
      tracks: src.tracks.map((t) => ({
        ...structuredClone(t),
        id: nid('trk'),
        clips: t.clips.map((c) => stripUndefined({ ...structuredClone(c), id: nid('clp'), link: relink(c.link) })),
      })),
      markers: (src.markers ?? []).map((m) => ({ ...m, id: nid('mrk') })),
    }
  } else if (args.withMain) {
    seq = { ...mainSequence({ id, name: args.name, aspect: args.aspect, prefix: `_${id.replace(/^seq_/, '')}` }) }
  } else {
    seq = { id, name: args.name, aspect: args.aspect, tracks: [makeTrack('video', nid('trk'), 'V1'), makeTrack('audio', nid('trk'), 'A1')], markers: [] }
  }
  if (args.fps !== undefined) seq.fps = args.fps
  return { ...tl, sequences: [...tl.sequences, seq], activeSequenceId: id }
}

export function removeSequence(tl: Timeline, args: { seq: string }): Timeline {
  if (tl.sequences.length <= 1) throw new NleError('invalid', 'A project keeps at least one sequence')
  getSequence(tl, args.seq)
  const sequences = tl.sequences.filter((s) => s.id !== args.seq)
  return { ...tl, sequences, activeSequenceId: tl.activeSequenceId === args.seq ? sequences[0].id : tl.activeSequenceId }
}

export function setActiveSequence(tl: Timeline, args: { seq: string }): Timeline {
  if (!tl.sequences.some((s) => s.id === args.seq)) throw new NleError('not_found', `No sequence ${args.seq}`)
  return { ...tl, activeSequenceId: args.seq }
}

export function updateSequence(tl: Timeline, args: { seq?: string; name?: string; aspect?: AspectId | null; fps?: number | null; background?: string }): Timeline {
  return mapSequence(tl, args.seq, (s) =>
    stripUndefined({
      ...s,
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.aspect !== undefined ? { aspect: args.aspect } : {}),
      ...(args.fps !== undefined ? { fps: args.fps } : {}),
      ...(args.background !== undefined ? { background: args.background || undefined } : {}),
    }),
  )
}

// ── tracks ──────────────────────────────────────────────────────────────

export function addTrack(tl: Timeline, args: { seq?: string; kind: TrackKind; id?: string; name?: string; index?: number }): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const t = makeTrack(args.kind, args.id ?? nid('trk'), args.name ?? defaultTrackName(s, args.kind))
    if (s.tracks.some((x) => x.id === t.id)) throw new NleError('invalid', `Track ${t.id} exists`)
    const tracks = [...s.tracks]
    // New visual tracks go above the other visual tracks (top layer); audio tracks at the end.
    let index = args.index
    if (index === undefined) {
      const lastVisual = tracks.findLastIndex((x) => isVisualTrack(x))
      index = isVisualTrack(t) ? lastVisual + 1 : tracks.length
    }
    tracks.splice(Math.max(0, Math.min(tracks.length, index)), 0, t)
    return { ...s, tracks }
  })
}

export function removeTrack(tl: Timeline, args: { seq?: string; track: string }): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const t = requireTrack(s, args.track)
    assertUnlocked(t)
    return { ...s, tracks: s.tracks.filter((x) => x.id !== t.id) }
  })
}

/** Reorder a track (changes the layer order of visual tracks). */
export function moveTrack(tl: Timeline, args: { seq?: string; track: string; index: number }): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const t = requireTrack(s, args.track)
    const rest = s.tracks.filter((x) => x.id !== t.id)
    rest.splice(Math.max(0, Math.min(rest.length, args.index)), 0, t)
    return { ...s, tracks: rest }
  })
}

export function setTrack(tl: Timeline, args: { seq?: string; track: string; name?: string; locked?: boolean; muted?: boolean; solo?: boolean; hidden?: boolean }): Timeline {
  return mapSequence(tl, args.seq, (s) =>
    mapTrack(s, args.track, (t) => {
      const next: Track = { ...t }
      if (args.name !== undefined) next.name = args.name.slice(0, 120)
      for (const k of ['locked', 'muted', 'solo', 'hidden'] as const) {
        const v = args[k]
        if (v === undefined) continue
        if (v) next[k] = true
        else delete next[k]
      }
      return next
    }),
  )
}

// ── media bin ───────────────────────────────────────────────────────────

export function addMedia(tl: Timeline, media: MediaRef): Timeline {
  if (tl.media.some((m) => m.id === media.id)) return { ...tl, media: tl.media.map((m) => (m.id === media.id ? media : m)) }
  return { ...tl, media: [...tl.media, media] }
}

/** Remove a media file and every clip that uses it, in every sequence. */
export function removeMedia(tl: Timeline, args: { media: string }): Timeline {
  const uses = (c: Clip) => c.source.type === 'media' && c.source.mediaId === args.media
  return {
    ...tl,
    media: tl.media.filter((m) => m.id !== args.media),
    sequences: tl.sequences.map((s) => ({ ...s, tracks: s.tracks.map((t) => (t.clips.some(uses) ? { ...t, clips: t.clips.filter((c) => !uses(c)) } : t)) })),
  }
}

// ── clips ───────────────────────────────────────────────────────────────

export type NewClip = Partial<Omit<Clip, 'source' | 'start'>> & { source: ClipSource; start: number }

export interface AddClipArgs {
  seq?: string
  track: string
  clip: NewClip
  /** overwrite (default) trims what is under the new clip; insert pushes later clips right. */
  mode?: 'overwrite' | 'insert'
}

export function addClip(tl: Timeline, args: AddClipArgs, env?: NleEnv): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const t = requireTrack(s, args.track)
    assertUnlocked(t)
    if (!sourceKindOk(t.kind, args.clip.source, tl.media)) throw new NleError('kind', `A ${args.clip.source.type} clip cannot go on a ${t.kind} track`)
    const id = args.clip.id ?? nid('clp')
    if (findClip(s, id)) throw new NleError('invalid', `Clip ${id} exists`)
    const draft: Clip = stripUndefined({ ...args.clip, id, start: r6(Math.max(0, args.clip.start)), in: r6(Math.max(0, args.clip.in ?? 0)), duration: 1 })
    const avail = (sourceLength(draft, tl.media, env) - draft.in) / (draft.speed ?? 1)
    const wanted = args.clip.duration ?? (Number.isFinite(avail) ? avail : 5)
    draft.duration = r6(Math.max(0.01, Math.min(wanted, Number.isFinite(avail) ? avail : wanted)))
    const end = draft.start + draft.duration
    let clips = t.clips
    if (args.mode === 'insert') clips = splitAt(clips, draft.start, env).map((c) => (c.start >= draft.start - EPS ? { ...freeze(c, env), start: r6(c.start + draft.duration) } : c))
    else clips = clearRange(clips, draft.start, end, new Set(), env)
    return { ...s, tracks: s.tracks.map((x) => (x.id === t.id ? { ...x, clips: sortClips([...clips, draft]) } : x)) }
  })
}

/** Split any clip crossing `at` (helper for insert edits). */
function splitAt(clips: readonly Clip[], at: number, env?: NleEnv): Clip[] {
  const out: Clip[] = []
  for (const c of clips) {
    const end = c.start + clipDuration(c, env)
    if (c.start < at - EPS && end > at + EPS) out.push(cutTail(c, at, env), { ...cutHead(c, at, env), id: nid('clp') })
    else out.push(c)
  }
  return out
}

export interface MoveClipArgs {
  seq?: string
  clip: string
  /** New start time of `clip` (linked clips keep their offset). */
  start: number
  /** Move `clip` to another track of the same kind group (visual ↔ visual, audio ↔ audio). */
  track?: string
  unlinked?: boolean
  snap?: SnapOptions
}

export function moveClip(tl: Timeline, args: MoveClipArgs, env?: NleEnv): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const ids = group(s, args.clip, args.unlinked)
    const { clip: lead, track: from } = requireClip(s, args.clip)
    let start = Math.max(0, args.start)
    if (args.snap) {
      const dur = clipDuration(lead, env)
      const pts = snapPoints(s, env, { exclude: ids, playhead: args.snap.playhead })
      const a = snapTime(start, pts, args.snap.threshold)
      const b = snapTime(start + dur, pts, args.snap.threshold)
      if (a.snapped && (!b.snapped || Math.abs(a.time - start) <= Math.abs(b.time - start - dur))) start = a.time
      else if (b.snapped) start = b.time - dur
    }
    const delta = start - lead.start
    // Linked clips cannot move before 0 either.
    let minStart = Infinity
    for (const t of s.tracks) for (const c of t.clips) if (ids.has(c.id)) minStart = Math.min(minStart, c.start)
    const d = Math.max(delta, -minStart)
    const target = args.track ? requireTrack(s, args.track) : from
    if (target.id !== from.id && isVisualTrack(target) !== isVisualTrack(from)) throw new NleError('kind', 'Clips move between tracks of the same kind')
    if (target.id !== from.id && !sourceKindOk(target.kind, lead.source, tl.media)) throw new NleError('kind', `A ${lead.source.type} clip cannot go on a ${target.kind} track`)
    // Collect moved clips, then drop them onto their (possibly new) tracks with overwrite.
    const moved = new Map<string, Clip[]>()
    const tracks = s.tracks.map((t) => {
      const mine = t.clips.filter((c) => ids.has(c.id))
      if (!mine.length) return t
      assertUnlocked(t)
      for (const c of mine) {
        const dest = c.id === lead.id ? target.id : t.id
        const list = moved.get(dest) ?? []
        list.push({ ...freeze(c, env), start: r6(c.start + d) })
        moved.set(dest, list)
      }
      return { ...t, clips: t.clips.filter((c) => !ids.has(c.id)) }
    })
    return {
      ...s,
      tracks: tracks.map((t) => {
        const incoming = moved.get(t.id)
        if (!incoming) return t
        assertUnlocked(t)
        let clips = t.clips
        for (const c of incoming) clips = clearRange(clips, c.start, c.start + c.duration, new Set(), env)
        return { ...t, clips: sortClips([...clips, ...incoming]) }
      }),
    }
  })
}

export interface TrimClipArgs {
  seq?: string
  clip: string
  edge: 'start' | 'end'
  /** New timeline time of that edge. */
  time: number
  /** Ripple: shift everything after the edit point on unlocked tracks to close / open the gap. */
  ripple?: boolean
  unlinked?: boolean
  snap?: SnapOptions
}

export function trimClip(tl: Timeline, args: TrimClipArgs, env?: NleEnv): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const ids = group(s, args.clip, args.unlinked)
    const { clip: lead } = requireClip(s, args.clip)
    let time = args.time
    if (args.snap) {
      const snapped = snapTime(time, snapPoints(s, env, { exclude: ids, playhead: args.snap.playhead }), args.snap.threshold)
      time = snapped.time
    }
    const leadEnd = lead.start + clipDuration(lead, env)
    // Clamp against source handles and the minimum length, for the lead and its linked clips alike.
    let delta = args.edge === 'start' ? time - lead.start : time - leadEnd
    for (const t of s.tracks)
      for (const c of t.clips) {
        if (!ids.has(c.id)) continue
        const speed = c.speed ?? 1
        const dur = clipDuration(c, env)
        if (args.edge === 'start') {
          const minDelta = Math.max(-c.in / speed, -c.start)
          const maxDelta = dur - 0.05
          delta = Math.min(maxDelta, Math.max(minDelta, delta))
        } else {
          const avail = (sourceLength(c, tl.media, env) - c.in) / speed
          const maxDelta = (Number.isFinite(avail) ? avail : Infinity) - dur
          const minDelta = 0.05 - dur
          delta = Math.min(maxDelta, Math.max(minDelta, delta))
        }
      }
    if (Math.abs(delta) < EPS) return s
    const editPoint = args.edge === 'start' ? lead.start : leadEnd
    const tracks = s.tracks.map((t) => {
      const touched = t.clips.some((c) => ids.has(c.id))
      if (!touched && !(args.ripple && !t.locked)) return t
      if (touched) assertUnlocked(t)
      let clips = t.clips.map((c) => {
        if (!ids.has(c.id)) return c
        const f = freeze(c, env)
        if (args.edge === 'end') return { ...f, duration: r6(f.duration + delta) }
        if (args.ripple) {
          // Ripple start trim: the clip stays put, its head is revealed / removed, later clips shift.
          const k = shiftKeyframes(f.keyframes, delta, base(f))
          return stripUndefined({ ...f, in: r6(f.in + delta * (f.speed ?? 1)), duration: r6(f.duration - delta), keyframes: k })
        }
        const k = shiftKeyframes(f.keyframes, delta, base(f))
        return stripUndefined({ ...f, start: r6(f.start + delta), in: r6(f.in + delta * (f.speed ?? 1)), duration: r6(f.duration - delta), keyframes: k })
      })
      if (args.ripple) {
        const shift = args.edge === 'end' ? delta : -delta
        clips = clips.map((c) => (!ids.has(c.id) && c.start >= editPoint - EPS ? { ...freeze(c, env), start: r6(Math.max(0, c.start + shift)) } : c))
      } else {
        // Extending over a neighbour overwrites it.
        for (const c of clips.filter((x) => ids.has(x.id))) clips = clearRange(clips, c.start, c.start + c.duration, ids, env)
      }
      return { ...t, clips: sortClips(clips) }
    })
    return { ...s, tracks }
  })
}

export interface SplitArgs {
  seq?: string
  /** Timeline time of the cut. */
  time: number
  /** Split this clip (and its linked clips); omit to split every clip under `time` on unlocked tracks. */
  clip?: string
  unlinked?: boolean
}

export function splitClip(tl: Timeline, args: SplitArgs, env?: NleEnv): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const ids = args.clip ? group(s, args.clip, args.unlinked) : null
    const newLinks = new Map<string, string>()
    const tracks = s.tracks.map((t) => {
      if (t.locked) {
        if (ids && t.clips.some((c) => ids.has(c.id))) throw new NleError('locked', `Track ${t.name} is locked`)
        return t
      }
      let changed = false
      const clips: Clip[] = []
      for (const c of t.clips) {
        const end = c.start + clipDuration(c, env)
        if ((ids && !ids.has(c.id)) || !(c.start < args.time - 0.01 && end > args.time + 0.01)) {
          clips.push(c)
          continue
        }
        changed = true
        const f = freeze(c, env)
        const at = args.time - f.start
        const [lk, rk] = splitKeyframes(f.keyframes, at, base(f))
        const left = stripUndefined({ ...f, duration: r6(at), keyframes: lk })
        let link = f.link
        if (link) {
          if (!newLinks.has(link)) newLinks.set(link, nid('lnk'))
          link = newLinks.get(link)
        }
        const right = stripUndefined({
          ...withoutKey(f, 'transitionIn'),
          id: nid('clp'),
          start: r6(args.time),
          in: r6(f.in + at * (f.speed ?? 1)),
          duration: r6(f.duration - at),
          keyframes: rk,
          link,
        })
        clips.push(left, right)
      }
      return changed ? { ...t, clips } : t
    })
    return { ...s, tracks }
  })
}

export interface DeleteArgs {
  seq?: string
  clips: string[]
  /** Close the gap: later clips on the affected tracks move left by the deleted length. */
  ripple?: boolean
  unlinked?: boolean
}

export function deleteClips(tl: Timeline, args: DeleteArgs, env?: NleEnv): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const ids = new Set<string>()
    for (const id of args.clips) group(s, id, args.unlinked).forEach((x) => ids.add(x))
    const tracks = s.tracks.map((t) => {
      const gone = t.clips.filter((c) => ids.has(c.id))
      if (!gone.length) return t
      assertUnlocked(t)
      let clips = t.clips.filter((c) => !ids.has(c.id))
      if (args.ripple) {
        // Shift by the removed time before each remaining clip (handles several deletions).
        const spans = gone.map((c) => ({ start: c.start, end: c.start + clipDuration(c, env) })).sort((a, b) => a.start - b.start)
        clips = clips.map((c) => {
          let shift = 0
          for (const g of spans) if (c.start >= g.end - EPS) shift += g.end - g.start
          return shift > 0 ? { ...freeze(c, env), start: r6(Math.max(0, c.start - shift)) } : c
        })
      }
      return { ...t, clips: sortClips(clips) }
    })
    return { ...s, tracks }
  })
}

/** Remove [start, end) from every unlocked track and close the gap (a ripple delete of a time range). */
export function rippleDeleteRange(tl: Timeline, args: { seq?: string; start: number; end: number }, env?: NleEnv): Timeline {
  const { start, end } = args
  if (!(end > start)) throw new NleError('invalid', 'Range end must be after its start')
  const len = end - start
  return mapSequence(tl, args.seq, (s) => ({
    ...s,
    tracks: s.tracks.map((t) => {
      if (t.locked) return t
      const cleared = clearRange(t.clips, start, end, new Set(), env)
      return { ...t, clips: sortClips(cleared.map((c) => (c.start >= end - EPS ? { ...freeze(c, env), start: r6(c.start - len) } : c))) }
    }),
  }))
}

export interface SetClipArgs {
  seq?: string
  clip: string
  name?: string
  speed?: number
  fit?: 'cover' | 'contain'
  volume?: number
  transform?: Partial<Transform>
  /** Text clips: replace text / style fields. */
  text?: Partial<Extract<ClipSource, { type: 'text' }>>
  /** Colour clips. */
  color?: string
}

export function setClip(tl: Timeline, args: SetClipArgs, env?: NleEnv): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const { track: t } = requireClip(s, args.clip)
    assertUnlocked(t)
    return mapTrack(s, t.id, (tr) => ({
      ...tr,
      clips: tr.clips.map((c) => {
        if (c.id !== args.clip) return c
        let next: Clip = { ...c }
        if (args.name !== undefined) next.name = args.name.slice(0, 200)
        if (args.fit) next.fit = args.fit
        if (args.volume !== undefined) next.volume = Math.max(0, Math.min(4, args.volume))
        if (args.transform) next.transform = { ...(c.transform ?? { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }), ...args.transform }
        if (args.speed !== undefined) {
          // Keep the source range: the timeline length scales with the speed.
          next = freeze(next, env)
          const speed = Math.max(0.1, Math.min(16, args.speed))
          next.duration = r6((next.duration * (c.speed ?? 1)) / speed)
          if (speed === 1) delete next.speed
          else next.speed = speed
        }
        if (args.text && c.source.type === 'text') next.source = stripUndefined({ ...c.source, ...args.text, type: 'text' as const })
        if (args.color && c.source.type === 'color') next.source = { type: 'color', color: args.color }
        return next
      }),
    }))
  })
}

// ── keyframes and transitions ───────────────────────────────────────────

export function setKeyframe(tl: Timeline, args: { seq?: string; clip: string; prop: KeyframeProp; t: number; value: number; ease?: Easing }): Timeline {
  return editClip(tl, args.seq, args.clip, (c) => {
    const kfs = upsertKeyframe(c.keyframes?.[args.prop], { t: r6(Math.max(0, args.t)), v: args.value, ...(args.ease ? { ease: args.ease } : {}) })
    return { ...c, keyframes: { ...(c.keyframes ?? {}), [args.prop]: kfs } }
  })
}

export function removeKeyframe(tl: Timeline, args: { seq?: string; clip: string; prop: KeyframeProp; t: number }): Timeline {
  return editClip(tl, args.seq, args.clip, (c) => {
    const kfs = removeKeyframeAt(c.keyframes?.[args.prop], args.t)
    const keyframes = { ...(c.keyframes ?? {}) }
    if (kfs.length) keyframes[args.prop] = kfs
    else delete keyframes[args.prop]
    const out: Clip = { ...c, keyframes }
    if (!Object.keys(keyframes).length) delete out.keyframes
    return out
  })
}

export function clearKeyframes(tl: Timeline, args: { seq?: string; clip: string; prop?: KeyframeProp }): Timeline {
  return editClip(tl, args.seq, args.clip, (c) => {
    if (!args.prop) return withoutKey(c, 'keyframes') as Clip
    const keyframes = { ...(c.keyframes ?? {}) }
    delete keyframes[args.prop]
    const out: Clip = { ...c, keyframes }
    if (!Object.keys(keyframes).length) delete out.keyframes
    return out
  })
}

/** Set (or clear with `transition: null`) the transition into a clip from the one before it. */
export function setTransition(tl: Timeline, args: { seq?: string; clip: string; transition: Transition | null }): Timeline {
  return editClip(tl, args.seq, args.clip, (c) => {
    if (!args.transition) return withoutKey(c, 'transitionIn') as Clip
    return { ...c, transitionIn: stripUndefined({ ...args.transition, duration: Math.max(0.04, Math.min(10, args.transition.duration)) }) }
  })
}

function editClip(tl: Timeline, seqId: string | undefined, clipId: string, fn: (c: Clip) => Clip): Timeline {
  return mapSequence(tl, seqId, (s) => {
    const { track: t } = requireClip(s, clipId)
    assertUnlocked(t)
    return mapTrack(s, t.id, (tr) => ({ ...tr, clips: tr.clips.map((c) => (c.id === clipId ? fn(c) : c)) }))
  })
}

// ── links and markers ───────────────────────────────────────────────────

export function linkClips(tl: Timeline, args: { seq?: string; clips: string[]; link?: string }): Timeline {
  const link = args.link ?? nid('lnk')
  return mapSequence(tl, args.seq, (s) => {
    for (const id of args.clips) requireClip(s, id)
    return { ...s, tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (args.clips.includes(c.id) ? { ...c, link } : c)) })) }
  })
}

export function unlinkClips(tl: Timeline, args: { seq?: string; clips: string[] }): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const links = new Set(args.clips.map((id) => requireClip(s, id).clip.link).filter(Boolean))
    return { ...s, tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.link && links.has(c.link) ? (withoutKey(c, 'link') as Clip) : c)) })) }
  })
}

export function addMarker(tl: Timeline, args: { seq?: string; t: number; label: string; id?: string; color?: string }): Timeline {
  return mapSequence(tl, args.seq, (s) => {
    const m: Marker = stripUndefined({ id: args.id ?? nid('mrk'), t: r6(Math.max(0, args.t)), label: args.label.slice(0, 200), color: args.color })
    return { ...s, markers: [...(s.markers ?? []), m].sort((a, b) => a.t - b.t) }
  })
}

export function removeMarker(tl: Timeline, args: { seq?: string; marker: string }): Timeline {
  return mapSequence(tl, args.seq, (s) => ({ ...s, markers: (s.markers ?? []).filter((m) => m.id !== args.marker) }))
}

// ── serialisable op log (agent / MCP) ───────────────────────────────────

export type NleOp =
  | ({ op: 'addSequence' } & AddSequenceArgs)
  | ({ op: 'removeSequence' } & Parameters<typeof removeSequence>[1])
  | ({ op: 'setActiveSequence' } & Parameters<typeof setActiveSequence>[1])
  | ({ op: 'updateSequence' } & Parameters<typeof updateSequence>[1])
  | ({ op: 'addTrack' } & Parameters<typeof addTrack>[1])
  | ({ op: 'removeTrack' } & Parameters<typeof removeTrack>[1])
  | ({ op: 'moveTrack' } & Parameters<typeof moveTrack>[1])
  | ({ op: 'setTrack' } & Parameters<typeof setTrack>[1])
  | ({ op: 'addMedia'; media: MediaRef })
  | ({ op: 'removeMedia' } & Parameters<typeof removeMedia>[1])
  | ({ op: 'addClip' } & AddClipArgs)
  | ({ op: 'moveClip' } & MoveClipArgs)
  | ({ op: 'trimClip' } & TrimClipArgs)
  | ({ op: 'splitClip' } & SplitArgs)
  | ({ op: 'deleteClips' } & DeleteArgs)
  | ({ op: 'rippleDeleteRange' } & Parameters<typeof rippleDeleteRange>[1])
  | ({ op: 'setClip' } & SetClipArgs)
  | ({ op: 'setKeyframe' } & Parameters<typeof setKeyframe>[1])
  | ({ op: 'removeKeyframe' } & Parameters<typeof removeKeyframe>[1])
  | ({ op: 'clearKeyframes' } & Parameters<typeof clearKeyframes>[1])
  | ({ op: 'setTransition' } & Parameters<typeof setTransition>[1])
  | ({ op: 'linkClips' } & Parameters<typeof linkClips>[1])
  | ({ op: 'unlinkClips' } & Parameters<typeof unlinkClips>[1])
  | ({ op: 'addMarker' } & Parameters<typeof addMarker>[1])
  | ({ op: 'removeMarker' } & Parameters<typeof removeMarker>[1])

export const OP_NAMES = [
  'addSequence',
  'removeSequence',
  'setActiveSequence',
  'updateSequence',
  'addTrack',
  'removeTrack',
  'moveTrack',
  'setTrack',
  'addMedia',
  'removeMedia',
  'addClip',
  'moveClip',
  'trimClip',
  'splitClip',
  'deleteClips',
  'rippleDeleteRange',
  'setClip',
  'setKeyframe',
  'removeKeyframe',
  'clearKeyframes',
  'setTransition',
  'linkClips',
  'unlinkClips',
  'addMarker',
  'removeMarker',
] as const satisfies readonly NleOp['op'][]

/** Apply one serialisable op (what an agent or the MCP server sends). */
export function applyOp(tl: Timeline, op: NleOp, env?: NleEnv): Timeline {
  switch (op.op) {
    case 'addSequence':
      return addSequence(tl, op)
    case 'removeSequence':
      return removeSequence(tl, op)
    case 'setActiveSequence':
      return setActiveSequence(tl, op)
    case 'updateSequence':
      return updateSequence(tl, op)
    case 'addTrack':
      return addTrack(tl, op)
    case 'removeTrack':
      return removeTrack(tl, op)
    case 'moveTrack':
      return moveTrack(tl, op)
    case 'setTrack':
      return setTrack(tl, op)
    case 'addMedia':
      return addMedia(tl, op.media)
    case 'removeMedia':
      return removeMedia(tl, op)
    case 'addClip':
      return addClip(tl, op, env)
    case 'moveClip':
      return moveClip(tl, op, env)
    case 'trimClip':
      return trimClip(tl, op, env)
    case 'splitClip':
      return splitClip(tl, op, env)
    case 'deleteClips':
      return deleteClips(tl, op, env)
    case 'rippleDeleteRange':
      return rippleDeleteRange(tl, op, env)
    case 'setClip':
      return setClip(tl, op, env)
    case 'setKeyframe':
      return setKeyframe(tl, op)
    case 'removeKeyframe':
      return removeKeyframe(tl, op)
    case 'clearKeyframes':
      return clearKeyframes(tl, op)
    case 'setTransition':
      return setTransition(tl, op)
    case 'linkClips':
      return linkClips(tl, op)
    case 'unlinkClips':
      return unlinkClips(tl, op)
    case 'addMarker':
      return addMarker(tl, op)
    case 'removeMarker':
      return removeMarker(tl, op)
    default: {
      const never: never = op
      throw new NleError('invalid', `Unknown op ${(never as { op: string }).op}`)
    }
  }
}

/** Apply several ops in order (all or nothing). */
export function applyOps(tl: Timeline, ops: readonly NleOp[], env?: NleEnv): Timeline {
  return ops.reduce((acc, op) => applyOp(acc, op, env), tl)
}
