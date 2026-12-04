import { useSyncExternalStore } from 'react'

export type StyleTab = 'styles' | 'overlays'

let tab: StyleTab = 'styles'
const listeners = new Set<() => void>()

/** Which sub-view of the Style panel is open (Styles | Overlays); shared so the command palette can switch it. */
export function setStyleTab(v: StyleTab): void {
  if (tab === v) return
  tab = v
  listeners.forEach((l) => l())
}

export function useStyleTab(): [StyleTab, (v: StyleTab) => void] {
  const v = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => tab,
    () => tab,
  )
  return [v, setStyleTab]
}
