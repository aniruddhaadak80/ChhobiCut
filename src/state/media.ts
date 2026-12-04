/** Runtime (non-serialisable) media for the open project. */
export interface MediaRuntime {
  blob: Blob
  url: string
  /** 16 kHz mono samples for waveform + silence detection (null until decoded / no audio). */
  samples: Float32Array | null
  /** Min/max peaks for the waveform, 2 values per bucket. */
  peaks: Float32Array | null
}

let current: MediaRuntime | null = null
const listeners = new Set<() => void>()

export function getMedia(): MediaRuntime | null {
  return current
}

export function setMedia(m: MediaRuntime | null): void {
  if (current && current.url !== m?.url) URL.revokeObjectURL(current.url)
  current = m
  listeners.forEach((l) => l())
}

export function patchMedia(patch: Partial<MediaRuntime>): void {
  if (!current) return
  current = { ...current, ...patch }
  listeners.forEach((l) => l())
}

export function subscribeMedia(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
