/** Transcript → sentences (source and edited times) for B-roll matching. */
import type { EditorWord } from '../timeline/edit'
import type { TimeRange } from '../engine/types'

export interface Sentence {
  text: string
  /** Source-time span of the spoken words. */
  start: number
  end: number
}

const END = /[.!?।॥…]["'”’)\]]*$/u

/**
 * Split the kept words into sentences: at sentence punctuation, at pauses longer than
 * `maxGapSec`, or every `maxWords` words (auto captions often have no punctuation).
 */
export function splitSentences(words: readonly EditorWord[], o: { maxGapSec?: number; maxWords?: number } = {}): Sentence[] {
  const maxGap = o.maxGapSec ?? 0.9
  const maxWords = o.maxWords ?? 18
  const out: Sentence[] = []
  let cur: EditorWord[] = []
  const flush = () => {
    const text = cur
      .map((w) => w.text.trim())
      .filter(Boolean)
      .join(' ')
      .trim()
    if (text) out.push({ text, start: cur[0].start, end: cur[cur.length - 1].end })
    cur = []
  }
  for (const w of words) {
    if (w.cut) continue
    const prev = cur.at(-1)
    if (prev && w.start - prev.end > maxGap) flush()
    cur.push(w)
    if (END.test(w.text.trim()) || cur.length >= maxWords) flush()
  }
  if (cur.length) flush()
  return out
}

/** Map a source time to edited time (seconds of removed material before it are skipped). */
export function sourceToEdited(t: number, removed: readonly TimeRange[]): number {
  let shift = 0
  for (const r of removed) {
    if (r.end <= t) shift += r.end - r.start
    else if (r.start < t) shift += t - r.start
  }
  return Math.max(0, t - shift)
}
