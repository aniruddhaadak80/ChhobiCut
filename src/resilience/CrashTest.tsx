import { useEffect, useState } from 'react'

export type CrashPart = 'panel' | 'preview' | 'timeline' | 'app' | 'agent'
const PARTS: readonly CrashPart[] = ['panel', 'preview', 'timeline', 'app', 'agent']

/**
 * Development-only fault injection for the error boundaries: dispatch
 * `window.dispatchEvent(new CustomEvent('chhobicut:crash-test', { detail: 'timeline' }))`
 * and the matching part throws on its next render. Renders nothing, and does nothing in
 * production builds (the listener is compiled out).
 */
export function CrashTest({ part }: { part: CrashPart }) {
  const [boom, setBoom] = useState(false)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const on = (e: Event) => {
      const d = (e as CustomEvent<unknown>).detail
      if (typeof d === 'string' && (PARTS as readonly string[]).includes(d) && d === part) setBoom(true)
    }
    window.addEventListener('chhobicut:crash-test', on)
    return () => window.removeEventListener('chhobicut:crash-test', on)
  }, [part])
  if (boom) throw new Error(`Crash test: ${part}`)
  return null
}
