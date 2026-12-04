import { detectSilences, type SilenceOptions } from './silence'
import type { TimeRange, Transcript, Word } from './types'

export interface CutListOptions extends Pick<SilenceOptions, 'minGapSec' | 'padSec'> {
  removeSilences?: boolean
  removeFillers?: boolean
  /** Precomputed silences (e.g. from audio energy). Defaults to transcript word gaps. */
  silences?: TimeRange[]
  /** Kept fragments shorter than this are dropped too (default 0.08 s). */
  minKeepSec?: number
}

/** Sort and merge overlapping/touching ranges. */
export function mergeRanges(ranges: readonly TimeRange[], epsilon = 1e-3): TimeRange[] {
  const sorted = ranges.filter((r) => r.end > r.start).map((r) => ({ ...r })).sort((a, b) => a.start - b.start)
  const out: TimeRange[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.start <= last.end + epsilon) last.end = Math.max(last.end, r.end)
    else out.push(r)
  }
  return out
}

/** `[0, duration]` minus `removed`. */
export function invertRanges(removed: readonly TimeRange[], duration: number): TimeRange[] {
  const kept: TimeRange[] = []
  let cursor = 0
  for (const r of mergeRanges(removed)) {
    const s = Math.max(0, Math.min(duration, r.start))
    if (s > cursor) kept.push({ start: cursor, end: s })
    cursor = Math.max(cursor, Math.min(duration, r.end))
  }
  if (cursor < duration) kept.push({ start: cursor, end: duration })
  return kept
}

/** Removed range for a filler: the word plus any gap that touches a neighbouring cut. */
function fillerRanges(words: readonly Word[]): TimeRange[] {
  const out: TimeRange[] = []
  for (let i = 0; i < words.length; i++) {
    if (!words[i].isFiller) continue
    // Extend over the silence up to the next spoken word so the cut lands cleanly.
    const next = words.slice(i + 1).find((w) => !w.isFiller)
    const end = next ? Math.max(words[i].end, Math.min(next.start, words[i].end + 0.25)) : words[i].end
    out.push({ start: words[i].start, end })
  }
  return out
}

/**
 * Ranges of the source media to keep, in source time, sorted and non-overlapping.
 * Concatenating them produces the tightened edit.
 */
export function buildCutList(transcript: Transcript, opts: CutListOptions = {}): TimeRange[] {
  const removeSilences = opts.removeSilences ?? true
  const removeFillers = opts.removeFillers ?? true
  const minKeep = opts.minKeepSec ?? 0.08
  const removed: TimeRange[] = []
  if (removeSilences) {
    removed.push(...(opts.silences ?? detectSilences(transcript, { minGapSec: opts.minGapSec, padSec: opts.padSec })))
  }
  if (removeFillers) removed.push(...fillerRanges(transcript.words))
  const kept = invertRanges(removed, transcript.durationSec)
  return kept.filter((r) => r.end - r.start >= minKeep).map((r) => ({ start: round3(r.start), end: round3(r.end) }))
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000
}

/** Total length of the edit. */
export function keptDuration(kept: readonly TimeRange[]): number {
  return round3(kept.reduce((s, r) => s + (r.end - r.start), 0))
}

/** Map a source time to edited time; returns null if it falls inside a cut. */
export function sourceToEditedTime(t: number, kept: readonly TimeRange[]): number | null {
  let offset = 0
  for (const r of kept) {
    if (t < r.start) return null
    if (t <= r.end) return round3(offset + (t - r.start))
    offset += r.end - r.start
  }
  return null
}

/** Map an edited-timeline time back to source time (clamped to the media). */
export function editedToSourceTime(t: number, kept: readonly TimeRange[]): number {
  let offset = 0
  for (const r of kept) {
    const len = r.end - r.start
    if (t <= offset + len) return round3(r.start + Math.max(0, t - offset))
    offset += len
  }
  return kept.length ? kept[kept.length - 1].end : 0
}

/**
 * Rebase a transcript onto the edited timeline: words fully inside a cut are dropped,
 * words that straddle a cut are clipped to the kept part.
 */
export function remapTranscript(transcript: Transcript, kept: readonly TimeRange[]): Transcript {
  const words: Word[] = []
  let offset = 0
  for (const r of kept) {
    for (const w of transcript.words) {
      const s = Math.max(w.start, r.start)
      const e = Math.min(w.end, r.end)
      // Keep a word in the range that holds most of it, so straddling words appear once.
      if (e - s <= 0 || e - s < (w.end - w.start) / 2) continue
      words.push({ ...w, start: round3(offset + s - r.start), end: round3(offset + e - r.start) })
    }
    offset += r.end - r.start
  }
  return { ...transcript, words, durationSec: round3(offset) }
}
