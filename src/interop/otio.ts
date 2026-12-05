/**
 * OpenTimelineIO (.otio) JSON. Written with the current schema versions (Timeline.1, Stack.1,
 * Track.1, Clip.2, ExternalReference.1, Marker.2) so `otioconvert`, Resolve 18+, Premiere (via
 * the OTIO plugin), Nuke Studio and Hiero read it; the reader also accepts Clip.1 and Gap.1.
 */
import type { ImportedClip, ImportedTimeline, InteropMarker, InteropTimeline } from './model'
import { mediaUrl } from './model'
import { rateValue, secToFrames } from './timecode'

type Json = Record<string, unknown>

const rt = (value: number, rate: number): Json => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value })
const range = (start: number, duration: number, rate: number): Json => ({ OTIO_SCHEMA: 'TimeRange.1', duration: rt(duration, rate), start_time: rt(start, rate) })

export interface OtioOptions {
  /** Extra metadata stored under `metadata.chhobicut` on the timeline (e.g. provenance). */
  metadata?: Json
}

export function toOTIO(tl: InteropTimeline, opts: OtioOptions = {}): string {
  const rate = Number(rateValue(tl.rate).toFixed(6))
  const ref = {
    OTIO_SCHEMA: 'ExternalReference.1',
    metadata: {},
    name: tl.media.name,
    available_range: range(0, tl.mediaFrames, rate),
    available_image_bounds: null,
    target_url: mediaUrl(tl.media),
  }
  const clip = (c: InteropTimeline['clips'][number]): Json => ({
    OTIO_SCHEMA: 'Clip.2',
    metadata: { chhobicut: { event: c.index } },
    name: c.name,
    source_range: range(c.srcIn, c.srcOut - c.srcIn, rate),
    effects: [],
    markers: [],
    enabled: true,
    media_references: { DEFAULT_MEDIA: ref },
    active_media_reference_key: 'DEFAULT_MEDIA',
  })
  const track = (name: string, kind: 'Video' | 'Audio'): Json => ({
    OTIO_SCHEMA: 'Track.1',
    metadata: {},
    name,
    source_range: null,
    effects: [],
    markers: [],
    enabled: true,
    children: tl.clips.map(clip),
    kind,
  })
  const markers = tl.markers.map((m) => ({
    OTIO_SCHEMA: 'Marker.2',
    metadata: { chhobicut: { chapter: !!m.chapter } },
    name: m.name,
    color: m.chapter ? 'PURPLE' : 'YELLOW',
    marked_range: range(secToFrames(m.time, tl.rate), 0, rate),
    comment: m.note ?? '',
  }))
  const doc = {
    OTIO_SCHEMA: 'Timeline.1',
    metadata: {
      chhobicut: {
        generator: 'ChhobiCut',
        width: tl.width,
        height: tl.height,
        captions: tl.captions.map((c) => ({ start: c.start, end: c.end, text: c.text })),
        ...(opts.metadata ?? {}),
      },
    },
    name: tl.name,
    global_start_time: rt(0, rate),
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      metadata: {},
      name: 'tracks',
      source_range: null,
      effects: [],
      markers,
      enabled: true,
      children: [...(tl.media.hasVideo ? [track('V1', 'Video')] : []), ...(tl.media.hasAudio ? [track('A1', 'Audio')] : [])],
    },
  }
  return `${JSON.stringify(doc, null, 4)}\n`
}

// ── reading ─────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const schemaOf = (v: unknown) => (isObj(v) && typeof v.OTIO_SCHEMA === 'string' ? v.OTIO_SCHEMA.split('.')[0] : '')

function seconds(v: unknown): number {
  if (!isObj(v)) return 0
  const value = Number(v.value)
  const rate = Number(v.rate)
  return Number.isFinite(value) && rate > 0 ? value / rate : 0
}

function readRange(v: unknown): { start: number; duration: number; rate: number } | null {
  if (!isObj(v)) return null
  const rate = isObj(v.duration) ? Number(v.duration.rate) : NaN
  return { start: seconds(v.start_time), duration: seconds(v.duration), rate: Number.isFinite(rate) && rate > 0 ? rate : 0 }
}

function clipMedia(c: Json): { url?: string; available?: ReturnType<typeof readRange> } {
  let ref: unknown = c.media_reference
  if (isObj(c.media_references)) {
    const key = typeof c.active_media_reference_key === 'string' ? c.active_media_reference_key : 'DEFAULT_MEDIA'
    ref = c.media_references[key] ?? Object.values(c.media_references)[0]
  }
  if (!isObj(ref)) return {}
  return { url: typeof ref.target_url === 'string' ? ref.target_url : undefined, available: readRange(ref.available_range) }
}

const MAX_ITEMS = 20000

/**
 * Read the first video track (or the first track) of an .otio timeline. Clips without a
 * source_range use their media's available range; gaps advance the record time.
 */
export function parseOTIO(text: string): ImportedTimeline {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    throw new Error('Not an OpenTimelineIO file (invalid JSON)')
  }
  if (schemaOf(doc) === 'SerializableCollection' && isObj(doc) && Array.isArray(doc.children)) doc = doc.children.find((c) => schemaOf(c) === 'Timeline')
  if (schemaOf(doc) !== 'Timeline' || !isObj(doc)) throw new Error('Not an OpenTimelineIO timeline (expected OTIO_SCHEMA "Timeline.1")')
  const warnings: string[] = []
  const stack = doc.tracks
  const tracks = isObj(stack) && Array.isArray(stack.children) ? stack.children.filter((t) => schemaOf(t) === 'Track') : []
  if (!tracks.length) throw new Error('This OpenTimelineIO timeline has no tracks')
  const video = tracks.filter((t) => isObj(t) && t.kind === 'Video')
  const track = (video[0] ?? tracks[0]) as Json
  if (video.length > 1) warnings.push(`${video.length} video tracks found; only the first (${String(track.name ?? 'V1')}) was imported`)
  const children = Array.isArray(track.children) ? track.children.slice(0, MAX_ITEMS) : []
  const clips: ImportedClip[] = []
  let record = 0
  let fps = 0
  for (const item of children) {
    if (!isObj(item)) continue
    const kind = schemaOf(item)
    const sr = readRange(item.source_range)
    if (kind === 'Gap') {
      record += sr?.duration ?? 0
      continue
    }
    if (kind === 'Transition') {
      warnings.push('Transitions are not supported and were imported as cuts')
      continue
    }
    if (kind !== 'Clip') {
      if (kind) warnings.push(`Skipped unsupported item ${String(item.OTIO_SCHEMA)}`)
      continue
    }
    const media = clipMedia(item)
    const use = sr ?? media.available ?? null
    if (!use || use.duration <= 0) {
      warnings.push(`Clip "${String(item.name ?? '')}" has no duration and was skipped`)
      continue
    }
    if (!fps && use.rate) fps = use.rate
    if (item.enabled === false) {
      record += use.duration
      continue
    }
    clips.push({ name: String(item.name ?? ''), media: media.url, sourceIn: use.start, sourceOut: use.start + use.duration, recordIn: record })
    record += use.duration
  }
  const markerList = isObj(stack) && Array.isArray(stack.markers) ? stack.markers : []
  const markers: InteropMarker[] = markerList
    .filter((m): m is Json => isObj(m) && schemaOf(m) === 'Marker')
    .map((m) => {
      const r = readRange(m.marked_range)
      const meta = isObj(m.metadata) && isObj(m.metadata.chhobicut) ? m.metadata.chhobicut : {}
      return { time: r?.start ?? 0, name: String(m.name ?? 'Marker'), note: typeof m.comment === 'string' && m.comment ? m.comment : undefined, chapter: meta.chapter === true || m.color === 'PURPLE' }
    })
  if (!fps && isObj(doc.global_start_time)) fps = Number(doc.global_start_time.rate) || 0
  return { format: 'otio', name: String(doc.name ?? ''), fps: fps || 30, clips, markers, warnings }
}
