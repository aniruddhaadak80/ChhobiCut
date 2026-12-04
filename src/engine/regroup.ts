import { joinsWithoutSpaces } from './languages'
import type { CaptionPage, Word } from './types'

export interface RegroupOptions {
  /** Default 3 — short punchy lines for Shorts/Reels. */
  maxWordsPerLine?: number
  /** Default 20. */
  maxCharsPerLine?: number
  /** Default 2.5 s. */
  maxLineDurationSec?: number
  /** Lines shown together on one page (default 1). */
  linesPerPage?: number
  /** A pause longer than this always starts a new page (default 0.6 s). */
  maxGapSec?: number
  /** Break after sentence-ending punctuation (default true). */
  breakOnPunctuation?: boolean
  /** Leave filler words out of the captions (default false). */
  dropFillers?: boolean
  /** Language code; spaces are omitted between words for zh/ja/th/... */
  language?: string
}

const SENTENCE_END = /[.!?।॥…。！？]["'”’)]*$/u

export function joinWords(words: readonly Word[], language?: string): string {
  const sep = language && joinsWithoutSpaces(language) ? '' : ' '
  return words
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(sep)
}

/** Split words into display pages of 1..linesPerPage lines each. */
export function regroupWords(words: readonly Word[], opts: RegroupOptions = {}): CaptionPage[] {
  const maxWords = Math.max(1, opts.maxWordsPerLine ?? 3)
  const maxChars = Math.max(1, opts.maxCharsPerLine ?? 20)
  const maxDur = opts.maxLineDurationSec ?? 2.5
  const linesPerPage = Math.max(1, opts.linesPerPage ?? 1)
  const maxGap = opts.maxGapSec ?? 0.6
  const breakOnPunct = opts.breakOnPunctuation ?? true
  const sep = opts.language && joinsWithoutSpaces(opts.language) ? 0 : 1

  const input = words.filter((w) => w.text.trim() !== '' && !(opts.dropFillers && w.isFiller))

  // Pass 1: lines. `hardBreak[i]` marks lines that must end their page (pause / sentence end).
  const lines: Word[][] = []
  const hardBreak: boolean[] = []
  let line: Word[] = []
  let chars = 0
  const flush = (hard: boolean) => {
    if (line.length) {
      lines.push(line)
      hardBreak.push(hard)
    }
    line = []
    chars = 0
  }
  for (let i = 0; i < input.length; i++) {
    const w = input[i]
    const len = w.text.trim().length
    if (line.length) {
      const prev = line[line.length - 1]
      const gap = w.start - prev.end
      if (gap > maxGap) flush(true)
      else if (
        line.length >= maxWords ||
        chars + sep + len > maxChars ||
        w.end - line[0].start > maxDur
      )
        flush(false)
    }
    line.push(w)
    chars += (line.length > 1 ? sep : 0) + len
    if (breakOnPunct && SENTENCE_END.test(w.text.trim())) flush(true)
  }
  flush(true)

  // Pass 2: pages of up to `linesPerPage` lines, never across a hard break.
  const pages: CaptionPage[] = []
  let current: Word[][] = []
  const emit = () => {
    if (!current.length) return
    const flat = current.flat()
    pages.push({
      id: `p${pages.length}`,
      start: flat[0].start,
      end: flat[flat.length - 1].end,
      text: current.map((l) => joinWords(l, opts.language)).join('\n'),
      lines: current,
      words: flat,
    })
    current = []
  }
  lines.forEach((l, i) => {
    current.push(l)
    if (current.length >= linesPerPage || hardBreak[i]) emit()
  })
  emit()
  return pages
}
