import { useSyncExternalStore } from 'react'

/** Runtime (non-persisted) state of the pro-audio preview, shown in the Audio panel. */
export interface AudioStatus {
  denoise: 'idle' | 'working' | 'ready' | 'error'
  /** 0..1 while noise removal runs. */
  progress: number
  /** Measured integrated loudness of the edit's voice (preview estimate), LUFS. */
  measuredLufs: number | null
  /** A/B preview: true plays the original audio (A), false the processed chain (B). */
  bypass: boolean
  /** Uploaded music could not be decoded. */
  musicError: boolean
}

let state: AudioStatus = { denoise: 'idle', progress: 0, measuredLufs: null, bypass: false, musicError: false }
const listeners = new Set<() => void>()

export function getAudioStatus(): AudioStatus {
  return state
}

export function setAudioStatus(patch: Partial<AudioStatus>): void {
  const next = { ...state, ...patch }
  if ((Object.keys(patch) as (keyof AudioStatus)[]).every((k) => next[k] === state[k])) return
  state = next
  listeners.forEach((l) => l())
}

export function useAudioStatus<S>(sel: (s: AudioStatus) => S): S {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => sel(state),
    () => sel(state),
  )
}
