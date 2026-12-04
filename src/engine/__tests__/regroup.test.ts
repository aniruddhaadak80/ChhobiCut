import { describe, expect, it } from 'vitest'
import { regroupWords } from '../regroup'
import { words } from './helpers'

describe('regroupWords', () => {
  it('respects maxWordsPerLine', () => {
    const pages = regroupWords(words('one two three four five six seven'), { maxWordsPerLine: 3, maxCharsPerLine: 99 })
    expect(pages.map((p) => p.text)).toEqual(['one two three', 'four five six', 'seven'])
    expect(pages[0].start).toBe(0)
    expect(pages[0].end).toBeCloseTo(1.1)
  })

  it('respects maxCharsPerLine', () => {
    const pages = regroupWords(words('extraordinary things happen daily'), { maxWordsPerLine: 9, maxCharsPerLine: 16 })
    expect(pages.map((p) => p.text)).toEqual(['extraordinary', 'things happen', 'daily'])
  })

  it('respects maxLineDurationSec', () => {
    const pages = regroupWords(words('a@0-1 b@1-2 c@2-3 d@3-4'), { maxWordsPerLine: 9, maxLineDurationSec: 2 })
    expect(pages.map((p) => p.text)).toEqual(['a b', 'c d'])
  })

  it('breaks on long pauses and sentence ends', () => {
    const pages = regroupWords(words('Hi.@0-0.3 there@0.4-0.6 friend@2-2.3 ok@2.4-2.6'), { maxWordsPerLine: 9 })
    expect(pages.map((p) => p.text)).toEqual(['Hi.', 'there', 'friend ok'])
  })

  it('builds multi-line pages without crossing hard breaks', () => {
    const pages = regroupWords(words('a b c d e f g. h i'), { maxWordsPerLine: 2, linesPerPage: 2 })
    expect(pages.map((p) => p.text)).toEqual(['a b\nc d', 'e f\ng.', 'h i'])
    expect(pages[0].lines).toHaveLength(2)
    expect(pages[0].words).toHaveLength(4)
  })

  it('can drop fillers and joins CJK without spaces', () => {
    const ws = words('we um won').map((w) => ({ ...w, isFiller: w.text === 'um' }))
    expect(regroupWords(ws, { dropFillers: true })[0].text).toBe('we won')
    expect(regroupWords(words('你 好 世 界'), { language: 'zh', maxWordsPerLine: 9 })[0].text).toBe('你好世界')
  })

  it('returns [] for no words', () => {
    expect(regroupWords([])).toEqual([])
  })
})
