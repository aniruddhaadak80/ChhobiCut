import { useSyncExternalStore } from 'react'

/**
 * Device storage health for the local-first project store (IndexedDB).
 *
 * - `full`: a write was refused with a quota error, so the latest change (or the video / B-roll
 *   blob) is NOT saved on this device. Cleared by the next successful project save.
 * - `low`: the browser reports more than LOW_RATIO of the origin quota is used.
 */
export type StorageHealth = 'ok' | 'low' | 'full'

export const LOW_RATIO = 0.9

let health: StorageHealth = 'ok'
const listeners = new Set<() => void>()
const warnListeners = new Set<(h: StorageHealth) => void>()

function setHealth(next: StorageHealth) {
  if (next === health) return
  const prev = health
  health = next
  listeners.forEach((l) => l())
  // Announce only when things get worse, never on recovery.
  const rank = { ok: 0, low: 1, full: 2 } as const
  if (rank[next] > rank[prev]) warnListeners.forEach((l) => l(next))
}

export const getStorageHealth = (): StorageHealth => health

export function subscribeStorageHealth(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Called once each time storage health gets worse (ok → low, low/ok → full). */
export function onStorageWarning(fn: (h: StorageHealth) => void): () => void {
  warnListeners.add(fn)
  return () => {
    warnListeners.delete(fn)
  }
}

export function useStorageHealth(): StorageHealth {
  return useSyncExternalStore(subscribeStorageHealth, getStorageHealth, getStorageHealth)
}

/** True for the errors browsers throw when IndexedDB / localStorage is out of space. */
export function isQuotaError(err: unknown): boolean {
  const e = err as { name?: string; message?: string; code?: number; inner?: unknown } | null
  if (!e || typeof e !== 'object') return false
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true
  if (e.code === 22 || e.code === 1014) return true
  if (/quota|disk is full|not enough (storage|space)/i.test(e.message ?? '')) return true
  // Some IndexedDB aborts wrap the real cause.
  return e.inner ? isQuotaError(e.inner) : false
}

/** Record a failed write. Returns true when it was a quota error. */
export function reportStorageError(err: unknown): boolean {
  if (!isQuotaError(err)) return false
  setHealth('full')
  return true
}

/** A project save went through: the store has room again. */
export function reportStorageOk(): void {
  if (health === 'full') setHealth('ok')
}

/** Ask the browser how full the origin's storage is and flag `low` above LOW_RATIO. */
export async function checkStorageHeadroom(
  estimate: (() => Promise<{ usage?: number; quota?: number }>) | undefined = typeof navigator !== 'undefined' && navigator.storage?.estimate
    ? () => navigator.storage.estimate()
    : undefined,
): Promise<StorageHealth> {
  if (!estimate) return health
  try {
    const { usage = 0, quota = 0 } = await estimate()
    if (quota > 0 && usage / quota >= LOW_RATIO) {
      if (health === 'ok') setHealth('low')
    } else if (health === 'low') setHealth('ok')
  } catch {
    /* estimate() is best effort */
  }
  return health
}

/** Test helper. */
export function resetStorageHealth(): void {
  health = 'ok'
  listeners.forEach((l) => l())
}
