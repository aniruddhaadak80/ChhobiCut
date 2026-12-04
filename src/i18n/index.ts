import { useSyncExternalStore } from 'react'
import { bn } from './bn'
import { en, type MessageKey, type Messages } from './en'
import { hi } from './hi'

export const LOCALES = [
  { id: 'en', label: 'English' },
  { id: 'bn', label: 'বাংলা' },
  { id: 'hi', label: 'हिन्दी' },
] as const
export type Locale = (typeof LOCALES)[number]['id']

export const dictionaries: Record<Locale, Partial<Messages>> = { en, bn, hi }

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem('oc:locale') as Locale | null
    if (saved && saved in dictionaries) return saved
    for (const lang of navigator.languages ?? [navigator.language]) {
      const nav = lang?.slice(0, 2) as Locale
      if (nav in dictionaries) return nav
    }
  } catch {
    /* ignore */
  }
  return 'en'
}

let locale: Locale = typeof window === 'undefined' ? 'en' : initialLocale()
const listeners = new Set<() => void>()
// Screen readers and font shaping read <html lang>, so keep it in sync from the first paint.
if (typeof document !== 'undefined') document.documentElement.lang = locale

export function setLocale(l: Locale): void {
  locale = l
  try {
    localStorage.setItem('oc:locale', l)
  } catch {
    /* ignore */
  }
  document.documentElement.lang = l
  listeners.forEach((f) => f())
}

/**
 * Use `l` for this page view without saving it as the user's choice: a page that exists in one
 * language (/bn/, a Hindi guide) shows its interface in that language, and the build renders
 * static HTML in it. Safe without a DOM.
 */
export function initLocale(l: Locale): void {
  if (locale === l) return
  locale = l
  if (typeof document !== 'undefined') document.documentElement.lang = l
  listeners.forEach((f) => f())
}

export function getLocale(): Locale {
  return locale
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let s: string = dictionaries[locale][key] ?? en[key]
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

/** Re-render on locale change and return the translator. */
export function useT(): typeof t {
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => locale,
    () => locale,
  )
  return t
}

export type { MessageKey }
