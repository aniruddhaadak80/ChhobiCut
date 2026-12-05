/**
 * Size limits for every untrusted input ChhobiCut reads (imported files, localStorage, fetched
 * samples, CLI/MCP inputs). They are generous for real work and small enough that a hostile or
 * corrupt file cannot freeze the tab or exhaust memory on a 4 GB phone.
 *
 * Text sizes are counted in UTF-16 code units (`string.length`), which is what the parsers walk.
 */
const MiB = 1024 * 1024

export const LIMITS = {
  /** .srt / .vtt caption files. A feature film's SRT is ~100 KB. */
  subtitleChars: 8 * MiB,
  /** Cues in one caption file. */
  subtitleCues: 50_000,
  /** Plain text of one cue after markup is stripped. */
  cueTextChars: 2_000,
  /** Latest timestamp accepted anywhere (one week, in seconds). */
  maxTimeSec: 7 * 24 * 3600,
  /** ChhobiCut transcript JSON (`toJSON` export). */
  transcriptJsonChars: 32 * MiB,
  /** Words in one transcript (~70 hours of speech). */
  transcriptWords: 500_000,
  /** Characters in one transcript word. */
  wordChars: 1_000,
  /** Caption pages in a transcript JSON export. */
  captionPages: 200_000,
  /** ChhobiCut project file (`*.chhobicut.json`). */
  projectChars: 64 * MiB,
  /** Brand kit files (they may embed base64 fonts). */
  kitChars: 24 * MiB,
  /** Any small JSON blob kept in localStorage. */
  storageChars: 1 * MiB,
  /** Bytes read from a remote import URL. */
  remoteBytes: 64 * MiB,
  /** NLE interchange files (OTIO, EDL, FCPXML, Premiere XML). A 10,000-event EDL is ~1 MB. */
  timelineChars: 8 * MiB,
  /** Clips imported from one timeline. */
  timelineClips: 20_000,
  /** Markers imported from one timeline. */
  timelineMarkers: 10_000,
  /** Characters in a clip, marker or media name read from a timeline. */
  timelineNameChars: 1_024,
  /** Characters in a media path or URL read from a timeline. */
  timelinePathChars: 4_096,
  /** Elements in one XML document. */
  xmlNodes: 400_000,
  /** Nesting depth of an XML document. */
  xmlDepth: 64,
  /** Attributes on one XML element. */
  xmlAttrs: 64,
  /** Characters in an XML element or attribute name. */
  xmlNameChars: 128,
  /** Characters in one XML text node or attribute value. */
  xmlTextChars: 64 * 1024,
  /** Content Credentials manifest JSON (embedded box or sidecar). */
  provenanceChars: 1 * MiB,
} as const

export class InputLimitError extends Error {
  override name = 'InputLimitError'
}

export function formatSize(n: number): string {
  if (n >= MiB) return `${Math.round((n / MiB) * 10) / 10} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

/** Throw when `text` is not a string or is longer than `max` characters. */
export function assertTextSize(text: unknown, max: number, what: string): asserts text is string {
  if (typeof text !== 'string') throw new InputLimitError(`${what} is not text`)
  if (text.length > max) throw new InputLimitError(`${what} is too large (${formatSize(text.length)}, limit ${formatSize(max)})`)
}

/** Throw before reading a `File`/`Blob` that is larger than `max` bytes. */
export function assertFileSize(file: { size: number }, max: number, what: string): void {
  if (!(file.size <= max)) throw new InputLimitError(`${what} is too large (${formatSize(file.size)}, limit ${formatSize(max)})`)
}
