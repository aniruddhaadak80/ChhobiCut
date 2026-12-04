import { regroupWords } from '../engine/regroup'
import type { CaptionPage, Word } from '../engine/types'
import { emojiFor } from '../captions/emoji'
import { EMOJI_STACK, fontString } from './font-stack'
import { isKeyword } from '../captions/keywords'
import type { BrandKit, CaptionStyle, WordMeta } from '../captions/types'
import { safeArea } from './frame'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface CaptionRenderInput {
  pages: readonly CaptionPage[]
  /** Source-media time in seconds. */
  time: number
  style: CaptionStyle
  brand: BrandKit
  meta?: Readonly<Record<string, WordMeta>>
  width: number
  height: number
  language?: string
  /**
   * Draw entrance animations as finished (used for the paused preview, so a page that
   * starts exactly at the playhead is not shown at alpha 0).
   */
  settled?: boolean
}

/** Where the caption block sits on the frame (before page animation), in canvas pixels. */
export interface CaptionBounds {
  x: number
  y: number
  w: number
  h: number
  /** Centre of the block. */
  cx: number
  cy: number
}

// ── easing ──────────────────────────────────────────────────────────────
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
export const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3)
export const easeOutBack = (x: number) => {
  const c1 = 1.70158
  const c3 = c1 + 1
  const t = clamp01(x)
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
}
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Group words into caption pages using the style's line rules. */
export function buildPages(words: readonly Word[], style: CaptionStyle, language?: string): CaptionPage[] {
  return regroupWords(words, {
    maxWordsPerLine: style.layout.maxWordsPerLine,
    maxCharsPerLine: style.layout.maxCharsPerLine,
    linesPerPage: style.layout.linesPerPage,
    maxLineDurationSec: style.layout.maxWordsPerLine === 1 ? 1.2 : 3,
    language,
  })
}

/** Page visible at time t (held briefly over short gaps to avoid flicker). */
export function findPage(pages: readonly CaptionPage[], t: number): { page: CaptionPage; index: number } | null {
  let lo = 0
  let hi = pages.length - 1
  let idx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (pages[mid].start <= t) {
      idx = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  if (idx < 0) return null
  const page = pages[idx]
  const next = pages[idx + 1]
  const hold = next ? Math.min(0.35, Math.max(0, next.start - page.end)) : 0.35
  if (t < page.end + hold) return { page, index: idx }
  return null
}

function displayText(w: Word, style: CaptionStyle): string {
  const t = w.text.trim()
  return style.font.uppercase ? t.toLocaleUpperCase() : t
}

const NO_SPACE_LANGS = new Set(['zh', 'ja', 'th', 'lo', 'my', 'km', 'yue', 'bo'])

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** Word animations that keep unspoken words hidden until they are said. */
const HIDES_FUTURE = new Set(['reveal', 'typewriter', 'slide', 'blur'])

/** Whether ctx.filter works here (Chrome: both canvases; jsdom/mocks: no). */
const hasFilter = (ctx: Ctx) => typeof (ctx as { filter?: unknown }).filter === 'string'

interface Placed {
  word: Word
  text: string
  x: number // left
  y: number // middle
  w: number
  index: number
  line: number
  scale: number
}

/**
 * Draw the caption state for time `t` onto the context. Pure function of its input, so
 * the live preview and the exporter render identical frames. Returns where the caption block
 * sits (for hit-testing drags in the preview), or null when nothing is on screen.
 */
export function drawCaptions(ctx: Ctx, input: CaptionRenderInput): CaptionBounds | null {
  const { style, brand, width: W, height: H, time: t } = input
  const found = findPage(input.pages, t)
  if (!found) return null
  const { page, index: pageIndex } = found
  const meta = input.meta ?? {}

  const family = brand.fontFamily ?? style.font.family
  let size = style.font.size * Math.min(W, H) * brand.scale
  const area = safeArea(brand.safeZone, W, H)
  const maxWidth = area.w * 0.94
  const tracking = style.font.tracking ?? 0
  const spaced = !NO_SPACE_LANGS.has((input.language ?? '').split('-')[0])

  ctx.save()
  const setFont = (px: number) => {
    ctx.font = fontString(family, style.font.weight, px, style.font.italic)
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = `${(tracking * px).toFixed(2)}px`
  }
  setFont(size)

  const reserve = Math.max(1, style.animation.activeScale ?? 1, style.animation.word === 'stamp' ? 1.05 : 1)
  const wordScale = (w: Word) => {
    const s = meta[w.id]?.scale
    return s && s > 0 ? Math.min(2.5, Math.max(0.5, s)) : 1
  }
  // Measure lines and shrink the page if its widest line overflows.
  const lines = page.lines.length ? page.lines : [page.words]
  const measure = () =>
    lines.map((line) => {
      // Reserve room for the active-word scale so growing words never collide.
      const ws = line.map((w) => ctx.measureText(displayText(w, style)).width * reserve * wordScale(w))
      const gap = spaced ? size * 0.28 : size * 0.04
      return { ws, gap, total: ws.reduce((s, x) => s + x, 0) + gap * Math.max(0, line.length - 1) }
    })
  let metrics = measure()
  const widest = Math.max(...metrics.map((m) => m.total))
  if (widest > maxWidth) {
    size *= Math.max(0.45, maxWidth / widest)
    setFont(size)
    metrics = measure()
  }
  const maxW = Math.max(...metrics.map((m) => m.total))

  const lineH = size * style.layout.lineHeight
  const blockH = lineH * lines.length
  const halfW = Math.min(maxW / 2, area.w / 2)
  const cx =
    brand.positionX == null
      ? area.x + area.w / 2
      : Math.min(Math.max(brand.positionX * W, area.x + halfW), Math.max(area.x + halfW, area.x + area.w - halfW))
  const minY = area.y + blockH / 2 + size * 0.6
  const maxY = area.y + area.h - blockH / 2
  const cy = Math.min(Math.max(brand.positionY * H, minY), Math.max(minY, maxY))
  const bounds: CaptionBounds = { x: cx - maxW / 2, y: cy - blockH / 2, w: maxW, h: blockH, cx, cy }

  // Lay out every word.
  const placed: Placed[] = []
  let k = 0
  lines.forEach((line, li) => {
    const m = metrics[li]
    let x = cx - m.total / 2
    const y = cy - blockH / 2 + lineH * (li + 0.5)
    line.forEach((w, wi) => {
      const sc = wordScale(w)
      const tw = m.ws[wi] / reserve / sc
      placed.push({ word: w, text: displayText(w, style), x: x + (m.ws[wi] - tw) / 2, y, w: tw, index: k++, line: li, scale: sc })
      x += m.ws[wi] + m.gap
    })
  })
  if (!placed.length) {
    ctx.restore()
    return null
  }

  // Active word = last word that has started.
  let active = -1
  for (const p of placed) if (p.word.start <= t) active = p.index

  // ── page transform ──
  const age = input.settled ? 10 : t - page.start
  const enter = clamp01(age / 0.2)
  let pageScale = 1
  let pageScaleY = 1
  let pageAlpha = 1
  let pageDy = 0
  let pageBlur = 0
  switch (style.animation.page) {
    case 'pop':
      pageScale = lerp(0.8, 1, easeOutBack(enter))
      pageAlpha = clamp01(age / 0.08)
      break
    case 'zoom':
      pageScale = lerp(1.35, 1, easeOutCubic(enter))
      pageAlpha = clamp01(age / 0.1)
      break
    case 'slide':
      pageDy = (1 - easeOutCubic(enter)) * size * 0.6
      pageAlpha = easeOutCubic(enter)
      break
    case 'fade':
      pageAlpha = clamp01(age / 0.15)
      break
    case 'blur':
      pageBlur = (1 - easeOutCubic(clamp01(age / 0.25))) * size * 0.25
      pageAlpha = clamp01(age / 0.18)
      break
    case 'drop':
      pageDy = -(1 - easeOutBack(clamp01(age / 0.28))) * size * 0.9
      pageAlpha = clamp01(age / 0.1)
      break
    case 'flip':
      pageScaleY = Math.max(0.02, easeOutBack(clamp01(age / 0.22)))
      pageAlpha = clamp01(age / 0.08)
      break
  }
  ctx.globalAlpha = pageAlpha
  ctx.translate(cx, cy + pageDy)
  if (style.tilt) ctx.rotate(((pageIndex % 2 === 0 ? 1 : -1) * style.tilt * Math.PI) / 180)
  ctx.scale(pageScale, pageScale * pageScaleY)
  ctx.translate(-cx, -cy)
  if (pageBlur > 0.3 && hasFilter(ctx)) ctx.filter = `blur(${pageBlur.toFixed(2)}px)`

  const colors = {
    text: brand.textColor ?? style.colors.text,
    active: brand.activeColor ?? style.colors.active,
    emphasis: brand.emphasisColor ?? style.colors.emphasis,
  }
  const past = brand.textColor ? colors.text : (style.colors.past ?? colors.text)
  const future = brand.textColor ? colors.text : (style.colors.future ?? colors.text)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  // ── background plate ──
  if (style.colors.plate) {
    const plateStyle = style.colors.plateStyle ?? 'card'
    ctx.fillStyle = style.colors.plate
    if (plateStyle === 'lines') {
      // One box per line (classic TikTok text style).
      lines.forEach((_, li) => {
        const m = metrics[li]
        const y = cy - blockH / 2 + lineH * (li + 0.5)
        const padX = size * 0.32
        const h = size * 1.2
        roundRect(ctx, cx - m.total / 2 - padX, y - h / 2, m.total + padX * 2, h, size * 0.22)
        ctx.fill()
      })
    } else if (plateStyle === 'bar') {
      // Lower third: a flat bar with an accent stripe on its left edge.
      const padX = size * 0.6
      const padY = size * 0.32
      const x0 = cx - maxW / 2 - padX
      const y0 = cy - blockH / 2 - padY
      const bw = maxW + padX * 2
      const bh = blockH + padY * 2
      roundRect(ctx, x0, y0, bw, bh, size * 0.12)
      ctx.fill()
      ctx.fillStyle = style.colors.accent ?? colors.active
      roundRect(ctx, x0, y0, size * 0.16, bh, size * 0.08)
      ctx.fill()
    } else {
      const padX = size * 0.5
      const padY = size * 0.3
      roundRect(ctx, cx - maxW / 2 - padX, cy - blockH / 2 - padY, maxW + padX * 2, blockH + padY * 2, size * 0.45)
      ctx.fill()
    }
  }

  const emphasized = (w: Word) => meta[w.id]?.emphasis ?? (style.emphasis && isKeyword(w.text))
  const anim = style.animation.word
  const since = (p: Placed) => (input.settled ? 10 : t - p.word.start)
  const wordDur = (p: Placed) => Math.max(0.05, p.word.end - p.word.start)

  // ── moving highlight (box / underline) ──
  if ((anim === 'box' || anim === 'underline') && active >= 0) {
    const cur = placed[active]
    const prev = active > 0 ? placed[active - 1] : null
    const s = since(cur)
    const sameLine = prev && prev.line === cur.line
    const k2 = sameLine ? easeOutCubic(s / 0.12) : 1
    const bw = sameLine ? lerp(prev.w * prev.scale, cur.w * cur.scale, k2) : cur.w * cur.scale
    const bxc = sameLine ? lerp(prev.x + prev.w / 2, cur.x + cur.w / 2, k2) : cur.x + cur.w / 2
    ctx.fillStyle = anim === 'box' ? (style.colors.box ?? colors.active) : colors.active
    if (anim === 'box') {
      const padX = size * 0.16
      const padY = size * 0.1
      const pop = sameLine ? 1 : lerp(0.85, 1, easeOutBack(s / 0.15))
      const h = size * 1.05 * cur.scale + padY * 2
      const w = (bw + padX * 2) * pop
      roundRect(ctx, bxc - w / 2, cur.y - (h * pop) / 2, w, h * pop, size * 0.22)
      ctx.fill()
    } else {
      const h = Math.max(3, size * 0.09)
      roundRect(ctx, bxc - bw / 2, cur.y + size * 0.55 * cur.scale, bw, h, h / 2)
      ctx.fill()
    }
  }

  // ── per-word backgrounds (highlighter / karaoke fill) ──
  if ((anim === 'highlighter' || anim === 'fill') && active >= 0) {
    for (const p of placed) {
      if (p.index > active) continue
      const isActive = p.index === active
      const s = since(p)
      const f = anim === 'fill' ? (isActive ? clamp01(s / wordDur(p)) : 1) : isActive ? easeOutCubic(s / 0.22) : 0
      if (f <= 0) continue
      const w = p.w * p.scale
      const x0 = p.x + (p.w - w) / 2
      ctx.save()
      ctx.fillStyle = style.colors.box ?? colors.active
      if (anim === 'highlighter') {
        // A slightly skewed marker stroke behind the glyphs.
        const h = size * 1.0 * p.scale
        const padX = size * 0.12
        ctx.globalAlpha *= 0.95
        ctx.translate(x0 - padX + h * 0.09, p.y - h * 0.48)
        ctx.transform(1, 0, -0.18, 1, 0, 0)
        roundRect(ctx, 0, 0, (w + padX * 2) * f, h, size * 0.12)
        ctx.fill()
      } else {
        const padX = size * 0.12
        const h = size * 1.08 * p.scale
        if (!isActive) ctx.globalAlpha *= 0.4
        roundRect(ctx, x0 - padX, p.y - h / 2, (w + padX * 2) * f, h, size * 0.16)
        ctx.fill()
      }
      ctx.restore()
    }
  }

  // ── words ──
  const strokeW = (style.colors.strokeWidth ?? 0) * size
  const shadow = style.colors.shadow
  const extrude = style.colors.extrude
  const plainGradient = !brand.textColor ? style.colors.gradient : undefined
  const activeGradient = !brand.activeColor ? style.colors.activeGradient : undefined
  const hidesFuture = HIDES_FUTURE.has(anim)
  for (const p of placed) {
    const isActive = p.index === active
    const isPast = p.index < active
    const isFuture = p.index > active
    const rawSince = t - p.word.start
    const sinceStart = input.settled && anim !== 'sweep' && anim !== 'fill' ? Math.max(rawSince, 10) : rawSince
    if (hidesFuture && isFuture) continue

    const wm = meta[p.word.id]
    let color = isActive ? colors.active : isPast ? past : future
    let gradient: [string, string] | undefined = isActive ? activeGradient : plainGradient
    let scale = p.scale
    let dx = 0
    let dy = 0
    let alpha = 1
    let rot = 0
    let blur = 0
    let chars = -1
    const emph = emphasized(p.word)
    if (emph) {
      color = colors.emphasis
      gradient = undefined
    }
    if (isActive) {
      const as = style.animation.activeScale ?? 1
      if (anim === 'pop') scale *= lerp(0.88, as, easeOutBack(sinceStart / 0.16))
      else if (anim === 'bounce') {
        const kb = clamp01(sinceStart / 0.28)
        dy = -Math.sin(Math.PI * kb) * size * 0.2
        scale *= lerp(1, as, easeOutCubic(sinceStart / 0.12))
      } else if (anim === 'glow') scale *= lerp(1, as, easeOutCubic(sinceStart / 0.15))
      else if (anim === 'stamp') {
        scale *= lerp(1.9, as, easeOutCubic(sinceStart / 0.14))
        alpha = clamp01(sinceStart / 0.06)
      } else if (anim === 'shake') {
        const decay = 1 - clamp01(sinceStart / 0.4)
        dx = Math.sin(t * 71) * size * 0.035 * decay
        dy = Math.cos(t * 57) * size * 0.03 * decay
        rot = Math.sin(t * 43) * 0.06 * decay
        scale *= lerp(1, as, easeOutCubic(sinceStart / 0.1))
      } else if (anim === 'slide') {
        const ks = easeOutCubic(sinceStart / 0.2)
        dx = -(1 - ks) * size * 0.7
        alpha = ks
      } else if (anim === 'blur') {
        const kb = easeOutCubic(sinceStart / 0.25)
        blur = (1 - kb) * size * 0.18
        alpha = lerp(0.2, 1, kb)
        scale *= lerp(1.08, 1, kb)
      } else if (anim === 'typewriter') {
        const len = Array.from(p.text).length
        const typeDur = Math.max(0.08, Math.min(wordDur(p), 0.055 * len))
        chars = Math.min(len, Math.ceil(len * clamp01(sinceStart / typeDur)))
      } else if (anim === 'fill' || anim === 'box' || anim === 'highlighter') scale *= lerp(1, as, easeOutCubic(sinceStart / 0.12))
      // The box text colour kicks in once the highlight covers most of the word, so dark text
      // never sits on the bare video while a highlighter is still sweeping in.
      const covered =
        anim === 'box' ||
        (anim === 'highlighter' && easeOutCubic(sinceStart / 0.22) >= 0.6) ||
        (anim === 'fill' && clamp01(sinceStart / wordDur(p)) >= 0.6)
      if (covered) {
        color = style.colors.boxText ?? colors.text
        gradient = undefined
      }
    }
    if (anim === 'wave') {
      dy += Math.sin(t * 5.5 + p.index * 0.9) * size * 0.05
      if (isActive) {
        dy -= easeOutCubic(sinceStart / 0.15) * size * 0.1
        scale *= lerp(1, style.animation.activeScale ?? 1, easeOutCubic(sinceStart / 0.15))
      }
    }
    if (anim === 'reveal' && isActive) {
      const kr = easeOutCubic(sinceStart / 0.18)
      alpha = kr
      dy += (1 - kr) * size * 0.35
    }
    if (wm?.color) {
      color = wm.color
      gradient = undefined
    }
    if (alpha <= 0) continue

    const text = chars >= 0 ? Array.from(p.text).slice(0, chars).join('') : p.text
    ctx.save()
    ctx.globalAlpha = pageAlpha * alpha
    ctx.translate(p.x + p.w / 2 + dx, p.y + dy)
    if (rot) ctx.rotate(rot)
    if (scale !== 1) ctx.scale(scale, scale)
    // Typewriter text grows from the word's left edge instead of its centre.
    let tx = 0
    if (chars >= 0) {
      ctx.textAlign = 'left'
      tx = -p.w / 2
    }
    if (blur > 0.3 && hasFilter(ctx)) ctx.filter = `blur(${blur.toFixed(2)}px)`

    // 3D extrusion: the glyphs stacked down-right in a solid colour.
    if (extrude && extrude.depth > 0 && text) {
      const depth = extrude.depth * size
      const steps = Math.min(24, Math.max(1, Math.round(depth / Math.max(1, size * 0.012))))
      ctx.fillStyle = extrude.color
      if (strokeW > 0 && style.colors.stroke) {
        ctx.strokeStyle = style.colors.stroke
        ctx.lineWidth = strokeW * 2
      }
      for (let i = steps; i >= 1; i--) {
        const o = (depth * i) / steps
        if (strokeW > 0 && style.colors.stroke) ctx.strokeText(text, tx + o, o)
        ctx.fillText(text, tx + o, o)
      }
    }

    // Stroke + shadow pass.
    if (shadow) {
      ctx.shadowColor = shadow.color
      ctx.shadowBlur = shadow.blur * size
      ctx.shadowOffsetY = shadow.offsetY * size
    }
    if (strokeW > 0 && style.colors.stroke && text) {
      ctx.strokeStyle = style.colors.stroke
      ctx.lineWidth = strokeW * 2
      ctx.strokeText(text, tx, 0)
      ctx.shadowColor = 'transparent'
    }
    if (style.colors.glow) {
      ctx.shadowColor = style.colors.glow
      ctx.shadowBlur = size * 0.45
      ctx.shadowOffsetY = 0
    }
    if (anim === 'glow' && isActive) {
      ctx.shadowColor = colors.active
      ctx.shadowBlur = size * 0.55
      ctx.shadowOffsetY = 0
      ctx.fillStyle = colors.active
      ctx.fillText(text, tx, 0)
    }

    const paint = (c: string, g?: [string, string]): string | CanvasGradient => {
      if (!g) return c
      const lg = ctx.createLinearGradient(0, -size * 0.45, 0, size * 0.45)
      lg.addColorStop(0, g[0])
      lg.addColorStop(1, g[1])
      return lg
    }

    if (anim === 'sweep' && (isActive || isFuture) && !emph && !wm?.color) {
      // Base colour, then the spoken portion clipped on top.
      ctx.fillStyle = paint(future, plainGradient)
      ctx.fillText(text, tx, 0)
      ctx.shadowColor = 'transparent'
      if (isActive) {
        const f = clamp01(sinceStart / wordDur(p))
        ctx.save()
        ctx.beginPath()
        ctx.rect(-p.w / 2 - size, -size, (p.w + size) * f + size * (f > 0 ? 0.5 : 0), size * 2)
        ctx.clip()
        ctx.fillStyle = paint(colors.active, activeGradient)
        ctx.fillText(text, tx, 0)
        ctx.restore()
      }
    } else if (text) {
      ctx.fillStyle = paint(color, gradient)
      ctx.fillText(text, tx, 0)
    }
    // Blinking caret while a word is typed.
    if (chars >= 0 && isActive && Math.floor(t * 2.5) % 2 === 0) {
      const tw = text ? ctx.measureText(text).width : 0
      ctx.shadowColor = 'transparent'
      ctx.fillStyle = color
      ctx.fillRect(tx + tw + size * 0.04, -size * 0.42, Math.max(2, size * 0.07), size * 0.84)
    }
    ctx.restore()
  }

  // ── emoji ──
  if (active >= 0) {
    let emoji: string | null = null
    let from = 0
    for (let i = active; i >= 0; i--) {
      const w = placed[i].word
      const m = meta[w.id]?.emoji
      const e = m === '' ? null : (m ?? (style.emoji ? emojiFor(w.text) : null))
      if (e) {
        emoji = e
        from = w.start
        break
      }
    }
    if (emoji) {
      const ke = input.settled ? 1 : (t - from) / 0.22
      const s = easeOutBack(ke)
      const eSize = size * 1.15
      const el = Math.max(0, t - from)
      let ex = 0
      let ey = 0
      let er = (1 - clamp01(ke)) * -0.4
      switch (style.animation.emoji ?? 'pop') {
        case 'bounce':
          ey = -Math.abs(Math.sin(el * 6)) * eSize * 0.18
          break
        case 'float':
          ey = Math.sin(el * 3) * eSize * 0.1
          ex = Math.cos(el * 2) * eSize * 0.06
          break
        case 'spin':
          er = (1 - easeOutCubic(ke)) * Math.PI * 2
          break
        case 'wiggle':
          er = Math.sin(el * 12) * 0.18
          break
      }
      ctx.save()
      ctx.globalAlpha = pageAlpha * clamp01(ke * 3)
      ctx.font = `${Math.round(eSize)}px ${EMOJI_STACK}`
      if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = '0px'
      ctx.translate(cx + ex, cy - blockH / 2 - eSize * 0.7 + ey)
      ctx.rotate(er)
      ctx.scale(s, s)
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      ctx.fillText(emoji, 0, 0)
      ctx.restore()
    }
  }

  ctx.restore()
  return bounds
}
