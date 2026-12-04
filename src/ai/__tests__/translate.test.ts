import { describe, expect, it } from 'vitest'
import {
  buildSubCues,
  cueAt,
  makeTimeMap,
  pickTranslationModel,
  retimeTranslation,
  tokenizeTranslation,
  translationSegments,
} from '../translate'
import { say, script } from './helpers'

describe('pickTranslationModel', () => {
  it('prefers a small direct Opus-MT pair', () => {
    expect(pickTranslationModel('en', 'es')).toEqual({ kind: 'opus', id: 'Xenova/opus-mt-en-es', sizeMB: 113 })
    expect(pickTranslationModel('hi', 'en')?.kind).toBe('opus')
  })
  it('falls back to NLLB-200 with FLORES codes', () => {
    expect(pickTranslationModel('en', 'bn')).toMatchObject({ kind: 'nllb', src: 'eng_Latn', tgt: 'ben_Beng' })
    expect(pickTranslationModel('bn', 'hi')).toMatchObject({ kind: 'nllb', src: 'ben_Beng', tgt: 'hin_Deva' })
  })
  it('returns null for same or unknown languages', () => {
    expect(pickTranslationModel('en', 'en')).toBeNull()
    expect(pickTranslationModel('xx', 'en')).toBeNull()
  })
})

describe('tokenizeTranslation', () => {
  it('splits spaced scripts on whitespace', () => {
    expect(tokenizeTranslation('  Hola   mundo bonito ', 'es')).toEqual(['Hola', 'mundo', 'bonito'])
  })
  it('chunks CJK and keeps punctuation attached', () => {
    const t = tokenizeTranslation('你好世界。我们走吧', 'zh')
    expect(t.join('')).toBe('你好世界。我们走吧')
    expect(t.every((x) => Array.from(x).length <= 3)).toBe(true)
    expect(t.some((x) => /^[。]/.test(x))).toBe(false)
  })
})

describe('retimeTranslation', () => {
  const src = say('this is a simple test sentence', 10, 2)

  it('keeps tokens inside the segment, monotonic and gap-free', () => {
    const out = retimeTranslation(src, 'esto es una prueba muy sencilla de verdad', { targetLang: 'es', idPrefix: 't' })
    expect(out.map((w) => w.text).join(' ')).toBe('esto es una prueba muy sencilla de verdad')
    expect(out[0].start).toBeCloseTo(src[0].start)
    expect(out[out.length - 1].end).toBeCloseTo(src[src.length - 1].end)
    for (let i = 0; i < out.length; i++) {
      expect(out[i].end).toBeGreaterThanOrEqual(out[i].start)
      if (i) expect(out[i].start).toBeCloseTo(out[i - 1].end, 6)
    }
    expect(new Set(out.map((w) => w.id)).size).toBe(out.length)
  })

  it('distributes time proportionally to token length', () => {
    const one = [{ text: 'aaaaaaaaaa', start: 0, end: 10 }]
    const out = retimeTranslation(one, 'abc abcdefg', { targetLang: 'en', idPrefix: 'x' })
    // weights 4 and 8 → first token gets a third of the time.
    expect(out[0].end).toBeCloseTo(10 / 3, 5)
    expect(out[1].end).toBeCloseTo(10)
  })

  it('respects pauses inside the source segment', () => {
    const gappy = [
      { text: 'hello', start: 0, end: 1 },
      { text: 'world', start: 5, end: 6 },
    ]
    const map = makeTimeMap(gappy)
    expect(map(0)).toBe(0)
    expect(map(0.5)).toBeCloseTo(1)
    expect(map(0.75)).toBeCloseTo(5.5)
    const out = retimeTranslation(gappy, 'hola mundo', { targetLang: 'es', idPrefix: 'g' })
    // No token boundary falls inside the 4 s pause; the second token spans it.
    for (const w of out) for (const t of [w.start, w.end]) expect(t <= 1 || t >= 5).toBe(true)
    expect(out[0].end).toBeCloseTo(10 / 11, 5)
    expect(out[1].end).toBeCloseTo(6)
  })

  it('handles empty input', () => {
    expect(retimeTranslation([], 'x', { targetLang: 'en', idPrefix: 'e' })).toEqual([])
    expect(retimeTranslation(src, '   ', { targetLang: 'en', idPrefix: 'e' })).toEqual([])
  })
})

describe('segments and bilingual cues', () => {
  it('splits by punctuation and caps segment length', () => {
    const words = script(['One two three.', 'Four five six seven?'])
    expect(translationSegments(words, 'en').map((s) => s.text)).toEqual(['One two three.', 'Four five six seven?'])
    const long = say(Array(60).fill('word').join(' '), 0)
    expect(translationSegments(long, 'en').every((s) => s.to - s.from <= 24)).toBe(true)
  })
  it('builds cues and finds the active one', () => {
    const cues = buildSubCues(
      [
        { start: 0, end: 2 },
        { start: 3, end: 5 },
        { start: 6, end: 7 },
      ],
      ['Hola.', '  ', 'Adiós.'],
    )
    expect(cues.map((c) => c.text)).toEqual(['Hola.', 'Adiós.'])
    expect(cueAt(cues, 1)?.text).toBe('Hola.')
    expect(cueAt(cues, 2.2)?.text).toBe('Hola.')
    expect(cueAt(cues, 4)).toBeNull()
    expect(cueAt(cues, 6.5)?.text).toBe('Adiós.')
    expect(cueAt(cues, -1)).toBeNull()
  })
})
