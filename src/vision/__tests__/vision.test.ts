import { describe, expect, it } from 'vitest'
import type { Word } from '../../engine/types'
import { critique, cutPoints, isJumpCut, parseVlmVerdict, slicedWords, toOutput } from '../critic'
import { combineHighlight, findHighlights, shotRhythm } from '../highlights'
import { clipDtypes, detectProfile, samplingPlan } from '../models'
import { isVisionRequest } from '../protocol'
import { addRange, subtractRange } from '../ranges'
import { promptsFor, queryTerms, transcriptBoost } from '../search'
import { detectBlackRanges, detectBoundaries, detectShots, frameChange, frameSignature, histDistance, motionSeries, type FrameSig } from '../shots'
import { chooseCaptionY, coverage, mergeSubject, salientSubject, sourceToOutput } from '../subjects'
import { cosine, meanVector, noveltySeries, normalize, packIndex, searchIndex } from '../vector'

// ── synthetic frames ───────────────────────────────────────────────────────

const W = 64
const H = 36

/** A solid RGB frame with an optional bright square (x, y, size in pixels). */
function frame(rgb: [number, number, number], square?: { x: number; y: number; s: number; rgb?: [number, number, number] }): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const inSq = square && x >= square.x && x < square.x + square.s && y >= square.y && y < square.y + square.s
      const c = inSq ? (square.rgb ?? [250, 250, 250]) : rgb
      d[i] = c[0]
      d[i + 1] = c[1]
      d[i + 2] = c[2]
      d[i + 3] = 255
    }
  }
  return d
}

const sig = (t: number, d: Uint8ClampedArray) => frameSignature(t, d, W, H)

/** 3 shots: blue sky (0–3 s), green field with a moving square (3–6 s), black (6–6.5 s), red (6.5–9 s). */
function synthetic(fps = 4): FrameSig[] {
  const out: FrameSig[] = []
  for (let i = 0; i < 9 * fps; i++) {
    const t = i / fps
    if (t < 3) out.push(sig(t, frame([40, 90, 200])))
    else if (t < 6) out.push(sig(t, frame([40, 160, 60], { x: 4 + Math.round((t - 3) * 6), y: 10, s: 8 })))
    else if (t < 6.5) out.push(sig(t, frame([2, 2, 2])))
    else out.push(sig(t, frame([200, 40, 40])))
  }
  return out
}

describe('vector search', () => {
  it('normalises and computes cosine similarity', () => {
    const v = normalize(Float32Array.from([3, 4]))
    expect(v[0]).toBeCloseTo(0.6)
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0)
    expect(cosine([1, 1], [2, 2])).toBeCloseTo(1)
    expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1)
    expect(cosine([], [])).toBe(0)
  })

  it('finds the closest rows and keeps them apart in time', () => {
    const rows = [
      { t: 0, v: Float32Array.from([1, 0, 0]) },
      { t: 1, v: Float32Array.from([0.95, 0.05, 0]) },
      { t: 5, v: Float32Array.from([0, 1, 0]) },
      { t: 9, v: Float32Array.from([0.9, 0, 0.1]) },
    ]
    const index = packIndex(rows)
    const hits = searchIndex(index, normalize(Float32Array.from([1, 0, 0])), { k: 3, minGapSec: 2 })
    expect(hits.map((h) => h.t)).toEqual([0, 9, 5])
    // Boost wins over raw similarity.
    const boosted = searchIndex(index, normalize(Float32Array.from([1, 0, 0])), { k: 1, boost: (t) => (t === 5 ? 2 : 0) })
    expect(boosted[0].t).toBe(5)
  })

  it('averages prompt embeddings to a unit vector', () => {
    const m = meanVector([Float32Array.from([1, 0]), Float32Array.from([0, 1])])
    expect(Math.hypot(m[0], m[1])).toBeCloseTo(1)
    expect(m[0]).toBeCloseTo(m[1])
  })

  it('scores visual novelty high on a new look and low on a static one', () => {
    const rows = [0, 1, 2, 3, 4].map((t) => ({ t, v: Float32Array.from([1, 0]) })).concat([{ t: 5, v: Float32Array.from([0, 1]) }])
    const nov = noveltySeries(packIndex(rows), 3)
    expect(nov[3]).toBeCloseTo(0)
    expect(nov[5]).toBeGreaterThan(0.9)
  })
})

describe('shot detection on synthetic frames', () => {
  it('builds stable signatures', () => {
    const a = sig(0, frame([40, 90, 200]))
    const b = sig(0, frame([40, 90, 200]))
    const c = sig(0, frame([200, 40, 40]))
    expect(histDistance(a, b)).toBe(0)
    expect(histDistance(a, c)).toBeGreaterThan(0.3)
    expect(frameChange(a, c)).toBeGreaterThan(frameChange(a, b))
    expect(a.luma.length).toBe(32 * 18)
  })

  it('finds the hard cuts and the black gap, not the moving square', () => {
    const sigs = synthetic()
    const shots = detectShots(sigs, 9)
    const starts = shots.map((s) => s.start)
    expect(starts[0]).toBe(0)
    expect(starts.some((t) => Math.abs(t - 3) < 0.3)).toBe(true)
    expect(starts.some((t) => Math.abs(t - 6.5) < 0.3)).toBe(true)
    // No spurious shots inside the moving-square shot.
    expect(starts.filter((t) => t > 3.3 && t < 5.9)).toEqual([])
    expect(shots[shots.length - 1].end).toBe(9)
    const blacks = detectBlackRanges(sigs)
    expect(blacks).toHaveLength(1)
    expect(blacks[0].start).toBeCloseTo(5.875, 2)
    expect(blacks[0].end).toBeCloseTo(6.375, 2)
  })

  it('does not split a shaky handheld shot (adaptive threshold)', () => {
    const sigs: FrameSig[] = []
    for (let i = 0; i < 40; i++) sigs.push(sig(i / 4, frame([90 + (i % 3) * 12, 110, 120 + (i % 2) * 10], { x: 10 + (i % 5) * 3, y: 8, s: 10 })))
    expect(detectBoundaries(sigs)).toEqual([])
  })

  it('detects a fade through black as one boundary', () => {
    const sigs: FrameSig[] = []
    for (let i = 0; i < 40; i++) {
      const t = i / 4
      const k = t < 4 ? 1 : t < 5 ? 1 - (t - 4) : t < 5.5 ? 0 : t < 6.5 ? t - 5.5 : 1
      const base: [number, number, number] = t < 5.25 ? [40, 90, 200] : [200, 140, 40]
      sigs.push(sig(t, frame([base[0] * k, base[1] * k, base[2] * k].map((v) => Math.round(v)) as [number, number, number])))
    }
    const b = detectBoundaries(sigs)
    expect(b.some((x) => x.t > 5 && x.t < 6.5)).toBe(true)
  })

  it('reports motion inside a shot and ignores the jump at cuts', () => {
    const sigs = synthetic()
    const b = detectBoundaries(sigs)
    const m = motionSeries(sigs, b)
    const inSky = m.slice(2, 10).reduce((s, v) => s + v, 0)
    const inField = m.slice(14, 22).reduce((s, v) => s + v, 0)
    expect(inField).toBeGreaterThan(inSky)
  })
})

describe('highlights ranking', () => {
  const words: Word[] = []
  const say = (start: number, text: string) => {
    for (const [i, w] of text.split(' ').entries()) words.push({ id: `w${words.length}`, text: w, start: start + i * 0.4, end: start + i * 0.4 + 0.35 })
  }
  say(1, 'so um we were just walking around the park and then.')
  say(40, 'Why nobody tells you the secret to doubling your income in 30 days?')
  say(48, 'Here is the shocking truth about money mistakes everyone makes.')
  say(80, 'okay anyway that is it for today.')

  it('combines available signals and redistributes missing weights', () => {
    expect(combineHighlight({ audio: 1, words: 1, motion: 1, novelty: 1, shots: 1 })).toBe(100)
    expect(combineHighlight({ audio: null, words: null, motion: 0.5, novelty: null, shots: null })).toBe(50)
    expect(combineHighlight({ audio: null, words: null, motion: null, novelty: null, shots: null })).toBe(0)
  })

  it('prefers a lively cutting rhythm', () => {
    expect(shotRhythm([5, 10, 15], 0, 20)).toBe(1)
    expect(shotRhythm([], 0, 20)).toBeLessThan(0.5)
    expect(shotRhythm([1, 2, 3, 4, 5, 6, 7, 8], 0, 10)).toBeLessThan(0.5)
  })

  it('ranks the hook-heavy stretch first and keeps clips 15–90 s with little overlap', () => {
    const times = Array.from({ length: 100 }, (_, i) => i)
    const motion = times.map((t) => (t >= 38 && t < 62 ? 0.8 : 0.1))
    const hl = findHighlights({ duration: 100, times, motion, novelty: motion, words, cuts: [38, 62] }, { maxClips: 3 })
    expect(hl.length).toBeGreaterThan(0)
    expect(hl[0].start).toBeGreaterThanOrEqual(30)
    expect(hl[0].start).toBeLessThan(50)
    for (const h of hl) {
      expect(h.end - h.start).toBeGreaterThanOrEqual(15 - 1e-6)
      expect(h.end - h.start).toBeLessThanOrEqual(90 + 1e-6)
    }
    for (let i = 0; i < hl.length; i++)
      for (let j = i + 1; j < hl.length; j++) {
        const o = Math.min(hl[i].end, hl[j].end) - Math.max(hl[i].start, hl[j].start)
        expect(o / Math.min(hl[i].end - hl[i].start, hl[j].end - hl[j].start)).toBeLessThanOrEqual(0.25 + 1e-9)
      }
  })

  it('works on silent footage from motion alone and skips avoided ranges', () => {
    const times = Array.from({ length: 120 }, (_, i) => i / 2)
    const motion = times.map((t) => (t > 30 && t < 50 ? 0.9 : 0.05))
    const hl = findHighlights({ duration: 60, times, motion }, { maxClips: 1, minSec: 15, maxSec: 30 })
    expect(hl[0].top).toBe('motion')
    expect(hl[0].start).toBeGreaterThanOrEqual(25)
    const avoided = findHighlights({ duration: 60, times, motion, avoid: [{ start: 28, end: 52 }] }, { maxClips: 1, minSec: 15, maxSec: 30 })
    expect(avoided[0].start >= 52 || avoided[0].end <= 28 + 0.2 * 30).toBe(true)
  })

  it('returns nothing for empty media', () => {
    expect(findHighlights({ duration: 0 })).toEqual([])
  })
})

describe('render critic', () => {
  const kept = [
    { start: 0, end: 4 },
    { start: 5, end: 9 },
    { start: 9.5, end: 9.7 },
    { start: 10, end: 14 },
  ]

  it('maps cut points and output time', () => {
    const cuts = cutPoints(kept)
    expect(cuts).toHaveLength(3)
    expect(cuts[0]).toMatchObject({ at: 4, before: 4, after: 5 })
    expect(toOutput(6, kept)).toBe(5)
    expect(toOutput(4.5, kept)).toBe(4)
  })

  it('flags words sliced by a cut, but not words cut at their edges', () => {
    const words: Word[] = [
      { id: 'a', text: 'hello', start: 3.6, end: 4.4 },
      { id: 'b', text: 'world', start: 5.0, end: 5.4 },
    ]
    const s = slicedWords(kept, words)
    expect(s.map((x) => x.word.text)).toEqual(['hello'])
  })

  it('classifies jump cuts', () => {
    expect(isJumpCut({ hist: 0.05, luma: 0.08 })).toBe(true)
    expect(isJumpCut({ hist: 0.6, luma: 0.3 })).toBe(false)
    expect(isJumpCut({ hist: 0.02, luma: 0.005 })).toBe(false)
  })

  it('produces worst-first review items with fixes', () => {
    const items = critique({
      kept,
      words: [{ id: 'a', text: 'hello', start: 3.6, end: 4.4 }],
      blacks: [{ start: 6, end: 6.8 }],
      probes: [
        { t: 1, mean: 0.5, std: 0.2, faces: [{ x: 100, y: 500, w: 100, h: 120 }], caption: { x: 40, y: 480, w: 300, h: 100 } },
        { t: 2, mean: 0.5, std: 0.2, faces: [{ x: 100, y: 100, w: 100, h: 120 }], caption: { x: 40, y: 480, w: 300, h: 100 } },
      ],
      pairs: [{ cut: cutPoints(kept)[2], hist: 0.05, luma: 0.09 }],
      vlm: [
        { cut: 0, flagged: true, note: 'blurry' },
        { cut: 1, flagged: false, note: 'fine' },
      ],
    })
    const kinds = items.map((i) => i.kind)
    expect(kinds).toContain('midWord')
    expect(kinds).toContain('black')
    expect(kinds).toContain('captionFace')
    expect(kinds).toContain('flash')
    expect(kinds).toContain('jump')
    expect(kinds.filter((k) => k === 'vlm')).toHaveLength(1)
    expect(items[0].severity).toBe('high')
    expect(items.filter((i) => i.kind === 'captionFace')).toHaveLength(1)
    expect(items.find((i) => i.kind === 'midWord')?.fix).toEqual({ action: 'keep', range: { start: 3.6, end: 4.4 } })
    expect(items.find((i) => i.kind === 'flash')?.fix?.action).toBe('remove')
  })

  it('parses yes/no answers from the vision model', () => {
    expect(parseVlmVerdict('Yes, the frame is blurry.')).toEqual({ flagged: true, note: 'the frame is blurry.' })
    expect(parseVlmVerdict('No. Looks fine').flagged).toBe(false)
    expect(parseVlmVerdict('  ').flagged).toBe(false)
  })
})

describe('subjects and caption avoidance', () => {
  it('finds a moving subject off-centre', () => {
    const a = sig(0, frame([30, 30, 30], { x: 44, y: 6, s: 10, rgb: [240, 240, 240] }))
    const b = sig(0.25, frame([30, 30, 30], { x: 48, y: 6, s: 10, rgb: [240, 240, 240] }))
    const s = salientSubject(b, a)
    expect(s).not.toBeNull()
    expect(s!.x).toBeGreaterThan(0.6)
    expect(s!.y).toBeLessThan(0.45)
  })

  it('returns null on a flat frame and prefers faces', () => {
    expect(salientSubject(sig(0, frame([80, 80, 80])), null)).toBeNull()
    const face = { x: 0.3, y: 0.3, w: 0.1, h: 0.2, score: 0.9, kind: 'face' as const }
    const sal = { x: 0.8, y: 0.8, w: 0.2, h: 0.2, score: 0.9, kind: 'salient' as const }
    expect(mergeSubject([face], sal)).toBe(face)
    expect(mergeSubject([], sal)).toBe(sal)
    expect(mergeSubject([], { ...sal, score: 0.1 })).toBeNull()
  })

  it('maps source boxes into a 9:16 crop', () => {
    const r = sourceToOutput({ x: 0.5, y: 0.5, w: 0.1, h: 0.2 }, { aspect: '9:16', fit: 'fill', x: 0.5, y: 0.5, zoom: 1 }, 1920, 1080, 1080, 1920)
    expect(r.x + r.w / 2).toBeCloseTo(540)
    expect(r.y + r.h / 2).toBeCloseTo(960)
    expect(r.h).toBeCloseTo(0.2 * 1920)
    expect(coverage(r, { x: 0, y: 0, w: 1080, h: 1920 })).toBeCloseTo(1)
  })

  it('moves captions away from a subject in the lower third', () => {
    const subj = { x: 300, y: 1200, w: 480, h: 500 } // covers ~62–89 % height
    const pick = chooseCaptionY([subj, subj, null], 1080, 1920, { current: 0.72 })
    expect(pick.cover).toBe(0)
    expect(Math.abs(pick.positionY - 0.72)).toBeGreaterThan(0.05)
    // Nothing to avoid: keep the user's height.
    expect(chooseCaptionY([null], 1080, 1920, { current: 0.6 }).positionY).toBe(0.6)
    // Subject at the top: lower third stays.
    expect(chooseCaptionY([{ x: 300, y: 100, w: 480, h: 400 }], 1080, 1920, { current: 0.72 }).positionY).toBe(0.72)
  })
})

describe('search helpers, models, protocol, ranges', () => {
  it('ensembles prompts and expands laugh terms', () => {
    expect(promptsFor('drone shot at sunset')).toContain('a photo of drone shot at sunset')
    expect(promptsFor('  ')).toEqual([])
    expect(queryTerms('where I laugh')).toContain('haha')
    const words: Word[] = [{ id: '1', text: 'Haha!', start: 10, end: 10.5 }]
    const boost = transcriptBoost(words, 'where I laugh')
    expect(boost(11)).toBeGreaterThan(0)
    expect(boost(30)).toBe(0)
  })

  it('picks lighter settings for low-end devices', () => {
    expect(detectProfile({ deviceMemory: 4 })).toBe('low')
    expect(detectProfile({ deviceMemory: 8, hardwareConcurrency: 8 })).toBe('standard')
    expect(detectProfile({ connection: { saveData: true } })).toBe('low')
    expect(samplingPlan('low', 60).fps).toBeLessThan(samplingPlan('standard', 60).fps)
    expect(samplingPlan('standard', 36000).fps).toBeLessThan(1)
    expect(clipDtypes('webgpu', 'standard').vision).toBe('q4f16')
    expect(clipDtypes('wasm', 'low').vision).toBe('q4')
  })

  it('validates worker messages', () => {
    const f = { width: 2, height: 2, data: new Uint8ClampedArray(16) }
    expect(isVisionRequest({ id: 1, type: 'embed-images', device: 'wasm', profile: 'low', frames: [f] })).toBe(true)
    expect(isVisionRequest({ id: 1, type: 'embed-images', device: 'wasm', profile: 'low', frames: [{ ...f, data: new Uint8ClampedArray(3) }] })).toBe(false)
    expect(isVisionRequest({ id: 1, type: 'embed-text', device: 'cuda', profile: 'low', texts: ['x'] })).toBe(false)
    expect(isVisionRequest({ id: 1, type: 'describe', device: 'webgpu', frame: f, prompt: 'p', maxNewTokens: 9999 })).toBe(false)
    expect(isVisionRequest({ id: 1, type: 'unload' })).toBe(true)
    expect(isVisionRequest({ type: 'unload' })).toBe(false)
  })

  it('adds and subtracts cut ranges', () => {
    expect(subtractRange([{ start: 0, end: 10 }], { start: 3, end: 4 })).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 10 },
    ])
    expect(subtractRange([{ start: 0, end: 2 }], { start: 3, end: 4 })).toEqual([{ start: 0, end: 2 }])
    expect(addRange([{ start: 0, end: 2 }], { start: 1, end: 3 })).toEqual([{ start: 0, end: 3 }])
  })
})
