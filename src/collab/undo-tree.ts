/**
 * Branching undo history (an undo *tree*).
 *
 * A linear undo stack throws away the redo branch the moment you edit after undoing. Here every
 * state is a node; editing after an undo starts a new branch next to the old one, and any node
 * can be checked out again. `undo` goes to the parent, `redo` follows the most recently visited
 * child, `checkout` jumps anywhere. Pure data structure, no DOM, no store: see ./history.ts for
 * the editor binding (which writes checkouts through the Yjs model, so peers see them too).
 */
export interface UndoNode<T> {
  id: number
  parent: number | null
  children: number[]
  /** The child `redo` follows (the most recently created or visited one). */
  preferred: number | null
  state: T
  label: string
  at: number
}

export interface UndoTree<T> {
  readonly root: number
  readonly current: number
  readonly size: number
  node(id: number): UndoNode<T> | undefined
  nodes(): UndoNode<T>[]
  /** Record a new state as a child of the current node and move to it. */
  commit(state: T, label: string, at?: number): number
  /** Replace the current node's state (coalescing a drag); no-op on the root. */
  amend(state: T, at?: number): void
  undo(): T | null
  redo(): T | null
  checkout(id: number): T | null
  canUndo(): boolean
  canRedo(): boolean
  /** Ids from the root to `id`. */
  path(id: number): number[]
  /** Nodes in drawing order with their lane (column) for a branch graph. */
  layout(): { id: number; lane: number; depth: number }[]
}

export function createUndoTree<T>(initial: T, opts: { limit?: number; label?: string; now?: () => number } = {}): UndoTree<T> {
  const limit = Math.max(2, opts.limit ?? 400)
  const now = opts.now ?? Date.now
  const nodes = new Map<number, UndoNode<T>>()
  let nextId = 0
  let root = nextId++
  nodes.set(root, { id: root, parent: null, children: [], preferred: null, state: initial, label: opts.label ?? 'start', at: now() })
  let current = root

  const get = (id: number) => nodes.get(id)
  const path = (id: number): number[] => {
    const out: number[] = []
    for (let n = get(id); n; n = n.parent === null ? undefined : get(n.parent)) out.unshift(n.id)
    return out
  }

  /** Drop the oldest nodes that are not on the current path, then re-root if still too big. */
  const prune = () => {
    if (nodes.size <= limit) return
    const keep = new Set(path(current))
    const removable = [...nodes.values()].filter((n) => !keep.has(n.id) && n.children.length === 0).sort((a, b) => a.at - b.at || a.id - b.id)
    for (const n of removable) {
      if (nodes.size <= limit) break
      remove(n.id)
    }
    // Everything left is on the current path: move the root forward.
    while (nodes.size > limit && root !== current) {
      const r = get(root)!
      const next = r.children.find((c) => keep.has(c))
      if (next === undefined) break
      for (const c of r.children) if (c !== next) removeSubtree(c)
      nodes.delete(root)
      root = next
      get(root)!.parent = null
    }
  }
  const remove = (id: number) => {
    const n = get(id)
    if (!n) return
    if (n.parent !== null) {
      const p = get(n.parent)!
      p.children = p.children.filter((c) => c !== id)
      if (p.preferred === id) p.preferred = p.children[p.children.length - 1] ?? null
    }
    nodes.delete(id)
  }
  const removeSubtree = (id: number) => {
    const n = get(id)
    if (!n) return
    for (const c of [...n.children]) removeSubtree(c)
    nodes.delete(id)
  }
  const visit = (id: number) => {
    // Make redo from every ancestor follow the path to this node.
    const p = path(id)
    for (let i = 0; i < p.length - 1; i++) get(p[i])!.preferred = p[i + 1]
    current = id
  }

  return {
    get root() {
      return root
    },
    get current() {
      return current
    },
    get size() {
      return nodes.size
    },
    node: get,
    nodes: () => [...nodes.values()],
    commit(state, label, at = now()) {
      const id = nextId++
      nodes.set(id, { id, parent: current, children: [], preferred: null, state, label, at })
      const p = get(current)!
      p.children.push(id)
      p.preferred = id
      current = id
      prune()
      return id
    },
    amend(state, at = now()) {
      const n = get(current)!
      if (n.id === root) return
      n.state = state
      n.at = at
    },
    undo() {
      const n = get(current)!
      if (n.parent === null) return null
      current = n.parent
      return get(current)!.state
    },
    redo() {
      const n = get(current)!
      if (n.preferred === null) return null
      current = n.preferred
      return get(current)!.state
    },
    checkout(id) {
      if (!nodes.has(id)) return null
      visit(id)
      return get(id)!.state
    },
    canUndo: () => get(current)!.parent !== null,
    canRedo: () => get(current)!.preferred !== null,
    path,
    layout() {
      // Depth-first; the first child continues its parent's lane, later children open new lanes.
      const out: { id: number; lane: number; depth: number }[] = []
      let lanes = 0
      const walk = (id: number, lane: number, depth: number) => {
        out.push({ id, lane, depth })
        const n = get(id)!
        n.children.forEach((c, i) => walk(c, i === 0 ? lane : ++lanes, depth + 1))
      }
      walk(root, 0, 0)
      return out
    },
  }
}
