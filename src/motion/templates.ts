/**
 * Motion-graphics templates, drawn straight onto the frame canvas. Each template is a pure function
 * of (item, local time, frame size): no clocks, no randomness, every length relative to the frame,
 * so the preview, the export worker and the CLI produce the same picture at any resolution.
 */
import { clamp01, easeOutBack, easeOutCubic, lerp, roundRect } from '../render/captions'
import { caseOf, fitSize, formatNumber, graphemes, itemFont, parseMarked, plain, resetSpacing, wrapTokens, type Token } from './text'
import type { ChartSeries, MotionItem, TemplateKind } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Draw = (ctx: Ctx, item: MotionItem, t: number, W: number, H: number) => void

const IN = 0.45
const OUT = 0.35

export const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)))
export const easeInOut = (x: number) => {
  const v = clamp01(x)
  return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2
}

/** Entrance progress (0..1, eased) and exit factor (1 → 0 over the last OUT seconds). */
export function envelope(t: number, duration: number, inDur = IN, outDur = OUT): { k: number; out: number } {
  return { k: easeOutCubic(t / inDur), out: duration > 0 ? clamp01((duration - t) / outDur) : 1 }
}

const unitOf = (W: number, H: number, item: MotionItem) => Math.min(W, H) * Math.max(0.2, item.scale)

function shadow(ctx: Ctx, color: string, blur: number, dy = 0): void {
  ctx.shadowColor = color
  ctx.shadowBlur = blur
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = dy
}

function noShadow(ctx: Ctx): void {
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
}

// ── title card ──
const titleCard: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { out } = envelope(t, item.duration, 0.55)
  const panelW = Math.min(W * 0.88, u * 1.6)
  const cx = item.x * W
  const cy = item.y * H
  const pad = u * 0.06
  let size = u * 0.1
  ctx.font = itemFont(item, size)
  const tokens = parseMarked(caseOf(item, item.text))
  let lines = wrapTokens(ctx, tokens, panelW - pad * 2, 3)
  const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l.map((x) => x.text).join(' ')).width))
  if (widest > panelW - pad * 2) {
    size *= (panelW - pad * 2) / widest
    ctx.font = itemFont(item, size)
    lines = wrapTokens(ctx, tokens, panelW - pad * 2, 3)
  }
  const sub = caseOf(item, item.subtext.trim())
  const subSize = size * 0.42
  const lh = size * 1.12
  const h = pad * 2 + lines.length * lh + (sub ? subSize * 1.9 : 0)
  const x0 = cx - panelW / 2
  const y0 = cy - h / 2
  // Panel wipes in from the left and out to the right.
  const wipeIn = easeOutCubic(t / 0.4)
  const wipeOut = 1 - out
  ctx.save()
  ctx.beginPath()
  ctx.rect(x0 + panelW * easeInOut(wipeOut), y0 - u, panelW * wipeIn * (1 - easeInOut(wipeOut)), h + u * 2)
  ctx.clip()
  ctx.fillStyle = item.colors.primary
  shadow(ctx, 'rgba(0,0,0,0.35)', u * 0.06, u * 0.015)
  roundRect(ctx, x0, y0, panelW, h, u * 0.025)
  ctx.fill()
  noShadow(ctx)
  // Accent bar grows along the top edge.
  ctx.fillStyle = item.colors.accent
  ctx.fillRect(x0, y0, panelW * 0.28 * easeOutCubic((t - 0.2) / 0.5), Math.max(2, u * 0.012))
  resetSpacing(ctx)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = itemFont(item, size)
  lines.forEach((line, i) => {
    const ly = y0 + pad + lh * (i + 0.5)
    const rise = (1 - easeOutCubic((t - 0.12 - i * 0.08) / 0.45)) * lh * 0.8
    ctx.save()
    ctx.beginPath()
    ctx.rect(x0, ly - lh / 2, panelW, lh)
    ctx.clip()
    drawTokensLine(ctx, line, cx, ly + rise, item.colors.text, item.colors.accent)
    ctx.restore()
  })
  if (sub) {
    ctx.globalAlpha = clamp01((t - 0.35) / 0.3)
    ctx.font = itemFont(item, subSize, Math.min(700, item.font.weight))
    ctx.fillStyle = item.colors.text
    ctx.globalAlpha *= 0.82
    ctx.fillText(sub, cx, y0 + pad + lines.length * lh + subSize * 0.95, panelW - pad * 2)
  }
  ctx.restore()
}

/** Draw a line of tokens centred on cx, accent words in the accent colour. */
function drawTokensLine(ctx: Ctx, line: readonly Token[], cx: number, y: number, color: string, accent: string): void {
  const space = ctx.measureText(' ').width
  const widths = line.map((tk) => ctx.measureText(tk.text).width)
  const total = widths.reduce((a, b) => a + b, 0) + space * Math.max(0, line.length - 1)
  let x = cx - total / 2
  const align = ctx.textAlign
  ctx.textAlign = 'left'
  line.forEach((tk, i) => {
    ctx.fillStyle = tk.accent ? accent : color
    ctx.fillText(tk.text, x, y)
    x += widths[i] + space
  })
  ctx.textAlign = align
}

// ── lower third ──
const lowerThird: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { out } = envelope(t, item.duration)
  const x0 = item.x * W
  const y0 = item.y * H
  const name = caseOf(item, plain(item.text))
  const role = caseOf(item, item.subtext.trim())
  const maxW = W * 0.9 - x0
  const size = fitSize(ctx, item, name, u * 0.06, maxW - u * 0.08)
  const roleSize = size * 0.55
  const padX = size * 0.45
  const nameH = size * 1.5
  ctx.save()
  resetSpacing(ctx)
  ctx.globalAlpha = out
  ctx.translate(-(1 - out) * u * 0.15, 0)
  ctx.font = itemFont(item, size)
  const nameW = ctx.measureText(name).width + padX * 2
  ctx.font = itemFont(item, roleSize, Math.min(700, item.font.weight))
  const roleW = role ? ctx.measureText(role).width + padX * 2 : 0
  const barW = Math.max(3, u * 0.014)
  const barH = (nameH + (role ? roleSize * 1.7 : 0)) * easeOutCubic(t / 0.3)
  ctx.fillStyle = item.colors.accent
  ctx.fillRect(x0, y0, barW, barH)
  const grow = easeOutCubic((t - 0.12) / 0.4)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x0 + barW, y0 - u, (Math.max(nameW, roleW) + u * 0.02) * grow, nameH * 3)
  ctx.clip()
  ctx.fillStyle = item.colors.primary
  shadow(ctx, 'rgba(0,0,0,0.3)', u * 0.04, u * 0.01)
  ctx.fillRect(x0 + barW, y0, nameW, nameH)
  noShadow(ctx)
  ctx.font = itemFont(item, size)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = item.colors.text
  ctx.fillText(name, x0 + barW + padX, y0 + nameH / 2 + size * 0.03)
  if (role) {
    const ry = y0 + nameH
    const rh = roleSize * 1.7
    ctx.globalAlpha = out * clamp01((t - 0.3) / 0.25)
    ctx.fillStyle = item.colors.accent
    ctx.fillRect(x0 + barW, ry, roleW, rh)
    ctx.font = itemFont(item, roleSize, Math.min(700, item.font.weight))
    ctx.fillStyle = item.colors.primary
    ctx.fillText(role, x0 + barW + padX, ry + rh / 2)
  }
  ctx.restore()
  ctx.restore()
}

// ── callout ──
const callout: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { out } = envelope(t, item.duration)
  const tx = (item.target?.x ?? 0.7) * W
  const ty = (item.target?.y ?? 0.45) * H
  const lx = item.x * W
  const ly = item.y * H
  ctx.save()
  resetSpacing(ctx)
  ctx.globalAlpha = out
  // Target: a dot and a ring that pulses once a second.
  const r = u * 0.028
  const pulse = (t % 1) / 1
  ctx.strokeStyle = item.colors.accent
  ctx.fillStyle = item.colors.accent
  ctx.lineWidth = Math.max(2, u * 0.006)
  ctx.globalAlpha = out * (1 - pulse) * clamp01(t / 0.2)
  ctx.beginPath()
  ctx.arc(tx, ty, r * (1 + pulse * 1.6), 0, Math.PI * 2)
  ctx.stroke()
  ctx.globalAlpha = out * clamp01(t / 0.15)
  ctx.beginPath()
  ctx.arc(tx, ty, r * 0.45 * easeOutBack(clamp01(t / 0.3)), 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(tx, ty, r, 0, Math.PI * 2)
  ctx.stroke()
  // Leader line draws on from the target to the label.
  const p = easeOutCubic((t - 0.1) / 0.35)
  const ex = lerp(tx, lx, p)
  const ey = lerp(ty, ly, p)
  ctx.beginPath()
  ctx.moveTo(tx + (lx - tx) * (r / Math.max(1, Math.hypot(lx - tx, ly - ty))), ty + (ly - ty) * (r / Math.max(1, Math.hypot(lx - tx, ly - ty))))
  ctx.lineTo(ex, ey)
  ctx.stroke()
  // Label box pops in at the end of the line.
  const pop = easeOutBack(clamp01((t - 0.4) / 0.3))
  if (pop > 0) {
    const text = caseOf(item, plain(item.text))
    const size = fitSize(ctx, item, text, u * 0.05, W * 0.8)
    ctx.font = itemFont(item, size)
    const tw = ctx.measureText(text).width
    const sub = item.subtext.trim()
    const subSize = size * 0.6
    let sw = 0
    if (sub) {
      ctx.font = itemFont(item, subSize, Math.min(600, item.font.weight))
      sw = ctx.measureText(sub).width
    }
    const bw = Math.max(tw, sw) + size * 0.9
    const bh = size * 1.5 + (sub ? subSize * 1.4 : 0)
    const bx = Math.min(W - bw - u * 0.02, Math.max(u * 0.02, lx - bw / 2))
    const by = Math.min(H - bh - u * 0.02, Math.max(u * 0.02, ly - bh / 2))
    ctx.translate(lx, ly)
    ctx.scale(pop, pop)
    ctx.translate(-lx, -ly)
    ctx.fillStyle = item.colors.primary
    shadow(ctx, 'rgba(0,0,0,0.35)', u * 0.04, u * 0.012)
    roundRect(ctx, bx, by, bw, bh, size * 0.3)
    ctx.fill()
    noShadow(ctx)
    ctx.strokeStyle = item.colors.accent
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = item.colors.text
    ctx.font = itemFont(item, size)
    ctx.fillText(text, bx + bw / 2, by + size * 0.78)
    if (sub) {
      ctx.globalAlpha = out * 0.8
      ctx.font = itemFont(item, subSize, Math.min(600, item.font.weight))
      ctx.fillText(sub, bx + bw / 2, by + size * 1.5 + subSize * 0.55)
    }
  }
  ctx.restore()
}

// ── progress steps (chapter bar) ──
const progressSteps: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { k, out } = envelope(t, item.duration, 0.35)
  const steps = (item.steps?.length ? item.steps : item.text.split(/[,|]/)).map((s) => s.trim()).filter(Boolean)
  const n = Math.max(1, steps.length)
  const margin = W * 0.05
  const total = W - margin * 2
  const gap = u * 0.012
  const segW = (total - gap * (n - 1)) / n
  const barH = Math.max(3, u * 0.012)
  const y = item.y * H
  const progress = item.duration > 0 ? clamp01(t / item.duration) * n : 0
  ctx.save()
  resetSpacing(ctx)
  ctx.globalAlpha = out * k
  ctx.translate(0, (1 - k) * -u * 0.04)
  const labelSize = Math.min(u * 0.032, (segW / Math.max(4, Math.max(...steps.map((s) => s.length)) * 0.6)) * 1.0)
  ctx.font = itemFont(item, labelSize, Math.min(700, item.font.weight))
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  for (let i = 0; i < n; i++) {
    const x = margin + i * (segW + gap)
    ctx.fillStyle = item.colors.primary
    roundRect(ctx, x, y, segW, barH, barH / 2)
    ctx.fill()
    const f = clamp01(progress - i)
    if (f > 0) {
      ctx.fillStyle = item.colors.accent
      roundRect(ctx, x, y, Math.max(barH, segW * f), barH, barH / 2)
      ctx.fill()
    }
    const active = progress >= i && progress < i + 1
    ctx.globalAlpha = out * k * (active ? 1 : 0.6)
    ctx.fillStyle = active ? item.colors.accent : item.colors.text
    shadow(ctx, 'rgba(0,0,0,0.5)', labelSize * 0.3)
    ctx.fillText(caseOf(item, steps[i] ?? ''), x + segW / 2, y + barH + labelSize * 0.5, segW)
    noShadow(ctx)
    ctx.globalAlpha = out * k
  }
  ctx.restore()
}

// ── kinetic: word pops ──
const wordPop: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { out } = envelope(t, item.duration)
  const tokens = parseMarked(caseOf(item, item.text))
  if (!tokens.length) return
  const size = u * 0.1
  ctx.save()
  resetSpacing(ctx)
  ctx.font = itemFont(item, size)
  const lines = wrapTokens(ctx, tokens, W * 0.84, 5)
  const lh = size * 1.1
  const step = Math.min(0.42, Math.max(0.08, (item.duration * 0.65) / tokens.length))
  const space = ctx.measureText(' ').width
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  let idx = 0
  const top = item.y * H - (lines.length * lh) / 2 + lh / 2
  lines.forEach((line, li) => {
    const widths = line.map((tk) => ctx.measureText(tk.text).width)
    const total = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1)
    let x = item.x * W - total / 2
    line.forEach((tk, wi) => {
      const age = t - idx * step
      idx++
      const cx = x + widths[wi] / 2
      x += widths[wi] + space
      if (age <= 0) return
      const s = easeOutBack(clamp01(age / 0.28))
      ctx.save()
      ctx.globalAlpha = out * clamp01(age / 0.08)
      ctx.translate(cx, top + li * lh)
      ctx.scale(s, s)
      ctx.rotate(tk.accent ? -0.04 * (1 - clamp01(age / 0.4)) : 0)
      ctx.strokeStyle = item.colors.primary
      ctx.lineWidth = size * 0.14
      ctx.strokeText(tk.text, 0, 0)
      ctx.fillStyle = tk.accent ? item.colors.accent : item.colors.text
      ctx.fillText(tk.text, 0, 0)
      ctx.restore()
    })
  })
  ctx.restore()
}

// ── kinetic: typewriter ──
const typewriter: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { k, out } = envelope(t, item.duration, 0.25)
  const text = caseOf(item, plain(item.text))
  const size = u * 0.065
  ctx.save()
  resetSpacing(ctx)
  ctx.font = itemFont(item, size)
  const words = text.split(/\s+/).filter(Boolean).map((w) => ({ text: w }))
  const lines = wrapTokens(ctx, words, W * 0.78, 6)
  const all = lines.map((l) => l.map((w) => w.text).join(' '))
  const total = all.reduce((n, l) => n + graphemes(l).length, 0)
  const cps = Math.max(14, total / Math.max(0.5, item.duration * 0.6))
  let shown = Math.floor(Math.max(0, t - 0.2) * cps)
  const lh = size * 1.35
  const maxW = Math.max(...all.map((l) => ctx.measureText(l).width))
  const pad = size * 0.6
  const bw = maxW + pad * 2
  const bh = lines.length * lh + pad * 1.4
  const x0 = item.x * W - bw / 2
  const y0 = item.y * H - bh / 2
  ctx.globalAlpha = out * k
  ctx.fillStyle = item.colors.primary
  roundRect(ctx, x0, y0, bw, bh, size * 0.25)
  ctx.fill()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = item.colors.text
  let caretX = x0 + pad
  let caretY = y0 + pad * 0.7 + lh / 2
  for (let i = 0; i < all.length; i++) {
    if (shown <= 0) break
    const g = graphemes(all[i])
    const part = g.slice(0, shown).join('')
    shown -= g.length
    const ly = y0 + pad * 0.7 + lh * (i + 0.5)
    ctx.fillText(part, x0 + pad, ly)
    caretX = x0 + pad + ctx.measureText(part).width
    caretY = ly
  }
  // Caret: solid while typing, blinking (2 Hz) once done.
  const done = shown >= 0 && Math.max(0, t - 0.2) * cps >= total
  if (!done || Math.floor(t * 2) % 2 === 0) {
    ctx.fillStyle = item.colors.accent
    ctx.fillRect(caretX + size * 0.05, caretY - size * 0.5, Math.max(2, size * 0.09), size)
  }
  ctx.restore()
}

// ── kinetic: highlighter ──
const highlight: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { k, out } = envelope(t, item.duration, 0.35)
  let tokens = parseMarked(caseOf(item, item.text))
  if (!tokens.length) return
  if (!tokens.some((x) => x.accent)) tokens = tokens.map((x) => ({ ...x, accent: true }))
  const size = u * 0.075
  ctx.save()
  resetSpacing(ctx)
  ctx.font = itemFont(item, size)
  const lines = wrapTokens(ctx, tokens, W * 0.82, 5)
  const lh = size * 1.4
  const space = ctx.measureText(' ').width
  const top = item.y * H - (lines.length * lh) / 2 + lh / 2
  ctx.globalAlpha = out * k
  ctx.translate(0, (1 - k) * size * 0.4)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  // Marker strokes sweep across accent words one after another.
  let m = 0
  const per = 0.32
  lines.forEach((line, li) => {
    const widths = line.map((tk) => ctx.measureText(tk.text).width)
    const total = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1)
    let x = item.x * W - total / 2
    const y = top + li * lh
    line.forEach((tk, i) => {
      if (tk.accent) {
        const p = easeOutCubic((t - 0.35 - m * per) / per)
        m++
        if (p > 0) {
          const h = size * 0.62
          const skew = size * 0.08
          ctx.fillStyle = item.colors.accent
          ctx.globalAlpha = out * k * 0.9
          ctx.beginPath()
          ctx.moveTo(x - size * 0.08, y - h * 0.35 + skew)
          ctx.lineTo(x - size * 0.08 + (widths[i] + size * 0.16) * p, y - h * 0.35)
          ctx.lineTo(x - size * 0.08 + (widths[i] + size * 0.16) * p, y + h * 0.65 - skew * 0.5)
          ctx.lineTo(x - size * 0.08, y + h * 0.65)
          ctx.closePath()
          ctx.fill()
          ctx.globalAlpha = out * k
        }
      }
      x += widths[i] + space
    })
  })
  lines.forEach((line, li) => {
    ctx.fillStyle = item.colors.text
    drawTokensLine(ctx, line.map((x) => ({ ...x, accent: false })), item.x * W, top + li * lh, item.colors.text, item.colors.text)
  })
  ctx.restore()
}

// ── counters ──

export function counterValue(item: MotionItem, t: number): number {
  const from = item.from ?? 0
  const to = item.value ?? 0
  const dur = Math.min(2.2, Math.max(0.3, item.duration * 0.6))
  return from + (to - from) * easeOutExpo(t / dur)
}

function counterText(item: MotionItem, t: number): string {
  const v = counterValue(item, t)
  const d = item.decimals ?? 0
  return `${item.prefix ?? ''}${formatNumber(Math.abs(v - (item.value ?? 0)) < Math.pow(10, -d) / 2 ? (item.value ?? 0) : v, d, item.grouping ?? 'intl', item.digits ?? 'latin')}${item.suffix ?? ''}`
}

const counter: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { k, out } = envelope(t, item.duration, 0.3)
  // Size from the final value, so the number does not change size while counting.
  const finalText = `${item.prefix ?? ''}${formatNumber(item.value ?? 0, item.decimals ?? 0, item.grouping ?? 'intl', item.digits ?? 'latin')}${item.suffix ?? ''}`
  const size = fitSize(ctx, item, finalText, u * 0.22, W * 0.88)
  ctx.save()
  resetSpacing(ctx)
  ctx.globalAlpha = out * clamp01(t / 0.15)
  const s = 0.85 + 0.15 * k
  ctx.translate(item.x * W, item.y * H)
  ctx.scale(s, s)
  ctx.font = itemFont(item, size)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  shadow(ctx, item.colors.primary, size * 0.12, size * 0.03)
  ctx.fillStyle = item.colors.text
  ctx.fillText(counterText(item, t), 0, 0)
  noShadow(ctx)
  const label = caseOf(item, item.subtext.trim())
  if (label) {
    const ls = fitSize(ctx, item, label, size * 0.26, W * 0.8)
    ctx.font = itemFont(item, ls, Math.min(700, item.font.weight))
    ctx.fillStyle = item.colors.accent
    ctx.globalAlpha = out * clamp01((t - 0.25) / 0.3)
    ctx.fillText(label, 0, size * 0.62 + ls * 0.5)
  }
  ctx.restore()
}

const statCard: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { k, out } = envelope(t, item.duration, 0.45)
  const cw = Math.min(W * 0.8, u * 0.9)
  const ch = u * 0.46
  const x0 = item.x * W - cw / 2
  const y0 = item.y * H - ch / 2 + (1 - k) * u * 0.12
  ctx.save()
  resetSpacing(ctx)
  ctx.globalAlpha = out * clamp01(t / 0.2)
  ctx.fillStyle = item.colors.primary
  shadow(ctx, 'rgba(0,0,0,0.35)', u * 0.06, u * 0.02)
  roundRect(ctx, x0, y0, cw, ch, u * 0.035)
  ctx.fill()
  noShadow(ctx)
  const pad = u * 0.05
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const label = caseOf(item, item.text.trim())
  const ls = fitSize(ctx, item, label, u * 0.045, cw - pad * 2)
  ctx.font = itemFont(item, ls, Math.min(700, item.font.weight))
  ctx.fillStyle = item.colors.text
  ctx.globalAlpha = out * 0.75
  ctx.fillText(label, x0 + pad, y0 + pad + ls)
  ctx.globalAlpha = out
  const valueText = counterText(item, t)
  const finalText = `${item.prefix ?? ''}${formatNumber(item.value ?? 0, item.decimals ?? 0, item.grouping ?? 'intl', item.digits ?? 'latin')}${item.suffix ?? ''}`
  const vs = fitSize(ctx, item, finalText, u * 0.14, cw - pad * 2)
  ctx.font = itemFont(item, vs)
  ctx.fillText(valueText, x0 + pad, y0 + pad + ls + vs * 1.05)
  if (item.delta != null && Number.isFinite(item.delta)) {
    const up = item.delta >= 0
    const ds = u * 0.042
    ctx.font = itemFont(item, ds, Math.min(700, item.font.weight))
    ctx.fillStyle = up ? item.colors.accent : '#F87171'
    ctx.globalAlpha = out * clamp01((t - 0.5) / 0.3)
    const d = `${up ? '▲' : '▼'} ${formatNumber(Math.abs(item.delta), 1, 'none', item.digits ?? 'latin')}%`
    ctx.fillText(d, x0 + pad, y0 + ch - pad * 0.8)
    const sub = item.subtext.trim()
    if (sub) {
      const w = ctx.measureText(d + '  ').width
      ctx.fillStyle = item.colors.text
      ctx.globalAlpha *= 0.65
      ctx.font = itemFont(item, ds * 0.85, Math.min(600, item.font.weight))
      ctx.fillText(sub, x0 + pad + w, y0 + ch - pad * 0.8, cw - pad * 2 - w)
    }
  }
  ctx.restore()
}

// ── chart race ──

export const CHART_PALETTE = ['#FACC15', '#38BDF8', '#F472B6', '#34D399', '#A78BFA', '#FB923C', '#F87171', '#2DD4BF']

/** Interpolated value of every series and its (fractional) rank at local time t. */
export function chartState(series: readonly ChartSeries[], t: number, duration: number): { value: number; rank: number }[] {
  const kf = Math.max(1, ...series.map((s) => s.values.length))
  const f = clamp01(t / Math.max(0.01, duration * 0.85)) * (kf - 1)
  const i0 = Math.floor(f)
  const i1 = Math.min(kf - 1, i0 + 1)
  const frac = f - i0
  const at = (s: ChartSeries, i: number) => s.values[Math.min(s.values.length - 1, i)] ?? 0
  const rankAt = (i: number) => {
    const order = series.map((s, j) => ({ j, v: at(s, i) })).sort((a, b) => b.v - a.v || a.j - b.j)
    const r = new Array<number>(series.length)
    order.forEach((o, k) => (r[o.j] = k))
    return r
  }
  const r0 = rankAt(i0)
  const r1 = rankAt(i1)
  const e = easeInOut(frac)
  return series.map((s, j) => ({ value: lerp(at(s, i0), at(s, i1), frac), rank: lerp(r0[j], r1[j], e) }))
}

const chartRace: Draw = (ctx, item, t, W, H) => {
  const u = unitOf(W, H, item)
  const { k, out } = envelope(t, item.duration, 0.4)
  const series = (item.series ?? []).filter((s) => s.values.length).slice(0, 10)
  if (!series.length) return
  const state = chartState(series, t, item.duration)
  const maxV = Math.max(1e-9, ...state.map((s) => s.value))
  const cw = W * 0.86
  const x0 = item.x * W - cw / 2
  const rows = Math.min(series.length, 8)
  const barH = Math.min(u * 0.075, (H * 0.5) / rows)
  const rowH = barH * 1.3
  const title = caseOf(item, item.text.trim())
  const ts = u * 0.055
  const top = item.y * H - (rows * rowH + (title ? ts * 1.6 : 0)) / 2
  ctx.save()
  resetSpacing(ctx)
  ctx.globalAlpha = out * k
  if (title) {
    ctx.font = itemFont(item, fitSize(ctx, item, title, ts, cw))
    ctx.fillStyle = item.colors.text
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    shadow(ctx, 'rgba(0,0,0,0.5)', ts * 0.3)
    ctx.fillText(title, x0, top)
    noShadow(ctx)
  }
  const y0 = top + (title ? ts * 1.6 : 0)
  const labelW = cw * 0.28
  const barMax = cw - labelW - u * 0.16
  const fs = barH * 0.5
  series.forEach((s, j) => {
    const st = state[j]
    if (st.rank > rows - 0.01) return
    const y = y0 + st.rank * rowH
    const grow = easeOutCubic((t - 0.1 - j * 0.03) / 0.5)
    const w = Math.max(2, (st.value / maxV) * barMax * grow)
    ctx.globalAlpha = out * k * clamp01(rows - st.rank)
    ctx.fillStyle = s.color || CHART_PALETTE[j % CHART_PALETTE.length]
    roundRect(ctx, x0 + labelW, y, w, barH, barH * 0.18)
    ctx.fill()
    ctx.font = itemFont(item, fs, Math.min(700, item.font.weight))
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    ctx.fillStyle = item.colors.text
    shadow(ctx, 'rgba(0,0,0,0.5)', fs * 0.3)
    ctx.fillText(s.label, x0 + labelW - u * 0.02, y + barH / 2, labelW - u * 0.02)
    ctx.textAlign = 'left'
    ctx.fillText(
      `${item.prefix ?? ''}${formatNumber(st.value, item.decimals ?? 0, item.grouping ?? 'intl', item.digits ?? 'latin')}${item.suffix ?? ''}`,
      x0 + labelW + w + u * 0.02,
      y + barH / 2,
    )
    noShadow(ctx)
  })
  const sub = item.subtext.trim()
  if (sub) {
    ctx.globalAlpha = out * k * 0.8
    ctx.font = itemFont(item, ts * 0.7)
    ctx.fillStyle = item.colors.accent
    ctx.textAlign = 'right'
    ctx.textBaseline = 'top'
    ctx.fillText(sub, x0 + cw, y0 + rows * rowH + ts * 0.2)
  }
  ctx.restore()
}

export const TEMPLATES: Record<TemplateKind, Draw> = {
  'title-card': titleCard,
  'lower-third': lowerThird,
  callout,
  'progress-steps': progressSteps,
  'word-pop': wordPop,
  typewriter,
  highlight,
  counter,
  'stat-card': statCard,
  'chart-race': chartRace,
}

/** Lookup by an own-key Map so a kind read from project data can never reach an inherited Object property. */
const DRAWERS: ReadonlyMap<string, Draw> = new Map(Object.entries(TEMPLATES))

export function itemActive(item: MotionItem, edited: number): boolean {
  return edited >= item.start && edited < item.start + item.duration
}

/** Draw every motion item visible at `edited` seconds (output timeline). */
export function drawMotionItems(ctx: Ctx, items: readonly MotionItem[], edited: number, W: number, H: number): void {
  for (const item of items) {
    if (!itemActive(item, edited)) continue
    const draw = DRAWERS.get(item.kind)
    if (typeof draw !== 'function') continue
    ctx.save()
    try {
      draw(ctx, item, edited - item.start, W, H)
    } finally {
      ctx.restore()
    }
  }
}
