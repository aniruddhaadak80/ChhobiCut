import { clipEnd, type NleEnv } from './model'
import type { Sequence } from './schema'

export interface SnapOptions {
  /** Snap distance in seconds (the UI converts ~8 px at the current zoom). */
  threshold: number
  /** Playhead time, also a snap target. */
  playhead?: number
}

/** Edit points of a sequence: 0, clip starts and ends, markers and the playhead. */
export function snapPoints(seq: Sequence, env?: NleEnv, opts: { exclude?: ReadonlySet<string>; playhead?: number } = {}): number[] {
  const pts = new Set<number>([0])
  for (const t of seq.tracks)
    for (const c of t.clips) {
      if (opts.exclude?.has(c.id)) continue
      pts.add(c.start)
      pts.add(clipEnd(c, env))
    }
  for (const m of seq.markers ?? []) pts.add(m.t)
  if (opts.playhead !== undefined && opts.playhead >= 0) pts.add(opts.playhead)
  return [...pts].sort((a, b) => a - b)
}

/** Nearest point within `threshold`, or `t` unchanged. */
export function snapTime(t: number, points: readonly number[], threshold: number): { time: number; snapped: boolean; point?: number } {
  let best: number | undefined
  let bestD = threshold
  for (const p of points) {
    const d = Math.abs(p - t)
    if (d <= bestD) {
      bestD = d
      best = p
    }
  }
  return best === undefined ? { time: t, snapped: false } : { time: best, snapped: true, point: best }
}
