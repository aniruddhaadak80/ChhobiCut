import type { TimeRange } from '../engine/types'
import { drawVideoFrame, type Reframe } from '../render/frame'
import { clipActive, clipClock, kenBurns, pipRect, splitRects, transitionState } from './timing'
import type { Broll, BrollAsset, BrollClip } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface BrollFrame {
  image: CanvasImageSource
  width: number
  height: number
}

/** Supplies the B-roll picture for a clip at a local time. Implemented by the preview and the exporter. */
export interface BrollFrameSource {
  frame(clip: BrollClip, asset: BrollAsset, local: number): BrollFrame | null
}

export interface BrollRenderInput {
  broll: Broll
  frames: BrollFrameSource
  /** Source time. */
  time: number
  kept: readonly TimeRange[]
  width: number
  height: number
  /** Main video, for the speaker half of split clips. */
  video: CanvasImageSource | null
  srcW: number
  srcH: number
  reframe: Reframe
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Draw an image covering `r`, with an extra zoom and a focus point (0..1) inside the overflow. */
function drawCover(ctx: Ctx, f: BrollFrame, r: Rect, zoom = 1, fx = 0.5, fy = 0.5): void {
  if (!f.width || !f.height) return
  const s = Math.max(r.w / f.width, r.h / f.height) * zoom
  const dw = f.width * s
  const dh = f.height * s
  ctx.save()
  ctx.beginPath()
  ctx.rect(r.x, r.y, r.w, r.h)
  ctx.clip()
  ctx.drawImage(f.image, r.x + (r.w - dw) * fx, r.y + (r.h - dh) * fy, dw, dh)
  ctx.restore()
}

/** Active clips with media, in draw order. */
export function activeBroll(broll: Broll, t: number): { clip: BrollClip; asset: BrollAsset }[] {
  const out: { clip: BrollClip; asset: BrollAsset }[] = []
  for (const clip of broll.clips) {
    if (!clip.assetId || !clipActive(clip, t)) continue
    const asset = broll.assets.find((a) => a.id === clip.assetId)
    if (asset) out.push({ clip, asset })
  }
  return out
}

/**
 * Draw the B-roll clips visible at `time`, right after the main video and before the captions.
 * Shared by the preview and the export pipeline, so both produce the same frame.
 */
export function drawBroll(ctx: Ctx, input: BrollRenderInput): void {
  const { width: W, height: H } = input
  for (const { clip, asset } of activeBroll(input.broll, input.time)) {
    const { local, length } = clipClock(clip, input.time, input.kept)
    const f = input.frames.frame(clip, asset, local)
    if (!f) continue
    const tr = transitionState(clip, local, length)
    if (tr.alpha <= 0.001) continue
    const kb = clip.kenBurns && asset.kind !== 'video' ? kenBurns(clip, local / length) : { zoom: 1, fx: 0.5, fy: 0.5 }
    ctx.save()
    ctx.globalAlpha = tr.alpha
    if (clip.mode === 'pip') {
      const r = pipRect(clip, W, H, f.width / Math.max(1, f.height))
      const cx = r.x + r.w / 2
      const cy = r.y + r.h / 2
      ctx.translate(cx, cy)
      ctx.scale(tr.scale, tr.scale)
      ctx.translate(-cx, -cy)
      const unit = Math.min(W, H)
      const rad = Math.min(r.w, r.h) * 0.08
      const border = Math.max(2, unit * 0.006)
      // Shadow + white frame, then the picture clipped to the rounded rectangle.
      ctx.save()
      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = unit * 0.03
      ctx.shadowOffsetY = unit * 0.01
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.roundRect(r.x - border, r.y - border, r.w + border * 2, r.h + border * 2, rad + border)
      ctx.fill()
      ctx.restore()
      ctx.beginPath()
      ctx.roundRect(r.x, r.y, r.w, r.h, rad)
      ctx.clip()
      drawCover(ctx, f, r, kb.zoom, kb.fx, kb.fy)
    } else if (clip.mode === 'split') {
      const { broll, speaker } = splitRects(W, H)
      // Speaker half: the reframed main video cropped to its half.
      ctx.save()
      ctx.beginPath()
      ctx.rect(speaker.x, speaker.y, speaker.w, speaker.h)
      ctx.clip()
      ctx.translate(speaker.x, speaker.y)
      drawVideoFrame(ctx, input.video, input.srcW, input.srcH, speaker.w, speaker.h, { ...input.reframe, fit: 'fill' })
      ctx.restore()
      ctx.beginPath()
      ctx.rect(broll.x, broll.y, broll.w, broll.h)
      ctx.clip()
      drawCover(ctx, f, broll, kb.zoom * tr.scale, kb.fx, kb.fy)
    } else {
      drawCover(ctx, f, { x: 0, y: 0, w: W, h: H }, kb.zoom * tr.scale, kb.fx, kb.fy)
    }
    ctx.restore()
  }
}
