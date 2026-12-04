import { describe, expect, it } from 'vitest'
import type { Word } from '../../engine/types'
import { buildChapters, chaptersToFFMetadata, chaptersToVTT, chaptersToYoutube, formatChapters, isYoutubeValid, youtubeTime } from '../chapters'

/** One sentence every `every` seconds for `dur` seconds. */
function talk(dur: number, every = 6): Word[] {
  const words: Word[] = []
  let n = 0
  for (let t = 0; t + 3 < dur; t += every) {
    const sentence = `Topic number ${++n} is about this.`.split(' ')
    sentence.forEach((text, i) => words.push({ id: `w${words.length}`, text, start: t + i * 0.4, end: t + i * 0.4 + 0.3 }))
  }
  return words
}

describe('chapters', () => {
  it('starts at 0, keeps every chapter ≥ 10 s and covers the whole edit', () => {
    const ch = buildChapters(talk(300), 300)
    expect(ch[0].start).toBe(0)
    expect(ch[ch.length - 1].end).toBe(300)
    for (let i = 1; i < ch.length; i++) expect(ch[i].start).toBe(ch[i - 1].end)
    expect(ch.every((c) => c.end - c.start >= 10)).toBe(true)
    expect(ch.length).toBeGreaterThanOrEqual(3)
    expect(isYoutubeValid(ch)).toBe(true)
    expect(ch[0].title).toBe('Topic number 1 is about this')
  })
  it('gives a single chapter for short clips and nothing without words', () => {
    expect(buildChapters(talk(20), 20)).toHaveLength(1)
    expect(buildChapters([], 20)).toEqual([])
    expect(isYoutubeValid(buildChapters(talk(20), 20))).toBe(false)
  })
  it('formats YouTube, WebVTT and FFMETADATA', () => {
    const ch = [
      { start: 0, end: 75, title: 'Intro' },
      { start: 75, end: 3725, title: 'A = b; #1' },
    ]
    expect(youtubeTime(3725)).toBe('1:02:05')
    expect(chaptersToYoutube(ch)).toBe('0:00 Intro\n1:15 A = b; #1\n')
    expect(chaptersToVTT(ch)).toContain('00:01:15.000 --> 01:02:05.000\nA = b; #1')
    const ff = chaptersToFFMetadata(ch, 'My talk')
    expect(ff.startsWith(';FFMETADATA1\ntitle=My talk\n')).toBe(true)
    expect(ff).toContain('START=75000\nEND=3725000\ntitle=A \\= b\\; \\#1')
    expect(JSON.parse(formatChapters(ch, 'json').text).chapters).toEqual(ch)
  })
})
