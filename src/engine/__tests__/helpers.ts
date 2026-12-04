import type { Word } from '../types'

/** Build words from "text@start-end" specs or from plain text spaced 0.4 s apart. */
export function words(spec: string): Word[] {
  if (spec.includes('@')) {
    return spec.split(/\s+/).map((tok, i) => {
      const [text, range] = tok.split('@')
      const [s, e] = range.split('-').map(Number)
      return { id: `w${i}`, text, start: s, end: e }
    })
  }
  return spec.split(/\s+/).map((text, i) => ({ id: `w${i}`, text, start: i * 0.4, end: i * 0.4 + 0.3 }))
}

export const fillerTexts = (ws: Word[]) => ws.filter((w) => w.isFiller).map((w) => w.text)
