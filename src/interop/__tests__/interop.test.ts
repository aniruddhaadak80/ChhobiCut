import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildTimeline,
  fcpTime,
  framesToTimecode,
  parseEDL,
  parseOTIO,
  parseTimeline,
  planImport,
  timecodeToFrames,
  timelineKept,
  toEDL,
  toFCPXML,
  toFrameRate,
  toOTIO,
  toXMEML,
  type InteropTimeline,
} from '../index'

// Under jsdom import.meta.url is not a file: URL, so resolve from the repo root (vitest's cwd).
const GOLDEN = (name: string) => resolve(process.cwd(), 'src/interop/__tests__/golden', name)

/** Compare with a checked-in golden file. UPDATE_GOLDEN=1 (re)writes it; a missing golden fails. */
function golden(name: string, actual: string) {
  const path = GOLDEN(name)
  if (process.env.UPDATE_GOLDEN) writeFileSync(path, actual)
  expect(existsSync(path), `missing golden file ${name}: run with UPDATE_GOLDEN=1 and review it`).toBe(true)
  expect(actual).toBe(readFileSync(path, 'utf8'))
}

function fixture(fps = 30): InteropTimeline {
  return buildTimeline({
    name: 'Talk & <Demo>',
    fps,
    width: 1080,
    height: 1920,
    media: { name: 'talk take 1.mp4', duration: 10, width: 1920, height: 1080, hasVideo: true, hasAudio: true },
    kept: [
      { start: 0.5, end: 2.25 },
      { start: 3, end: 6.1 },
      { start: 7, end: 9.5 },
    ],
    markers: [
      { time: 0, name: 'Intro & "hello"', chapter: true },
      { time: 4, name: 'Part two', chapter: true },
      { time: 6.5, name: 'Check this' },
    ],
    captions: [{ start: 0, end: 1.2, text: 'Hello there' }],
  })
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  expect(doc.getElementsByTagName('parsererror').length).toBe(0)
  return doc
}

describe('timecode', () => {
  it('recognises NTSC rates', () => {
    expect(toFrameRate(29.97)).toEqual({ timebase: 30, ntsc: true })
    expect(toFrameRate(23.976)).toEqual({ timebase: 24, ntsc: true })
    expect(toFrameRate(59.94)).toEqual({ timebase: 60, ntsc: true })
    expect(toFrameRate(25)).toEqual({ timebase: 25, ntsc: false })
    expect(toFrameRate(0)).toEqual({ timebase: 30, ntsc: false })
  })
  it('formats and parses SMPTE timecode', () => {
    const r = toFrameRate(25)
    expect(framesToTimecode(0, r)).toBe('00:00:00:00')
    expect(framesToTimecode(25 * 3661 + 7, r)).toBe('01:01:01:07')
    expect(timecodeToFrames('01:01:01:07', r)).toBe(25 * 3661 + 7)
    expect(() => timecodeToFrames('00:00:00:25', r)).toThrow()
    expect(() => timecodeToFrames('nope', r)).toThrow()
  })
  it('drops frame numbers for 29.97 drop-frame', () => {
    const df = toFrameRate(29.97)
    // 00:01:00;02 is the first frame of minute 1 in drop-frame (frames 0 and 1 are skipped).
    expect(timecodeToFrames('00:01:00;02', df)).toBe(1800)
    expect(timecodeToFrames('00:10:00;00', df)).toBe(17982)
  })
  it('writes FCPXML rational times', () => {
    expect(fcpTime(0, toFrameRate(30))).toBe('0s')
    expect(fcpTime(90, toFrameRate(30))).toBe('3s')
    expect(fcpTime(45, toFrameRate(30))).toBe('45/30s')
    expect(fcpTime(45, toFrameRate(29.97))).toBe('45045/30000s')
  })
})

describe('buildTimeline', () => {
  it('quantises kept ranges to frames and lays them end to end', () => {
    const tl = fixture()
    expect(tl.clips.map((c) => [c.srcIn, c.srcOut, c.recIn, c.recOut])).toEqual([
      [15, 68, 0, 53],
      [90, 183, 53, 146],
      [210, 285, 146, 221],
    ])
    expect(tl.duration).toBe(221)
    expect(tl.mediaFrames).toBe(300)
  })
  it('merges ranges that touch after rounding and drops slivers', () => {
    const tl = buildTimeline({
      name: 'x',
      fps: 30,
      width: 100,
      height: 100,
      media: { name: 'a.mp4', duration: 5, width: 100, height: 100, hasVideo: true, hasAudio: false },
      kept: [
        { start: 0, end: 1.001 },
        { start: 1.005, end: 2 },
        { start: 3, end: 3.01 },
      ],
    })
    expect(tl.clips).toHaveLength(1)
    expect(tl.clips[0]).toMatchObject({ srcIn: 0, srcOut: 60 })
  })
  it('uses the whole clip when nothing is kept explicitly', () => {
    const tl = buildTimeline({ name: '', fps: 24, width: 10, height: 10, media: { name: 'a.mov', duration: 2, width: 10, height: 10, hasVideo: true, hasAudio: true }, kept: [] })
    expect(tl.clips).toHaveLength(1)
    expect(tl.duration).toBe(48)
    expect(tl.name).toBe('ChhobiCut edit')
  })
})

describe('FCPXML', () => {
  it('matches the golden file and is well-formed', () => {
    const xml = toFCPXML(fixture())
    golden('talk.fcpxml', xml)
    const doc = parseXml(xml)
    expect(doc.documentElement.getAttribute('version')).toBe('1.10')
    const clips = [...doc.getElementsByTagName('asset-clip')]
    expect(clips.map((c) => [c.getAttribute('offset'), c.getAttribute('start'), c.getAttribute('duration')])).toEqual([
      ['0s', '15/30s', '53/30s'],
      ['53/30s', '3s', '93/30s'],
      ['146/30s', '7s', '75/30s'],
    ])
    expect(doc.getElementsByTagName('chapter-marker')).toHaveLength(2)
    expect(doc.getElementsByTagName('marker')).toHaveLength(1)
    expect(doc.getElementsByTagName('sequence')[0].getAttribute('duration')).toBe('221/30s')
  })
  it('handles 29.97', () => {
    const doc = parseXml(toFCPXML(fixture(29.97)))
    expect(doc.getElementsByTagName('format')[0].getAttribute('frameDuration')).toBe('1001/30000s')
  })
})

describe('Premiere XML (xmeml)', () => {
  it('matches the golden file and is well-formed', () => {
    const xml = toXMEML(fixture())
    golden('talk.xml', xml)
    const doc = parseXml(xml)
    const video = doc.getElementsByTagName('video')[0]
    const items = [...video.getElementsByTagName('clipitem')]
    expect(items.map((c) => ['start', 'end', 'in', 'out'].map((k) => Number(c.getElementsByTagName(k)[0].textContent)))).toEqual([
      [0, 53, 15, 68],
      [53, 146, 90, 183],
      [146, 221, 210, 285],
    ])
    // The file is defined once and referenced afterwards.
    expect([...doc.getElementsByTagName('file')].filter((f) => f.children.length > 0)).toHaveLength(1)
    expect(doc.getElementsByTagName('marker')).toHaveLength(3)
    expect(doc.getElementsByTagName('pathurl')[0].textContent).toBe('file:///talk%20take%201.mp4')
  })
})

describe('CMX3600 EDL', () => {
  it('matches the golden file', () => {
    golden('talk.edl', toEDL(fixture()))
  })
  it('round-trips through the parser', () => {
    const tl = fixture()
    const back = parseEDL(toEDL(tl), { fps: 30 })
    expect(back.clips.map((c) => [c.sourceIn, c.sourceOut])).toEqual(timelineKept(tl).map((r) => [r.start, r.end]))
    expect(back.clips[0].media).toBe('talk take 1.mp4')
    expect(back.markers.map((m) => m.name)).toEqual(['Intro & "hello"', 'Part two', 'Check this'])
    expect(back.markers.filter((m) => m.chapter)).toHaveLength(2)
    expect(back.warnings).toEqual([])
  })
  it('reads an NLE-style EDL with a 01:00:00:00 start, audio twins and a dissolve', () => {
    const edl = [
      'TITLE: Sequence 01',
      'FCM: NON-DROP FRAME',
      '',
      '001  AX       V     C        00:00:01:00 00:00:03:00 01:00:00:00 01:00:02:00',
      '001  AX       AA    C        00:00:01:00 00:00:03:00 01:00:00:00 01:00:02:00',
      '* FROM CLIP NAME: talk.mp4',
      '002  AX       V     D    010 00:00:05:00 00:00:06:15 01:00:02:00 01:00:03:15',
      '* FROM CLIP NAME: talk.mp4',
      '003  BL       V     C        00:00:00:00 00:00:01:00 01:00:03:15 01:00:04:15',
      '',
    ].join('\r\n')
    const r = parseEDL(edl, { fps: 30 })
    expect(r.name).toBe('Sequence 01')
    expect(r.clips.map((c) => [c.sourceIn, c.sourceOut, c.recordIn])).toEqual([
      [1, 3, 0],
      [5, 6.5, 2],
    ])
  })
})

describe('OpenTimelineIO', () => {
  it('matches the golden file', () => {
    golden('talk.otio', toOTIO(fixture(), { metadata: { note: 'golden' } }))
  })
  it('round-trips clips, markers and captions', () => {
    const tl = fixture()
    const back = parseOTIO(toOTIO(tl))
    expect(back.fps).toBe(30)
    expect(back.clips.map((c) => [c.sourceIn, c.sourceOut])).toEqual(timelineKept(tl).map((r) => [r.start, r.end]))
    expect(back.clips.map((c) => Math.round(c.recordIn * 30))).toEqual(tl.clips.map((c) => c.recIn))
    expect(back.markers).toEqual([
      { time: 0, name: 'Intro & "hello"', chapter: true, note: undefined },
      { time: 4, name: 'Part two', chapter: true, note: undefined },
      { time: 6.5, name: 'Check this', chapter: false, note: undefined },
    ])
    const doc = JSON.parse(toOTIO(tl))
    expect(doc.metadata.chhobicut.captions).toEqual([{ start: 0, end: 1.2, text: 'Hello there' }])
    // Re-import → same edit.
    const plan = planImport(back, 'talk take 1.mp4', 10)
    expect(plan.kept).toEqual(timelineKept(tl).map((r) => ({ start: Math.round(r.start * 1000) / 1000, end: Math.round(r.end * 1000) / 1000 })))
    expect(plan.reordered).toBe(false)
  })
  it('reads Clip.1, gaps, disabled clips and other media', () => {
    const rt = (v: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: 24, value: v })
    const tr = (s: number, d: number) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: rt(s), duration: rt(d) })
    const doc = {
      OTIO_SCHEMA: 'Timeline.1',
      name: 'from resolve',
      tracks: {
        OTIO_SCHEMA: 'Stack.1',
        children: [
          {
            OTIO_SCHEMA: 'Track.1',
            kind: 'Video',
            children: [
              { OTIO_SCHEMA: 'Clip.1', name: 'a', source_range: tr(24, 48), media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'file:///Users/me/Footage/talk.mp4' } },
              { OTIO_SCHEMA: 'Gap.1', source_range: tr(0, 12) },
              { OTIO_SCHEMA: 'Clip.1', name: 'b-roll', source_range: tr(0, 24), media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'file:///Users/me/Footage/broll.mov' } },
              { OTIO_SCHEMA: 'Clip.1', name: 'off', enabled: false, source_range: tr(0, 24), media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'talk.mp4' } },
              { OTIO_SCHEMA: 'Transition.1', name: 'x' },
              { OTIO_SCHEMA: 'Clip.1', name: 'c', source_range: tr(240, 24), media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'file:///Users/me/Footage/talk.mp4' } },
            ],
          },
        ],
      },
    }
    const imp = parseOTIO(JSON.stringify(doc))
    expect(imp.fps).toBe(24)
    expect(imp.clips.map((c) => [c.name, c.recordIn])).toEqual([
      ['a', 0],
      ['b-roll', 2.5],
      ['c', 4.5],
    ])
    expect(imp.warnings.some((w) => /Transition/.test(w))).toBe(true)
    const plan = planImport(imp, 'talk.mp4', 20)
    expect(plan.kept).toEqual([
      { start: 1, end: 3 },
      { start: 10, end: 11 },
    ])
    expect(plan.skippedOtherMedia).toBe(1)
  })
  it('rejects non-OTIO input', () => {
    expect(() => parseOTIO('not json')).toThrow(/invalid JSON/)
    expect(() => parseOTIO('{"OTIO_SCHEMA":"Clip.1"}')).toThrow(/timeline/)
  })
})

describe('parseTimeline / planImport', () => {
  it('sniffs the format by extension and content', () => {
    const tl = fixture()
    expect(parseTimeline('cut.otio', toOTIO(tl)).format).toBe('otio')
    expect(parseTimeline('cut.edl', toEDL(tl)).format).toBe('edl')
    expect(parseTimeline('cut.txt', toEDL(tl)).format).toBe('edl')
    expect(() => parseTimeline('x.bin', 'hello')).toThrow(/Unsupported/)
  })
  it('flags re-ordered and overlapping clips', () => {
    const plan = planImport(
      {
        format: 'otio',
        name: '',
        fps: 30,
        markers: [],
        warnings: [],
        clips: [
          { name: 'a', media: 'v.mp4', sourceIn: 5, sourceOut: 7, recordIn: 0 },
          { name: 'b', media: 'v.mp4', sourceIn: 1, sourceOut: 3, recordIn: 2 },
          { name: 'c', media: 'v.mp4', sourceIn: 2, sourceOut: 4, recordIn: 4 },
        ],
      },
      'v.mp4',
      8,
    )
    expect(plan.reordered).toBe(true)
    expect(plan.overlapping).toBe(true)
    expect(plan.kept).toEqual([
      { start: 1, end: 4 },
      { start: 5, end: 7 },
    ])
    expect(plan.warnings).toHaveLength(2)
  })
})
