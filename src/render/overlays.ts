import type { Overlays, Sticker } from '../captions/overlays'
import type { BrandKit, CaptionStyle } from '../captions/types'
import { clamp01, easeOutBack, easeOutCubic, roundRect } from './captions'
import { EMOJI_STACK, fontString } from './font-stack'
import { safeArea } from './frame'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface OverlayRenderInput {
  overlays: Overlays
  /** Source-media time in seconds (sticker and title windows). */
  time: number
  /** Edited-timeline playback progress 0..1 (progress bar). */
  progress: number
  style: CaptionStyle
  brand: BrandKit
  width: number
  height: number
  settled?: boolean
}

export function stickerVisible(s: Sticker, t: number): boolean {
  return t >= s.start && (s.end == null || t < s.end)
}

/** Sticker transform at time t: deterministic, so preview and export agree. */
export function stickerMotion(s: Sticker, t: number, settled = false): { scale: number; dx: number; dy: number; rot: number; alpha: number } {
  const age = settled ? 10 : t - s.start
  const el = Math.max(0, t - s.start)
  const enter = clamp01(age / 0.3)
  let scale = easeOutBack(enter)
  let dx = 0
  let dy = 0
  let rot = ((s.rotate ?? 0) * Math.PI) / 180
  const alpha = clamp01(age / 0.1)
  switch (s.animation) {
    case 'bounce':
      dy = -Math.abs(Math.sin(el * 5)) * 0.25
      break
    case 'float':
      dy = Math.sin(el * 2.6) * 0.12
      dx = Math.cos(el * 1.7) * 0.06
      break
    case 'spin':
      rot += (1 - easeOutCubic(enter)) * Math.PI * 2
      break
    case 'pulse':
      scale *= 1 + Math.sin(el * 7) * 0.08
      break
    case 'wiggle':
      rot += Math.sin(el * 11) * 0.2
      break
  }
  return { scale, dx, dy, rot, alpha }
}

/**
 * Draw stickers, the title card and the progress bar. Called right after `drawCaptions` by the
 * preview and the exporter, so both render identical frames.
 */
export function drawOverlays(ctx: Ctx, input: OverlayRenderInput): void {
  const { overlays, time: t, width: W, height: H, style, brand } = input
  const unit = Math.min(W, H)
  ctx.save()

  // ── stickers ──
  for (const s of overlays.stickers) {
    if (!stickerVisible(s, t)) continue
    const m = stickerMotion(s, t, input.settled)
    const px = Math.max(8, s.size * unit)
    ctx.save()
    ctx.globalAlpha = m.alpha
    ctx.translate(s.x * W + m.dx * px, s.y * H + m.dy * px)
    ctx.rotate(m.rot)
    ctx.scale(m.scale, m.scale)
    ctx.font = `${Math.round(px)}px ${EMOJI_STACK}`
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = '0px'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = 'rgba(0,0,0,0.35)'
    ctx.shadowBlur = px * 0.12
    ctx.shadowOffsetY = px * 0.04
    ctx.fillText(s.content, 0, 0)
    ctx.restore()
  }

  // ── title card ──
  const title = overlays.title
  const text = title.text.trim()
  if (title.enabled && text && (title.duration <= 0 || t < title.duration)) {
    const area = safeArea(brand.safeZone, W, H)
    const family = brand.fontFamily ?? style.font.family
    const weight = Math.max(600, style.font.weight)
    let size = unit * (title.look === 'outline' ? 0.075 : 0.05)
    ctx.font = fontString(family, weight, size)
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = '0px'
    const maxW = area.w * (title.look === 'banner' ? 0.92 : 0.86)
    const tw = ctx.measureText(text).width
    if (tw > maxW) {
      size *= Math.max(0.4, maxW / tw)
      ctx.font = fontString(family, weight, size)
    }
    const w = Math.min(maxW, ctx.measureText(text).width)
    const cx = area.x + area.w / 2
    const cy = Math.min(Math.max(title.y * H, area.y + size), area.y + area.h - size)
    const age = input.settled ? 10 : t
    const k = easeOutCubic(age / 0.35)
    // Fade out over the last 0.3 s of a timed title.
    const out = title.duration > 0 && !input.settled ? clamp01((title.duration - t) / 0.3) : 1
    ctx.globalAlpha = clamp01(age / 0.15) * out
    ctx.translate(0, (1 - k) * -size * 0.6)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (title.look === 'outline') {
      ctx.lineJoin = 'round'
      ctx.strokeStyle = title.background
      ctx.lineWidth = size * 0.22
      ctx.strokeText(text, cx, cy)
      ctx.fillStyle = title.color
      ctx.fillText(text, cx, cy)
    } else {
      const padX = size * (title.look === 'banner' ? 0.8 : 0.6)
      const padY = size * 0.38
      const bw = title.look === 'banner' ? area.w : w + padX * 2
      const bh = size + padY * 2
      ctx.fillStyle = title.background
      if (title.look === 'banner') ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh)
      else {
        roundRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, bh / 2)
        ctx.fill()
      }
      ctx.fillStyle = title.color
      ctx.fillText(text, cx, cy + size * 0.04)
    }
  }
  ctx.restore()

  // ── progress bar ──
  const bar = overlays.progress
  if (bar.enabled) {
    const h = Math.max(2, Math.round(bar.thickness * H))
    const y = bar.position === 'top' ? 0 : H - h
    ctx.save()
    if (bar.track) {
      ctx.fillStyle = bar.track
      ctx.fillRect(0, y, W, h)
    }
    ctx.fillStyle = bar.color
    ctx.fillRect(0, y, W * clamp01(input.progress), h)
    ctx.restore()
  }
}
