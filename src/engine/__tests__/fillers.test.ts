import { describe, expect, it } from 'vitest'
import { isHardFiller, markFillers, normalizeToken } from '../fillers'
import { fillerTexts, words } from './helpers'

describe('normalizeToken', () => {
  it('lowercases and strips punctuation, keeping Indic combining marks', () => {
    expect(normalizeToken('Um,')).toBe('um')
    expect(normalizeToken('“Like”')).toBe('like')
    expect(normalizeToken('মানে,')).toBe('মানে')
    expect(normalizeToken('मतलब।')).toBe('मतलब')
  })
})

describe('isHardFiller', () => {
  it.each(['um', 'Umm,', 'uh', 'uhh...', 'hmm', 'Mm-hmm', 'erm', 'ah'])('%s is a filler', (w) => {
    expect(isHardFiller(w)).toBe(true)
  })
  it.each(['us', 'up', 'her', 'mom', 'oh', 'am', 'hum'])('%s is not', (w) => {
    expect(isHardFiller(w)).toBe(false)
  })
  it('knows Hindi and Bengali hesitations only in that language', () => {
    expect(isHardFiller('हम्म', 'hi')).toBe(true)
    expect(isHardFiller('ইয়ে', 'bn')).toBe(true)
    expect(isHardFiller('ইয়ে', 'en')).toBe(false)
  })
})

describe('markFillers', () => {
  it('always marks hesitations', () => {
    expect(fillerTexts(markFillers(words('So um I was uh going home.'), 'en'))).toEqual(['um', 'uh'])
  })

  it('marks "like" as a discourse marker but not as a verb', () => {
    expect(fillerTexts(markFillers(words('It was like, really huge.'), 'en'))).toEqual(['like,'])
    expect(fillerTexts(markFillers(words('I like pizza a lot.'), 'en'))).toEqual([])
  })

  it('marks multi-word phrases set off by commas', () => {
    const out = markFillers(words('It is, you know, pretty good.'), 'en')
    expect(fillerTexts(out)).toEqual(['you', 'know,'])
    expect(fillerTexts(markFillers(words('Do you know her?'), 'en'))).toEqual([])
  })

  it('marks sentence-opening "Basically" without a comma', () => {
    expect(fillerTexts(markFillers(words('Basically we ship today.'), 'en'))).toEqual(['Basically'])
  })

  it('does not mark "so" inside a sentence', () => {
    expect(fillerTexts(markFillers(words('I think so. Then we left.'), 'en'))).toEqual([])
    expect(fillerTexts(markFillers(words('Yes. So, we left.'), 'en'))).toEqual(['So,'])
  })

  it('marks soft words next to a hesitation', () => {
    expect(fillerTexts(markFillers(words('and um basically we won'), 'en'))).toEqual(['um', 'basically'])
  })

  it('handles Hindi and Hinglish', () => {
    expect(fillerTexts(markFillers(words('मतलब हम कल जाएंगे'), 'hi'))).toEqual(['मतलब'])
    expect(fillerTexts(markFillers(words('matlab, kal chalte hain'), 'hi'))).toEqual(['matlab,'])
    // English fillers stay on for code-mixed speech.
    expect(fillerTexts(markFillers(words('um कल चलते हैं'), 'hi'))).toEqual(['um'])
  })

  it('handles Bengali', () => {
    expect(fillerTexts(markFillers(words('মানে আমি কাল যাব'), 'bn'))).toEqual(['মানে'])
    expect(fillerTexts(markFillers(words('আমি, ইয়ে, কাল যাব'), 'bn'))).toEqual(['ইয়ে,'])
  })

  it('aggressive mode marks every soft filler', () => {
    expect(fillerTexts(markFillers(words('I like pizza'), 'en', { aggressive: true }))).toEqual(['like'])
  })

  it('does not mutate input and resets stale flags', () => {
    const input = words('hello world').map((w) => ({ ...w, isFiller: true }))
    const out = markFillers(input, 'en')
    expect(input.every((w) => w.isFiller)).toBe(true)
    expect(out.some((w) => w.isFiller)).toBe(false)
  })
})
