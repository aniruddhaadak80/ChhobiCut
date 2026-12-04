import { describe, expect, it } from 'vitest'
import { cuesToWords, importTranscript, parseCues, parseTimestamp, stripTags } from './parse'

describe('subtitle import', () => {
  it('parses timestamps', () => {
    expect(parseTimestamp('00:01:02,345')).toBeCloseTo(62.345)
    expect(parseTimestamp('01:02.5')).toBeCloseTo(62.5)
  })
  it('parses SRT and VTT cues', () => {
    const srt = '1\n00:00:00,000 --> 00:00:01,000\nHello <b>there</b>\n\n2\n00:00:01,500 --> 00:00:02,000\nfriend\n'
    expect(parseCues(srt)).toEqual([
      { start: 0, end: 1, text: 'Hello there' },
      { start: 1.5, end: 2, text: 'friend' },
    ])
    const vtt = 'WEBVTT\n\n00:00.000 --> 00:01.000 align:center\nHi all\n'
    expect(parseCues(vtt)[0].text).toBe('Hi all')
  })
  it('spreads words over cue time', () => {
    const w = cuesToWords([{ start: 0, end: 1, text: 'a bb' }])
    expect(w).toHaveLength(2)
    expect(w[0].start).toBe(0)
    expect(w[1].end).toBeCloseTo(1)
    expect(w[1].start).toBeGreaterThan(w[0].start)
  })
  it('imports a transcript', () => {
    const t = importTranscript('x.srt', '1\n00:00:00,000 --> 00:00:01,000\nHello world\n', 5)
    expect(t.words.map((w) => w.text)).toEqual(['Hello', 'world'])
    expect(t.durationSec).toBe(5)
  })
})

describe('stripTags', () => {
  it('removes markup and ASS override blocks', () => {
    expect(stripTags('<i>hi</i> {\\an8}there <c.yellow>you</c>')).toBe('hi there you')
  })
  it('decodes each entity exactly once', () => {
    expect(stripTags('Tom &amp; Jerry')).toBe('Tom & Jerry')
    expect(stripTags('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;')
    expect(stripTags('&lt;3 &#38; &#x26; &quot;q&quot; &unknown; & alone')).toBe('<3 & & "q" &unknown; & alone')
  })
  it('leaves no tag behind, nested or unterminated', () => {
    expect(stripTags('<scr<script>ipt>alert(1)')).not.toMatch(/<script/i)
    expect(stripTags('a <script')).toBe('a script')
    expect(stripTags('<<b>>x')).toBe('>x')
  })
  it('does not re-scan decoded text as markup', () => {
    expect(stripTags('&lt;i&gt;literal&lt;/i&gt;')).toBe('<i>literal</i>')
  })
})
