/**
 * Auto B-roll: match each transcript sentence to the best library shot and lay the shots on a
 * V2 video track above the speaker, as one undoable timeline edit. Pure: the caller decides
 * whether to keep it (the agent's Needs-review queue, the MCP `dry_run`, unit tests).
 */
import { addClip, addMedia, addTrack } from '../nle/ops'
import { clipEnd, defaultTimeline, editedToSequenceTime, getSequence, isVisualTrack, nid, type NleEnv } from '../nle/model'
import { envOf } from '../nle/project'
import type { Timeline, Track } from '../nle/schema'
import type { Project } from '../state/project'
import { removedRanges } from '../timeline/edit'
import { searchFootage } from './search'
import { sourceToEdited, splitSentences, type Sentence } from './sentences'
import { FOOTAGE_LIMITS, type FootageContext, type FootageHit } from './types'

export interface AutoBrollOptions {
  /** Most shots to place. */
  maxShots?: number
  /** Shot length bounds (seconds). */
  minShotSec?: number
  maxShotSec?: number
  /** Weakest cosine match accepted. */
  minScore?: number
  /** Keep the opening seconds on the speaker (the hook). */
  skipIntroSec?: number
  /** Minimum gap between two B-roll shots (seconds), so the speaker stays on screen. */
  gapSec?: number
  /** Allow the same library clip twice. */
  reuse?: boolean
}

export interface BrollPlacement {
  sentence: string
  mediaId: string
  name: string
  /** Sequence time and length on V2. */
  start: number
  duration: number
  /** In-point inside the library clip. */
  in: number
  score: number
  via: FootageHit['via']
}

/** Sentences of the kept words, longest content first is not needed: order is the transcript's. */
export function brollSentences(p: Pick<Project, 'words'>): Sentence[] {
  return splitSentences(p.words).slice(0, FOOTAGE_LIMITS.maxSentences)
}

/** Texts whose embeddings auto B-roll needs (for preparing `FootageContext.vectors`). */
export function brollQueries(p: Pick<Project, 'words'>): string[] {
  return brollSentences(p).map((s) => s.text.slice(0, FOOTAGE_LIMITS.maxQueryChars))
}

/** The first visual track above the bottom one, or null. */
export function brollTrack(tl: Timeline, seqId?: string): Track | null {
  const seq = getSequence(tl, seqId)
  const visual = seq.tracks.filter((t) => t.kind === 'video')
  return visual[1] ?? null
}

function freeAt(track: Track | null, start: number, end: number, env: NleEnv): boolean {
  if (!track) return true
  return !track.clips.some((c) => c.start < end - 1e-3 && clipEnd(c, env) > start + 1e-3)
}

/** Plan placements without changing the project. */
export function planAutoBroll(p: Project, footage: FootageContext, o: AutoBrollOptions = {}): BrollPlacement[] {
  const maxShots = Math.max(1, Math.min(o.maxShots ?? 6, 50))
  const minLen = o.minShotSec ?? 1.5
  const maxLen = Math.max(minLen, o.maxShotSec ?? 4)
  const gap = o.gapSec ?? 2
  const skipIntro = o.skipIntroSec ?? 2
  const tl = p.timeline ?? defaultTimeline()
  const seq = getSequence(tl)
  const env = envOf(p)
  const removed = removedRanges(p.words, p.autoCuts)
  const track = brollTrack(tl)
  const used = new Set<string>()
  const lengthOf = new Map(footage.index.clips.map((c) => [c.media.id, c.media.kind === 'image' ? Infinity : c.media.duration]))

  const candidates: (BrollPlacement & { rank: number })[] = []
  for (const s of brollSentences(p)) {
    const e0 = sourceToEdited(s.start, removed)
    const e1 = sourceToEdited(s.end, removed)
    const at = editedToSequenceTime(seq, e0, env)
    if (at === null || at < skipIntro) continue
    const spoken = e1 - e0
    if (spoken < minLen * 0.6) continue
    const duration = Math.min(maxLen, Math.max(minLen, spoken))
    const hit = searchFootage(footage, s.text.slice(0, FOOTAGE_LIMITS.maxQueryChars), { topK: 3, minScore: o.minScore ?? 0.22 })[0]
    if (!hit) continue
    const len = lengthOf.get(hit.mediaId) ?? 0
    const inPoint = Number.isFinite(len) ? Math.max(0, Math.min(hit.t - duration / 2, len - duration)) : 0
    if (Number.isFinite(len) && len < duration * 0.5) continue
    candidates.push({ sentence: s.text, mediaId: hit.mediaId, name: hit.name, start: round(at), duration: round(Number.isFinite(len) ? Math.min(duration, len) : duration), in: round(inPoint), score: hit.score, via: hit.via, rank: hit.score })
  }
  // Strongest matches first, then keep them spaced out and off existing V2 clips.
  const picked: BrollPlacement[] = []
  for (const c of candidates.sort((a, b) => b.rank - a.rank || a.start - b.start)) {
    if (picked.length >= maxShots) break
    if (!o.reuse && used.has(c.mediaId)) continue
    const end = c.start + c.duration
    if (picked.some((x) => c.start < x.start + x.duration + gap && end + gap > x.start)) continue
    if (!freeAt(track, c.start, end, env)) continue
    used.add(c.mediaId)
    const { rank: _r, ...placement } = c
    picked.push(placement)
  }
  return picked.sort((a, b) => a.start - b.start)
}

/** Apply placements: add the V2 track and any missing bin entries, then one muted clip per shot. */
export function applyAutoBroll(p: Project, footage: FootageContext, placements: readonly BrollPlacement[]): Project {
  if (!placements.length) return p
  let tl = p.timeline ?? defaultTimeline()
  const env = envOf(p)
  let v2 = brollTrack(tl)
  if (!v2) {
    const seq = getSequence(tl)
    const firstVideo = seq.tracks.findIndex((t) => t.kind === 'video')
    const id = nid('trk')
    tl = addTrack(tl, { kind: 'video', id, name: 'V2', index: firstVideo >= 0 ? firstVideo + 1 : seq.tracks.filter(isVisualTrack).length })
    v2 = brollTrack(tl)
  }
  if (!v2) throw new Error('Could not create a B-roll track')
  for (const pl of placements) {
    if (!tl.media.some((m) => m.id === pl.mediaId)) {
      const clip = footage.index.clips.find((c) => c.media.id === pl.mediaId)
      if (!clip) continue
      tl = addMedia(tl, clip.media)
    }
    const media = tl.media.find((m) => m.id === pl.mediaId)
    tl = addClip(
      tl,
      {
        track: v2.id,
        clip: {
          source: { type: 'media', mediaId: pl.mediaId },
          name: `B-roll · ${pl.sentence.slice(0, 60)}`,
          start: pl.start,
          duration: pl.duration,
          in: pl.in,
          fit: 'cover',
          ...(media?.kind === 'video' ? { volume: 0 } : {}),
        },
      },
      env,
    )
  }
  return { ...p, timeline: tl }
}

const round = (x: number) => Math.round(x * 1000) / 1000
