/**
 * Batch export: render the top N AI clips as separate files in one go. Each clip becomes an
 * in-memory project (same video, cuts outside the clip) that goes through the normal exporter, so
 * captions, auto-zoom, face tracking and SFX all apply per clip.
 */
import { mergeRanges } from '../engine/cutlist'
import type { TimeRange } from '../engine/types'
import { exportVideo, type ExportOptions, type ExportProgress } from '../export'
import type { ExportResult } from '../export'
import { safeFileName } from '../lib/media'
import { newId, type Project } from '../state/project'
import type { EditorWord } from '../timeline/edit'
import type { Clip } from './clips'

/** Ranges that remove everything outside [start, end). */
export function outsideRange(range: TimeRange, duration: number): TimeRange[] {
  const r: TimeRange[] = []
  if (range.start > 0.01) r.push({ start: 0, end: range.start })
  if (range.end < duration - 0.01) r.push({ start: range.end, end: duration })
  return r
}

/** A standalone project holding only the clip (the original is not modified). */
export function clipProject(p: Project, clip: Pick<Clip, 'start' | 'end'>, name: string): Project {
  const d = p.media?.duration ?? clip.end
  const inRange = (w: EditorWord) => w.end > clip.start && w.start < clip.end
  const words = p.words.filter(inRange)
  const ids = new Set(words.map((w) => w.id))
  const meta = Object.fromEntries(Object.entries(p.meta).filter(([id]) => ids.has(id)))
  const now = Date.now()
  return {
    ...structuredClone(p),
    id: newId(),
    name,
    createdAt: now,
    updatedAt: now,
    words: structuredClone(words),
    meta,
    autoCuts: mergeRanges([...p.autoCuts.filter((r) => r.end > clip.start && r.start < clip.end), ...outsideRange(clip, d)]),
    subtitles: p.subtitles?.filter((c) => c.end > clip.start && c.start < clip.end),
  }
}

/** `talk-clip-02-87.mp4`: rank and score in the name so files sort by quality. */
export function clipFileName(projectName: string, rank: number, clip: Pick<Clip, 'score'>, extension: string): string {
  return `${safeFileName(projectName)}-clip-${String(rank).padStart(2, '0')}-${clip.score}.${extension}`
}

export interface BatchProgress {
  /** 0-based clip being exported. */
  index: number
  total: number
  /** Overall 0..1. */
  progress: number
  clip: ExportProgress
}

export interface BatchItem {
  clip: Clip
  fileName: string
  result: ExportResult
}

/** Export the given clips one after another; `onFile` fires as each file is ready (to download it right away). */
export async function exportClips(
  p: Project,
  media: Blob,
  clips: readonly Clip[],
  opts: ExportOptions,
  onProgress: (p: BatchProgress) => void,
  onFile: (item: BatchItem) => void,
  signal?: AbortSignal,
  exporter: typeof exportVideo = exportVideo,
): Promise<BatchItem[]> {
  const out: BatchItem[] = []
  const total = clips.length
  for (let i = 0; i < total; i++) {
    const clip = clips[i]
    const proj = clipProject(p, clip, `${p.name} · clip ${i + 1}`)
    const weight = (ph: ExportProgress) => (ph.phase === 'video' ? 0.1 + 0.85 * ph.progress : ph.phase === 'finalize' ? 0.95 + 0.05 * ph.progress : 0.1 * ph.progress)
    const result = await exporter(proj, media, opts, (ph) => onProgress({ index: i, total, progress: (i + weight(ph)) / total, clip: ph }), signal)
    const item = { clip, fileName: clipFileName(p.name, i + 1, clip, result.extension), result }
    out.push(item)
    onFile(item)
  }
  onProgress({ index: total - 1, total, progress: 1, clip: { phase: 'finalize', progress: 1 } })
  return out
}
