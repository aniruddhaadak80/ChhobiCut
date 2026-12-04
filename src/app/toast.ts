import { useSyncExternalStore } from 'react'

export type ToastKind = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  kind: ToastKind
  message: string
  /** Optional single action, e.g. "Undo". */
  action?: { label: string; run: () => void }
  /** ms before it hides itself; 0 keeps it until dismissed. */
  duration: number
}

let toasts: Toast[] = []
let seq = 0
const listeners = new Set<() => void>()
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const emit = () => listeners.forEach((l) => l())

export function dismissToast(id: number): void {
  clearTimeout(timers.get(id))
  timers.delete(id)
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

/** Show a toast. At most three are visible; the oldest gives way. */
export function toast(message: string, opts: { kind?: ToastKind; action?: Toast['action']; duration?: number } = {}): number {
  const id = ++seq
  const duration = opts.duration ?? (opts.action ? 6000 : opts.kind === 'error' ? 7000 : 3800)
  toasts = [...toasts, { id, kind: opts.kind ?? 'info', message, action: opts.action, duration }].slice(-3)
  if (duration > 0) timers.set(id, setTimeout(() => dismissToast(id), duration))
  emit()
  return id
}

/** Pause auto-dismiss while the pointer or focus is on the stack. */
export function holdToasts(hold: boolean): void {
  for (const t of toasts) {
    clearTimeout(timers.get(t.id))
    timers.delete(t.id)
    if (!hold && t.duration > 0) timers.set(t.id, setTimeout(() => dismissToast(t.id), 2000))
  }
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => toasts,
    () => toasts,
  )
}
