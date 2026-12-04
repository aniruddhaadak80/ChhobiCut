import { describe, expect, it } from 'vitest'
import { captionWords, keptRanges, removedRanges, skipRemoved } from './edit'

const words = [
  { id: 'a', text: 'Hello', start: 0, end: 0.5 },
  { id: 'b', text: 'um', start: 0.6, end: 0.8, isFiller: true },
  { id: 'c', text: 'world', start: 0.9, end: 1.4, cut: true },
  { id: 'd', text: 'again', start: 2, end: 2.5 },
]

describe('edit model', () => {
  it('merges auto cuts and cut words, then inverts to kept ranges', () => {
    const removed = removedRanges(words, [{ start: 0.55, end: 0.85 }])
    expect(removed).toEqual([
      { start: 0.55, end: 0.85 },
      { start: 0.9, end: 1.4 },
    ])
    const kept = keptRanges(removed, 3)
    expect(kept[0]).toEqual({ start: 0, end: 0.55 })
    expect(kept.at(-1)).toEqual({ start: 1.4, end: 3 })
  })
  it('hides cut and removed words from captions', () => {
    const removed = removedRanges(words, [{ start: 0.55, end: 0.85 }])
    expect(captionWords(words, removed).map((w) => w.id)).toEqual(['a', 'd'])
  })
  it('skips playback over removed ranges', () => {
    const kept = [{ start: 0, end: 1 }, { start: 2, end: 3 }]
    expect(skipRemoved(0.5, kept)).toBe(0.5)
    expect(skipRemoved(1.5, kept)).toBe(2)
    expect(skipRemoved(3.5, kept)).toBeNull()
  })
})
