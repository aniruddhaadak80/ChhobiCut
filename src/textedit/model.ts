/**
 * Text-based editing ("edit the video by editing the transcript").
 *
 * Pure functions over the project's word list and automatic cut ranges. Every edit is
 * expressed with the existing cut model (`EditorWord.cut` + `Project.autoCuts`), so the
 * preview, the timeline and every exporter follow it with no extra wiring.
 */
// Direct engine imports (not '../engine'): keeps this module free of the worker client so the
// Node CLI / MCP server can share it.
import { mergeRanges } from '../engine/cutlist'
import { normalizeToken } from '../engine/fillers'
import { joinWords } from '../engine/regroup'
import { detectSilences } from '../engine/silence'
import type { CaptionPage, TimeRange } from '../engine/types'
import { isRemoved, type EditorWord } from '../timeline/edit'

export const round3 = (x: number) => Math.round(x * 1000) / 1000

/** Inclusive word-index range. */
export interface Span {
  from: number
  to: number
}

export function orderSpan(a: number, b: number): Span {
  return a <= b ? { from: a, to: b } : { from: b, to: a }
}

// ── ranges ─────────────────────────────────────────────────────────────

/** `ranges` minus `cut`. */
export function subtractRange(ranges: readonly TimeRange[], cut: TimeRange): TimeRange[] {
  const out: TimeRange[] = []
  for (const r of ranges) {
    if (r.end <= cut.start || r.start >= cut.end) {
      out.push({ ...r })
      continue
    }
    if (r.start < cut.start) out.push({ start: r.start, end: cut.start })
    if (r.end > cut.end) out.push({ start: cut.end, end: r.end })
  }
  return out.filter((r) => r.end - r.start > 1e-3)
}

/** Fraction (0..1) of `r` covered by `ranges`. */
export function coverage(r: TimeRange, ranges: readonly TimeRange[]): number {
  const len = r.end - r.start
  if (len <= 0) return 0
  let c = 0
  for (const x of mergeRanges(ranges)) c += Math.max(0, Math.min(r.end, x.end) - Math.max(r.start, x.start))
  return Math.min(1, c / len)
}

// ── cut / restore ──────────────────────────────────────────────────────

/** A word is "gone" when the user cut it or an automatic cut swallowed most of it. */
export function isGone(w: EditorWord, removed: readonly TimeRange[]): boolean {
  return !!w.cut || isRemoved(w, removed)
}

/** True when every word in the span is already gone (so Delete should restore). */
export function spanIsGone(words: readonly EditorWord[], span: Span, removed: readonly TimeRange[]): boolean {
  for (let i = span.from; i <= span.to; i++) if (words[i] && !isGone(words[i], removed)) return false
  return true
}

export function cutSpan(words: readonly EditorWord[], span: Span): EditorWord[] {
  return words.map((w, i) => (i >= span.from && i <= span.to && !w.cut ? { ...w, cut: true } : w))
}

/** Un-cut the words and lift any automatic cut over them (fillers, silences inside the span). */
export function restoreSpan(
  words: readonly EditorWord[],
  autoCuts: readonly TimeRange[],
  span: Span,
): { words: EditorWord[]; autoCuts: TimeRange[] } {
  const a = words[span.from]
  const b = words[span.to]
  if (!a || !b) return { words: [...words], autoCuts: [...autoCuts] }
  return {
    words: words.map((w, i) => (i >= span.from && i <= span.to && w.cut ? { ...w, cut: false } : w)),
    autoCuts: subtractRange(autoCuts, { start: a.start, end: b.end }),
  }
}

// ── one-click cleanup ──────────────────────────────────────────────────

/** Indices of filler words (um, uh, "you know"...) still in the edit. */
export function findFillers(words: readonly EditorWord[], removed: readonly TimeRange[] = []): number[] {
  const out: number[] = []
  words.forEach((w, i) => {
    if (w.isFiller && !isGone(w, removed)) out.push(i)
  })
  return out
}

const SENTENCE_END = /[.!?।॥…]["'”’)]*$/u
/** Doubled words that are usually grammatical, not a stumble. */
const LEGIT_DOUBLES = new Set(['that', 'had', 'very', 'really', 'bye', 'no', 'yes', 'ha', 'so', 'knock', 'tick', 'chop', 'night', 'জানি', 'না', 'হ্যাঁ', 'হ্যা', 'হাঁ', 'नहीं', 'हाँ', 'हां'])

/**
 * Indices to cut for stutters and repeats: fragments like "w- want", doubled words
 * ("the the") and repeated phrases ("I think I think"). The last copy is kept.
 */
export function findRepeats(words: readonly EditorWord[], removed: readonly TimeRange[] = []): number[] {
  // Work on the words still in the edit so a repeat across a cut is still found.
  const live = words.map((w, i) => ({ w, i })).filter(({ w }) => !isGone(w, removed))
  const norm = live.map(({ w }) => normalizeToken(w.text))
  const cut = new Set<number>()
  const maxGap = 1.2
  for (let k = 0; k < live.length; k++) {
    if (cut.has(k) || !norm[k]) continue
    const raw = live[k].w.text.trim()
    // Stutter fragment: "w-", "wa—", "I-I" written as one token is left alone.
    if (/[-–—]$/.test(raw) && k + 1 < live.length) {
      const frag = normalizeToken(raw)
      if (frag && norm[k + 1].startsWith(frag) && live[k + 1].w.start - live[k].w.end < maxGap) {
        cut.add(k)
        continue
      }
    }
    // Repeated n-grams, longest first.
    for (let n = 3; n >= 1; n--) {
      if (k + 2 * n > live.length) continue
      let same = true
      for (let m = 0; m < n && same; m++) same = norm[k + m] !== '' && norm[k + m] === norm[k + n + m]
      if (!same) continue
      if (n === 1 && LEGIT_DOUBLES.has(norm[k])) continue
      const firstEnd = live[k + n - 1].w
      if (SENTENCE_END.test(firstEnd.text.trim())) continue
      if (live[k + n].w.start - firstEnd.end > maxGap) continue
      for (let m = 0; m < n; m++) cut.add(k + m)
      k += n - 1
      break
    }
  }
  return [...cut].map((k) => live[k].i).sort((a, b) => a - b)
}

/** Pauses between the words still in the edit, trimmed by `padSec` and not yet removed. */
export function findPauses(
  words: readonly EditorWord[],
  duration: number,
  removed: readonly TimeRange[],
  opts: { minGapSec: number; padSec: number },
): TimeRange[] {
  const live = words.filter((w) => !isGone(w, removed))
  if (!live.length || !(duration > 0)) return []
  const ranges = detectSilences({ language: 'en', words: live, durationSec: duration }, opts)
  return ranges.filter((r) => coverage(r, removed) < 0.6).map((r) => ({ start: round3(r.start), end: round3(r.end) }))
}

/** Gap before word `i` in source time (from the previous word's end), or null if none. */
export function gapBefore(words: readonly EditorWord[], i: number): TimeRange | null {
  if (i <= 0) return words[0] && words[0].start > 0 ? { start: 0, end: words[0].start } : null
  const r = { start: words[i - 1].end, end: words[i].start }
  return r.end > r.start ? r : null
}

/** Remove the gap (trimmed by `pad`) or, if it is already mostly removed, bring it back. */
export function toggleGap(autoCuts: readonly TimeRange[], removed: readonly TimeRange[], gap: TimeRange, pad: number): TimeRange[] {
  if (coverage(gap, removed) >= 0.6) return subtractRange(autoCuts, gap)
  const p = Math.min(pad, (gap.end - gap.start) / 4)
  return mergeRanges([...autoCuts, { start: round3(gap.start + p), end: round3(gap.end - p) }])
}

// ── search & replace ───────────────────────────────────────────────────

export interface SearchOptions {
  /** Match whole words only (single-word queries match inside words otherwise). */
  wholeWord?: boolean
  caseSensitive?: boolean
}

const fold = (s: string, cs: boolean) => (cs ? s.normalize('NFC') : s.normalize('NFC').toLocaleLowerCase())
const strip = (s: string, cs: boolean) => fold(s, cs).replace(/[\p{P}\p{S}\s]/gu, '')

/** Word spans matching `query`. Multi-word queries match consecutive words, ignoring punctuation. */
export function searchWords(words: readonly EditorWord[], query: string, opts: SearchOptions = {}): Span[] {
  const cs = !!opts.caseSensitive
  const tokens = query.trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const out: Span[] = []
  if (tokens.length === 1) {
    const q = fold(tokens[0], cs)
    const qs = strip(tokens[0], cs)
    words.forEach((w, i) => {
      const hit = opts.wholeWord ? (qs ? strip(w.text, cs) === qs : fold(w.text, cs).trim() === q) : fold(w.text, cs).includes(q)
      if (hit) out.push({ from: i, to: i })
    })
    return out
  }
  const qt = tokens.map((t) => strip(t, cs))
  for (let i = 0; i + qt.length <= words.length; i++) {
    let ok = true
    for (let k = 0; k < qt.length && ok; k++) ok = strip(words[i + k].text, cs) === qt[k]
    if (ok) {
      out.push({ from: i, to: i + qt.length - 1 })
      i += qt.length - 1
    }
  }
  return out
}

let seq = 0
const freshId = (base: string, k: number) => `${base}.${k}.${(Date.now() + seq++).toString(36)}`

/**
 * Replace the words in `span` with `text`. The new words share the span's time, split by
 * character length; the first keeps the original id (and its emphasis/emoji). Empty text
 * cuts the span instead of deleting it, so it can be restored.
 */
export function replaceSpan(words: readonly EditorWord[], span: Span, text: string): EditorWord[] {
  const a = words[span.from]
  const b = words[span.to]
  if (!a || !b) return [...words]
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return cutSpan(words, span)
  if (span.from === span.to && tokens.length === 1 && tokens[0] === a.text) return [...words]
  const total = tokens.reduce((s, t) => s + t.length + 1, 0)
  const len = b.end - a.start
  let t = a.start
  const parts: EditorWord[] = tokens.map((tk, k) => {
    const dur = (len * (tk.length + 1)) / total
    const w: EditorWord = { ...a, id: k === 0 ? a.id : freshId(a.id, k), text: tk, start: round3(t), end: round3(t + dur), isFiller: false, cut: false }
    if (k > 0) delete w.brk
    t += dur
    return w
  })
  parts[parts.length - 1].end = b.end
  return [...words.slice(0, span.from), ...parts, ...words.slice(span.to + 1)]
}

/** Replace every match. Single-word queries replace inside the word ("colour" → "color" in "colours,"). */
export function replaceAll(words: readonly EditorWord[], query: string, replacement: string, opts: SearchOptions = {}): { words: EditorWord[]; count: number } {
  const spans = searchWords(words, query, opts)
  if (!spans.length) return { words: [...words], count: 0 }
  const single = query.trim().split(/\s+/).length === 1
  let out = [...words]
  for (const s of [...spans].reverse()) out = replaceMatch(out, s, query, replacement, opts, single)
  return { words: out, count: spans.length }
}

export function replaceMatch(
  words: readonly EditorWord[],
  span: Span,
  query: string,
  replacement: string,
  opts: SearchOptions = {},
  single = query.trim().split(/\s+/).length === 1,
): EditorWord[] {
  if (single) {
    const w = words[span.from]
    const q = query.trim()
    const re = new RegExp(escapeRe(q), opts.caseSensitive ? 'gu' : 'giu')
    const next = w.text.replace(re, replacement.trim())
    return replaceSpan(words, span, next)
  }
  // Keep the trailing punctuation of the last matched word ("you know," → "honestly,").
  const tail = words[span.to].text.match(/[\p{P}]+$/u)?.[0] ?? ''
  const rep = replacement.trim()
  return replaceSpan(words, span, rep && !/[\p{P}]$/u.test(rep) ? rep + tail : rep)
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ── timing ─────────────────────────────────────────────────────────────

export type NudgeEdge = 'start' | 'end' | 'both'
const MIN_WORD = 0.02

/** Shift a word's start and/or end, never past its neighbours or the media. */
export function nudgeWord(words: readonly EditorWord[], i: number, edge: NudgeEdge, delta: number, duration = Infinity): EditorWord[] {
  const w = words[i]
  if (!w) return [...words]
  const lo = i > 0 ? words[i - 1].end : 0
  const hi = i + 1 < words.length ? words[i + 1].start : duration
  let { start, end } = w
  if (edge === 'both') {
    const d = Math.max(lo - start, Math.min(hi - end, delta))
    start += d
    end += d
  } else if (edge === 'start') start = Math.max(lo, Math.min(end - MIN_WORD, start + delta))
  else end = Math.min(hi, Math.max(start + MIN_WORD, end + delta))
  if (round3(start) === w.start && round3(end) === w.end) return [...words]
  return words.map((x, k) => (k === i ? { ...x, start: round3(start), end: round3(end) } : x))
}

// ── caption lines ──────────────────────────────────────────────────────

/** Start a new caption at word `i` (toggles off a split that is already there). */
export function toggleSplit(words: readonly EditorWord[], i: number): EditorWord[] {
  return words.map((w, k) => {
    if (k !== i) return w
    const next = { ...w }
    if (w.brk === 'split') delete next.brk
    else next.brk = 'split'
    return next
  })
}

/** Join the caption that starts at word `i` onto the previous one (toggles). */
export function toggleJoin(words: readonly EditorWord[], i: number): EditorWord[] {
  return words.map((w, k) => {
    if (k !== i) return w
    const next = { ...w }
    if (w.brk === 'join') delete next.brk
    else next.brk = 'join'
    return next
  })
}

/**
 * Apply the user's manual line edits to automatically grouped caption pages:
 * a word marked `split` starts a new page; a page whose first word is marked `join`
 * continues the previous page's last line.
 */
export function applyLineEdits(pages: readonly CaptionPage[], language?: string): CaptionPage[] {
  const brk = (w: unknown) => (w as EditorWord).brk
  if (!pages.some((p) => p.words.some((w) => brk(w)))) return pages as CaptionPage[]
  // Split.
  const split: { lines: CaptionPage['lines'] }[] = []
  for (const p of pages) {
    let cur: CaptionPage['lines'] = []
    for (const line of p.lines) {
      let part: CaptionPage['words'] = []
      for (const w of line) {
        if (brk(w) === 'split' && (part.length || cur.length)) {
          if (part.length) cur.push(part)
          split.push({ lines: cur })
          cur = []
          part = []
        }
        part.push(w)
      }
      if (part.length) cur.push(part)
    }
    if (cur.length) split.push({ lines: cur })
  }
  // Join.
  const joined: CaptionPage['lines'][] = []
  for (const s of split) {
    const prev = joined[joined.length - 1]
    if (prev && brk(s.lines[0][0]) === 'join') {
      const [first, ...rest] = s.lines
      prev[prev.length - 1] = [...prev[prev.length - 1], ...first]
      prev.push(...rest)
    } else joined.push(s.lines.map((l) => [...l]))
  }
  return joined.map((lines, k) => {
    const flat = lines.flat()
    return {
      id: `p${k}`,
      start: flat[0].start,
      end: flat[flat.length - 1].end,
      text: lines.map((l) => joinWords(l, language)).join('\n'),
      lines,
      words: flat,
    }
  })
}

// ── speakers & paragraphs ──────────────────────────────────────────────

export function speakers(words: readonly EditorWord[]): string[] {
  const seen = new Set<string>()
  for (const w of words) if (w.speaker) seen.add(w.speaker)
  return [...seen]
}

export function renameSpeaker(words: readonly EditorWord[], from: string, to: string): EditorWord[] {
  const name = to.trim()
  if (!name || name === from) return [...words]
  return words.map((w) => (w.speaker === from ? { ...w, speaker: name } : w))
}

export interface Paragraph {
  /** Index of the first word. */
  from: number
  to: number
  speaker?: string
}

/** Paragraphs for display: break on speaker change, long pauses and sentence ends (when long). */
export function toParagraphs(words: readonly EditorWord[]): Paragraph[] {
  const out: Paragraph[] = []
  let cur: Paragraph | null = null
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const prev = words[i - 1]
    const len = cur ? i - cur.from : 0
    const brk =
      !cur ||
      w.speaker !== prev.speaker ||
      w.start - prev.end > 1.5 ||
      (len >= 12 && SENTENCE_END.test(prev.text.trim())) ||
      len >= 60
    if (brk) {
      if (cur) cur.to = i - 1
      cur = { from: i, to: i, speaker: w.speaker }
      out.push(cur)
    }
  }
  if (cur) cur.to = words.length - 1
  return out
}

/** Total source seconds of a span (first start → last end). */
export function spanDuration(words: readonly EditorWord[], span: Span): number {
  const a = words[span.from]
  const b = words[span.to]
  return a && b ? round3(b.end - a.start) : 0
}
