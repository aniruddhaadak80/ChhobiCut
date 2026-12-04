import { clipActive, pipRect, splitRects } from './timing'
import type { Broll } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * Editor-only marks on the preview (never part of the export): dashed slots for B-roll
 * placeholders waiting for media, and the frame + resize corner of the selected
 * picture-in-picture clip.
 */
export function drawBrollGuides(
  ctx: Ctx,
  o: { broll: Broll; time: number; width: number; height: number; selectedId: string | null; label: (keyword: string) => string },
): void {
  const { width: W, height: H } = o
  const unit = Math.min(W, H)
  for (const c of o.broll.clips) {
    if (!clipActive(c, o.time)) continue
    const asset = o.broll.assets.find((a) => a.id === c.assetId)
    const r =
      c.mode === 'pip'
        ? pipRect(c, W, H, asset ? asset.width / Math.max(1, asset.height) : 16 / 9)
        : c.mode === 'split'
          ? splitRects(W, H).broll
          : { x: unit * 0.04, y: unit * 0.04, w: W - unit * 0.08, h: H - unit * 0.08 }
    ctx.save()
    if (!asset) {
      ctx.fillStyle = 'rgba(0,0,0,0.38)'
      ctx.fillRect(r.x, r.y, r.w, r.h)
      ctx.setLineDash([unit * 0.025, unit * 0.015])
      ctx.lineWidth = Math.max(2, unit * 0.006)
      ctx.strokeStyle = '#FACC15'
      ctx.strokeRect(r.x, r.y, r.w, r.h)
      ctx.setLineDash([])
      const size = Math.max(11, Math.min(r.w / 14, unit * 0.04))
      ctx.font = `600 ${Math.round(size)}px "Geist Variable", system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#FACC15'
      ctx.fillText(o.label(c.keyword ?? ''), r.x + r.w / 2, r.y + r.h / 2, r.w * 0.9)
    } else if (c.id === o.selectedId && c.mode === 'pip') {
      const handle = Math.max(10, unit * 0.035)
      ctx.lineWidth = Math.max(2, unit * 0.004)
      ctx.strokeStyle = '#FACC15'
      ctx.strokeRect(r.x, r.y, r.w, r.h)
      ctx.fillStyle = '#FACC15'
      ctx.fillRect(r.x + r.w - handle / 2, r.y + r.h - handle / 2, handle, handle)
    }
    ctx.restore()
  }
}
