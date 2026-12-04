import { useSyncExternalStore } from 'react'

/** Command palette open state, kept apart from the editor's dialog slot so it works on the landing page too. */
let open = false
const listeners = new Set<() => void>()

export function setPaletteOpen(v: boolean): void {
  if (open === v) return
  open = v
  listeners.forEach((l) => l())
}

export function isPaletteOpen(): boolean {
  return open
}

export function usePaletteOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => open,
    () => false,
  )
}

/** Platform modifier label for shortcut hints. */
export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

/** Subsequence match with a bonus for word starts; 0 means no match. */
export function score(query: string, text: string): number {
  const q = query.toLowerCase().trim()
  if (!q) return 1
  const s = text.toLowerCase()
  const at = s.indexOf(q)
  if (at === 0) return 100
  if (at > 0) return 80 - Math.min(at, 30) + (/\s/.test(s[at - 1]) ? 10 : 0)
  let i = 0
  let pts = 0
  for (let k = 0; k < s.length && i < q.length; k++) {
    if (s[k] === q[i]) {
      pts += k === 0 || /\s/.test(s[k - 1]) ? 3 : 1
      i++
    }
  }
  return i === q.length ? pts : 0
}
