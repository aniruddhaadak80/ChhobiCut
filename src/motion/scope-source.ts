/**
 * Hands the preview's graded frame (before captions and graphics) to the scopes, downscaled and
 * throttled, and only while a scope is on screen.
 */
export interface ScopeFrame {
  width: number
  height: number
  data: Uint8ClampedArray
}

type Listener = (f: ScopeFrame) => void

const listeners = new Set<Listener>()
const SCOPE_W = 192
const INTERVAL = 120
let last = 0
let small: HTMLCanvasElement | OffscreenCanvas | null = null

export function onScopeFrame(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Called by the preview render loop right after the grade. Cheap when no scope listens. */
export function setScopeSource(canvas: HTMLCanvasElement): void {
  if (!listeners.size || !canvas.width || !canvas.height) return
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (now - last < INTERVAL) return
  last = now
  const w = SCOPE_W
  const h = Math.max(1, Math.round((canvas.height / canvas.width) * w))
  if (!small) small = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas')
  if (small.width !== w || small.height !== h) {
    small.width = w
    small.height = h
  }
  const ctx = small.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) return
  try {
    ctx.drawImage(canvas, 0, 0, w, h)
    const frame = { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data }
    listeners.forEach((l) => l(frame))
  } catch {
    /* a tainted canvas cannot be read; scopes simply stay empty */
  }
}
