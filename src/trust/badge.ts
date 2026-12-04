/** The optional visible "AI-edited" disclosure burned into exported frames (pure canvas drawing). */
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface AiBadge {
  text: string
  /** Corner (default top-left, clear of platform UI on the right of 9:16 feeds). */
  corner?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
}

export const DEFAULT_BADGE_TEXT = 'AI-edited'

/** Badge box in output pixels (exported for tests and the preview overlay). */
export function badgeLayout(width: number, height: number, text: string, corner: AiBadge['corner'] = 'top-left') {
  const unit = Math.min(width, height)
  const font = Math.max(10, Math.round(unit * 0.026))
  const padX = Math.round(font * 0.6)
  const padY = Math.round(font * 0.35)
  const w = Math.round(font * 0.58 * Math.max(4, [...text].length) + font * 1.1 + padX * 2)
  const h = font + padY * 2
  const margin = Math.round(unit * 0.04)
  // Keep below the status/title strip that Reels/Shorts overlay on the top 8 %.
  const top = Math.round(height * 0.085)
  const x = corner.endsWith('right') ? width - margin - w : margin
  const y = corner.startsWith('bottom') ? height - Math.round(height * 0.12) - h : top
  return { x, y, w, h, font, padX }
}

export function drawAiBadge(ctx: Ctx, width: number, height: number, badge: AiBadge): void {
  const text = badge.text.trim().slice(0, 40) || DEFAULT_BADGE_TEXT
  const { x, y, w, h, font, padX } = badgeLayout(width, height, text, badge.corner)
  ctx.save()
  ctx.font = `600 ${font}px system-ui, -apple-system, "Segoe UI", "Noto Sans", "Noto Sans Bengali", "Noto Sans Devanagari", sans-serif`
  const textW = ctx.measureText(text).width
  const dot = font * 0.42
  const boxW = Math.max(w, Math.ceil(textW + padX * 2 + dot * 2.2))
  const bx = badge.corner?.endsWith('right') ? x + w - boxW : x
  ctx.globalAlpha = 1
  ctx.fillStyle = 'rgba(0,0,0,0.62)'
  const r = h / 2
  ctx.beginPath()
  ctx.moveTo(bx + r, y)
  ctx.arcTo(bx + boxW, y, bx + boxW, y + h, r)
  ctx.arcTo(bx + boxW, y + h, bx, y + h, r)
  ctx.arcTo(bx, y + h, bx, y, r)
  ctx.arcTo(bx, y, bx + boxW, y, r)
  ctx.closePath()
  ctx.fill()
  // Sparkle dot marks it as a disclosure, not a caption.
  ctx.fillStyle = '#facc15'
  ctx.beginPath()
  ctx.arc(bx + padX + dot / 2, y + h / 2, dot / 2, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, bx + padX + dot * 1.6, y + h / 2 + 1)
  ctx.restore()
}
