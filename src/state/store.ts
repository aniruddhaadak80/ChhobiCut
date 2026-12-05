import { useSyncExternalStore } from 'react'
import type { Project } from './project'

type Listener = () => void

/** Tiny external store with selector hooks. */
export function createStore<T>(initial: T) {
  let state = initial
  const listeners = new Set<Listener>()
  return {
    get: () => state,
    set(next: T | ((s: T) => T)) {
      const value = typeof next === 'function' ? (next as (s: T) => T)(state) : next
      if (Object.is(value, state)) return
      state = value
      listeners.forEach((l) => l())
    },
    subscribe(l: Listener): () => void {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
  }
}

export type Store<T> = ReturnType<typeof createStore<T>>

export function useStore<T, S>(store: Store<T>, selector: (s: T) => S): S {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.get()),
    () => selector(store.get()),
  )
}

// ── project store with undo/redo ─────────────────────────────────────────

const HISTORY_LIMIT = 100

interface ProjectState {
  project: Project | null
  past: Project[]
  future: Project[]
  /** Coalesces rapid edits (slider drags) into one undo step. */
  lastKey: string | null
  lastAt: number
}

export const projectStore = createStore<ProjectState>({ project: null, past: [], future: [], lastKey: null, lastAt: 0 })

export function useProject<S>(selector: (p: Project) => S): S {
  return useStore(projectStore, (s) => selector(s.project as Project))
}

export function useHasProject(): boolean {
  return useStore(projectStore, (s) => s.project !== null)
}

export function useHistoryState(): { canUndo: boolean; canRedo: boolean } {
  const canUndo = useStore(projectStore, (s) => s.past.length > 0)
  const canRedo = useStore(projectStore, (s) => s.future.length > 0)
  return { canUndo, canRedo }
}

export function getProject(): Project | null {
  return projectStore.get().project
}

export function loadProject(project: Project | null): void {
  projectStore.set({ project, past: [], future: [], lastKey: null, lastAt: 0 })
}

/**
 * Apply an edit. Pass `key` to merge consecutive edits with the same key within 600 ms
 * into a single undo step; pass `undoable: false` for bookkeeping changes.
 */
export function updateProject(fn: (p: Project) => Project, opts: { key?: string; undoable?: boolean } = {}): void {
  projectStore.set((s) => {
    if (!s.project) return s
    const next = { ...fn(s.project), updatedAt: Date.now() }
    if (opts.undoable === false) return { ...s, project: next }
    const now = Date.now()
    const coalesce = opts.key != null && opts.key === s.lastKey && now - s.lastAt < 600
    const past = coalesce ? s.past : [...s.past, s.project].slice(-HISTORY_LIMIT)
    return { project: next, past, future: [], lastKey: opts.key ?? null, lastAt: now }
  })
}

export function undo(): void {
  projectStore.set((s) => {
    if (!s.project || !s.past.length) return s
    const prev = s.past[s.past.length - 1]
    return { project: prev, past: s.past.slice(0, -1), future: [s.project, ...s.future], lastKey: null, lastAt: 0 }
  })
}

export function redo(): void {
  projectStore.set((s) => {
    if (!s.project || !s.future.length) return s
    const [next, ...rest] = s.future
    return { project: next, past: [...s.past, s.project], future: rest, lastKey: null, lastAt: 0 }
  })
}

// ── transient UI state ──────────────────────────────────────────────────

export interface UiState {
  /** Current playhead in source seconds. */
  time: number
  playing: boolean
  selectedWordId: string | null
  editingWordId: string | null
  panel: 'style' | 'brand' | 'format' | 'cuts' | 'audio' | 'broll' | 'ai' | 'motion'
  /** Selected B-roll clip (timeline lane, panel and preview handles). */
  brollId: string | null
  dialog: null | 'transcribe' | 'export' | 'shortcuts' | 'consent'
  /** Language the transcribe dialog opens with (voice command "add captions in Bengali"). */
  transcribeLanguage?: string
}

export const uiStore = createStore<UiState>({
  time: 0,
  playing: false,
  selectedWordId: null,
  editingWordId: null,
  panel: 'style',
  brollId: null,
  dialog: null,
})

export function useUi<S>(selector: (s: UiState) => S): S {
  return useStore(uiStore, selector)
}

export function setUi(patch: Partial<UiState>): void {
  uiStore.set((s) => ({ ...s, ...patch }))
}
