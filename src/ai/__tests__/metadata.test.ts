import { describe, expect, it } from 'vitest'
import { clampTitle, parseLlmTitle, suggestMetadata, toHashtag, topTerms, withLlmTitle } from '../metadata'
import { say, script } from './helpers'

const words = script([
  'Here is the secret nobody tells you about saving money.',
  'Why do most people stay broke for years?',
  'Track 3 numbers every single week and your savings will grow.',
  'Budgeting is boring but budgeting works.',
])

describe('metadata suggestions', () => {
  it('suggests up to 3 distinct titles, led by the hook', () => {
    const m = suggestMetadata(words)
    expect(m.titles.length).toBeGreaterThan(0)
    expect(m.titles.length).toBeLessThanOrEqual(3)
    expect(m.titles[0]).toMatch(/secret nobody/i)
    expect(m.titles.some((t) => t.includes('?'))).toBe(true)
    expect(new Set(m.titles.map((t) => t.toLowerCase())).size).toBe(m.titles.length)
    for (const t of m.titles) expect(t.length).toBeLessThanOrEqual(71)
  })
  it('builds topical CamelCase hashtags plus generic ones', () => {
    const m = suggestMetadata(words)
    expect(m.hashtags).toContain('#Budgeting')
    expect(m.hashtags).toContain('#Shorts')
    expect(m.hashtags.length).toBeLessThanOrEqual(8)
    expect(m.hashtags.every((h) => /^#[\p{L}\p{N}]+$/u.test(h))).toBe(true)
  })
  it('writes a short description from the opening sentences', () => {
    const m = suggestMetadata(words)
    expect(m.description.startsWith('Here is the secret')).toBe(true)
    expect(m.description.length).toBeLessThanOrEqual(220)
  })
  it('helpers', () => {
    expect(clampTitle('a '.repeat(100), 20).length).toBeLessThanOrEqual(21)
    expect(clampTitle('  "Hello world",')).toBe('Hello world"')
    expect(toHashtag('side hustle')).toBe('#SideHustle')
    expect(toHashtag('a')).toBeNull()
    expect(topTerms(say('money money money is the goal and the goal is money', 0))[0].toLowerCase()).toBe('money')
  })
  it('accepts only sane LLM titles', () => {
    expect(parseLlmTitle('"Stop being broke in 30 days"')).toBe('Stop being broke in 30 days')
    expect(parseLlmTitle('Title: the money habit\nextra')).toBe('The money habit')
    expect(parseLlmTitle('Video transcript: Here is the secret nobody tells you')).toBeNull()
    expect(parseLlmTitle('Sure, here are three titles')).toBeNull()
    expect(parseLlmTitle('word')).toBeNull()
    const fb = suggestMetadata(words)
    expect(withLlmTitle(fb, 'Stop being broke').titles[0]).toBe('Stop being broke')
    expect(withLlmTitle(fb, 'Video transcript: blah blah')).toBe(fb)
    expect(withLlmTitle(fb, 'Stop being broke').titles.length).toBeLessThanOrEqual(3)
  })
})
