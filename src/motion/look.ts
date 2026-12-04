/**
 * Cut transitions and finishing looks (vignette, grain, scanlines, letterbox, tint wash).
 * Pure functions of the edit and the frame time, so preview and export match frame for frame.
 */
import type { TimeRange } from '../engine/types'
import type { Look, TransitionKind } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Edited-timeline times of every join between two kept ranges. */
export function cutPoints(kept: readonly TimeRange[]): number[] {
  const out: number[] = []
  let acc = 0
  for (let i = 0; i < kept.length; i++) {
    acc += Math.max(0, kept[i].end - kept[i].start)
    if (i < kept.length - 1) out.push(acc)
  }
  return out
}

/** Where `edited` sits inside a transition: phase -1 (start) .. 0 (the cut) .. 1 (end), or null. */
export function transitionPhase(edited: number, cuts: readonly number[], duration: number): number | null {
  if (duration <= 0 || !cuts.length) return null
  const half = duration / 2
  // Binary search for the nearest cut.
  let lo = 0
  let hi = cuts.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cuts[mid] < edited) lo = mid + 1
    else hi = mid
  }
  let best = cuts[lo]
  if (lo > 0 && Math.abs(cuts[lo - 1] - edited) < Math.abs(best - edited)) best = cuts[lo - 1]
  const d = edited - best
  if (Math.abs(d) >= half) return null
  return d / half
}

/** Small deterministic hash → 0..1. */
export function hash01(a: number, b = 0): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function selfDraw(ctx: Ctx, fn: (src: CanvasImageSource) => void): void {
  const src = (ctx as { canvas?: unknown }).canvas as CanvasImageSource | undefined
  if (!src) return
  try {
    fn(src)
  } catch {
    /* some canvas backends cannot draw a canvas onto itself */
  }
}

/** Draw a cut transition over the frame. `phase` comes from `transitionPhase`. */
export function drawTransition(ctx: Ctx, kind: TransitionKind, phase: number, W: number, H: number, seed: number): void {
  if (kind === 'none') return
  const s = 1 - Math.abs(phase)
  if (s <= 0) return
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  switch (kind) {
    case 'flash':
      ctx.globalAlpha = Math.pow(s, 1.6) * 0.9
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, W, H)
      break
    case 'dip':
      ctx.globalAlpha = Math.min(1, s * 1.15)
      ctx.fillStyle = '#000000'
      ctx.fillRect(0, 0, W, H)
      break
    case 'zoom': {
      const k = 1 + 0.18 * s * s
      selfDraw(ctx, (src) => {
        ctx.globalAlpha = 1
        ctx.drawImage(src, (W - W * k) / 2, (H - H * k) / 2, W * k, H * k)
      })
      break
    }
    case 'whip': {
      const dir = phase < 0 ? 1 : -1
      selfDraw(ctx, (src) => {
        for (let k = 1; k <= 4; k++) {
          ctx.globalAlpha = 0.22 * s
          ctx.drawImage(src, dir * k * s * W * 0.05, 0, W, H)
        }
      })
      break
    }
    case 'glitch': {
      const bands = 9
      const frame = Math.floor(seed)
      selfDraw(ctx, (src) => {
        for (let i = 0; i < bands; i++) {
          const r = hash01(frame, i)
          if (r > 0.55 + 0.4 * (1 - s)) continue
          const y = Math.floor(hash01(frame + 7, i) * H)
          const h = Math.max(2, Math.floor((0.02 + 0.08 * hash01(frame + 13, i)) * H))
          const dx = (hash01(frame + 29, i) - 0.5) * W * 0.12 * s
          ctx.globalAlpha = 1
          ctx.drawImage(src, 0, y, W, h, dx, y, W, h)
        }
      })
      ctx.globalAlpha = 0.18 * s
      ctx.globalCompositeOperation = 'screen'
      ctx.fillStyle = hash01(Math.floor(seed), 99) > 0.5 ? '#ff0050' : '#00e5ff'
      ctx.fillRect(0, 0, W, H)
      break
    }
    case 'burn': {
      const g = ctx.createRadialGradient(W * (phase < 0 ? 0.85 : 0.15), H * 0.3, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.9)
      g.addColorStop(0, 'rgba(255,240,200,1)')
      g.addColorStop(0.35, 'rgba(255,140,40,0.85)')
      g.addColorStop(1, 'rgba(120,20,0,0)')
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = Math.min(1, s * 1.2)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
      break
    }
    case 'blur': {
      if (!('filter' in ctx)) break
      const px = Math.round(Math.min(W, H) * 0.03 * s)
      if (px < 1) break
      selfDraw(ctx, (src) => {
        ctx.filter = `blur(${px}px)`
        ctx.drawImage(src, 0, 0, W, H)
        ctx.filter = 'none'
      })
      break
    }
  }
  ctx.restore()
}

// ── grain tile (cached per thread) ──

const GRAIN = 128
let grainTile: { canvas: OffscreenCanvas | HTMLCanvasElement; frame: number } | null | undefined

function grainCanvas(frame: number): OffscreenCanvas | HTMLCanvasElement | null {
  if (grainTile === undefined) {
    let canvas: OffscreenCanvas | HTMLCanvasElement | null = null
    if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(GRAIN, GRAIN)
    else if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas')
      canvas.width = GRAIN
      canvas.height = GRAIN
    }
    grainTile = canvas ? { canvas, frame: -1 } : null
  }
  if (!grainTile) return null
  if (grainTile.frame !== frame) {
    const c = grainTile.canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!c) return null
    const img = c.createImageData(GRAIN, GRAIN)
    for (let i = 0; i < GRAIN * GRAIN; i++) {
      const v = Math.floor(hash01(frame * 7919 + i, frame) * 255)
      img.data[i * 4] = v
      img.data[i * 4 + 1] = v
      img.data[i * 4 + 2] = v
      img.data[i * 4 + 3] = 255
    }
    c.putImageData(img, 0, 0)
    grainTile.frame = frame
  }
  return grainTile.canvas
}

/**
 * Finishing look over the graded video. `frame` is the output frame index at 24 fps steps
 * (grain changes 24 times a second whatever the export frame rate).
 */
export function drawLook(ctx: Ctx, look: Look, W: number, H: number, edited: number): void {
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (look.wash) {
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = look.wash
    ctx.fillRect(0, 0, W, H)
  }
  if (look.scanlines > 0) {
    const step = Math.max(2, Math.round(Math.min(W, H) / 270))
    ctx.globalAlpha = Math.min(1, look.scanlines) * 0.35
    ctx.fillStyle = '#000000'
    for (let y = 0; y < H; y += step * 2) ctx.fillRect(0, y, W, step)
    ctx.globalAlpha = 1
  }
  if (look.grain > 0) {
    const tile = grainCanvas(Math.floor(edited * 24))
    if (tile) {
      const pat = ctx.createPattern(tile as CanvasImageSource, 'repeat')
      if (pat) {
        const scale = Math.max(1, Math.min(W, H) / 540)
        ctx.globalCompositeOperation = 'overlay'
        ctx.globalAlpha = Math.min(1, look.grain) * 0.45
        ctx.scale(scale, scale)
        ctx.fillStyle = pat
        ctx.fillRect(0, 0, W / scale, H / scale)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'source-over'
      }
    }
  }
  if (look.vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(1, `rgba(0,0,0,${Math.min(1, look.vignette) * 0.85})`)
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
  if (look.letterbox > 0) {
    const bar = Math.round(H * Math.min(0.2, look.letterbox))
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, W, bar)
    ctx.fillRect(0, H - bar, W, bar)
  }
  ctx.restore()
}
