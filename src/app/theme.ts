import { useSyncExternalStore } from 'react'

/** What the page is drawn in. */
export type Theme = 'dark' | 'light'
/** What the user picked: a fixed theme or "follow the OS". */
export type ThemePref = Theme | 'system'

const KEY = 'oc:theme'
const listeners = new Set<() => void>()
const media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'dark' || v === 'light' || v === 'system') return v
  } catch {
    /* ignore */
  }
  return 'system'
}

let pref: ThemePref = typeof window === 'undefined' ? 'system' : readPref()

function current(): Theme {
  return typeof document !== 'undefined' && !document.documentElement.classList.contains('dark') ? 'light' : 'dark'
}

function resolve(p: ThemePref): Theme {
  if (p !== 'system') return p
  return media ? (media.matches ? 'dark' : 'light') : 'dark'
}

function apply(t: Theme, animate: boolean): void {
  const root = document.documentElement
  if (root.classList.contains('dark') === (t === 'dark')) return
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  if (animate && !reduce) {
    root.classList.add('oc-theme-switching')
    window.setTimeout(() => root.classList.remove('oc-theme-switching'), 300)
  }
  root.classList.toggle('dark', t === 'dark')
  // index.html has one theme-color per colour scheme; once the app knows the theme, both follow it.
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('content', t === 'dark' ? '#0b0b12' : '#fafaf7')
}

// Follow the OS while the preference is "system".
media?.addEventListener?.('change', () => {
  if (pref !== 'system') return
  apply(resolve('system'), true)
  listeners.forEach((l) => l())
})

export function setThemePref(p: ThemePref): void {
  pref = p
  try {
    localStorage.setItem(KEY, p)
  } catch {
    /* ignore */
  }
  apply(resolve(p), true)
  listeners.forEach((l) => l())
}

/** Kept for callers that set a concrete theme. */
export function setTheme(t: Theme): void {
  setThemePref(t)
}

export function getThemePref(): ThemePref {
  return pref
}

const ORDER: ThemePref[] = ['dark', 'light', 'system']
/** Cycle dark → light → system. */
export function cycleTheme(): ThemePref {
  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]
  setThemePref(next)
  return next
}

/** Flip between dark and light (leaves "system"). */
export function toggleTheme(): void {
  setThemePref(current() === 'dark' ? 'light' : 'dark')
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current, () => 'dark' as Theme)
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, () => pref, () => 'system' as ThemePref)
}
