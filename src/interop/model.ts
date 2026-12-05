/**
 * The neutral timeline every interchange writer reads: one source clip cut into kept ranges,
 * laid end to end on V1/A1, plus chapter markers. Built from a ChhobiCut project (web) or a
 * cut plan (CLI) and quantised to whole frames once, so every format agrees frame for frame.
 */
import type { TimeRange } from '../engine/types'
import { framesToSec, secToFrames, toFrameRate, type FrameRate } from './timecode'

export interface InteropMedia {
  /** File name, e.g. "talk.mp4". */
  name: string
  /** Absolute path or URL when known (CLI); the browser only knows the file name. */
  path?: string
  /** Source length in seconds. */
  duration: number
  width: number
  height: number
  hasVideo: boolean
  hasAudio: boolean
}

export interface InteropMarker {
  /** Record (edited timeline) time in seconds. */
  time: number
  name: string
  note?: string
  /** Chapter markers become FCPXML chapter-marker / YouTube chapters; others are plain markers. */
  chapter?: boolean
}

export interface InteropCaption {
  /** Record time in seconds. */
  start: number
  end: number
  text: string
}

/** One event on the timeline, already in whole frames. */
export interface InteropClip {
  index: number
  name: string
  /** Source in/out (frames; out is exclusive). */
  srcIn: number
  srcOut: number
  /** Record in/out on the sequence (frames; out is exclusive). */
  recIn: number
  recOut: number
}

export interface InteropTimeline {
  name: string
  rate: FrameRate
  /** Sequence (output) frame size. */
  width: number
  height: number
  media: InteropMedia
  /** Source length in frames. */
  mediaFrames: number
  clips: InteropClip[]
  /** Sequence length in frames. */
  duration: number
  markers: InteropMarker[]
  captions: InteropCaption[]
}

export interface BuildTimelineInput {
  name: string
  fps: number
  width: number
  height: number
  media: InteropMedia
  /** Source ranges kept by the edit, in order (seconds). Empty = the whole clip. */
  kept: readonly TimeRange[]
  markers?: readonly InteropMarker[]
  captions?: readonly InteropCaption[]
}

/** Quantise kept ranges to frames, dropping zero-length slivers, and lay them end to end. */
export function buildTimeline(input: BuildTimelineInput): InteropTimeline {
  const rate = toFrameRate(input.fps)
  const mediaFrames = Math.max(1, secToFrames(input.media.duration, rate))
  const ranges = input.kept.length ? input.kept : [{ start: 0, end: input.media.duration }]
  const clips: InteropClip[] = []
  let rec = 0
  for (const r of ranges) {
    const srcIn = Math.min(mediaFrames, secToFrames(r.start, rate))
    const srcOut = Math.min(mediaFrames, secToFrames(r.end, rate))
    if (srcOut <= srcIn) continue
    // Ranges that touch after rounding merge into one event.
    const last = clips[clips.length - 1]
    if (last && srcIn <= last.srcOut && srcIn >= last.srcIn) {
      const grow = Math.max(0, srcOut - last.srcOut)
      last.srcOut += grow
      last.recOut += grow
      rec += grow
      continue
    }
    const len = srcOut - srcIn
    clips.push({ index: clips.length + 1, name: input.media.name, srcIn, srcOut, recIn: rec, recOut: rec + len })
    rec += len
  }
  const total = rec
  const totalSec = framesToSec(total, rate)
  const markers = (input.markers ?? []).filter((m) => m.time >= 0 && m.time < totalSec + 1e-6 && m.name.trim()).map((m) => ({ ...m, name: m.name.trim() }))
  const captions = (input.captions ?? []).filter((c) => c.end > c.start && c.text.trim())
  return {
    name: input.name.trim() || 'ChhobiCut edit',
    rate,
    width: Math.max(2, Math.round(input.width)),
    height: Math.max(2, Math.round(input.height)),
    media: input.media,
    mediaFrames,
    clips,
    duration: total,
    markers,
    captions,
  }
}

/** The clip holding record frame `f` (last clip for the very end). */
export function clipAtRecord(tl: InteropTimeline, f: number): InteropClip | undefined {
  return tl.clips.find((c) => f >= c.recIn && f < c.recOut) ?? (f === tl.duration ? tl.clips[tl.clips.length - 1] : undefined)
}

/** Kept source ranges (seconds) back from a timeline, for round-trip checks. */
export function timelineKept(tl: Pick<InteropTimeline, 'clips' | 'rate'>): TimeRange[] {
  return tl.clips.map((c) => ({ start: framesToSec(c.srcIn, tl.rate), end: framesToSec(c.srcOut, tl.rate) }))
}

/** Escape text for XML element content and attribute values. */
export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Strip characters XML 1.0 cannot carry at all.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
}

/**
 * A file URL for the media: absolute paths become file:// URLs. A bare name (the browser only
 * knows that) stays relative for OTIO, or becomes `file:///name` where the format requires an
 * absolute URL (FCPXML, xmeml); the editor then asks to relink it.
 */
export function mediaUrl(media: InteropMedia, opts: { absolute?: boolean } = {}): string {
  const p = media.path ?? media.name
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) return p
  const norm = p.replace(/\\/g, '/')
  const enc = norm
    .split('/')
    .map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/')
  if (norm.startsWith('/')) return `file://${enc}`
  if (/^[A-Za-z]:\//.test(norm)) return `file:///${enc}`
  return opts.absolute ? `file:///${enc}` : enc
}

/** A timeline read back from an interchange file (OTIO or EDL), in seconds. */
export interface ImportedClip {
  name: string
  /** Media file the clip references (EDL: FROM CLIP NAME / reel; OTIO: target_url). */
  media?: string
  sourceIn: number
  sourceOut: number
  /** Where the clip sits on the imported timeline. */
  recordIn: number
}

export interface ImportedTimeline {
  format: 'otio' | 'edl' | 'fcpxml' | 'xmeml'
  name: string
  fps: number
  clips: ImportedClip[]
  /** Markers in record time. */
  markers: InteropMarker[]
  warnings: string[]
}
