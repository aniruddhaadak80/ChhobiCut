/**
 * Editor glue for the NLE: the timeline lives on the open project (`project.timeline`), so it is
 * saved, autosaved and undone/redone together with the captions. Transient NLE UI state (view,
 * selection, sequence playhead) lives in `nleUi`.
 */
import { useMemo } from 'react'
import { createStore, getProject, updateProject, useProject, useStore } from '../state/store'
import { toast } from '../app/toast'
import { NleError, sequenceDuration, type NleEnv } from './model'
import { activeSequence, envOf, timelineOf, usesNle } from './project'
import { applyOp, type NleOp } from './ops'
import type { Sequence, Timeline } from './schema'

export { activeSequence, envOf, timelineOf, usesNle }

export function useTimeline(): Timeline {
  return useProject((p) => timelineOf(p))
}

export function useNleEnv(): NleEnv {
  const words = useProject((p) => p.words)
  const autoCuts = useProject((p) => p.autoCuts)
  const media = useProject((p) => p.media)
  return useMemo(() => envOf({ words, autoCuts, media }), [words, autoCuts, media])
}

export function useActiveSequence(): Sequence {
  return useProject((p) => activeSequence(p))
}

export function useUsesNle(): boolean {
  return useProject((p) => usesNle(p))
}

export function useSequenceDuration(): number {
  const seq = useActiveSequence()
  const env = useNleEnv()
  return useMemo(() => sequenceDuration(seq, env), [seq, env])
}

/**
 * Apply ops to the open project's timeline as one undo step. Returns false (and shows a toast)
 * when an op is refused, e.g. on a locked track.
 */
export function editTimeline(ops: NleOp | NleOp[] | ((tl: Timeline, env: NleEnv) => Timeline), opts: { key?: string; quiet?: boolean } = {}): boolean {
  const p = getProject()
  if (!p) return false
  const env = envOf(p)
  let next: Timeline
  try {
    const tl = timelineOf(p)
    next = typeof ops === 'function' ? ops(tl, env) : (Array.isArray(ops) ? ops : [ops]).reduce((acc, op) => applyOp(acc, op, env), tl)
  } catch (e) {
    if (e instanceof NleError) {
      if (!opts.quiet) toast(e.message, { kind: 'error' })
      return false
    }
    throw e
  }
  if (next === p.timeline) return true
  updateProject((pp) => ({ ...pp, timeline: next }), { key: opts.key })
  return true
}

// ── transient UI state ──────────────────────────────────────────────────

export interface NleUiState {
  /** Bottom panel: the classic captions timeline or the multi-track editor. */
  view: 'captions' | 'tracks'
  selection: string[]
  /** Sequence playhead (seconds) and transport. */
  time: number
  playing: boolean
  snapping: boolean
  /** Pixels per second in the tracks view. */
  pps: number
  dialog: null | 'lossless' | 'beat'
}

export const nleUi = createStore<NleUiState>({ view: 'captions', selection: [], time: 0, playing: false, snapping: true, pps: 60, dialog: null })

export function useNleUi<S>(selector: (s: NleUiState) => S): S {
  return useStore(nleUi, selector)
}

export function setNleUi(patch: Partial<NleUiState>): void {
  nleUi.set((s) => ({ ...s, ...patch }))
}
