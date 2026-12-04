import { describe, expect, it } from 'vitest'
import { getPreset } from '../captions/presets'
import { buildPages } from '../render/captions'
import { captionWords, keptRanges, removedRanges, type EditorWord } from '../timeline/edit'
import {
  applyLineEdits,
  coverage,
  cutSpan,
  findFillers,
  findPauses,
  findRepeats,
  nudgeWord,
  renameSpeaker,
  replaceAll,
  replaceSpan,
  restoreSpan,
  searchWords,
  spanIsGone,
  subtractRange,
  toggleGap,
  toggleJoin,
  toggleSplit,
  toParagraphs,
} from './model'
import { buildEditedPages } from './pages'

/** Words from "text" with 0.3 s per word and 0.1 s gaps (or explicit timings). */
function W(text: string, opts: { gap?: number; dur?: number } = {}): EditorWord[] {
  const dur = opts.dur ?? 0.3
  const gap = opts.gap ?? 0.1
  let t = 0
  return text.split(' ').map((tx, i) => {
    const w = { id: `w${i}`, text: tx, start: +t.toFixed(3), end: +(t + dur).toFixed(3) }
    t += dur + gap
    return w
  })
}
const texts = (ws: readonly EditorWord[]) => ws.map((w) => w.text).join(' ')

describe('ranges', () => {
  it('subtracts a range from a list', () => {
    expect(subtractRange([{ start: 0, end: 10 }], { start: 2, end: 3 })).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 10 },
    ])
    expect(subtractRange([{ start: 0, end: 1 }], { start: 0, end: 5 })).toEqual([])
  })
  it('measures coverage', () => {
    expect(coverage({ start: 0, end: 2 }, [{ start: 1, end: 5 }])).toBe(0.5)
  })
})

describe('cut / restore spans', () => {
  it('cuts a phrase including the pauses inside it (no slivers in the edit)', () => {
    const ws = cutSpan(W('one two three four'), { from: 1, to: 2 })
    expect(ws.map((w) => !!w.cut)).toEqual([false, true, true, false])
    const removed = removedRanges(ws, [])
    expect(removed).toEqual([{ start: 0.4, end: 1.1 }])
    const kept = keptRanges(removed, 2)
    expect(kept).toEqual([
      { start: 0, end: 0.4 },
      { start: 1.1, end: 2 },
    ])
    expect(captionWords(ws, removed).map((w) => w.text)).toEqual(['one', 'four'])
  })
  it('knows when a span is already gone and restores cut words and auto cuts', () => {
    const ws = cutSpan(W('a b c'), { from: 0, to: 0 })
    const auto = [{ start: 0.4, end: 0.7 }] // swallows "b"
    const removed = removedRanges(ws, auto)
    expect(spanIsGone(ws, { from: 0, to: 1 }, removed)).toBe(true)
    expect(spanIsGone(ws, { from: 0, to: 2 }, removed)).toBe(false)
    const r = restoreSpan(ws, auto, { from: 0, to: 1 })
    expect(r.words.some((w) => w.cut)).toBe(false)
    expect(r.autoCuts).toEqual([])
  })
})

describe('one-click cleanup', () => {
  it('finds fillers still in the edit', () => {
    const ws = W('so um we uh go')
    ws[1].isFiller = true
    ws[3].isFiller = true
    expect(findFillers(ws)).toEqual([1, 3])
    expect(findFillers(cutSpan(ws, { from: 1, to: 1 }))).toEqual([3])
  })
  it('finds doubled words, repeated phrases and stutter fragments, keeping the last take', () => {
    expect(findRepeats(W('I I think this is great'))).toEqual([0])
    expect(findRepeats(W('I think I think we should'))).toEqual([0, 1])
    expect(findRepeats(W('we w- want it'))).toEqual([1])
    expect(findRepeats(W('the the the end'))).toEqual([0, 1])
  })
  it('leaves grammatical doubles, sentence repeats and far-apart words alone', () => {
    expect(findRepeats(W('I knew that that was it'))).toEqual([])
    expect(findRepeats(W('No. No way'))).toEqual([])
    const far = W('go go', { gap: 3 })
    expect(findRepeats(far)).toEqual([])
  })
  it('ignores case and punctuation when matching repeats', () => {
    expect(findRepeats(W('The, the cat'))).toEqual([0])
  })
  it('finds pauses between remaining words and skips removed ones', () => {
    const ws = W('a b c', { gap: 1 })
    const pauses = findPauses(ws, 3.5, [], { minGapSec: 0.5, padSec: 0.1 })
    expect(pauses.length).toBeGreaterThanOrEqual(2)
    const removed = removedRanges(ws, pauses)
    expect(findPauses(ws, 3.5, removed, { minGapSec: 0.5, padSec: 0.1 })).toEqual([])
  })
  it('toggles a single pause on and off', () => {
    const gap = { start: 1, end: 2 }
    const on = toggleGap([], [], gap, 0.1)
    expect(on).toEqual([{ start: 1.1, end: 1.9 }])
    expect(toggleGap(on, on, gap, 0.1)).toEqual([])
  })
})

describe('search & replace', () => {
  const ws = W('You know, I love colour. you KNOW colours matter')
  it('finds single words (substring) and phrases (ignoring punctuation and case)', () => {
    expect(searchWords(ws, 'colour').map((s) => s.from)).toEqual([4, 7])
    expect(searchWords(ws, 'colour', { wholeWord: true }).map((s) => s.from)).toEqual([4])
    expect(searchWords(ws, 'you know')).toEqual([
      { from: 0, to: 1 },
      { from: 5, to: 6 },
    ])
    expect(searchWords(ws, 'KNOW', { caseSensitive: true })).toEqual([{ from: 6, to: 6 }])
  })
  it('replaces inside words and keeps punctuation', () => {
    const r = replaceAll(ws, 'colour', 'color')
    expect(r.count).toBe(2)
    expect(texts(r.words)).toBe('You know, I love color. you KNOW colors matter')
  })
  it('replaces phrases, keeping the span timing and trailing punctuation', () => {
    const r = replaceAll(ws, 'you know', 'honestly')
    expect(texts(r.words)).toBe('honestly, I love colour. honestly colours matter')
    expect(r.words[0].start).toBe(ws[0].start)
    expect(r.words[0].end).toBe(ws[1].end)
  })
  it('splits time across several replacement words and cuts on empty replacement', () => {
    const out = replaceSpan(W('hello world'), { from: 0, to: 0 }, 'hi there')
    expect(texts(out)).toBe('hi there world')
    expect(out[0].id).toBe('w0')
    expect(out[1].start).toBeCloseTo(out[0].end, 3)
    expect(out[1].end).toBe(0.3)
    expect(replaceSpan(W('a b'), { from: 1, to: 1 }, '  ')[1].cut).toBe(true)
  })
})

describe('timing nudge', () => {
  const ws = W('a b c')
  it('moves start / end / both, clamped to neighbours', () => {
    expect(nudgeWord(ws, 1, 'start', -0.05)[1].start).toBe(0.35)
    expect(nudgeWord(ws, 1, 'start', -1)[1].start).toBe(0.3)
    expect(nudgeWord(ws, 1, 'end', 1)[1].end).toBe(0.8)
    const both = nudgeWord(ws, 1, 'both', 0.05)[1]
    expect([both.start, both.end]).toEqual([0.45, 0.75])
    expect(nudgeWord(ws, 1, 'start', 5)[1].start).toBeCloseTo(0.68, 3)
  })
})

describe('caption lines', () => {
  const style = getPreset('classic')
  const ws = W('one two three four five six seven eight', { gap: 0.02 })
  it('splits a caption at a marked word', () => {
    const base = buildPages(ws, style)
    const split = toggleSplit(ws, 1)
    const pages = buildEditedPages(split, style)
    expect(pages.some((p) => p.words[0].id === 'w1')).toBe(true)
    expect(pages.length).toBeGreaterThan(base.length - 1)
    expect(pages.flatMap((p) => p.words.map((w) => w.id))).toEqual(ws.map((w) => w.id))
    // toggling again removes the split
    expect(toggleSplit(split, 1)[1].brk).toBeUndefined()
  })
  it('merges a caption into the previous one', () => {
    const base = buildPages(ws, style)
    expect(base.length).toBeGreaterThan(1)
    const second = base[1].words[0].id
    const i = ws.findIndex((w) => w.id === second)
    const pages = buildEditedPages(toggleJoin(ws, i), style)
    expect(pages.length).toBe(base.length - 1)
    expect(pages[0].words.map((w) => w.id)).toContain(second)
    expect(pages[0].text).toContain(ws[i].text)
  })
  it('is a no-op without line edits', () => {
    const base = buildPages(ws, style)
    expect(applyLineEdits(base)).toBe(base)
  })
})

describe('speakers & paragraphs', () => {
  it('breaks paragraphs on speaker change and renames speakers', () => {
    const ws = W('hi there hello back').map((w, i) => ({ ...w, speaker: i < 2 ? 'A' : 'B' }))
    const paras = toParagraphs(ws)
    expect(paras.map((p) => [p.from, p.to, p.speaker])).toEqual([
      [0, 1, 'A'],
      [2, 3, 'B'],
    ])
    expect(renameSpeaker(ws, 'A', 'Host').filter((w) => w.speaker === 'Host')).toHaveLength(2)
  })
})
