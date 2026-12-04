// Animation starts once the page has loaded and gone idle, so it never competes with
// first paint and hydration.
let ready: Promise<void> | null = null
export function whenIdle(): Promise<void> {
  if (ready) return ready
  ready = new Promise<void>((resolve) => {
    const idle = () =>
      'requestIdleCallback' in window ? window.requestIdleCallback(() => resolve(), { timeout: 2500 }) : setTimeout(resolve, 600)
    if (document.readyState === 'complete') idle()
    else window.addEventListener('load', idle, { once: true })
  })
  return ready
}

export const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Soft blurry backdrop: painted small and scaled up, since it has no detail to lose. */
const BACKDROP_SCALE = 8
export function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, hue: number, scratch: HTMLCanvasElement) {
  const sw = Math.max(8, Math.round(w / BACKDROP_SCALE))
  const sh = Math.max(8, Math.round(h / BACKDROP_SCALE))
  if (scratch.width !== sw || scratch.height !== sh) {
    scratch.width = sw
    scratch.height = sh
  }
  const sctx = scratch.getContext('2d')
  if (!sctx) return
  paintBackdrop(sctx, sw, sh, t, hue)
  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'low'
  ctx.drawImage(scratch, 0, 0, w, h)
  ctx.restore()
}

function paintBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, hue: number) {
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, `hsl(${hue} 55% 14%)`)
  g.addColorStop(1, `hsl(${(hue + 60) % 360} 50% 8%)`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  const blobs = [
    { x: 0.3 + Math.sin(t * 0.5) * 0.15, y: 0.35 + Math.cos(t * 0.4) * 0.1, r: 0.55, c: `hsla(${hue + 20} 90% 55% / 0.55)` },
    { x: 0.75 + Math.cos(t * 0.35) * 0.12, y: 0.6 + Math.sin(t * 0.45) * 0.12, r: 0.5, c: `hsla(${hue + 320} 85% 58% / 0.45)` },
    { x: 0.5 + Math.sin(t * 0.3) * 0.2, y: 0.95, r: 0.45, c: `hsla(${hue + 40} 95% 55% / 0.35)` },
  ]
  for (const b of blobs) {
    const rg = ctx.createRadialGradient(b.x * w, b.y * h, 0, b.x * w, b.y * h, b.r * Math.max(w, h))
    rg.addColorStop(0, b.c)
    rg.addColorStop(1, 'transparent')
    ctx.fillStyle = rg
    ctx.fillRect(0, 0, w, h)
  }
  // A soft "person" silhouette so captions read as sitting on a real shot.
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.beginPath()
  ctx.ellipse(w * 0.5, h * 0.36, w * 0.17, w * 0.2, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.ellipse(w * 0.5, h * 0.82, w * 0.42, h * 0.3, 0, Math.PI, 0)
  ctx.fill()
  ctx.restore()
}

