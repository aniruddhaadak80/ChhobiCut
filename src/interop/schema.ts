/**
 * zod schema for every imported timeline (OTIO, EDL, FCPXML, Premiere XML). Each parser's
 * output passes through `validateImported` before it reaches the app, the CLI or MCP: times
 * finite and bounded, clips with positive length, strings and lists capped
 * (see docs/INPUT_VALIDATION.md).
 */
import { z } from 'zod'
import { LIMITS } from '../security/limits'
import { firstIssue, timeSec } from '../security/schemas'
import type { ImportedTimeline } from './model'

export class TimelineImportError extends Error {
  override name = 'TimelineImportError'
}

const name = z.string().max(LIMITS.timelineNameChars)

export const importedClipSchema = z
  .object({
    name,
    media: z.string().max(LIMITS.timelinePathChars).optional(),
    sourceIn: timeSec,
    sourceOut: timeSec,
    recordIn: timeSec,
  })
  .refine((c) => c.sourceOut > c.sourceIn, { message: 'clip ends before it starts', path: ['sourceOut'] })

export const importedMarkerSchema = z.object({
  time: timeSec,
  name,
  note: z.string().max(LIMITS.timelineNameChars).optional(),
  chapter: z.boolean().optional(),
})

export const importedTimelineSchema = z.object({
  format: z.enum(['otio', 'edl', 'fcpxml', 'xmeml']),
  name,
  fps: z.number().finite().min(1).max(240),
  clips: z.array(importedClipSchema).max(LIMITS.timelineClips),
  markers: z.array(importedMarkerSchema).max(LIMITS.timelineMarkers),
  warnings: z.array(z.string().max(1_000)).max(50),
})

const MAX_WARNINGS = 50

/**
 * Normalise a parser's raw output (dedupe and cap warnings, drop clips and markers with
 * non-finite or out-of-range times, truncate names) and validate it with zod.
 */
export function validateImported(raw: ImportedTimeline): ImportedTimeline {
  const warnings = [...new Set(raw.warnings.map((w) => String(w).slice(0, 1_000)))]
  const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= LIMITS.maxTimeSec
  const clips = raw.clips.filter((c) => ok(c.sourceIn) && ok(c.sourceOut) && ok(c.recordIn) && c.sourceOut > c.sourceIn)
  if (clips.length < raw.clips.length) warnings.push(`${raw.clips.length - clips.length} clip(s) with invalid timing were skipped`)
  if (clips.length > LIMITS.timelineClips) {
    warnings.push(`Only the first ${LIMITS.timelineClips} clips were imported`)
    clips.length = LIMITS.timelineClips
  }
  const markers = raw.markers.filter((m) => ok(m.time)).slice(0, LIMITS.timelineMarkers)
  const cut = (s: string | undefined, max: number) => (s === undefined ? undefined : String(s).slice(0, max))
  const candidate = {
    format: raw.format,
    name: String(raw.name ?? '').slice(0, LIMITS.timelineNameChars),
    fps: Number.isFinite(raw.fps) && raw.fps >= 1 && raw.fps <= 240 ? raw.fps : 30,
    clips: clips.map((c) => ({ name: String(c.name ?? '').slice(0, LIMITS.timelineNameChars), media: cut(c.media, LIMITS.timelinePathChars), sourceIn: c.sourceIn, sourceOut: c.sourceOut, recordIn: c.recordIn })),
    markers: markers.map((m) => ({ time: m.time, name: String(m.name ?? '').slice(0, LIMITS.timelineNameChars), note: cut(m.note, LIMITS.timelineNameChars), chapter: m.chapter === true ? true : undefined })),
    warnings: warnings.length > MAX_WARNINGS ? [...warnings.slice(0, MAX_WARNINGS - 1), `…and ${warnings.length - MAX_WARNINGS + 1} more notes`] : warnings,
  }
  const res = importedTimelineSchema.safeParse(candidate)
  if (!res.success) throw new TimelineImportError(`Invalid timeline: ${firstIssue(res.error)}`)
  return res.data as ImportedTimeline
}
