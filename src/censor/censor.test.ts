import { describe, expect, it } from 'vitest'
import { applyCensorAudio, audioEffect, BLEEP_HZ, censoredIds, censorOf, censorRanges, isProfane, maskCaptionWords, maskWord } from './index'
import type { EditorWord } from '../timeline/edit'

const w = (id: string, text: string, start: number, end: number): EditorWord => ({ id, text, start, end, confidence: 1, isFiller: false })

describe('profanity detection', () => {
  it('catches English stems, inflections, punctuation and starred spellings', () => {
    for (const x of ['fuck', 'Fucking!', 'motherfucker,', 'shit.', 'bullshit', 'BITCH', 'asshole', 'f*ck', 'sh!t', 'wtf', 'damn'])
      expect(isProfane(x), x).toBe(true)
  })
  it('catches common Hindi and Bengali abuse in native script and romanised', () => {
    for (const x of ['chutiya', 'madarchod', 'bhenchod', 'चूतिया', 'मादरचोद', 'भेनचोद', 'হারামজাদা', 'বোকাচোদা', 'খানকি', 'bokachoda', 'khanki']) expect(isProfane(x), x).toBe(true)
  })
  it('leaves clean words alone (no Scunthorpe problem)', () => {
    for (const x of ['class', 'assistant', 'passion', 'cocktail', 'Dickens', 'shiitake', 'hello', 'চুড়ি', 'chudiyan', 'गुदाम', 'গুদাম', 'niggle', 'scrap', 'assess', ''])
      expect(isProfane(x), x).toBe(false)
  })
})

describe('caption masking', () => {
  it('keeps the first and last letter and punctuation', () => {
    expect(maskWord('fuck')).toBe('f**k')
    expect(maskWord('Fucking!')).toBe('F*****g!')
    expect(maskWord('shit,')).toBe('s**t,')
    expect(maskWord('ass')).toBe('a**')
    expect(maskWord('"wtf?"')).toBe('"w**?"')
  })
  it('masks whole grapheme clusters in Indic scripts (no dangling vowel signs)', () => {
    const m = maskWord('चूतिया')
    expect(m.startsWith('चू')).toBe(true)
    expect(m).toMatch(/\*/)
    expect(m).not.toMatch(/\*[\u093E-\u094D]/)
  })
  it('masks only in asterisk / both modes', () => {
    const words = [w('a', 'hello', 0, 1), w('b', 'shit', 1, 2)]
    const ids = new Set(['b'])
    expect(maskCaptionWords(words, ids, 'asterisk').map((x) => x.text)).toEqual(['hello', 's**t'])
    expect(maskCaptionWords(words, ids, 'both')[1].text).toBe('s**t')
    expect(maskCaptionWords(words, ids, 'bleep')[1].text).toBe('shit')
    expect(maskCaptionWords(words, ids, 'mute')).toBe(words)
  })
})

describe('censored set and overrides', () => {
  const words = [w('a', 'what', 0, 0.4), w('b', 'the', 0.4, 0.6), w('c', 'fuck', 0.6, 1), w('d', 'dang', 1, 1.4)]
  it('is empty while the censor is off', () => {
    expect(censoredIds(words, censorOf({})).size).toBe(0)
    expect(censorOf({}).mode).toBe('both')
  })
  it('auto-detects, and per-word overrides force a word on or off', () => {
    const on = censorOf({ censor: { enabled: true, mode: 'bleep', overrides: {} } })
    expect([...censoredIds(words, on)]).toEqual(['c'])
    const o = censorOf({ censor: { enabled: true, mode: 'bleep', overrides: { c: false, d: true } } })
    expect([...censoredIds(words, o)]).toEqual(['d'])
  })
  it('merges adjacent spans and has no audio ranges in asterisk mode', () => {
    const ids = new Set(['c', 'd'])
    expect(censorRanges(words, ids, 'bleep')).toEqual([{ start: 0.6, end: 1.4 }])
    expect(censorRanges(words, ids, 'asterisk')).toEqual([])
    expect(audioEffect('both')).toBe('bleep')
    expect(audioEffect('mute')).toBe('mute')
    expect(audioEffect('asterisk')).toBeNull()
  })
})

describe('censor audio', () => {
  const sr = 48000
  const speech = () => {
    const ch = new Float32Array(sr)
    for (let i = 0; i < ch.length; i++) ch[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr)
    return ch
  }
  /** Energy of a frequency in a segment (Goertzel). */
  const power = (x: Float32Array, a: number, b: number, hz: number) => {
    const k = (2 * Math.PI * hz) / sr
    let s1 = 0
    let s2 = 0
    for (let i = a; i < b; i++) {
      const s = x[i] + 2 * Math.cos(k) * s1 - s2
      s2 = s1
      s1 = s
    }
    return (s1 * s1 + s2 * s2 - 2 * Math.cos(k) * s1 * s2) / (b - a) ** 2
  }
  it('mute silences the span with short ramps and leaves the rest untouched', () => {
    const src = speech()
    const [out] = applyCensorAudio([src], sr, [{ start: 0.25, end: 0.5 }], 'mute')
    expect(out).not.toBe(src)
    expect(Math.max(...out.subarray(0.26 * sr, 0.49 * sr).map(Math.abs))).toBe(0)
    expect(out[0.1 * sr]).toBe(src[0.1 * sr])
    expect(out[0.8 * sr]).toBe(src[0.8 * sr])
    // the input is not modified
    expect(src[0.3 * sr]).not.toBe(0)
  })
  it('bleep replaces the speech with a 1 kHz tone', () => {
    const [out] = applyCensorAudio([speech()], sr, [{ start: 0.25, end: 0.5 }], 'bleep')
    const a = 0.27 * sr
    const b = 0.48 * sr
    expect(power(out, a, b, BLEEP_HZ)).toBeGreaterThan(50 * power(out, a, b, 220))
    expect(Math.max(...out.subarray(a, b).map(Math.abs))).toBeLessThan(0.4)
    // outside the span: still the speech
    const c = 0.6 * sr
    expect(power(out, c, c + 4800, 220)).toBeGreaterThan(50 * power(out, c, c + 4800, BLEEP_HZ))
  })
  it('does nothing without ranges or effect', () => {
    const src = speech()
    expect(applyCensorAudio([src], sr, [], 'bleep')[0]).toBe(src)
    expect(applyCensorAudio([src], sr, [{ start: 0, end: 1 }], null)[0]).toBe(src)
  })
})
