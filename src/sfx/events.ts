/**
 * Auto sound effects: a whoosh on every cut (join between kept ranges) and a pop on each punch-in.
 * Pure: event times are in the edited timeline (seconds from the start of the export).
 */
import type { TimeRange } from '../engine/types'
import { sourceToEditedTime } from '../engine/cutlist'
import type { ZoomEvent } from '../ai/fx'

export type SfxKind = 'whoosh' | 'pop'

export interface SfxEvent {
  /** Edited-timeline seconds where the sound should *peak*. */
  t: number
  kind: SfxKind
  /** 0..1 relative loudness. */
  gain: number
}

/** Seconds from the start of each sample to its perceived hit (whoosh peaks mid-way). */
export const SFX_PEAK: Record<SfxKind, number> = { whoosh: 0.22, pop: 0.004 }

export interface SfxEventOptions {
  /** Ignore joins closer than this to the previous one (seconds of edited time). */
  minCutGap?: number
  /** Skip tiny cuts (silence trims under this many source seconds feel like jump-cuts, not scene cuts). */
  minCutSec?: number
}

export function sfxEvents(kept: readonly TimeRange[], zooms: readonly ZoomEvent[], opts: SfxEventOptions = {}): SfxEvent[] {
  const minCutGap = opts.minCutGap ?? 1.2
  const minCutSec = opts.minCutSec ?? 0.6
  const out: SfxEvent[] = []
  let edited = 0
  let lastCut = -Infinity
  for (let i = 0; i < kept.length; i++) {
    const r = kept[i]
    if (i > 0) {
      const removed = r.start - kept[i - 1].end
      if (removed >= minCutSec && edited - lastCut >= minCutGap) {
        out.push({ t: edited, kind: 'whoosh', gain: Math.min(1, 0.55 + removed / 6) })
        lastCut = edited
      }
    }
    edited += r.end - r.start
  }
  for (const z of zooms) {
    const t = sourceToEditedTime(z.start + Math.min(z.attack, 0.12), kept)
    if (t == null) continue
    // Never stack a pop on top of a whoosh.
    if (out.some((e) => e.kind === 'whoosh' && Math.abs(e.t - t) < 0.35)) continue
    out.push({ t, kind: 'pop', gain: z.kind === 'hook' ? 0.8 : 0.55 })
  }
  return out.sort((a, b) => a.t - b.t)
}
