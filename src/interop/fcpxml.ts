/**
 * Final Cut Pro X / DaVinci Resolve interchange: FCPXML 1.10 with one asset, one sequence and an
 * asset-clip per kept range on the primary storyline. Markers sit inside the clip that holds them
 * (FCPXML times markers in the clip's source time); chapters use `chapter-marker`.
 */
import { clipAtRecord, mediaUrl, xmlEscape as x, type InteropTimeline } from './model'
import { fcpFrameDuration, fcpTime, secToFrames } from './timecode'

export const FCPXML_VERSION = '1.10'

export function toFCPXML(tl: InteropTimeline): string {
  const r = tl.rate
  const t = (f: number) => fcpTime(f, r)
  const fd = fcpFrameDuration(r)
  const lines: string[] = []
  const push = (depth: number, s: string) => lines.push(`${'  '.repeat(depth)}${s}`)

  lines.push('<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE fcpxml>', '', `<fcpxml version="${FCPXML_VERSION}">`)
  push(1, '<resources>')
  push(2, `<format id="r1" frameDuration="${fd}" width="${tl.width}" height="${tl.height}" colorSpace="1-1-1 (Rec. 709)"/>`)
  push(
    2,
    `<format id="r2" frameDuration="${fd}" width="${Math.max(2, tl.media.width)}" height="${Math.max(2, tl.media.height)}" colorSpace="1-1-1 (Rec. 709)"/>`,
  )
  const audioAttrs = tl.media.hasAudio ? ' hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"' : ''
  push(2, `<asset id="r3" name="${x(tl.media.name)}" start="0s" duration="${t(tl.mediaFrames)}" hasVideo="${tl.media.hasVideo ? 1 : 0}" format="r2"${audioAttrs}>`)
  push(3, `<media-rep kind="original-media" src="${x(mediaUrl(tl.media, { absolute: true }))}"/>`)
  push(2, '</asset>')
  push(1, '</resources>')
  push(1, '<library>')
  push(2, '<event name="ChhobiCut">')
  push(3, `<project name="${x(tl.name)}">`)
  push(4, `<sequence format="r1" duration="${t(tl.duration)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`)
  push(5, '<spine>')
  for (const c of tl.clips) {
    const marks = tl.markers
      .map((m) => ({ m, f: secToFrames(m.time, r) }))
      .filter(({ f }) => clipAtRecord(tl, f) === c)
    const open = `<asset-clip ref="r3" offset="${t(c.recIn)}" name="${x(c.name)}" start="${t(c.srcIn)}" duration="${t(c.srcOut - c.srcIn)}" format="r2" tcFormat="NDF"`
    if (!marks.length) {
      push(6, `${open}/>`)
      continue
    }
    push(6, `${open}>`)
    for (const { m, f } of marks) {
      const at = t(c.srcIn + Math.min(f, c.recOut - 1) - c.recIn)
      const note = m.note ? ` note="${x(m.note)}"` : ''
      if (m.chapter) push(7, `<chapter-marker start="${at}" duration="${fd}" value="${x(m.name)}"${note} posterOffset="0s"/>`)
      else push(7, `<marker start="${at}" duration="${fd}" value="${x(m.name)}"${note}/>`)
    }
    push(6, '</asset-clip>')
  }
  push(5, '</spine>')
  push(4, '</sequence>')
  push(3, '</project>')
  push(2, '</event>')
  push(1, '</library>')
  lines.push('</fcpxml>', '')
  return lines.join('\n')
}
