/**
 * Import cut lists from Final Cut Pro / DaVinci Resolve (FCPXML 1.x) and Premiere Pro / Final
 * Cut 7 (xmeml) through the safe XML reader in ./xml (no DTDs, no entities, bounded).
 * Only the primary storyline / first video track is read, like the OTIO and EDL importers.
 */
import { LIMITS } from '../security/limits'
import type { ImportedClip, ImportedTimeline, InteropMarker } from './model'
import { parseFcpTime, rateValue } from './timecode'
import { child, childText, children, find, parseXml, XmlError, type XmlElement } from './xml'

const finite = (x: number) => Number.isFinite(x) && Math.abs(x) <= LIMITS.maxTimeSec

/** FCPXML rational time ("1001/30000s") → seconds; NaN when missing or malformed. */
function fcpSec(v: string | undefined): number {
  if (v === undefined) return NaN
  const t = v.trim()
  if (t === '0s' || t === '0') return 0
  const x = parseFcpTime(t)
  return x === 0 ? NaN : x
}

const attr = (el: XmlElement | undefined, k: string) => el?.attrs.get(k)

/**
 * FCPXML: `<fcpxml><resources><asset|format/></resources><library><event><project><sequence><spine>`.
 * `asset-clip` and `clip` (with a nested `video` / `asset-clip`) become clips; `gap` advances
 * record time; transitions are imported as cuts; connected clips on lanes are skipped.
 */
export function parseFCPXML(text: string): ImportedTimeline {
  const root = parseXml(text)
  if (root.name !== 'fcpxml') throw new XmlError('Not an FCPXML file (expected <fcpxml>)')
  const warnings: string[] = []
  const resources = child(root, 'resources')
  const byId = new Map<string, XmlElement>()
  for (const r of resources?.children ?? []) {
    const id = attr(r, 'id')
    if (id && !byId.has(id)) byId.set(id, r)
  }
  const sequence = find(root, 'sequence')
  if (!sequence) throw new XmlError('This FCPXML has no sequence')
  const spine = child(sequence, 'spine')
  if (!spine) throw new XmlError('This FCPXML sequence has no spine')
  const project = find(root, 'project')
  const format = byId.get(attr(sequence, 'format') ?? '')
  const frame = fcpSec(attr(format, 'frameDuration'))
  const fps = frame > 0 ? 1 / frame : 0

  const mediaOf = (ref: string | undefined): string | undefined => {
    const asset = ref ? byId.get(ref) : undefined
    if (!asset) return undefined
    const src = attr(child(asset, 'media-rep'), 'src') ?? attr(asset, 'src')
    return (src ?? attr(asset, 'name'))?.slice(0, LIMITS.timelinePathChars)
  }

  const clips: ImportedClip[] = []
  const markers: InteropMarker[] = []
  let record = 0
  let lanes = false
  for (const item of spine.children.slice(0, LIMITS.timelineClips * 2)) {
    const offset = fcpSec(attr(item, 'offset'))
    const duration = fcpSec(attr(item, 'duration'))
    const start = attr(item, 'start') === undefined ? 0 : fcpSec(attr(item, 'start'))
    if (item.name === 'gap') {
      if (finite(duration)) record = (finite(offset) ? offset : record) + duration
      continue
    }
    if (item.name === 'transition') {
      warnings.push('Transitions are not supported and were imported as cuts')
      continue
    }
    if (item.name !== 'asset-clip' && item.name !== 'clip' && item.name !== 'ref-clip' && item.name !== 'mc-clip') continue
    if (item.name === 'ref-clip' || item.name === 'mc-clip') {
      warnings.push(`Skipped unsupported ${item.name} "${(attr(item, 'name') ?? '').slice(0, 80)}"`)
      continue
    }
    if (item.children.some((c) => c.attrs.has('lane'))) lanes = true
    if (!finite(duration) || !(duration > 0) || !finite(start)) {
      warnings.push(`Clip "${(attr(item, 'name') ?? '').slice(0, 80)}" has no valid timing and was skipped`)
      continue
    }
    const at = finite(offset) ? offset : record
    const ref = item.name === 'asset-clip' ? attr(item, 'ref') : attr(child(item, 'video') ?? child(item, 'asset-clip') ?? child(item, 'audio'), 'ref')
    const enabled = attr(item, 'enabled') !== '0'
    if (enabled) clips.push({ name: (attr(item, 'name') ?? '').slice(0, LIMITS.timelineNameChars), media: mediaOf(ref), sourceIn: start, sourceOut: start + duration, recordIn: at })
    for (const m of item.children) {
      if (m.name !== 'marker' && m.name !== 'chapter-marker') continue
      const ms = fcpSec(attr(m, 'start'))
      if (!finite(ms) || markers.length >= LIMITS.timelineMarkers) continue
      markers.push({
        time: Math.max(0, at + (ms - start)),
        name: (attr(m, 'value') ?? 'Marker').slice(0, LIMITS.timelineNameChars),
        note: attr(m, 'note')?.slice(0, LIMITS.timelineNameChars) || undefined,
        chapter: m.name === 'chapter-marker',
      })
    }
    record = at + duration
  }
  if (lanes) warnings.push('Connected clips (lanes) are not imported; only the primary storyline was read')
  return { format: 'fcpxml', name: (attr(project, 'name') ?? '').slice(0, LIMITS.timelineNameChars), fps: fps || 30, clips, markers, warnings }
}

function xmemlRate(el: XmlElement | undefined): number {
  const rate = child(el, 'rate')
  const tb = Number(childText(rate, 'timebase'))
  if (!Number.isFinite(tb) || tb < 1 || tb > 240) return 0
  const ntsc = (childText(rate, 'ntsc') ?? '').toUpperCase() === 'TRUE'
  return rateValue({ timebase: Math.round(tb), ntsc })
}

const int = (s: string | undefined) => {
  if (s === undefined || !/^-?\d{1,12}$/.test(s)) return NaN
  return Number(s)
}

/**
 * Premiere / Final Cut 7 XML (xmeml v4/v5): the first sequence, its first video track (or the
 * first audio track when there is no video). Clip `in`/`out` are source frames, `start` the
 * record frame (-1 next to a transition, then the previous clip's end is used).
 */
export function parseXMEML(text: string): ImportedTimeline {
  const root = parseXml(text)
  if (root.name !== 'xmeml') throw new XmlError('Not a Premiere XML file (expected <xmeml>)')
  const sequence = find(root, 'sequence')
  if (!sequence) throw new XmlError('This Premiere XML has no sequence')
  const warnings: string[] = []
  const fps = xmemlRate(sequence) || 30
  const media = child(sequence, 'media')
  const videoTracks = children(child(media, 'video'), 'track')
  const audioTracks = children(child(media, 'audio'), 'track')
  const withClips = (ts: XmlElement[]) => ts.filter((t) => t.children.some((c) => c.name === 'clipitem'))
  const vids = withClips(videoTracks)
  const track = vids[0] ?? withClips(audioTracks)[0]
  if (!track) throw new XmlError('This Premiere XML sequence has no clips')
  if (vids.length > 1) warnings.push(`${vids.length} video tracks found; only the first was imported`)

  // File definitions may appear once and be referenced by id afterwards.
  const files = new Map<string, string>()
  const fileName = (f: XmlElement | undefined): string | undefined => {
    if (!f) return undefined
    const id = attr(f, 'id')
    const name = childText(f, 'pathurl') ?? childText(f, 'name')
    if (name) {
      const v = name.slice(0, LIMITS.timelinePathChars)
      if (id && !files.has(id)) files.set(id, v)
      return v
    }
    return id ? files.get(id) : undefined
  }

  const clips: ImportedClip[] = []
  let lastEnd = 0
  for (const item of track.children.slice(0, LIMITS.timelineClips * 2)) {
    if (item.name === 'transitionitem') {
      warnings.push('Transitions are not supported and were imported as cuts')
      continue
    }
    if (item.name !== 'clipitem') continue
    const rate = xmemlRate(item) || fps
    const inF = int(childText(item, 'in'))
    const outF = int(childText(item, 'out'))
    let startF = int(childText(item, 'start'))
    const endF = int(childText(item, 'end'))
    const name = (childText(item, 'name') ?? '').slice(0, LIMITS.timelineNameChars)
    if (!Number.isFinite(inF) || !Number.isFinite(outF) || outF <= inF || inF < 0) {
      warnings.push(`Clip "${name.slice(0, 80)}" has no valid in/out and was skipped`)
      continue
    }
    if (!Number.isFinite(startF) || startF < 0) startF = lastEnd
    lastEnd = Number.isFinite(endF) && endF > startF ? endF : startF + (outF - inF)
    if ((childText(item, 'enabled') ?? 'TRUE').toUpperCase() === 'FALSE') continue
    const sourceIn = inF / rate
    const sourceOut = outF / rate
    const recordIn = startF / fps
    if (!finite(sourceIn) || !finite(sourceOut) || !finite(recordIn)) {
      warnings.push(`Clip "${name.slice(0, 80)}" is out of range and was skipped`)
      continue
    }
    clips.push({ name, media: fileName(child(item, 'file')), sourceIn, sourceOut, recordIn })
  }
  const markers: InteropMarker[] = []
  for (const m of children(sequence, 'marker').slice(0, LIMITS.timelineMarkers)) {
    const f = int(childText(m, 'in'))
    if (!Number.isFinite(f) || f < 0 || !finite(f / fps)) continue
    const comment = childText(m, 'comment') ?? ''
    markers.push({
      time: f / fps,
      name: (childText(m, 'name') || 'Marker').slice(0, LIMITS.timelineNameChars),
      note: comment && comment !== 'Chapter' ? comment.slice(0, LIMITS.timelineNameChars) : undefined,
      chapter: comment === 'Chapter',
    })
  }
  return { format: 'xmeml', name: (childText(sequence, 'name') ?? '').slice(0, LIMITS.timelineNameChars), fps, clips, markers, warnings }
}
