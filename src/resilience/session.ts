import { projectStore } from '../state/store'

/**
 * Crash restore. While a project is open we keep a small "session open" marker in
 * localStorage; a clean exit (closing the project, leaving the page) clears it. If the
 * marker is still there on the next start, the tab crashed, ran out of memory or was
 * killed, and the landing page offers to restore the autosaved project from IndexedDB.
 */
const KEY = 'cc:session'
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

export interface SessionMarker {
  id: string
  name: string
  at: number
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Parse and validate a stored marker; anything malformed is treated as absent. */
export function parseMarker(raw: string | null): SessionMarker | null {
  if (!raw || raw.length > 2048) return null
  try {
    const v = JSON.parse(raw) as unknown
    if (!v || typeof v !== 'object') return null
    const { id, name, at } = v as Record<string, unknown>
    if (typeof id !== 'string' || !ID_RE.test(id)) return null
    if (typeof at !== 'number' || !Number.isFinite(at)) return null
    return { id, name: typeof name === 'string' ? name.slice(0, 200) : '', at }
  } catch {
    return null
  }
}

export function readMarker(): SessionMarker | null {
  return parseMarker(storage()?.getItem(KEY) ?? null)
}

export function writeMarker(m: SessionMarker): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(m))
  } catch {
    /* storage full or blocked: crash restore is best-effort */
  }
}

export function clearMarker(): void {
  try {
    storage()?.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

let keepOnUnload = false

// Read once at start-up, before tracking can overwrite it.
let crashed: SessionMarker | null = readMarker()

/** The project left open by a session that did not end cleanly, if any. */
export function getCrashedSession(): SessionMarker | null {
  return crashed
}

/** Forget the crashed session (restored or dismissed). */
export function dismissCrashedSession(): void {
  crashed = null
  if (!projectStore.get().project) clearMarker()
}

/** Keep the marker in step with the open project. Returns an unsubscribe. */
export function startSessionTracking(): () => void {
  let lastId: string | null = null
  let lastName = ''
  const sync = () => {
    const p = projectStore.get().project
    if (p) {
      if (p.id !== lastId || p.name !== lastName) {
        lastId = p.id
        lastName = p.name
        writeMarker({ id: p.id, name: p.name, at: Date.now() })
      }
    } else if (lastId) {
      // Closed the project on purpose: nothing to restore.
      lastId = null
      lastName = ''
      if (!crashed) clearMarker()
    }
  }
  sync()
  const unsub = projectStore.subscribe(sync)
  // Leaving the page normally is a clean exit; a renderer crash never fires pagehide.
  const onHide = () => {
    if (lastId && !keepOnUnload) clearMarker()
  }
  // Back/forward cache: the page comes back with the project still open.
  const onShow = (e: PageTransitionEvent) => {
    if (e.persisted && lastId) writeMarker({ id: lastId, name: lastName, at: Date.now() })
  }
  window.addEventListener('pagehide', onHide)
  window.addEventListener('pageshow', onShow)
  return () => {
    unsub()
    window.removeEventListener('pagehide', onHide)
    window.removeEventListener('pageshow', onShow)
  }
}

/** Reload after a crash caught by an error boundary, keeping the marker so the project is offered back. */
export function reloadForRestore(): void {
  keepOnUnload = true
  location.reload()
}

/** Test hook: reset module state. */
export function __resetSessionForTests(): void {
  crashed = readMarker()
  keepOnUnload = false
}
