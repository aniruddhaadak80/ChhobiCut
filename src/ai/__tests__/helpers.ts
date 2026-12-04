import type { Word } from '../../engine/types'

let n = 0
/** Words for a sentence spoken at `wps` words/s starting at `start`, optionally followed by a pause. */
export function say(text: string, start: number, wps = 2.8): Word[] {
  const toks = text.split(/\s+/).filter(Boolean)
  const d = 1 / wps
  return toks.map((t, i) => ({ id: `w${++n}`, text: t, start: start + i * d, end: start + i * d + d * 0.9 }))
}

/** Concatenate sentences with `gap` seconds between them. */
export function script(sentences: string[], gap = 0.35, wps = 2.8, start = 0): Word[] {
  const out: Word[] = []
  let t = start
  for (const s of sentences) {
    const ws = say(s, t, wps)
    out.push(...ws)
    t = ws[ws.length - 1].end + gap
  }
  return out
}
