import { useSyncExternalStore } from 'react'
import { getMedia, subscribeMedia } from '../state/media'

export function useMediaUrl(): string | null {
  return useSyncExternalStore(subscribeMedia, () => getMedia()?.url ?? null, () => null)
}

export function usePeaks(): Float32Array | null {
  return useSyncExternalStore(subscribeMedia, () => getMedia()?.peaks ?? null, () => null)
}
