import { invertRanges, keptDuration, mergeRanges, type TimeRange, type Word } from '../engine'

/** A transcript word plus editor-only flags. Structurally a Word. */
export interface EditorWord extends Word {
  /** Removed from the edit by the user (audio + video + caption). */
  cut?: boolean
  /** Manual caption line edit: `split` starts a new caption here, `join` merges into the previous one. */
  brk?: 'split' | 'join'
  /** Speaker label, when the transcript came with segments/diarization. */
  speaker?: string
}

/** Every removed range: automatic cuts plus words the user cut. */
export function removedRanges(words: readonly EditorWord[], autoCuts: readonly TimeRange[]): TimeRange[] {
  const cut: TimeRange[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (!w.cut) continue
    // Consecutive cut words take the pause between them too, so a cut phrase leaves no sliver.
    const next = words[i + 1]
    cut.push({ start: w.start, end: next?.cut && next.start > w.end ? next.start : w.end })
  }
  return mergeRanges([...autoCuts, ...cut])
}

/** Source ranges that make up the final edit. */
export function keptRanges(removed: readonly TimeRange[], duration: number): TimeRange[] {
  if (!(duration > 0)) return []
  return invertRanges(removed, duration).filter((r) => r.end - r.start >= 0.04)
}

export function inRanges(t: number, ranges: readonly TimeRange[]): boolean {
  for (const r of ranges) if (t >= r.start && t < r.end) return true
  return false
}

/** True when most (> 60%) of the word's duration falls inside removed ranges. */
export function isRemoved(w: Word, removed: readonly TimeRange[]): boolean {
  const dur = Math.max(1e-3, w.end - w.start)
  let overlap = 0
  for (const r of removed) overlap += Math.max(0, Math.min(w.end, r.end) - Math.max(w.start, r.start))
  return overlap / dur > 0.6
}

/** Words that should appear as captions: not cut and not (mostly) inside a removed range. */
export function captionWords(words: readonly EditorWord[], removed: readonly TimeRange[]): EditorWord[] {
  return words.filter((w) => !w.cut && !isRemoved(w, removed))
}

/** If `t` sits in a removed range, the next kept time (or null at the end). */
export function skipRemoved(t: number, kept: readonly TimeRange[]): number | null {
  for (const r of kept) {
    if (t < r.start) return r.start
    if (t < r.end) return t
  }
  return null
}

export { keptDuration }
