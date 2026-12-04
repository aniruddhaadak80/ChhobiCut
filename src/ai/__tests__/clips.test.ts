import { describe, expect, it } from 'vitest'
import {
  blendLlmScores,
  combineScore,
  completenessScore,
  durationScore,
  findClips,
  hookScore,
  keywordDensity,
  paceScore,
  parseRating,
} from '../clips'
import { energyFromRms } from '../energy'
import { splitSegments } from '../segments'
import { say, script } from './helpers'

const FILLER = 'and then we kind of went over there and it was fine I guess so yeah.'
const VIRAL = [
  'Here is the secret nobody tells you about making money online?',
  'Most people quit after 30 days because they never track a single number.',
  'I made my first 10000 dollars when I started posting every morning.',
  'Consistency beats talent and the algorithm rewards it massively.',
  'Start today and measure everything you publish.',
  'That one habit changed my entire business forever.',
]

describe('hookScore', () => {
  it('rewards questions, hook phrases and numbers', () => {
    expect(hookScore("Here's the secret nobody tells you?").score).toBeGreaterThan(0.85)
    expect(hookScore('What if you could save 5 hours a week?').reasons).toContain('opens with a question')
  })
  it('penalises weak, mid-thought openers', () => {
    const weak = hookScore('and then we went to the shop')
    expect(weak.score).toBeLessThan(0.3)
    expect(weak.reasons.join()).toMatch(/mid-thought/)
  })
  it('is 0 for empty text', () => expect(hookScore('  ').score).toBe(0))
})

describe('component scores', () => {
  it('keyword density counts numbers, power words and long content words', () => {
    const dense = keywordDensity(say('The secret 10000 dollar marketing strategy is incredible', 0))
    const thin = keywordDensity(say('so we we did it and it was ok', 0))
    expect(dense.score).toBeGreaterThan(thin.score)
    expect(dense.keywords).toContain('secret')
  })
  it('pace prefers ~2.2–3.6 words/s and punishes dead air', () => {
    const good = say('one two three four five six seven eight nine ten', 0, 3)
    expect(paceScore(good, 0, good[good.length - 1].end)).toBe(1)
    const slow = say('one two three four', 0, 0.8)
    expect(paceScore(slow, 0, 5)).toBeLessThan(0.3)
    const gappy = [...say('a b c d e f', 0, 3), ...say('g h i j k l', 12, 3)]
    expect(paceScore(gappy, 0, 14)).toBeLessThan(0.5)
  })
  it('duration favours 20–45 s and rejects out-of-range', () => {
    expect(durationScore(30)).toBe(1)
    expect(durationScore(17)).toBe(0.75)
    expect(durationScore(70)).toBe(0)
    expect(durationScore(10)).toBe(0)
  })
  it('completeness wants a clean start and a terminal end', () => {
    const words = script(['First sentence here.', 'Then one two three four five six.'])
    const segs = splitSegments(words, { maxWords: 3 })
    expect(completenessScore(segs, 0, 0, words)).toBe(1)
    // Ends after "Then one two", mid-sentence with the next word right after.
    expect(completenessScore(segs, 0, 1, words)).toBeCloseTo(0.6)
    // Starts mid-sentence too.
    expect(completenessScore(segs, 2, 3, words)).toBeCloseTo(0.75)
  })
  it('combineScore is 0..100 and redistributes missing energy', () => {
    const b = { hook: 1, completeness: 1, keywords: 1, energy: null, pace: 1, duration: 1 }
    expect(combineScore(b)).toBe(100)
    expect(combineScore({ ...b, energy: 0 })).toBe(80)
    expect(combineScore({ hook: 0, completeness: 0, keywords: 0, energy: 0, pace: 0, duration: 0 })).toBe(0)
  })
})

describe('findClips', () => {
  // ~6 minutes: boring filler with one strong 25 s passage in the middle.
  const sentences = [...Array(30).fill(FILLER), ...VIRAL, ...Array(30).fill(FILLER)]
  const words = script(sentences)
  const duration = words[words.length - 1].end + 1

  it('finds the viral passage first, within 15–60 s, with a reason', () => {
    const clips = findClips(words, { duration })
    expect(clips.length).toBeGreaterThan(0)
    const top = clips[0]
    expect(top.hookText).toMatch(/secret nobody/)
    expect(top.end - top.start).toBeGreaterThanOrEqual(15)
    expect(top.end - top.start).toBeLessThanOrEqual(61)
    expect(top.score).toBeGreaterThan(clips[clips.length - 1].score - 1)
    expect(top.score).toBeGreaterThanOrEqual(60)
    expect(top.reason.length).toBeGreaterThan(5)
    expect(top.id).toBe('clip-1')
  })
  it('returns non-overlapping clips, sorted by score, capped by maxClips', () => {
    const clips = findClips(words, { duration, maxClips: 4 })
    expect(clips.length).toBeLessThanOrEqual(4)
    for (let i = 1; i < clips.length; i++) expect(clips[i - 1].score).toBeGreaterThanOrEqual(clips[i].score)
    for (const a of clips)
      for (const b of clips) {
        if (a === b) continue
        const ov = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
        expect(ov).toBeLessThanOrEqual(0.25 * Math.min(a.end - a.start, b.end - b.start) + 1e-6)
      }
  })
  it('uses audio energy when provided', () => {
    // Loud during the viral passage, quiet elsewhere.
    const frameSec = 0.1
    const n = Math.ceil(duration / frameSec)
    const viralStart = words.find((w) => w.text === 'Here')!.start
    const rms = new Float32Array(n).map((_, i) => (i * frameSec >= viralStart && i * frameSec < viralStart + 30 ? 0.3 : 0.03))
    const clips = findClips(words, { duration, energy: energyFromRms(rms, frameSec) })
    expect(clips[0].breakdown.energy).toBeGreaterThan(0.6)
    expect(clips[0].hookText).toMatch(/secret/)
  })
  it('returns nothing for short or empty transcripts', () => {
    expect(findClips([])).toEqual([])
    expect(findClips(say('Too short to clip.', 0))).toEqual([])
  })
})

describe('LLM re-ranking', () => {
  it('reads a leading 0–10 rating and ignores rambling', () => {
    expect(parseRating('8')).toBe(8)
    expect(parseRating(' 10 ')).toBe(10)
    expect(parseRating('7/10')).toBe(7)
    expect(parseRating('Rating: 6')).toBe(6)
    expect(parseRating('Strong hook. Emotional')).toBeNull()
    expect(parseRating('42')).toBeNull()
    expect(parseRating('')).toBeNull()
  })
  it('blends ratings and re-sorts', () => {
    const base = findClips(script([...Array(20).fill(FILLER), ...VIRAL, ...Array(20).fill(FILLER)]), { maxClips: 2 })
    expect(base.length).toBe(2)
    const blended = blendLlmScores(base, [0, 10], 0.5)
    expect(blended[0].id).toBe(base[1].id)
    expect(blended[0].reason).toMatch(/AI rated 10\/10/)
  })
})
