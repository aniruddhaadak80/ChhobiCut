import { useSyncExternalStore } from 'react'

export type TranscriptMode = 'words' | 'text'

const KEY = 'oc:transcriptMode'
const listeners = new Set<() => void>()
let mode: TranscriptMode = read()

function read(): TranscriptMode {
  try {
    return localStorage.getItem(KEY) === 'text' ? 'text' : 'words'
  } catch {
    return 'words'
  }
}

export function setTranscriptMode(m: TranscriptMode): void {
  mode = m
  try {
    localStorage.setItem(KEY, m)
  } catch {
    /* ignore */
  }
  listeners.forEach((f) => f())
}

/** Which transcript view is open: the word-chip editor or the text (Descript-style) editor. Remembered per browser. */
export function useTranscriptMode(): [TranscriptMode, (m: TranscriptMode) => void] {
  const m = useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => mode,
    () => mode,
  )
  return [m, setTranscriptMode]
}
