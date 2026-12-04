import type { SafeZoneId } from '../captions/types'

export type AspectId = 'original' | '9:16' | '1:1' | '4:5' | '16:9'

export interface Reframe {
  aspect: AspectId
  /** fill = crop to cover; blur = fit inside a blurred copy of itself. */
  fit: 'fill' | 'blur'
  /** Focus point 0..1 (which part of the source stays in frame when cropping). */
  x: number
  y: number
  /** Extra zoom ≥ 1. */
  zoom: number
}

export const DEFAULT_REFRAME: Reframe = { aspect: '9:16', fit: 'fill', x: 0.5, y: 0.5, zoom: 1 }

export const ASPECTS: { id: AspectId; label: string; ratio: number | null }[] = [
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: 'original', label: 'Original', ratio: null },
]

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** Output pixel size. `short` is the length of the shorter side (720 or 1080). */
export function outputSize(aspect: AspectId, srcW: number, srcH: number, short = 1080): { width: number; height: number } {
  const ratio = ASPECTS.find((a) => a.id === aspect)?.ratio ?? (srcW > 0 && srcH > 0 ? srcW / srcH : 16 / 9)
  if (ratio >= 1) return { width: even(short * ratio), height: even(short) }
  return { width: even(short), height: even(short / ratio) }
}

export type DrawSource = CanvasImageSource

/** Draw one reframed video frame filling the whole canvas. */
export function drawVideoFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  src: DrawSource | null,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  r: Reframe,
): void {
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, outW, outH)
  if (!src || !srcW || !srcH) {
    ctx.restore()
    return
  }
  const cover = Math.max(outW / srcW, outH / srcH)
  if (r.fit === 'blur') {
    // Blurred, darkened cover fill behind a fully visible copy.
    const bw = srcW * cover * 1.08
    const bh = srcH * cover * 1.08
    ctx.filter = `blur(${Math.round(Math.min(outW, outH) * 0.04)}px) brightness(0.55) saturate(1.2)`
    ctx.drawImage(src, (outW - bw) / 2, (outH - bh) / 2, bw, bh)
    ctx.filter = 'none'
    const fit = Math.min(outW / srcW, outH / srcH) * r.zoom
    const dw = srcW * fit
    const dh = srcH * fit
    const dx = dw > outW ? (outW - dw) * r.x : (outW - dw) / 2
    const dy = dh > outH ? (outH - dh) * r.y : (outH - dh) / 2
    ctx.drawImage(src, dx, dy, dw, dh)
  } else {
    const s = cover * r.zoom
    const dw = srcW * s
    const dh = srcH * s
    ctx.drawImage(src, (outW - dw) * r.x, (outH - dh) * r.y, dw, dh)
  }
  ctx.restore()
}

export interface SafeRect {
  top: number
  bottom: number
  left: number
  right: number
}

/** Fractions of the frame covered by each platform's UI (portrait). */
export const SAFE_ZONES: Record<SafeZoneId, SafeRect> = {
  none: { top: 0.05, bottom: 0.05, left: 0.06, right: 0.06 },
  tiktok: { top: 0.12, bottom: 0.2, left: 0.06, right: 0.15 },
  reels: { top: 0.13, bottom: 0.24, left: 0.06, right: 0.14 },
  shorts: { top: 0.1, bottom: 0.19, left: 0.06, right: 0.14 },
}

/** Safe area in pixels. Platform zones only apply to portrait frames. */
export function safeArea(zone: SafeZoneId, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const z = h > w ? SAFE_ZONES[zone] : SAFE_ZONES.none
  return { x: z.left * w, y: z.top * h, w: w * (1 - z.left - z.right), h: h * (1 - z.top - z.bottom) }
}
