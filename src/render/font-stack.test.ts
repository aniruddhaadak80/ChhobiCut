import { describe, expect, it } from 'vitest'
import * as app from '../captions/fonts'
import { EMOJI_STACK, FALLBACK_FAMILIES, FALLBACK_STACK, fontString } from './font-stack'

describe('font-stack (worker-safe copy of captions/fonts)', () => {
  it('matches the app font stacks exactly', () => {
    expect(FALLBACK_STACK).toBe(app.FALLBACK_STACK)
    expect(EMOJI_STACK).toBe(app.EMOJI_STACK)
    for (const f of FALLBACK_FAMILIES) expect(app.FALLBACK_STACK).toContain(`"${f}"`)
  })
  it('builds the same font strings', () => {
    for (const [fam, w, px, it2] of [
      ['Montserrat', 900, 64.123, false],
      ['Poppins', 700, 12, true],
    ] as const)
      expect(fontString(fam, w, px, it2)).toBe(app.fontString(fam, w, px, it2))
  })
})
