/**
 * Vision panel actions: analyse every media item, semantic search, shots / black frames,
 * highlights, and dropping a found moment onto the timeline.
 */
import { currentEnergy } from '../ai/actions'
import { setAssetBlob, getAssetBlob } from '../broll/assets'
import { newClip, resolveBroll, type BrollAsset } from '../broll/types'
import type { EngineProgress } from '../engine/types'
import { getMedia } from '../state/media'
import { saveAsset } from '../state/persist'
import { newId, type Project } from '../state/project'
import { getProject, setUi, uiStore, updateProject } from '../state/store'
import { removedRanges } from '../timeline/edit'
import { analyzeMedia, type MediaAnalysis } from './analyze'
import { embedTexts } from './client'
import { loadAnalysis } from './db'
import { findHighlights, type Highlight } from './highlights'
import { addRange } from './ranges'
import { promptsFor, transcriptBoost } from './search'
import { setVision, visionStore, type MediaStatus, type MomentHit } from './store'
import { visionOf } from './types'
import { meanVector, searchIndex } from './vector'

/** One searchable media item of the open project. */
export interface MediaItem {
  key: string
  assetId: string | null
  label: string
  kind: 'video' | 'image'
  duration: number
  blob: Blob
}

/** The main video plus every B-roll asset with media loaded. */
export function mediaItems(p: Project | null = getProject()): MediaItem[] {
  const media = getMedia()
  if (!p) return []
  const out: MediaItem[] = []
  if (p.media && media) out.push({ key: `${p.id}:main:${p.media.size}`, assetId: null, label: p.media.name, kind: 'video', duration: p.media.duration, blob: media.blob })
  for (const a of resolveBroll(p.broll).assets) {
    if (a.id === mainAssetId(p)) continue
    const blob = getAssetBlob(a.id)
    if (!blob) continue
    out.push({ key: `${p.id}:${a.id}`, assetId: a.id, label: a.name, kind: a.kind === 'video' ? 'video' : 'image', duration: a.duration, blob })
  }
  return out
}

function statusOf(item: MediaItem, a: MediaAnalysis): MediaStatus {
  return { label: item.label, shots: a.shots.length, blacks: a.blacks.length, indexed: a.embed?.times.length ?? 0 }
}

/** Load cached analyses (no work) so a reopened project shows its index straight away. */
export async function restoreAnalyses(): Promise<void> {
  const status: Record<string, MediaStatus> = {}
  for (const item of mediaItems()) {
    const a = await loadAnalysis(item.key)
    if (a) status[item.key] = statusOf(item, a)
  }
  if (Object.keys(status).length) setVision({ status: { ...visionStore.get().status, ...status } })
}

/**
 * Analyse every media item (shots, black frames, motion, and the CLIP index when search is on).
 * Saves the main video's shots and black frames on the project.
 */
export async function analyzeAll(onProgress: (p: EngineProgress) => void, signal?: AbortSignal, opts: { force?: boolean } = {}): Promise<number> {
  const items = mediaItems()
  const { profile, device, search } = visionStore.get()
  let done = 0
  for (const item of items) {
    const a = await analyzeMedia({
      key: item.key,
      blob: item.blob,
      kind: item.kind,
      duration: item.duration,
      profile,
      device,
      embed: search,
      signal,
      cache: !opts.force,
      onProgress: (p) => onProgress({ ...p, detail: `${done + 1}/${items.length} · ${item.label}`, progress: p.stage === 'analyze' ? (done + p.progress) / items.length : p.progress }),
    })
    setVision({ status: { ...visionStore.get().status, [item.key]: statusOf(item, a) } })
    if (item.assetId === null) {
      updateProject((p) => ({ ...p, vision: { ...visionOf(p), shots: a.shots, blacks: a.blacks } }), { undoable: false })
    }
    done++
  }
  return items.length
}

/** Search every indexed media item for a text query. */
export async function searchFootage(query: string, opts: { k?: number; signal?: AbortSignal; onProgress?: (p: EngineProgress) => void } = {}): Promise<MomentHit[]> {
  const prompts = promptsFor(query)
  if (!prompts.length) return []
  const { profile, device } = visionStore.get()
  const items = mediaItems()
  const indexed: { item: MediaItem; a: MediaAnalysis }[] = []
  for (const item of items) {
    const a = await loadAnalysis(item.key)
    if (a?.embed?.times.length) indexed.push({ item, a })
  }
  if (!indexed.length) throw new Error('No footage is indexed yet')
  const emb = await embedTexts(prompts, { profile, device, signal: opts.signal, onProgress: opts.onProgress })
  const q = meanVector(emb.rows)
  const p = getProject()
  const words = p ? p.words.filter((w) => !w.cut) : []
  const hits: MomentHit[] = []
  for (const { item, a } of indexed) {
    const embed = a.embed!
    if (embed.dim !== q.length) continue
    const boost = item.assetId === null ? transcriptBoost(words, query) : () => 0
    for (const h of searchIndex({ dim: embed.dim, data: embed.data, times: embed.times }, q, { k: opts.k ?? 12, boost: (t) => boost(t) })) {
      hits.push({ key: item.key, assetId: item.assetId, label: item.label, t: h.t, score: h.score })
    }
  }
  return hits.sort((x, y) => y.score - x.score).slice(0, opts.k ?? 12)
}

// ── thumbnails ─────────────────────────────────────────────────────────────

const thumbs = new Map<string, Promise<string | null>>()

/** Object URL of a small JPEG of one moment (cached for the session). */
export function momentThumbnail(hit: Pick<MomentHit, 'key' | 't'>): Promise<string | null> {
  const id = `${hit.key}@${hit.t.toFixed(2)}`
  let p = thumbs.get(id)
  if (!p) {
    p = (async () => {
      const item = mediaItems().find((m) => m.key === hit.key)
      if (!item) return null
      if (item.kind === 'image') return URL.createObjectURL(item.blob)
      const { VideoFrameReader } = await import('./frames')
      const r = await new VideoFrameReader(item.blob, 224).open()
      try {
        await r.frameAt(hit.t)
        const b = await r.thumbnail(192)
        return b ? URL.createObjectURL(b) : null
      } finally {
        r.close()
      }
    })().catch(() => null)
    thumbs.set(id, p)
  }
  return p
}

// ── drop on the timeline ─────────────────────────────────────────────────

/** Asset id under which the main video is reused as a B-roll source (cutaways from a found moment). */
export function mainAssetId(p: Pick<Project, 'id'>): string {
  return `main-${p.id}`
}

/** Payload carried by a dragged search result. */
export const MOMENT_MIME = 'application/x-chhobicut-moment'

export interface MomentDrop {
  key: string
  assetId: string | null
  t: number
}

export function parseMomentDrop(raw: string): MomentDrop | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    if (typeof v.key !== 'string' || typeof v.t !== 'number' || !Number.isFinite(v.t) || !(v.assetId === null || typeof v.assetId === 'string')) return null
    return { key: v.key, assetId: v.assetId, t: v.t }
  } catch {
    return null
  }
}

/**
 * Put a found moment on the timeline as a B-roll clip at `at` (source time of the edit), starting
 * `lead` seconds before the moment. Moments from the main video become a cutaway of the main video.
 */
export function insertMoment(drop: MomentDrop, at: number = uiStore.get().time, opts: { length?: number; lead?: number } = {}): string | null {
  const p = getProject()
  const media = getMedia()
  if (!p?.media) return null
  const len = opts.length ?? 3
  const lead = opts.lead ?? 0.5
  let asset: BrollAsset | undefined
  const broll = resolveBroll(p.broll)
  if (drop.assetId === null) {
    if (!media) return null
    const id = mainAssetId(p)
    asset = broll.assets.find((a) => a.id === id)
    if (!asset) {
      asset = { id, name: p.media.name, kind: 'video', mime: p.media.type || 'video/mp4', width: p.media.width, height: p.media.height, duration: p.media.duration }
      setAssetBlob(id, media.blob)
      void saveAsset(p.id, id, media.blob)
    }
  } else {
    asset = broll.assets.find((a) => a.id === drop.assetId)
  }
  if (!asset) return null
  const duration = p.media.duration
  const start = Math.max(0, Math.min(at, Math.max(0, duration - 0.5)))
  const end = Math.min(duration, start + len)
  const srcIn = asset.kind === 'video' ? Math.max(0, drop.t - lead) : undefined
  const clip = newClip({ id: newId(), assetId: asset.id, start, end, srcIn, transition: 'cut' })
  const add = asset
  updateProject((pp) => {
    const b = resolveBroll(pp.broll)
    return { ...pp, broll: { assets: b.assets.some((a) => a.id === add.id) ? b.assets : [...b.assets, add], clips: [...b.clips, clip] } }
  })
  setUi({ brollId: clip.id })
  return clip.id
}

// ── shots and black frames ───────────────────────────────────────────────

/** Cut every detected black range out of the edit. Returns how many were removed. */
export function removeBlackFrames(): number {
  const p = getProject()
  if (!p) return 0
  const blacks = visionOf(p).blacks
  if (!blacks.length) return 0
  updateProject((pp) => ({ ...pp, autoCuts: blacks.reduce((acc, b) => addRange(acc, b), pp.autoCuts) }))
  return blacks.length
}

/** Remove one shot (segment) from the edit. */
export function removeSegment(range: { start: number; end: number }): void {
  updateProject((pp) => ({ ...pp, autoCuts: addRange(pp.autoCuts, range) }))
}

export function setMarkers(on: boolean): void {
  updateProject((pp) => ({ ...pp, vision: { ...visionOf(pp), markers: on } }))
}

// ── highlights ───────────────────────────────────────────────────────────

/** Rank 15–90 s highlights of the main video from audio, words, motion and visual novelty. */
export async function detectHighlights(opts: { maxClips?: number; minSec?: number; maxSec?: number } = {}): Promise<Highlight[]> {
  const p = getProject()
  if (!p?.media) return []
  const main = mediaItems(p).find((m) => m.assetId === null)
  const a = main ? await loadAnalysis(main.key) : null
  const words = p.words.filter((w) => !w.cut)
  const removed = removedRanges(p.words, p.autoCuts)
  return findHighlights(
    {
      duration: p.media.duration,
      times: a?.times,
      motion: a?.motion,
      novelty: a?.novelty,
      energy: currentEnergy(),
      words,
      cuts: a?.boundaries.map((b) => b.t),
      avoid: [...removed, ...(a?.blacks ?? [])],
    },
    { maxClips: opts.maxClips ?? 6, minSec: opts.minSec ?? 15, maxSec: opts.maxSec ?? 90 },
  )
}
