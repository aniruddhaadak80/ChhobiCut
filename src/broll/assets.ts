import { useSyncExternalStore } from 'react'

/** Runtime B-roll media blobs for the open project, by asset id (persisted separately in IndexedDB). */
const blobs = new Map<string, Blob>()
const listeners = new Set<() => void>()
let version = 0

function emit() {
  version++
  listeners.forEach((l) => l())
}

export function getAssetBlob(id: string): Blob | undefined {
  return blobs.get(id)
}

export function setAssetBlob(id: string, blob: Blob): void {
  blobs.set(id, blob)
  emit()
}

export function setAssetBlobs(entries: Record<string, Blob>): void {
  blobs.clear()
  for (const [k, v] of Object.entries(entries)) blobs.set(k, v)
  emit()
}

export function clearAssetBlobs(): void {
  if (!blobs.size) return
  blobs.clear()
  emit()
}

/** Blobs for the given ids that are loaded. */
export function assetBlobsFor(ids: Iterable<string>): Record<string, Blob> {
  const out: Record<string, Blob> = {}
  for (const id of ids) {
    const b = blobs.get(id)
    if (b) out[id] = b
  }
  return out
}

export function subscribeAssets(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Re-render when media is added or loaded. */
export function useAssetVersion(): number {
  return useSyncExternalStore(subscribeAssets, () => version, () => 0)
}
