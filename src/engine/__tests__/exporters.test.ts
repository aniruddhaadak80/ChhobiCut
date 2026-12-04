import { describe, expect, it } from 'vitest'
import { formatAssTime, formatTimestamp, fromJSON, hexToAssColor, toASS, toJSON, toSRT, toVTT } from '../exporters'
import { regroupWords } from '../regroup'
import type { Transcript } from '../types'
import { words } from './helpers'

const tr: Transcript = { language: 'en', durationSec: 4, words: words('Hello@0.5-0.9 big@1-1.2 world.@1.3-1.8 <ok>@2.5-3') }

describe('timestamps', () => {
  it('formats SRT/VTT and ASS times', () => {
    expect(formatTimestamp(3661.5)).toBe('01:01:01,500')
    expect(formatTimestamp(0.0004, '.')).toBe('00:00:00.000')
    expect(formatTimestamp(59.9996)).toBe('00:01:00,000')
    expect(formatAssTime(3661.537)).toBe('1:01:01.54')
  })
  it('converts colours to ASS BGR', () => {
    expect(hexToAssColor('#FFD400')).toBe('&H0000D4FF')
    expect(hexToAssColor('#11223380')).toBe('&H7F332211')
  })
})

describe('toSRT', () => {
  it('writes numbered cues', () => {
    expect(toSRT(tr)).toBe(
      '1\n00:00:00,500 --> 00:00:01,800\nHello big world.\n\n2\n00:00:02,500 --> 00:00:03,000\n<ok>\n',
    )
  })
  it('accepts pre-grouped pages', () => {
    const pages = regroupWords(tr.words, { maxWordsPerLine: 1 })
    expect(toSRT(pages).split('\n\n')).toHaveLength(4)
  })
})

describe('toVTT', () => {
  it('writes a header and escapes markup', () => {
    const vtt = toVTT(tr)
    expect(vtt.startsWith('WEBVTT\n\n00:00:00.500 --> 00:00:01.800\nHello big world.')).toBe(true)
    expect(vtt).toContain('&lt;ok&gt;')
  })
  it('adds inline word timestamps', () => {
    expect(toVTT(tr, { wordTimestamps: true })).toContain('Hello <00:00:01.000>big <00:00:01.300>world.')
  })
})

describe('toASS', () => {
  const ass = toASS(tr)
  it('has a 9:16 script header and style', () => {
    expect(ass).toContain('PlayResX: 1080')
    expect(ass).toContain('PlayResY: 1920')
    expect(ass).toMatch(/Style: Default,Montserrat,86,&H0000D4FF,&H00FFFFFF,/)
  })
  it('emits per-word karaoke tags whose durations cover the cue', () => {
    const line = ass.split('\n').find((l) => l.startsWith('Dialogue'))!
    expect(line).toBe('Dialogue: 0,0:00:00.50,0:00:01.80,Default,,0,0,0,,{\\k50}Hello {\\k30}big {\\k50}world.')
    const total = [...line.matchAll(/\\k(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0)
    expect(total).toBe(130)
  })
  it('escapes braces and supports \\kf / uppercase / no karaoke', () => {
    expect(toASS({ ...tr, words: words('{x}@0-1') }, { karaoke: 'kf', uppercase: true })).toContain('{\\kf100}(X)')
    expect(toASS(tr, { karaoke: 'none' })).toContain(',,Hello big world.')
  })
})

describe('toJSON', () => {
  it('round-trips', () => {
    const pages = regroupWords(tr.words)
    const doc = fromJSON(toJSON(tr, pages))
    expect(doc.transcript).toEqual(tr)
    expect(doc.pages).toHaveLength(pages.length)
    expect(() => fromJSON('{}')).toThrow()
  })
})
