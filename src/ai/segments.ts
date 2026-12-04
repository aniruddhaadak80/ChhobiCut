import type { Word } from '../engine/types'

/** A run of consecutive words treated as one thought (sentence or pause-delimited phrase). */
export interface Segment {
  /** Index of the first word in the source array. */
  from: number
  /** Index one past the last word. */
  to: number
  start: number
  end: number
  text: string
  /** True when the last word carries terminal punctuation (. ? ! … or CJK equivalents). */
  terminal: boolean
}

export interface SegmentOptions {
  /** A silence at least this long ends a segment even without punctuation. */
  pauseSec?: number
  /** Force a break after this many words (keeps runaway unpunctuated speech manageable). */
  maxWords?: number
  /** Join words with spaces (false for zh/ja/th...). */
  spaced?: boolean
}

const TERMINAL = /[.?!…。？！]["'”’)\]]*$/

export function isTerminal(text: string): boolean {
  return TERMINAL.test(text.trim())
}

export function joinText(words: readonly Pick<Word, 'text'>[], spaced = true): string {
  return words
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(spaced ? ' ' : '')
}

/** Split a word list into sentence-like segments by punctuation and pauses. */
export function splitSegments(words: readonly Word[], opts: SegmentOptions = {}): Segment[] {
  const pauseSec = opts.pauseSec ?? 0.8
  const maxWords = opts.maxWords ?? 40
  const spaced = opts.spaced ?? true
  const out: Segment[] = []
  let from = 0
  const flush = (to: number) => {
    if (to <= from) return
    const slice = words.slice(from, to)
    out.push({
      from,
      to,
      start: slice[0].start,
      end: slice[slice.length - 1].end,
      text: joinText(slice, spaced),
      terminal: isTerminal(slice[slice.length - 1].text),
    })
    from = to
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const next = words[i + 1]
    const gap = next ? next.start - w.end : Infinity
    if (isTerminal(w.text) || gap >= pauseSec || i + 1 - from >= maxWords) flush(i + 1)
  }
  flush(words.length)
  return out
}
