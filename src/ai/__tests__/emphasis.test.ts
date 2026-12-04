import { describe, expect, it } from 'vitest'
import { applyEmojiMeta, applyEmphasisMeta, pickEmoji, pickEmphasis, smartEmojiFor, wordScores } from '../emphasis'
import { energyFromRms } from '../energy'
import { say, script } from './helpers'

describe('auto-emphasis', () => {
  const words = script([
    'I made 10000 dollars with this simple strategy.',
    'It was the biggest mistake of my life.',
    'Um, so yeah, we just kind of did it.',
  ])

  it('scores numbers and power words above stopwords and fillers', () => {
    const s = wordScores(words.map((w) => (w.text.startsWith('Um') ? { ...w, isFiller: true } : w)))
    const by = (t: string) => s[words.findIndex((w) => w.text.replace(/\W/g, '') === t)]
    expect(by('10000')).toBeGreaterThan(by('strategy'))
    expect(by('biggest')).toBeGreaterThan(by('life'))
    expect(by('with')).toBe(0)
    expect(by('Um')).toBe(0)
  })

  it('picks a bounded, spaced-out set', () => {
    const picked = pickEmphasis(words, { density: 0.15, minGapWords: 2 })
    const texts = words.filter((w) => picked.has(w.id)).map((w) => w.text)
    expect(texts).toContain('10000')
    expect(picked.size).toBeLessThanOrEqual(Math.round(words.length * 0.15))
    const idx = words.map((w, i) => (picked.has(w.id) ? i : -1)).filter((i) => i >= 0)
    for (let i = 1; i < idx.length; i++) expect(idx[i] - idx[i - 1]).toBeGreaterThan(2)
  })

  it('uses vocal stress when audio is available', () => {
    const ws = say('alpha bravo charlie delta echo foxtrot golf hotel', 0, 2)
    const frameSec = 0.05
    const rms = new Float32Array(100).fill(0.02)
    const loud = ws[5]
    for (let i = Math.floor(loud.start / frameSec); i < Math.ceil(loud.end / frameSec); i++) rms[i] = 0.4
    const plain = wordScores(ws)
    const stressed = wordScores(ws, energyFromRms(rms, frameSec))
    expect(stressed[5] - plain[5]).toBeGreaterThan(0.5)
  })

  it('writes meta: picked → true, default keywords → false, user emoji kept', () => {
    const ws = say('incredible journey begins', 0)
    const meta = applyEmphasisMeta({ [ws[2].id]: { emoji: '🔥' } }, ws, new Set([ws[1].id]))
    expect(meta[ws[1].id]).toEqual({ emphasis: true })
    expect(meta[ws[0].id]).toEqual({ emphasis: false }) // "incredible" is a default keyword
    expect(meta[ws[2].id]).toEqual({ emoji: '🔥' })
  })
})

describe('smart emoji', () => {
  it('extends the base map with stems and prefixes', () => {
    expect(smartEmojiFor('money')).toBe('💰')
    expect(smartEmojiFor('investing')).toBe('📈')
    expect(smartEmojiFor('startups')).toBe('🚀')
    expect(smartEmojiFor('the')).toBeNull()
  })

  it('places at most one emoji per sentence and avoids spam', () => {
    const words = script(
      [
        'Money money money everywhere.',
        'I love money.',
        'Investing changed my life.',
        'This is a plain sentence.',
        'Coffee keeps me going.',
      ],
      1.5,
    )
    const picks = pickEmoji(words, { minGapSec: 0, repeatSec: 1000, mood: false })
    const emojis = [...picks.values()]
    expect(emojis.filter((e) => e === '💰').length).toBe(1)
    expect(emojis).toContain('📈')
    expect(emojis).toContain('☕')
    const ids = [...picks.keys()]
    const seg = (id: string) => words.find((w) => w.id === id)!.start
    for (let i = 1; i < ids.length; i++) expect(seg(ids[i])).toBeGreaterThan(seg(ids[i - 1]))
  })

  it('suppresses unpicked automatic emoji in meta', () => {
    const ws = say('money money', 0)
    const meta = applyEmojiMeta({}, ws, new Map([[ws[0].id, '💰']]))
    expect(meta[ws[0].id]).toEqual({ emoji: '💰' })
    expect(meta[ws[1].id]).toEqual({ emoji: '' })
  })
})
