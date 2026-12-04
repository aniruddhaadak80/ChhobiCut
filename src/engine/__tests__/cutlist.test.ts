import { describe, expect, it } from 'vitest'
import {
  buildCutList,
  editedToSourceTime,
  invertRanges,
  keptDuration,
  mergeRanges,
  remapTranscript,
  sourceToEditedTime,
} from '../cutlist'
import { detectSilences } from '../silence'
import type { Transcript } from '../types'
import { words } from './helpers'

const t = (spec: string, durationSec: number): Transcript => ({ language: 'en', words: words(spec), durationSec })

describe('range helpers', () => {
  it('merges overlapping and touching ranges', () => {
    expect(mergeRanges([{ start: 2, end: 3 }, { start: 0, end: 1 }, { start: 0.5, end: 1.5 }, { start: 3, end: 4 }])).toEqual([
      { start: 0, end: 1.5 },
      { start: 2, end: 4 },
    ])
  })
  it('inverts within duration', () => {
    expect(invertRanges([{ start: 1, end: 2 }, { start: 5, end: 9 }], 6)).toEqual([
      { start: 0, end: 1 },
      { start: 2, end: 5 },
    ])
  })
})

describe('detectSilences (transcript)', () => {
  const tr = t('hello@1-1.5 world@1.6-2 again@4-4.5', 6)
  it('finds leading, inner and trailing gaps above minGap, padded', () => {
    expect(detectSilences(tr, { minGapSec: 0.5, padSec: 0.1 })).toEqual([
      { start: 0, end: 0.9 },
      { start: 2.1, end: 3.9 },
      { start: 4.6, end: 6 },
    ])
  })
  it('ignores short gaps', () => {
    expect(detectSilences(tr, { minGapSec: 3 })).toEqual([])
  })
})

describe('detectSilences (audio)', () => {
  it('finds a quiet stretch in a tone', () => {
    const sr = 16000
    const a = new Float32Array(sr * 3)
    for (let i = 0; i < a.length; i++) {
      const s = i / sr
      a[i] = s < 1 || s >= 2 ? 0.5 * Math.sin(2 * Math.PI * 220 * s) : 0.0005 * Math.sin(i)
    }
    const gaps = detectSilences(a, { minGapSec: 0.5, padSec: 0.1 })
    expect(gaps).toHaveLength(1)
    expect(gaps[0].start).toBeCloseTo(1.1, 1)
    expect(gaps[0].end).toBeCloseTo(1.9, 1)
  })
})

describe('buildCutList', () => {
  const tr: Transcript = {
    language: 'en',
    durationSec: 5,
    words: [
      { id: 'a', text: 'Hello', start: 0.5, end: 0.9 },
      { id: 'b', text: 'um', start: 1.0, end: 1.3, isFiller: true },
      { id: 'c', text: 'world', start: 1.4, end: 1.8 },
      { id: 'd', text: 'bye', start: 3.5, end: 3.9 },
    ],
  }

  it('keeps everything when both options are off', () => {
    expect(buildCutList(tr, { removeSilences: false, removeFillers: false })).toEqual([{ start: 0, end: 5 }])
  })

  it('removes silences only', () => {
    expect(buildCutList(tr, { removeFillers: false, minGapSec: 0.5, padSec: 0.1 })).toEqual([
      { start: 0.4, end: 1.9 },
      { start: 3.4, end: 4 },
    ])
  })

  it('removes fillers and the pause after them', () => {
    expect(buildCutList(tr, { removeSilences: false })).toEqual([
      { start: 0, end: 1 },
      { start: 1.4, end: 5 },
    ])
  })

  it('removes both and the edit is shorter', () => {
    const kept = buildCutList(tr, { minGapSec: 0.5, padSec: 0.1 })
    expect(kept).toEqual([
      { start: 0.4, end: 1 },
      { start: 1.4, end: 1.9 },
      { start: 3.4, end: 4 },
    ])
    expect(keptDuration(kept)).toBeCloseTo(1.7)
  })

  it('maps times and remaps the transcript onto the edit', () => {
    const kept = buildCutList(tr, { minGapSec: 0.5, padSec: 0.1 })
    expect(sourceToEditedTime(0.5, kept)).toBeCloseTo(0.1)
    expect(sourceToEditedTime(1.1, kept)).toBeNull()
    expect(sourceToEditedTime(3.5, kept)).toBeCloseTo(1.2)
    expect(editedToSourceTime(1.2, kept)).toBeCloseTo(3.5)
    const r = remapTranscript(tr, kept)
    expect(r.words.map((w) => w.text)).toEqual(['Hello', 'world', 'bye'])
    expect(r.words[2].start).toBeCloseTo(1.2)
    expect(r.durationSec).toBeCloseTo(1.7)
  })
})
