/**
 * Bilingual captions: a smaller translated line drawn under (or above) the animated caption
 * block. Kept separate from the main caption renderer; the preview and the exporter call it
 * right after `drawCaptions`, so both render identical frames.
 */
import { fontString } from '../render/font-stack'
import type { BrandKit, CaptionStyle } from '../captions/types'
import { safeArea } from '../render/frame'
import { cueAt, type SubCue } from './translate'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Greedy word wrap into at most `maxLines` lines (the last one gets an ellipsis if cut). */
export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number, maxLines = 2): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  // Unspaced scripts: wrap per character.
  const units = words.length <= 1 && measure(text) > maxWidth ? Array.from(text) : words
  const joiner = units === words ? ' ' : ''
  const lines: string[] = []
  let cur = ''
  for (let i = 0; i < units.length; i++) {
    const next = cur ? cur + joiner + units[i] : units[i]
    if (!cur || measure(next) <= maxWidth) {
      cur = next
      continue
    }
    lines.push(cur)
    cur = units[i]
    if (lines.length === maxLines) {
      const last = lines[maxLines - 1]
      lines[maxLines - 1] = `${last.replace(/[\s,.;:]+$/, '')}…`
      return lines
    }
  }
  if (cur) lines.push(cur)
  return lines
}

export interface SublineInput {
  cues: readonly SubCue[]
  time: number
  style: CaptionStyle
  brand: BrandKit
  width: number
  height: number
}

export function drawSubline(ctx: Ctx, input: SublineInput): void {
  const cue = cueAt(input.cues, input.time)
  if (!cue) return
  const { style, brand, width: W, height: H } = input
  const base = style.font.size * Math.min(W, H) * brand.scale
  const size = Math.max(10, base * 0.5)
  const area = safeArea(brand.safeZone, W, H)
  const blockH = base * style.layout.lineHeight * style.layout.linesPerPage
  const cy = brand.positionY * H
  const lineH = size * 1.25

  ctx.save()
  ctx.font = fontString('Geist Variable', 700, size)
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = '0px'
  const lines = wrapLines(cue.text, area.w * 0.86, (s) => ctx.measureText(s).width)
  const textH = lineH * lines.length
  const below = cy + blockH / 2 + size * 0.9
  // Flip above the caption block when there's no room below it.
  const top = below + textH > area.y + area.h ? cy - blockH / 2 - size * 1.4 - textH : below
  const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width))
  const padX = size * 0.45
  const padY = size * 0.22
  // Follow the caption block's horizontal position (Preview drag / brand positionX), clamped like the caption renderer.
  const halfW = Math.min(maxW / 2 + padX, area.w / 2)
  const x =
    brand.positionX == null
      ? area.x + area.w / 2
      : Math.min(Math.max(brand.positionX * W, area.x + halfW), Math.max(area.x + halfW, area.x + area.w - halfW))
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  ctx.beginPath()
  const r = size * 0.35
  const bx = x - maxW / 2 - padX
  const by = top - padY
  const bw = maxW + padX * 2
  const bh = textH + padY * 2
  ctx.moveTo(bx + r, by)
  ctx.arcTo(bx + bw, by, bx + bw, by + bh, r)
  ctx.arcTo(bx + bw, by + bh, bx, by + bh, r)
  ctx.arcTo(bx, by + bh, bx, by, r)
  ctx.arcTo(bx, by, bx + bw, by, r)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((l, i) => ctx.fillText(l, x, top + lineH * (i + 0.5)))
  ctx.restore()
}
