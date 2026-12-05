/**
 * Property-based fuzz tests (fast-check) for every parser that reads untrusted input:
 * SRT/WebVTT captions, ChhobiCut transcript JSON, project files, brand kits, .cube LUTs,
 * localStorage blobs and remote import URLs.
 *
 * Each parser must either return well-formed data or throw one of its own errors. It must never
 * hang, overflow the stack, throw a TypeError/RangeError, or hand back non-finite times.
 *
 * Runs are cheap by default (CI unit job). The scheduled fuzz workflow raises them with
 * FC_NUM_RUNS and pins a seed with FC_SEED when reproducing a failure.
 */
import fc from 'fast-check'
import { beforeEach, describe, expect, it } from 'vitest'
import { importTranscript, parseCues, parseTimestamp, stripTags, cuesToWords } from '../../captions/parse'
import { parseKitFile } from '../../captions/brand-kits'
import { fromJSON, toJSON } from '../../engine/exporters'
import type { Transcript } from '../../engine'
import { LutParseError, parseCube } from '../../motion/lut'
import { migrateProjectFile, parseProjectFile, ProjectFileError, serializeProject } from '../../nle/serialize'
import { createProject } from '../../state/project'
import { loadSavedBrand } from '../../state/brand'
import { InputLimitError, LIMITS } from '../limits'
import { checkImportUrl, ImportUrlError, isAllowedImportUrl, REMOTE_IMPORT_HOSTS } from '../url'

const numRuns = Number(process.env.FC_NUM_RUNS) || 150
const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined
const params = { numRuns, ...(seed !== undefined ? { seed } : {}) }
const TIMEOUT = Math.max(20_000, numRuns * 40)

/** A failure we accept from a parser: its own error type, never a JS engine fault. */
function isControlledError(e: unknown): boolean {
  return e instanceof Error && !(e instanceof TypeError) && !(e instanceof RangeError) && !(e instanceof ReferenceError)
}

function expectControlled(fn: () => unknown): unknown {
  try {
    return fn()
  } catch (e) {
    if (!isControlledError(e)) throw e
    return undefined
  }
}

const finiteTime = (x: number) => Number.isFinite(x) && x >= 0 && x <= LIMITS.maxTimeSec

// Text that looks a bit like subtitles so the fuzzer reaches deep branches quickly.
const subtitleToken = fc.oneof(
  fc.string(),
  fc.constantFrom('-->', ' --> ', '\n', '\n\n', '\r\n', 'WEBVTT', '00:00:01,000', '00:01.5', '99:99:99,999', '1:2:3', '<b>', '</i>', '<c.red>', '{\\an8}', '&amp;', '&lt;', '&#x26;', '&#0;', '&#1114112;', '&#xD800;', '\uFEFF', '<'),
  fc.integer({ min: 0, max: 1e9 }).map(String),
)
const subtitleLike = fc.array(subtitleToken, { maxLength: 60 }).map((parts) => parts.join(''))

const two = (n: number) => String(n).padStart(2, '0')

describe('fuzz: SRT / WebVTT', () => {
  it(
    'parseTimestamp returns a bounded finite number or throws',
    () => {
      fc.assert(
        fc.property(fc.oneof(fc.string(), subtitleLike), (s) => {
          const r = expectControlled(() => parseTimestamp(s))
          if (r !== undefined) expect(finiteTime(r as number)).toBe(true)
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'parseTimestamp round-trips formatted times',
    () => {
      fc.assert(
        fc.property(fc.integer({ min: 0, max: 99 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 0, max: 999 }), fc.boolean(), (h, m, s, ms, comma) => {
          const ts = `${two(h)}:${two(m)}:${two(s)}${comma ? ',' : '.'}${String(ms).padStart(3, '0')}`
          expect(parseTimestamp(ts)).toBeCloseTo(h * 3600 + m * 60 + s + ms / 1000, 6)
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'parseCues never crashes and only returns sane cues',
    () => {
      fc.assert(
        fc.property(fc.oneof(subtitleLike, fc.string({ unit: 'grapheme', maxLength: 400 })), (text) => {
          const cues = expectControlled(() => parseCues(text)) as ReturnType<typeof parseCues> | undefined
          if (!cues) return
          for (const c of cues) {
            expect(finiteTime(c.start) && finiteTime(c.end)).toBe(true)
            expect(c.end).toBeGreaterThan(c.start)
            expect(c.text.length).toBeGreaterThan(0)
            expect(c.text.length).toBeLessThanOrEqual(LIMITS.cueTextChars)
          }
          const words = cuesToWords(cues)
          for (const w of words) expect(Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start).toBe(true)
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'parses every well-formed generated SRT cue back',
    () => {
      const cue = fc.record({
        start: fc.integer({ min: 0, max: 3_600_000 }),
        len: fc.integer({ min: 1, max: 60_000 }),
        text: fc.string({ minLength: 1, maxLength: 60 }).filter((t) => /\S/.test(stripTags(t)) && !t.includes('-->')),
      })
      const fmt = (ms: number) => `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`
      fc.assert(
        fc.property(fc.array(cue, { minLength: 1, maxLength: 20 }), (list) => {
          const srt = list.map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.start + c.len)}\n${c.text.replace(/\n{2,}|\r/g, ' ')}`).join('\n\n')
          const cues = parseCues(srt)
          expect(cues.length).toBe(list.length)
          cues.forEach((c, i) => expect(c.start).toBeCloseTo(list[i].start / 1000, 6))
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'stripTags never lets markup through',
    () => {
      fc.assert(
        fc.property(subtitleLike.filter((s) => !s.includes('&')), (s) => {
          expect(stripTags(s)).not.toContain('<')
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it('refuses caption files over the size limit', () => {
    expect(() => parseCues('x'.repeat(LIMITS.subtitleChars + 1))).toThrow(InputLimitError)
  })
})

// ── transcript JSON ──

const wordArb = fc
  .record({
    text: fc.string({ maxLength: 20 }),
    start: fc.double({ min: 0, max: 10_000, noNaN: true }),
    len: fc.double({ min: 0, max: 10, noNaN: true }),
  })
  .map((w) => ({ text: w.text, start: w.start, end: w.start + w.len }))
const transcriptArb: fc.Arbitrary<Transcript> = fc
  .record({ language: fc.constantFrom('en', 'bn', 'hi', 'zh', 'pt-BR'), words: fc.array(wordArb, { maxLength: 30 }), durationSec: fc.double({ min: 0, max: 20_000, noNaN: true }) })
  .map((t) => ({ ...t, words: t.words.map((w, i) => ({ id: `w${i}`, ...w })) }))

describe('fuzz: transcript JSON', () => {
  it(
    'fromJSON on arbitrary JSON values returns valid data or throws',
    () => {
      const shaped = fc.record({ transcript: fc.record({ language: fc.anything(), words: fc.array(fc.dictionary(fc.constantFrom('id', 'text', 'start', 'end', 'confidence', 'isFiller', '__proto__'), fc.anything())), durationSec: fc.anything() }, { requiredKeys: [] }) }, { requiredKeys: [] })
      fc.assert(
        fc.property(fc.oneof(fc.json(), fc.string(), shaped.map((x) => JSON.stringify(x))), (text) => {
          const doc = expectControlled(() => fromJSON(text)) as ReturnType<typeof fromJSON> | undefined
          if (!doc) return
          for (const w of doc.transcript.words) {
            expect(finiteTime(w.start) && finiteTime(w.end) && w.end >= w.start).toBe(true)
            expect(typeof w.text).toBe('string')
          }
          expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false)
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'toJSON → fromJSON round-trips',
    () => {
      fc.assert(
        fc.property(transcriptArb, (t) => {
          const back = fromJSON(toJSON(t)).transcript
          expect(back.words.map((w) => [w.id, w.text])).toEqual(t.words.map((w) => [w.id, w.text]))
          expect(back.language).toBe(t.language)
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'importTranscript never crashes for any file name and content',
    () => {
      fc.assert(
        fc.property(fc.constantFrom('a.srt', 'a.vtt', 'a.json', 'A.JSON', 'x'), fc.oneof(subtitleLike, fc.json()), fc.double({ min: 0, max: 1e5, noNaN: true }), (name, content, dur) => {
          const t = expectControlled(() => importTranscript(name, content, dur)) as Transcript | undefined
          if (t) expect(Number.isFinite(t.durationSec)).toBe(true)
        }),
        params,
      )
    },
    TIMEOUT,
  )
})

// ── project file ──

describe('fuzz: project file', () => {
  const base = JSON.parse(serializeProject(createProject({ name: 'a.mp4', type: 'video/mp4', size: 1, width: 1920, height: 1080, duration: 12 }) as unknown as Record<string, unknown>)) as Record<string, unknown>

  /** Replace the value at a random path inside `obj` with `value`. */
  function mutate(obj: unknown, picks: number[], value: unknown): unknown {
    if (!picks.length || obj === null || typeof obj !== 'object') return value
    const clone: Record<string, unknown> | unknown[] = Array.isArray(obj) ? [...obj] : { ...(obj as Record<string, unknown>) }
    const keys = Object.keys(clone)
    if (!keys.length) return value
    const k = keys[picks[0] % keys.length]
    ;(clone as Record<string, unknown>)[k] = mutate((clone as Record<string, unknown>)[k], picks.slice(1), value)
    return clone
  }

  it(
    'parseProjectFile only ever throws ProjectFileError',
    () => {
      fc.assert(
        fc.property(fc.oneof(fc.string(), fc.json()), (text) => {
          try {
            parseProjectFile(text)
          } catch (e) {
            expect(e).toBeInstanceOf(ProjectFileError)
          }
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'mutated valid projects are accepted whole or refused with ProjectFileError',
    () => {
      const value = fc.oneof(fc.anything(), fc.constantFrom(NaN, Infinity, -1, 1e308, '', '<img src=x onerror=alert(1)>', null, [], {}))
      fc.assert(
        fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 8 }), value, (picks, v) => {
          try {
            const file = migrateProjectFile(mutate(base, picks, v))
            // Whatever was accepted serialises and parses back identically.
            const text = serializeProject(file.project as unknown as Record<string, unknown>)
            expect(serializeProject(parseProjectFile(text).project as unknown as Record<string, unknown>)).toBe(text)
          } catch (e) {
            expect(e).toBeInstanceOf(ProjectFileError)
          }
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it('refuses project files over the size limit', () => {
    expect(() => parseProjectFile(' '.repeat(LIMITS.projectChars + 1))).toThrow(ProjectFileError)
  })
})

// ── brand kits, LUTs, storage ──

describe('fuzz: brand kits, LUTs and stored settings', () => {
  beforeEach(() => localStorage.clear())

  it(
    'parseKitFile never throws',
    () => {
      const kitish = fc.record({ kind: fc.constantFrom('chhobicut.brand-kit', 'opencaptions.brand-kit', 'x'), kits: fc.array(fc.record({ name: fc.anything(), brand: fc.object(), fonts: fc.anything() }, { requiredKeys: [] })) }, { requiredKeys: [] })
      fc.assert(
        fc.property(fc.oneof(fc.json(), fc.string(), kitish.map((k) => JSON.stringify(k))), (text) => {
          const r = parseKitFile(text)
          expect(typeof r.ok).toBe('boolean')
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'parseCube returns a well-formed LUT or throws LutParseError',
    () => {
      const line = fc.oneof(fc.string(), fc.constantFrom('LUT_3D_SIZE 2', 'LUT_3D_SIZE 65', 'LUT_3D_SIZE 1e9', 'LUT_1D_SIZE 2', 'TITLE "x"', 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1', 'DOMAIN_MAX 0 0 0', '0 0 0', '1 1 1', 'NaN 0 0', '# c'))
      fc.assert(
        fc.property(fc.array(line, { maxLength: 40 }), (lines) => {
          try {
            const lut = parseCube(lines.join('\n'))
            expect(lut.data.length).toBe(lut.size ** 3 * 3)
            expect(Array.from(lut.data).every(Number.isFinite)).toBe(true)
          } catch (e) {
            expect(e).toBeInstanceOf(LutParseError)
          }
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it(
    'loadSavedBrand survives any stored value',
    () => {
      fc.assert(
        fc.property(fc.oneof(fc.json(), fc.string()), (raw) => {
          localStorage.setItem('oc:brand-kit', raw)
          const b = loadSavedBrand()
          if (b) expect(typeof b).toBe('object')
        }),
        params,
      )
    },
    TIMEOUT,
  )
})

// ── remote import URLs ──

describe('fuzz: import URL allowlist', () => {
  const policy = { origin: 'https://aniruddhaadak80.github.io' }

  it(
    'only https URLs on the allowlist (or same-origin) pass',
    () => {
      fc.assert(
        fc.property(fc.oneof(fc.webUrl({ withQueryParameters: true, withFragments: true }), fc.string()), (raw) => {
          try {
            const u = checkImportUrl(raw, policy)
            const same = u.origin === policy.origin
            expect(same || (u.protocol === 'https:' && REMOTE_IMPORT_HOSTS.includes(u.hostname))).toBe(true)
            expect(u.username + u.password).toBe('')
          } catch (e) {
            expect(e).toBeInstanceOf(ImportUrlError)
          }
        }),
        params,
      )
    },
    TIMEOUT,
  )

  it('refuses private, credentialed, non-https and look-alike hosts', () => {
    for (const bad of [
      'http://huggingface.co/x',
      'https://user:pw@huggingface.co/x',
      'https://huggingface.co.evil.com/x',
      'https://127.0.0.1/x',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/x',
      'https://localhost/x',
      'javascript:alert(1)',
      'data:text/plain,hi',
      'file:///etc/passwd',
      'https://huggingface.co:8443/x',
      'https:\\\\evil.com',
      'https://evil.com\u0000.huggingface.co/',
    ])
      expect(isAllowedImportUrl(bad, policy), bad).toBe(false)
    expect(isAllowedImportUrl('https://huggingface.co/datasets/x/resolve/main/a.srt', policy)).toBe(true)
    expect(isAllowedImportUrl('/ChhobiCut/sample/sample.json', policy)).toBe(true)
  })
})
