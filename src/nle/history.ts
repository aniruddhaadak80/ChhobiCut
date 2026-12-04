import { applyOp, type NleOp } from './ops'
import type { NleEnv } from './model'
import type { Timeline } from './schema'

/**
 * A standalone undo/redo stack over a Timeline, for callers outside the editor (the agent, the
 * MCP server, tests). The editor itself keeps undo in the project store, so timeline edits and
 * caption edits share one history there.
 */
export interface TimelineHistory {
  readonly present: Timeline
  readonly canUndo: boolean
  readonly canRedo: boolean
  apply(op: NleOp, env?: NleEnv): Timeline
  /** Replace the present with an already computed timeline (one undo step). */
  commit(next: Timeline): Timeline
  undo(): Timeline
  redo(): Timeline
}

export function createHistory(initial: Timeline, limit = 200): TimelineHistory {
  let past: Timeline[] = []
  let present = initial
  let future: Timeline[] = []
  const commit = (next: Timeline) => {
    if (next === present) return present
    past = [...past, present].slice(-limit)
    present = next
    future = []
    return present
  }
  return {
    get present() {
      return present
    },
    get canUndo() {
      return past.length > 0
    },
    get canRedo() {
      return future.length > 0
    },
    apply: (op, env) => commit(applyOp(present, op, env)),
    commit,
    undo() {
      if (!past.length) return present
      future = [present, ...future]
      present = past[past.length - 1]
      past = past.slice(0, -1)
      return present
    },
    redo() {
      if (!future.length) return present
      past = [...past, present]
      present = future[0]
      future = future.slice(1)
      return present
    },
  }
}
