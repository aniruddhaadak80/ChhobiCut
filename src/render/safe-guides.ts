import type { SafeZoneId } from '../captions/types'
import { roundRect } from './captions'
import { SAFE_ZONES } from './frame'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const LABEL: Record<SafeZoneId, string> = { none: '', tiktok: 'TikTok', reels: 'Reels', shorts: 'Shorts' }

/**
 * Preview-only guide: tints the strips the platform UI covers and sketches that UI (top tabs,
 * the right-hand action rail, the bottom username/caption block) so captions can be placed clear
 * of it. Never drawn into exports.
 */
export function drawSafeGuides(ctx: Ctx, zone: SafeZoneId, W: number, H: number): void {
  if (H <= W) return
  const z = SAFE_ZONES[zone]
  const u = Math.min(W, H)
  ctx.save()
  // Covered strips.
  ctx.fillStyle = 'rgba(236,72,153,0.16)'
  ctx.fillRect(0, 0, W, z.top * H)
  ctx.fillRect(0, H * (1 - z.bottom), W, z.bottom * H)
  ctx.fillRect(W * (1 - z.right), z.top * H, z.right * W, H * (1 - z.top - z.bottom))

  if (zone !== 'none') {
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'
    // Top tabs.
    const tabW = u * 0.13
    const tabH = u * 0.018
    const ty = z.top * H * 0.5
    for (let i = -1; i <= 1; i++) {
      roundRect(ctx, W / 2 + i * tabW * 1.25 - tabW / 2, ty - tabH / 2, tabW, tabH, tabH / 2)
      ctx.fill()
    }
    // Right action rail.
    const railX = W * (1 - z.right / 2)
    const r = u * 0.042
    const n = zone === 'shorts' ? 5 : 4
    const railBottom = H * (1 - z.bottom) - r
    for (let i = 0; i < n; i++) {
      const y = railBottom - i * r * 3.1
      ctx.beginPath()
      ctx.arc(railX, y, r, 0, Math.PI * 2)
      ctx.globalAlpha = 0.5
      ctx.fill()
      ctx.globalAlpha = 1
      roundRect(ctx, railX - r * 0.6, y + r * 1.25, r * 1.2, r * 0.32, r * 0.16)
      ctx.fill()
    }
    // Bottom: avatar + username + caption lines.
    const bx = W * z.left
    const by = H * (1 - z.bottom) + u * 0.05
    ctx.beginPath()
    ctx.arc(bx + u * 0.03, by, u * 0.03, 0, Math.PI * 2)
    ctx.fill()
    roundRect(ctx, bx + u * 0.075, by - u * 0.012, u * 0.24, u * 0.024, u * 0.012)
    ctx.fill()
    for (let i = 0; i < 2; i++) {
      roundRect(ctx, bx, by + u * 0.055 + i * u * 0.04, W * (0.62 - i * 0.18), u * 0.022, u * 0.011)
      ctx.fill()
    }
    // Platform label.
    ctx.font = `600 ${Math.round(u * 0.03)}px system-ui, sans-serif`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = 'rgba(250,204,21,0.95)'
    ctx.fillText(LABEL[zone], W * z.left + 6, z.top * H + 6)
  }

  // Safe rectangle and centre line.
  ctx.strokeStyle = 'rgba(250,204,21,0.9)'
  ctx.setLineDash([8, 6])
  ctx.lineWidth = 2
  ctx.strokeRect(z.left * W, z.top * H, W * (1 - z.left - z.right), H * (1 - z.top - z.bottom))
  ctx.restore()
}

/** Thin guide lines shown while dragging captions: snaps to the frame / safe-area centre. */
export function drawSnapGuides(ctx: Ctx, W: number, H: number, opts: { vertical: number | null; horizontal: number | null }): void {
  ctx.save()
  ctx.strokeStyle = 'rgba(56,189,248,0.95)'
  ctx.lineWidth = 2
  ctx.setLineDash([6, 4])
  if (opts.vertical != null) {
    ctx.beginPath()
    ctx.moveTo(opts.vertical, 0)
    ctx.lineTo(opts.vertical, H)
    ctx.stroke()
  }
  if (opts.horizontal != null) {
    ctx.beginPath()
    ctx.moveTo(0, opts.horizontal)
    ctx.lineTo(W, opts.horizontal)
    ctx.stroke()
  }
  ctx.restore()
}
