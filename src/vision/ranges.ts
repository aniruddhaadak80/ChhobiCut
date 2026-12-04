import { mergeRanges } from '../engine/cutlist'
import type { TimeRange } from '../engine/types'

/** Remove `cut` from every range (splitting ranges that contain it). */
export function subtractRange(ranges: readonly TimeRange[], cut: TimeRange): TimeRange[] {
  const out: TimeRange[] = []
  for (const r of ranges) {
    if (cut.end <= r.start || cut.start >= r.end) {
      out.push(r)
      continue
    }
    if (cut.start > r.start) out.push({ start: r.start, end: cut.start })
    if (cut.end < r.end) out.push({ start: cut.end, end: r.end })
  }
  return out.filter((r) => r.end - r.start > 1e-3)
}

/** Add a removed range to a cut list (merged, sorted). */
export function addRange(ranges: readonly TimeRange[], add: TimeRange): TimeRange[] {
  return mergeRanges([...ranges, add])
}
