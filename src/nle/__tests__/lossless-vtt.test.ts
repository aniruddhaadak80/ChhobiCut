import { describe, expect, it } from 'vitest'
import { chaptersToVtt, vttCueText } from '../lossless'

describe('WebVTT chapter cue text', () => {
  it('replaces the cue arrow and line breaks so a title cannot break the cue', () => {
    expect(vttCueText('Intro --> Part 1')).toBe('Intro → Part 1')
    expect(vttCueText('a\r\nb\nc\rd')).toBe('a b c d')
    expect(vttCueText('a ---> b')).toBe('a -→ b')
    expect(vttCueText('বাংলা অধ্যায়')).toBe('বাংলা অধ্যায়')
  })

  it('writes one single-line cue per chapter', () => {
    const vtt = chaptersToVtt([{ start: 0, end: 5, title: 'One\n\nTwo --> 3' }])
    expect(vtt.startsWith('WEBVTT\n\n1\n')).toBe(true)
    expect(vtt).toContain('\nOne  Two → 3\n')
    expect(vtt.split('-->').length - 1).toBe(1)
  })
})
