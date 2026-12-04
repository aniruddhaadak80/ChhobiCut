/**
 * Adobe Premiere Pro / Final Cut 7 XML (xmeml version 4), which Premiere, DaVinci Resolve,
 * Avid (via import) and Kdenlive all read. One video and one stereo audio track, linked clipitems
 * per kept range, and sequence markers.
 */
import { mediaUrl, xmlEscape as x, type InteropTimeline } from './model'
import { framesToTimecode, secToFrames, type FrameRate } from './timecode'

function rateXml(r: FrameRate, depth: number): string[] {
  const p = '  '.repeat(depth)
  return [`${p}<rate>`, `${p}  <timebase>${r.timebase}</timebase>`, `${p}  <ntsc>${r.ntsc ? 'TRUE' : 'FALSE'}</ntsc>`, `${p}</rate>`]
}

export function toXMEML(tl: InteropTimeline): string {
  const r = tl.rate
  const L: string[] = []
  const push = (d: number, s: string) => L.push(`${'  '.repeat(d)}${s}`)
  const fileDef = (d: number) => {
    push(d, '<file id="file-1">')
    push(d + 1, `<name>${x(tl.media.name)}</name>`)
    push(d + 1, `<pathurl>${x(mediaUrl(tl.media, { absolute: true }))}</pathurl>`)
    L.push(...rateXml(r, d + 1))
    push(d + 1, `<duration>${tl.mediaFrames}</duration>`)
    push(d + 1, '<timecode>')
    L.push(...rateXml(r, d + 2))
    push(d + 2, '<string>00:00:00:00</string>')
    push(d + 2, '<frame>0</frame>')
    push(d + 2, '<displayformat>NDF</displayformat>')
    push(d + 1, '</timecode>')
    push(d + 1, '<media>')
    if (tl.media.hasVideo) {
      push(d + 2, '<video>')
      push(d + 3, '<samplecharacteristics>')
      L.push(...rateXml(r, d + 4))
      push(d + 4, `<width>${Math.max(2, tl.media.width)}</width>`)
      push(d + 4, `<height>${Math.max(2, tl.media.height)}</height>`)
      push(d + 4, '<pixelaspectratio>square</pixelaspectratio>')
      push(d + 3, '</samplecharacteristics>')
      push(d + 2, '</video>')
    }
    if (tl.media.hasAudio) {
      push(d + 2, '<audio>')
      push(d + 3, '<samplecharacteristics>')
      push(d + 4, '<depth>16</depth>')
      push(d + 4, '<samplerate>48000</samplerate>')
      push(d + 3, '</samplecharacteristics>')
      push(d + 3, '<channelcount>2</channelcount>')
      push(d + 2, '</audio>')
    }
    push(d + 1, '</media>')
    push(d, '</file>')
  }
  let fileWritten = false
  const fileRef = (d: number) => {
    if (fileWritten) push(d, '<file id="file-1"/>')
    else {
      fileDef(d)
      fileWritten = true
    }
  }
  const links = (d: number, i: number) => {
    const ids = [...(tl.media.hasVideo ? [`clipitem-v${i}`] : []), ...(tl.media.hasAudio ? [`clipitem-a${i}-1`, `clipitem-a${i}-2`] : [])]
    if (ids.length < 2) return
    ids.forEach((id) => {
      push(d, '<link>')
      push(d + 1, `<linkclipref>${id}</linkclipref>`)
      push(d + 1, `<mediatype>${id.startsWith('clipitem-v') ? 'video' : 'audio'}</mediatype>`)
      push(d + 1, `<trackindex>${id.startsWith('clipitem-v') ? 1 : Number(id.slice(id.lastIndexOf('-') + 1))}</trackindex>`)
      push(d + 1, `<clipindex>${i}</clipindex>`)
      push(d, '</link>')
    })
  }
  const clipItem = (d: number, id: string, c: InteropTimeline['clips'][number], audioTrack?: number) => {
    push(d, `<clipitem id="${id}">`)
    push(d + 1, `<name>${x(c.name)}</name>`)
    push(d + 1, '<enabled>TRUE</enabled>')
    push(d + 1, `<duration>${tl.mediaFrames}</duration>`)
    L.push(...rateXml(r, d + 1))
    push(d + 1, `<start>${c.recIn}</start>`)
    push(d + 1, `<end>${c.recOut}</end>`)
    push(d + 1, `<in>${c.srcIn}</in>`)
    push(d + 1, `<out>${c.srcOut}</out>`)
    fileRef(d + 1)
    if (audioTrack) {
      push(d + 1, '<sourcetrack>')
      push(d + 2, '<mediatype>audio</mediatype>')
      push(d + 2, `<trackindex>${audioTrack}</trackindex>`)
      push(d + 1, '</sourcetrack>')
    }
    links(d + 1, c.index)
    push(d, '</clipitem>')
  }

  L.push('<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE xmeml>', '<xmeml version="4">')
  push(1, '<sequence id="sequence-1">')
  push(2, `<name>${x(tl.name)}</name>`)
  push(2, `<duration>${tl.duration}</duration>`)
  L.push(...rateXml(r, 2))
  push(2, '<timecode>')
  L.push(...rateXml(r, 3))
  push(3, `<string>${framesToTimecode(0, r)}</string>`)
  push(3, '<frame>0</frame>')
  push(3, '<displayformat>NDF</displayformat>')
  push(2, '</timecode>')
  push(2, '<media>')
  push(3, '<video>')
  push(4, '<format>')
  push(5, '<samplecharacteristics>')
  L.push(...rateXml(r, 6))
  push(6, `<width>${tl.width}</width>`)
  push(6, `<height>${tl.height}</height>`)
  push(6, '<pixelaspectratio>square</pixelaspectratio>')
  push(5, '</samplecharacteristics>')
  push(4, '</format>')
  push(4, '<track>')
  if (tl.media.hasVideo) for (const c of tl.clips) clipItem(5, `clipitem-v${c.index}`, c)
  push(4, '</track>')
  push(3, '</video>')
  push(3, '<audio>')
  push(4, '<numOutputChannels>2</numOutputChannels>')
  if (tl.media.hasAudio) {
    for (const ch of [1, 2]) {
      push(4, '<track>')
      for (const c of tl.clips) clipItem(5, `clipitem-a${c.index}-${ch}`, c, ch)
      push(5, `<outputchannelindex>${ch}</outputchannelindex>`)
      push(4, '</track>')
    }
  }
  push(3, '</audio>')
  push(2, '</media>')
  for (const m of tl.markers) {
    push(2, '<marker>')
    push(3, `<name>${x(m.name)}</name>`)
    push(3, `<comment>${x(m.note ?? (m.chapter ? 'Chapter' : ''))}</comment>`)
    push(3, `<in>${secToFrames(m.time, r)}</in>`)
    push(3, '<out>-1</out>')
    push(2, '</marker>')
  }
  push(1, '</sequence>')
  L.push('</xmeml>', '')
  return L.join('\n')
}
