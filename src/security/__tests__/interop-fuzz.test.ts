/**
 * Fuzz properties for the NLE timeline importers (OTIO, EDL, FCPXML, Premiere XML), the safe
 * XML reader and the Content Credentials reader: every input either yields a zod-valid result
 * or a controlled error, never a TypeError / RangeError, hang or stack overflow. Our own
 * exports round-trip through their importers.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildTimeline, importedTimelineSchema, parseTimeline, planImport, timelineKept, toEDL, toFCPXML, toOTIO, toXMEML } from '../../interop'
import { parseXml } from '../../interop/xml'
import { findProvenanceBox, readProvenance } from '../../trust/provenance'
import { LIMITS } from '../limits'

const numRuns = Number(process.env.FC_NUM_RUNS) || 150
const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined
const params = { numRuns, ...(seed !== undefined ? { seed } : {}) }
const TIMEOUT = Math.max(20_000, numRuns * 40)

function isControlledError(e: unknown): boolean {
  return e instanceof Error && !(e instanceof TypeError) && !(e instanceof RangeError) && !(e instanceof ReferenceError)
}

function expectControlled<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch (e) {
    if (!isControlledError(e)) throw e
    return undefined
  }
}

const NAMES = ['cut.otio', 'cut.edl', 'cut.fcpxml', 'cut.xml', 'cut.txt', 'cut']

const xmlToken = fc.oneof(
  fc.constantFrom('<fcpxml version="1.10">', '</fcpxml>', '<xmeml version="4">', '</xmeml>', '<resources>', '</resources>', '<sequence format="r1">', '</sequence>', '<spine>', '</spine>'),
  fc.constantFrom('<asset-clip ref="r3" offset="1/30s" start="2s" duration="45/30s"/>', '<gap offset="0s" duration="1s"/>', '<format id="r1" frameDuration="1001/30000s"/>', '<clip offset="0s" duration="1s">', '</clip>'),
  fc.constantFrom('<clipitem>', '</clipitem>', '<in>10</in>', '<out>5</out>', '<start>-1</start>', '<end>99999999999</end>', '<rate><timebase>0</timebase><ntsc>TRUE</ntsc></rate>', '<media><video><track>', '</track></video></media>'),
  fc.constantFrom('<!DOCTYPE x>', '<!DOCTYPE x [<!ENTITY a "b">]>', '<!ENTITY a SYSTEM "file:///etc/passwd">', '&amp;', '&a;', '&#0;', '&#x110000;', '<![CDATA[', ']]>', '<!--', '-->', '<?xml version="1.0"?>'),
  fc.constantFrom('<', '>', '/>', '"', "'", '=', ' ', '\n', '__proto__="x"', 'constructor="y"', 'NaN', 'Infinity', '1e400', '-5'),
  fc.string({ maxLength: 12 }),
)
const xmlLike = fc.array(xmlToken, { maxLength: 80 }).map((p) => p.join(''))

const edlLike = fc
  .array(
    fc.oneof(
      fc.constantFrom('TITLE: x\n', 'FCM: NON-DROP FRAME\n', '* FROM CLIP NAME: a.mp4\n', '* LOC: 01:00:00:00 PURPLE ch\n', '|M:mark |D:1\n'),
      fc
        .tuple(fc.integer({ min: 0, max: 999 }), fc.array(fc.integer({ min: 0, max: 99 }), { minLength: 16, maxLength: 16 }))
        .map(([n, t]) => {
          const tc = (o: number) => t.slice(o, o + 4).map((x) => String(x).padStart(2, '0')).join(':')
          return `${String(n).padStart(3, '0')}  AX       V     C        ${tc(0)} ${tc(4)} ${tc(8)} ${tc(12)}\n`
        }),
      fc.string({ maxLength: 20 }),
    ),
    { maxLength: 40 },
  )
  .map((p) => p.join(''))

const jsonValue = fc.jsonValue({ maxDepth: 6 })
const otioLike = fc.oneof(
  jsonValue.map((v) => JSON.stringify(v)),
  fc
    .record({ OTIO_SCHEMA: fc.constantFrom('Timeline.1', 'SerializableCollection.1'), name: jsonValue, tracks: jsonValue, children: jsonValue, global_start_time: jsonValue })
    .map((v) => JSON.stringify(v)),
  fc
    .array(
      fc.record({
        OTIO_SCHEMA: fc.constantFrom('Clip.2', 'Gap.1', 'Transition.1', 'Stack.1', 'Weird.9'),
        name: jsonValue,
        enabled: fc.oneof(fc.boolean(), jsonValue),
        source_range: fc.oneof(
          jsonValue,
          fc.record({ start_time: fc.record({ value: fc.double(), rate: fc.double() }), duration: fc.record({ value: fc.double(), rate: fc.double() }) }),
        ),
        media_reference: jsonValue,
      }),
      { maxLength: 20 },
    )
    .map((children) =>
      JSON.stringify({ OTIO_SCHEMA: 'Timeline.1', name: 't', tracks: { OTIO_SCHEMA: 'Stack.1', children: [{ OTIO_SCHEMA: 'Track.1', kind: 'Video', children }] } }),
    ),
)

function checkResult(t: ReturnType<typeof parseTimeline> | undefined) {
  if (!t) return
  expect(importedTimelineSchema.safeParse(t).success).toBe(true)
  for (const c of t.clips) {
    expect(Number.isFinite(c.sourceIn) && Number.isFinite(c.sourceOut) && c.sourceOut > c.sourceIn).toBe(true)
    expect(c.sourceOut).toBeLessThanOrEqual(LIMITS.maxTimeSec)
  }
  const plan = planImport(t, 'a.mp4', 60)
  for (const r of plan.kept) expect(r.end > r.start && r.start >= 0 && r.end <= 60).toBe(true)
}

describe('fuzz: timeline importers', () => {
  it(
    'XML-shaped garbage never crashes the FCPXML / Premiere XML importers',
    () => {
      fc.assert(
        fc.property(xmlLike, fc.constantFrom('cut.fcpxml', 'cut.xml'), (text, name) => {
          checkResult(expectControlled(() => parseTimeline(name, text)))
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'EDL-shaped garbage never crashes the EDL importer',
    () => {
      fc.assert(
        fc.property(edlLike, fc.option(fc.double(), { nil: undefined }), (text, fps) => {
          checkResult(expectControlled(() => parseTimeline('cut.edl', text, { fps })))
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'OTIO-shaped JSON never crashes the OTIO importer',
    () => {
      fc.assert(
        fc.property(otioLike, (text) => {
          checkResult(expectControlled(() => parseTimeline('cut.otio', text)))
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'any text under any file name gives a valid timeline or a controlled error',
    () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 400 }), fc.constantFrom(...NAMES), (text, name) => {
          checkResult(expectControlled(() => parseTimeline(name, text)))
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'every export format round-trips through its importer',
    () => {
      const range = fc.tuple(fc.integer({ min: 0, max: 5_000 }), fc.integer({ min: 1, max: 2_000 })).map(([s, d]) => ({ start: s / 10, end: (s + d) / 10 }))
      fc.assert(
        fc.property(fc.array(range, { minLength: 1, maxLength: 12 }), fc.constantFrom(24, 25, 30, 60), fc.constantFrom('fcpxml', 'xmeml', 'otio', 'edl'), (ranges, fps, fmt) => {
          const sorted = [...ranges].sort((a, b) => a.start - b.start)
          const kept: { start: number; end: number }[] = []
          for (const r of sorted) if (!kept.length || r.start > kept[kept.length - 1].end + 0.5) kept.push(r)
          const tl = buildTimeline({ name: 'f', fps, width: 640, height: 360, media: { name: 'a.mp4', duration: 800, width: 640, height: 360, hasVideo: true, hasAudio: true }, kept })
          const text = fmt === 'fcpxml' ? toFCPXML(tl) : fmt === 'xmeml' ? toXMEML(tl) : fmt === 'otio' ? toOTIO(tl) : toEDL(tl)
          const imported = parseTimeline(fmt === 'xmeml' ? 'a.xml' : `a.${fmt}`, text, { fps })
          const got = planImport(imported, 'a.mp4', 800).kept
          const want = timelineKept(tl)
          expect(got.length).toBe(want.length)
          got.forEach((r, i) => {
            expect(Math.abs(r.start - want[i].start)).toBeLessThan(0.002)
            expect(Math.abs(r.end - want[i].end)).toBeLessThan(0.002)
          })
        }),
        { ...params, numRuns: Math.min(numRuns, 300) },
      )
    },
    TIMEOUT,
  )

  it('never expands entities, however deeply they are declared', () => {
    let bomb = '<!DOCTYPE x [<!ENTITY a0 "lol">'
    for (let k = 1; k < 30; k++) bomb += `<!ENTITY a${k} "${`&a${k - 1};`.repeat(10)}">`
    bomb += ']><fcpxml>&a29;</fcpxml>'
    const t0 = Date.now()
    expect(() => parseXml(bomb)).toThrow()
    expect(Date.now() - t0).toBeLessThan(1_000)
  })

  it(
    'deeply nested XML stays bounded',
    () => {
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 5_000 }), (depth) => {
          expectControlled(() => parseXml('<a>'.repeat(depth) + '</a>'.repeat(depth)))
        }),
        { ...params, numRuns: Math.min(numRuns, 50) },
      )
    },
    TIMEOUT,
  )
})

describe('fuzz: Content Credentials reader', () => {
  it(
    'random bytes and hostile sidecars never crash findProvenanceBox / readProvenance',
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.uint8Array({ maxLength: 512 }), fc.option(fc.string({ maxLength: 200 }), { nil: undefined }), async (bytes, sidecar) => {
          expectControlled(() => findProvenanceBox(bytes))
          const res = await readProvenance(bytes, sidecar).catch((e: unknown) => {
            if (!isControlledError(e)) throw e
            return undefined
          })
          if (res) expect(Array.isArray(res.problems)).toBe(true)
        }),
        { ...params, numRuns: Math.min(numRuns, 300) },
      )
    },
    TIMEOUT,
  )
})
