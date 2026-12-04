import { afterEach, describe, expect, it } from 'vitest'
import { setLocale, t } from '../../i18n'
import { blendLlmScores, findClips, hookScore, reasonParts, reasonToEnglish } from '../clips'
import { formatReason, scoreRows } from '../reason'
import { script } from './helpers'

afterEach(() => setLocale('en'))

describe('translated clip reasons', () => {
  const b = { hook: 0.9, completeness: 1, keywords: 0.2, energy: null, pace: 0.7, duration: 1 }
  const hook = hookScore('What if you could save 5 hours a week?')

  it('has structured hook codes alongside the English reasons', () => {
    expect(hook.codes.map((c) => c.id)).toContain('question')
    expect(hook.codes.length).toBe(hook.reasons.length)
  })

  it('renders the same English line through t()', () => {
    const parts = reasonParts(b, hook.codes, ['save'])
    expect(formatReason(t, parts)).toBe(reasonToEnglish(parts))
    expect(reasonToEnglish(parts)).toBe('Complete thought · strong hook (opens with a question) · few keywords')
  })

  it('translates to Bengali and Hindi', () => {
    const parts = reasonParts(b, hook.codes, ['save'])
    setLocale('bn')
    const bn = formatReason(t, parts)
    expect(bn).toContain('জোরালো হুক')
    expect(bn).toContain('প্রশ্ন দিয়ে শুরু')
    setLocale('hi')
    expect(formatReason(t, parts)).toContain('दमदार हुक')
    expect(formatReason(t, [...parts, { kind: 'llm', rating: 8 }])).toContain('AI रेटिंग 8/10')
  })

  it('found clips and LLM blends carry reason parts', () => {
    const words = script(Array.from({ length: 14 }, (_, i) => (i === 0 ? 'Here is the secret nobody tells you about money.' : `This is point ${i} and it matters for your results.`)))
    const [c] = findClips(words, { maxClips: 1 })
    expect(c.reasonParts.length).toBeGreaterThan(0)
    expect(c.reason).toBe(reasonToEnglish(c.reasonParts))
    const [blended] = blendLlmScores([c], [9])
    expect(blended.reasonParts.at(-1)).toEqual({ kind: 'llm', rating: 9 })
  })
})

describe('virality breakdown rows', () => {
  it('points add up to the heuristic score, energy excluded when missing', () => {
    const b = { hook: 0.8, completeness: 1, keywords: 0.4, energy: null, pace: 0.6, duration: 1 }
    const rows = scoreRows(b)
    const total = rows.reduce((s, r) => s + r.points, 0)
    expect(Math.round(total)).toBe(Math.round(((0.8 * 0.3 + 1 * 0.2 + 0.4 * 0.15 + 0.6 * 0.1 + 1 * 0.05) / 0.8) * 100))
    expect(rows.find((r) => r.comp === 'energy')).toMatchObject({ tone: 'na', weight: 0, points: 0 })
    expect(rows[0].comp).toBe('hook')
    expect(rows.reduce((s, r) => s + r.weight, 0)).toBeCloseTo(1)
  })
})
