/** Project ↔ interchange glue for the web app (the CLI builds timelines from its own cut plan). */
import { editedTranscript, deriveEdit } from '../export'
import { invertRanges } from '../engine/cutlist'
import { outputSize } from '../render/frame'
import type { Project } from '../state/project'
import { isSpaced } from '../ai/translate'
import { buildChapters, type Chapter } from './chapters'
import { buildTimeline, planImport, parseTimeline, writeTimeline, TIMELINE_INFO, type ImportPlan, type InteropTimeline, type TimelineFormat } from './index'

export interface ProjectTimelineOptions {
  fps?: number
  /** Add chapter markers (default true). */
  chapters?: boolean
}

/** Chapters of the edit, on the edited timeline. */
export function projectChapters(p: Project): Chapter[] {
  if (!p.words.length) return []
  const { transcript } = editedTranscript(p)
  return buildChapters(transcript.words, transcript.durationSec, { spaced: isSpaced(p.language) })
}

export function projectTimeline(p: Project, opts: ProjectTimelineOptions = {}): InteropTimeline {
  if (!p.media) throw new Error('No video loaded')
  const { kept } = deriveEdit(p)
  const size = outputSize(p.reframe.aspect, p.media.width, p.media.height, 1080)
  const chapters = opts.chapters === false ? [] : projectChapters(p)
  const captions = p.words.length ? editedTranscript(p).pages.map((pg) => ({ start: pg.start, end: pg.end, text: pg.text })) : []
  return buildTimeline({
    name: p.name,
    fps: opts.fps ?? 30,
    width: size.width,
    height: size.height,
    media: { name: p.media.name, duration: p.media.duration, width: p.media.width, height: p.media.height, hasVideo: true, hasAudio: true },
    kept,
    markers: chapters.map((c) => ({ time: c.start, name: c.title, chapter: true })),
    captions,
  })
}

export function exportProjectTimeline(p: Project, format: TimelineFormat, opts: ProjectTimelineOptions & { metadata?: Record<string, unknown> } = {}): { text: string; mime: string; extension: string } {
  const tl = projectTimeline(p, opts)
  return { text: writeTimeline(tl, format, { metadata: opts.metadata }), mime: TIMELINE_INFO[format].mime, extension: TIMELINE_INFO[format].extension }
}

/** Parse an .otio / .edl and work out the kept ranges for the open project (no state change). */
export function planProjectImport(p: Project, fileName: string, text: string, fps?: number): ImportPlan {
  if (!p.media) throw new Error('No video loaded')
  const imported = parseTimeline(fileName, text, { fps })
  if (!imported.clips.length) throw new Error(['No clips found in this timeline', ...imported.warnings.slice(0, 3)].join(': '))
  const plan = planImport(imported, p.media.name, p.media.duration)
  if (!plan.kept.length) throw new Error('None of the clips in this timeline fall inside this video')
  return plan
}

/** Replace the project's cuts with an imported cut list (hand cuts become part of it). */
export function applyImportPlan(p: Project, plan: ImportPlan): Project {
  const duration = p.media?.duration ?? 0
  return {
    ...p,
    words: p.words.map((w) => (w.cut ? { ...w, cut: false } : w)),
    autoCuts: invertRanges(plan.kept, duration),
  }
}
