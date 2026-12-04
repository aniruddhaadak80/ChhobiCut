/**
 * Draws a sequence frame from evaluated layers. Runs on a window canvas (preview) and an
 * OffscreenCanvas (export) with the same code, so both show the same pixels.
 */
import { fontString } from '../render/font-stack'
import type { LayerState, TransitionState, VisualItem } from './evaluate'
import type { Clip } from './schema'

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface FrameImage {
  image: CanvasImageSource
  width: number
  height: number
}

/** Supplies pictures for layers (implemented by the preview and the exporter). */
export interface LayerPainter {
  /** Paint the main edit at edited time `layer.source`, filling 0,0,w,h (reframed). */
  main(ctx: Ctx2D, layer: LayerState, w: number, h: number): void
  /** Current frame of a media clip, or null while it is not ready. */
  media(layer: LayerState): FrameImage | null
}

export interface ComposeInput {
  width: number
  height: number
  background?: string
  items: readonly VisualItem[]
  painter: LayerPainter
}

interface Extra {
  alpha?: number
  dx?: number
  dy?: number
  scale?: number
}

/** Draw `img` fitted (cover or contain) into 0,0,w,h. */
export function drawFitted(ctx: Ctx2D, f: FrameImage, w: number, h: number, fit: Clip['fit']): void {
  if (!f.width || !f.height) return
  const s = fit === 'cover' ? Math.max(w / f.width, h / f.height) : Math.min(w / f.width, h / f.height)
  const dw = f.width * s
  const dh = f.height * s
  ctx.drawImage(f.image, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

/** Text clip: centred lines with an optional rounded background box. */
export function drawTextClip(ctx: Ctx2D, src: Extract<Clip['source'], { type: 'text' }>, w: number, h: number): void {
  const short = Math.min(w, h)
  const size = Math.max(6, (src.size ?? 0.07) * short)
  const family = src.font ?? 'Geist Variable'
  ctx.font = fontString(family, src.weight ?? 700, size)
  ctx.textBaseline = 'middle'
  const align = src.align ?? 'center'
  ctx.textAlign = align
  const maxW = w * 0.9
  const lines: string[] = []
  for (const para of src.text.split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > maxW) {
        lines.push(line)
        line = word
      } else line = next
    }
    lines.push(line)
  }
  const lh = size * 1.2
  const total = lh * lines.length
  const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width))
  const x = align === 'left' ? w * 0.05 : align === 'right' ? w * 0.95 : w / 2
  const y0 = h / 2 - total / 2 + lh / 2
  if (src.background) {
    const pad = size * 0.35
    const bx = align === 'left' ? x - pad : align === 'right' ? x - widest - pad : x - widest / 2 - pad
    ctx.fillStyle = src.background
    roundRect(ctx, bx, h / 2 - total / 2 - pad * 0.6, widest + pad * 2, total + pad * 1.2, size * 0.3)
    ctx.fill()
  }
  ctx.fillStyle = src.color ?? '#ffffff'
  lines.forEach((l, i) => ctx.fillText(l, x, y0 + i * lh))
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** Paint one layer (content + keyframed transform) at full frame size. */
export function drawLayer(ctx: Ctx2D, layer: LayerState, w: number, h: number, painter: LayerPainter, extra: Extra = {}): void {
  const tf = layer.transform
  const alpha = tf.opacity * (extra.alpha ?? 1)
  if (alpha <= 0.001 || tf.scale <= 0) return
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(tf.x * w + (extra.dx ?? 0), tf.y * h + (extra.dy ?? 0))
  if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180)
  const s = tf.scale * (extra.scale ?? 1)
  if (s !== 1) ctx.scale(s, s)
  ctx.translate(-w / 2, -h / 2)
  const src = layer.clip.source
  if (src.type === 'main') painter.main(ctx, layer, w, h)
  else if (src.type === 'media') {
    const f = painter.media(layer)
    if (f) drawFitted(ctx, f, w, h, layer.clip.fit ?? 'contain')
  } else if (src.type === 'text') drawTextClip(ctx, src, w, h)
  else {
    ctx.fillStyle = src.color
    ctx.fillRect(0, 0, w, h)
  }
  ctx.restore()
}

function drawTransition(ctx: Ctx2D, tr: TransitionState, w: number, h: number, painter: LayerPainter): void {
  const { p, from, to } = tr
  switch (tr.type) {
    case 'dissolve':
      if (from) drawLayer(ctx, from, w, h, painter)
      drawLayer(ctx, to, w, h, painter, { alpha: p })
      return
    case 'dip': {
      if (p < 0.5) {
        if (from) drawLayer(ctx, from, w, h, painter)
      } else drawLayer(ctx, to, w, h, painter)
      ctx.save()
      ctx.globalAlpha = p < 0.5 ? (from ? 2 * p : 1) : 2 - 2 * p
      ctx.fillStyle = tr.color
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
      return
    }
    case 'push': {
      const horiz = tr.direction === 'left' || tr.direction === 'right'
      const sign = tr.direction === 'left' || tr.direction === 'up' ? 1 : -1
      const span = horiz ? w : h
      const off = (k: number) => (horiz ? { dx: sign * k * span } : { dy: sign * k * span })
      if (from) drawLayer(ctx, from, w, h, painter, off(-p))
      drawLayer(ctx, to, w, h, painter, off(1 - p))
      return
    }
    case 'wipe': {
      if (from) drawLayer(ctx, from, w, h, painter)
      ctx.save()
      ctx.beginPath()
      if (tr.direction === 'left') ctx.rect(w * (1 - p), 0, w * p, h)
      else if (tr.direction === 'right') ctx.rect(0, 0, w * p, h)
      else if (tr.direction === 'up') ctx.rect(0, h * (1 - p), w, h * p)
      else ctx.rect(0, 0, w, h * p)
      ctx.clip()
      drawLayer(ctx, to, w, h, painter)
      ctx.restore()
      return
    }
    case 'zoom':
      if (from) drawLayer(ctx, from, w, h, painter, { scale: 1 + 0.35 * p, alpha: 1 - p })
      drawLayer(ctx, to, w, h, painter, { scale: 1.35 - 0.35 * p, alpha: p })
      return
  }
}

/** Compose one sequence frame into 0,0,width,height. */
export function composeSequence(ctx: Ctx2D, input: ComposeInput): void {
  const { width: w, height: h } = input
  ctx.save()
  ctx.globalAlpha = 1
  ctx.fillStyle = input.background ?? '#000000'
  ctx.fillRect(0, 0, w, h)
  for (const it of input.items) {
    if (it.layer) drawLayer(ctx, it.layer, w, h, input.painter)
    else drawTransition(ctx, it.transition, w, h, input.painter)
  }
  ctx.restore()
}
