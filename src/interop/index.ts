/**
 * Pro NLE interchange: export the edit to Final Cut / Resolve (FCPXML), Premiere (xmeml),
 * any editor (CMX3600 EDL) and OpenTimelineIO, and import OTIO / EDL cut lists back.
 * Shared by the web app, the CLI and the MCP server.
 */
import { mergeRanges } from '../engine/cutlist'
import type { TimeRange } from '../engine/types'
import { parseEDL, toEDL } from './edl'
import { toFCPXML } from './fcpxml'
import type { ImportedTimeline, InteropTimeline } from './model'
import { parseOTIO, toOTIO, type OtioOptions } from './otio'
import { toXMEML } from './xmeml'
import { parseFCPXML, parseXMEML } from './import-xml'
import { validateImported } from './schema'
import { assertTextSize, LIMITS } from '../security/limits'

export * from './model'
export * from './timecode'
export * from './chapters'
export { toFCPXML, FCPXML_VERSION } from './fcpxml'
export { toXMEML } from './xmeml'
export { toEDL, parseEDL } from './edl'
export { toOTIO, parseOTIO } from './otio'
export { parseFCPXML, parseXMEML } from './import-xml'
export { XmlError } from './xml'
export { TimelineImportError, importedTimelineSchema, validateImported } from './schema'

export type TimelineFormat = 'fcpxml' | 'xmeml' | 'edl' | 'otio'
export const TIMELINE_FORMATS: readonly TimelineFormat[] = ['fcpxml', 'xmeml', 'edl', 'otio']

export const TIMELINE_INFO: Record<TimelineFormat, { extension: string; mime: string; label: string; apps: string }> = {
  fcpxml: { extension: 'fcpxml', mime: 'application/xml', label: 'FCPXML', apps: 'Final Cut Pro, DaVinci Resolve' },
  xmeml: { extension: 'xml', mime: 'application/xml', label: 'Premiere XML', apps: 'Premiere Pro, Resolve, Avid, Kdenlive' },
  edl: { extension: 'edl', mime: 'text/plain', label: 'EDL (CMX3600)', apps: 'Any NLE' },
  otio: { extension: 'otio', mime: 'application/json', label: 'OpenTimelineIO', apps: 'Resolve, Premiere, Nuke, Hiero, otioconvert' },
}

export function isTimelineFormat(f: string): f is TimelineFormat {
  return (TIMELINE_FORMATS as readonly string[]).includes(f)
}

export function writeTimeline(tl: InteropTimeline, format: TimelineFormat, opts: OtioOptions = {}): string {
  switch (format) {
    case 'fcpxml':
      return toFCPXML(tl)
    case 'xmeml':
      return toXMEML(tl)
    case 'edl':
      return toEDL(tl)
    case 'otio':
      return toOTIO(tl, opts)
  }
}

/** Largest interchange file we will parse (a 10 000-event EDL is ~1 MB). */
export const MAX_IMPORT_BYTES = LIMITS.timelineChars

/** File extensions the importer reads. */
export const IMPORT_EXTENSIONS = ['.otio', '.edl', '.fcpxml', '.xml'] as const

/**
 * Parse an .otio, .edl, .fcpxml or Premiere .xml file by name (falls back to sniffing the
 * content). Size-limited, and every result is validated with zod (`validateImported`).
 */
export function parseTimeline(fileName: string, text: string, opts: { fps?: number } = {}): ImportedTimeline {
  assertTextSize(text, MAX_IMPORT_BYTES, 'Timeline file')
  const ext = fileName.toLowerCase().split('.').pop() ?? ''
  const head = text.slice(0, 4096)
  const trimmed = head.replace(/^\uFEFF/, '').trimStart()
  const isXml = trimmed.startsWith('<')
  let raw: ImportedTimeline
  if (ext === 'fcpxml' || (isXml && head.includes('<fcpxml'))) raw = parseFCPXML(text)
  else if ((ext === 'xml' && !head.includes('<fcpxml')) || (isXml && head.includes('<xmeml'))) raw = parseXMEML(text)
  else if (ext === 'otio' || (ext !== 'edl' && trimmed.startsWith('{'))) raw = parseOTIO(text)
  else if (ext === 'edl' || /^\s*(TITLE:|FCM:|\d{3})/m.test(head)) raw = parseEDL(text, opts)
  else throw new Error('Unsupported timeline file: use .otio, .edl, .fcpxml or Premiere .xml')
  return validateImported(raw)
}

export interface ImportPlan {
  /** Source ranges to keep (sorted, merged, clamped to the media). */
  kept: TimeRange[]
  /** Clips that belong to this media. */
  used: number
  /** Clips that referenced another file and were ignored. */
  skippedOtherMedia: number
  /** The imported order differed from source order (ChhobiCut keeps source order). */
  reordered: boolean
  /** Clips that repeated source material (merged). */
  overlapping: boolean
  warnings: string[]
}

const base = (s: string) => {
  let v = s
  try {
    v = decodeURIComponent(s)
  } catch {
    /* keep raw */
  }
  return (v.split(/[\\/]/).pop() ?? v).toLowerCase()
}

/**
 * Turn an imported timeline into kept source ranges for `mediaName`. Clips that clearly
 * reference another file are skipped; if none match by name, every clip is used (EDL reels
 * often carry no file name).
 */
export function planImport(imported: ImportedTimeline, mediaName: string, mediaDuration: number): ImportPlan {
  const name = base(mediaName)
  const stem = name.replace(/\.[^.]+$/, '')
  const matches = (m?: string) => {
    if (!m) return false
    const b = base(m)
    return b === name || b.replace(/\.[^.]+$/, '') === stem
  }
  const named = imported.clips.filter((c) => matches(c.media) || matches(c.name))
  const pool = named.length ? named : imported.clips.filter((c) => !c.media || imported.format === 'edl')
  const fallback = pool.length ? pool : imported.clips
  const used = fallback.filter((c) => c.sourceOut > c.sourceIn)
  const ranges = used.map((c) => ({ start: Math.max(0, c.sourceIn), end: Math.min(mediaDuration || c.sourceOut, c.sourceOut) })).filter((r) => r.end > r.start)
  let reordered = false
  for (let i = 1; i < ranges.length; i++) if (ranges[i].start < ranges[i - 1].start - 1e-3) reordered = true
  const sorted = [...ranges].sort((a, b) => a.start - b.start)
  let overlapping = false
  for (let i = 1; i < sorted.length; i++) if (sorted[i].start < sorted[i - 1].end - 1e-3) overlapping = true
  const warnings = [...imported.warnings]
  if (reordered) warnings.push('Clips were re-ordered in the other editor; ChhobiCut keeps them in source order')
  if (overlapping) warnings.push('Some clips reuse the same source material; they were merged')
  return {
    // Rounding can collapse sub-millisecond slivers (found by fuzzing): drop them.
    kept: mergeRanges(sorted, 1e-3)
      .map((r) => ({ start: round3(r.start), end: round3(r.end) }))
      .filter((r) => r.end > r.start),
    used: used.length,
    skippedOtherMedia: imported.clips.length - fallback.length,
    reordered,
    overlapping,
    warnings,
  }
}

const round3 = (x: number) => Math.round(x * 1000) / 1000
