import { describe, expect, it } from 'vitest'
import { badTakeIndices, findBadTakes, lcsLength, type TakeWord } from './badtakes'

/** Words from "text|gap" chunks: each word 0.25 s, `|` adds a 0.6 s pause, `‖` a 0.05 s one. */
function speak(script: string): TakeWord[] {
  const out: TakeWord[] = []
  let t = 0
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    if (tok === '|') {
      t += 0.6
      continue
    }
    out.push({ text: tok, start: +t.toFixed(3), end: +(t + 0.22).toFixed(3) })
    t += 0.25
  }
  return out
}
const texts = (w: TakeWord[], idx: number[]) => idx.map((i) => w[i].text).join(' ')

describe('lcsLength', () => {
  it('counts the longest common subsequence', () => {
    expect(lcsLength(['a', 'b', 'c', 'd'], ['a', 'c', 'd'])).toBe(3)
    expect(lcsLength([], ['a'])).toBe(0)
  })
})

describe('findBadTakes', () => {
  it('cuts an abandoned start after a pause and keeps the retake', () => {
    const w = speak('So today I want to | So today I want to show you this.')
    const takes = findBadTakes(w)
    expect(takes).toHaveLength(1)
    expect(texts(w, takes[0].indices)).toBe('So today I want to')
    expect(w[takes[0].keptFrom].text).toBe('So')
    expect(takes[0].keptFrom).toBe(5)
    expect(takes[0].similarity).toBe(1)
  })

  it('keeps only the last of several attempts', () => {
    const w = speak('This is the. This is the best way. This is the best way to learn.')
    const takes = findBadTakes(w)
    expect(takes).toHaveLength(2)
    expect(texts(w, badTakeIndices(takes))).toBe('This is the. This is the best way.')
  })

  it('handles fuzzy retakes (reworded attempt)', () => {
    const w = speak("We're going to build an agent that | We're going to build a small agent that reads your mail.")
    const takes = findBadTakes(w)
    expect(takes).toHaveLength(1)
    expect(texts(w, takes[0].indices)).toBe("We're going to build an agent that")
  })

  it('catches a mid-sentence restart after a dash', () => {
    const w = speak('I think the best way to— the best way to learn is by doing.')
    const takes = findBadTakes(w)
    expect(takes).toHaveLength(1)
    expect(texts(w, takes[0].indices)).toBe('the best way to—')
  })

  it('leaves normal speech alone', () => {
    for (const s of [
      'We went to the shop. We went home after that.',
      'I like the cat and I like the dog.',
      'And so my fellow Americans, ask not what your country can do for you, ask what you can do for your country.',
      'The plan is simple. The team ships on Friday and the users get it Monday.',
    ]) {
      expect(findBadTakes(speak(s)), s).toEqual([])
    }
  })

  it('leaves exact short in-sentence doubles to findRepeats', () => {
    expect(findBadTakes(speak('I want to, I want to go home now.'))).toEqual([])
  })

  it('skips words already gone, so a retake across a cut is still found', () => {
    const w = speak('So today um I want to | So today I want to show you this.')
    const takes = findBadTakes(w, { isGone: (i) => w[i].text === 'um' })
    expect(takes).toHaveLength(1)
    expect(texts(w, takes[0].indices)).toBe('So today I want to')
    expect(findBadTakes(w, { isGone: (i) => i < 6 })).toEqual([])
  })

  it('respects the max take length', () => {
    const w = speak('So today I want to | So today I want to show you this.')
    expect(findBadTakes(w, { maxTakeWords: 3 })).toEqual([])
  })
})
