/**
 * Editor binding of the undo tree (./undo-tree.ts).
 *
 * Every distinct project state the editor reaches becomes a node. The project store's own linear
 * undo/redo keeps working (Ctrl+Z); because it restores the exact previous objects, the tree
 * recognises them and just moves its pointer, so editing after an undo starts a visible branch
 * instead of destroying the redo path. Checking out any node writes it back through the store,
 * and so through the Yjs model to every peer in a live session.
 */
import { getProject, projectStore, updateProject, useStore, createStore } from '../state/store'
import type { Project } from '../state/project'
import { createUndoTree, type UndoTree } from './undo-tree'
import { isApplyingRemote } from './session'
import { LIMITS_COLLAB } from './limits'

/** Top-level keys grouped into the areas the history shows. */
const AREAS: Record<string, string> = {
  name: 'name',
  words: 'transcript',
  meta: 'transcript',
  subtitles: 'transcript',
  autoCuts: 'cuts',
  cutSettings: 'cuts',
  censor: 'cuts',
  styleId: 'style',
  brand: 'style',
  overlays: 'style',
  reframe: 'format',
  audio: 'audio',
  broll: 'broll',
  timeline: 'timeline',
  motion: 'motion',
  fx: 'motion',
}
const IGNORED = new Set(['updatedAt', 'createdAt', 'id'])

/** Which areas changed between two project states (stable order, deduplicated). */
export function changedAreas(a: Project, b: Project): string[] {
  const out = new Set<string>()
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if (IGNORED.has(k)) continue
    const x = (a as unknown as Record<string, unknown>)[k]
    const y = (b as unknown as Record<string, unknown>)[k]
    if (x !== y) out.add(AREAS[k] ?? 'other')
  }
  return [...out].sort()
}

export interface HistoryView {
  tree: UndoTree<Project> | null
  /** Bumped on every change so React re-renders. */
  version: number
}

export const historyStore = createStore<HistoryView>({ tree: null, version: 0 })

export function useHistoryTree(): HistoryView {
  return useStore(historyStore, (s) => s)
}

const COALESCE_MS = 700
let nodeOf = new WeakMap<Project, number>()
let checkingOut = false
let lastAt = 0
let started = false

function bump(tree: UndoTree<Project> | null) {
  historyStore.set((s) => ({ tree, version: s.version + 1 }))
}

/** Start recording (idempotent). Returns a stop function. */
export function startHistoryTree(now = () => Date.now()): () => void {
  if (started) return () => {}
  started = true
  let tree: UndoTree<Project> | null = null
  let prev: Project | null = getProject()
  const reset = (p: Project | null) => {
    nodeOf = new WeakMap()
    tree = p ? createUndoTree<Project>(p, { limit: LIMITS_COLLAB.maxHistoryNodes, label: 'open', now }) : null
    if (p && tree) nodeOf.set(p, tree.root)
    bump(tree)
  }
  reset(prev)
  const unsub = projectStore.subscribe(() => {
    const p = getProject()
    if (p === prev) return
    const before = prev
    prev = p
    if (!p || !before || !tree || p.id !== before.id) return reset(p)
    if (checkingOut) return
    const known = nodeOf.get(p)
    if (known !== undefined && tree.node(known)) {
      // The store's own undo/redo restored a state we already have.
      tree.checkout(known)
      return bump(tree)
    }
    const areas = changedAreas(before, p)
    if (!areas.length) {
      // Bookkeeping only (updatedAt): keep the current node pointing at the newest object.
      tree.amend(p)
      nodeOf.set(p, tree.current)
      return bump(tree)
    }
    const label = (isApplyingRemote() ? 'peer:' : '') + areas.join(',')
    const t = now()
    const cur = tree.node(tree.current)!
    if (cur.label === label && cur.children.length === 0 && cur.id !== tree.root && t - lastAt < COALESCE_MS) tree.amend(p, t)
    else tree.commit(p, label, t)
    lastAt = t
    nodeOf.set(p, tree.current)
    bump(tree)
  })
  return () => {
    unsub()
    started = false
    tree = null
    bump(null)
  }
}

/** Jump to any node of the tree (one undoable step in the store, synced to peers). */
export function checkoutNode(id: number): void {
  const tree = historyStore.get().tree
  if (!tree) return
  const state = tree.checkout(id)
  if (!state) return
  checkingOut = true
  try {
    updateProject(() => ({ ...state }))
    const p = getProject()
    if (p) nodeOf.set(p, id)
  } finally {
    checkingOut = false
  }
  bump(tree)
}

export function treeUndo(): void {
  const tree = historyStore.get().tree
  const n = tree?.node(tree.current)
  if (tree && n && n.parent !== null) checkoutNode(n.parent)
}

export function treeRedo(): void {
  const tree = historyStore.get().tree
  const n = tree?.node(tree.current)
  if (tree && n && n.preferred !== null) checkoutNode(n.preferred)
}
