/** Favourite caption styles, kept in localStorage. */
const KEY = 'oc:fav-styles'
const listeners = new Set<() => void>()
let cache: ReadonlySet<string> | null = null

export function getFavorites(): ReadonlySet<string> {
  if (cache) return cache
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    const list = raw ? (JSON.parse(raw) as unknown) : []
    cache = new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    cache = new Set()
  }
  return cache
}

export function toggleFavorite(id: string): void {
  const next = new Set(getFavorites())
  if (next.has(id)) next.delete(id)
  else next.add(id)
  cache = next
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]))
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l())
}

export function subscribeFavorites(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Test hook. */
export function _resetFavorites(): void {
  cache = null
}
