/** Text helpers for motion templates: Indic-safe graphemes, accent markup, wrapping, number formatting. */
import { fontString } from '../render/font-stack'
import type { DigitSystem, Grouping, MotionItem } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const VIRAMA = /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D4D]$/
const ZWJ = /[\u200C\u200D]$/

let segmenter: Intl.Segmenter | null | undefined

/**
 * User-perceived characters. Uses Intl.Segmenter, then also joins clusters across a virama or a
 * zero-width joiner, so a typewriter never splits a Bengali or Devanagari conjunct (e.g. ক্ষ, क्ष).
 */
export function graphemes(text: string): string[] {
  if (segmenter === undefined) segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  const raw = segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text)
  const out: string[] = []
  for (const g of raw) {
    const prev = out[out.length - 1]
    if (prev && (VIRAMA.test(prev) || ZWJ.test(prev)) && g.trim()) out[out.length - 1] = prev + g
    else out.push(g)
  }
  return out
}

export interface Token {
  text: string
  accent: boolean
}

/** Split text into words; `*word*` (or `*several words*`) marks accent words. */
export function parseMarked(text: string): Token[] {
  const out: Token[] = []
  const re = /\*([^*]+)\*|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m[1]) for (const w of m[1].split(/\s+/).filter(Boolean)) out.push({ text: w, accent: true })
    else if (m[2]) out.push({ text: m[2], accent: false })
  }
  return out
}

export const plain = (text: string) => parseMarked(text).map((t) => t.text).join(' ')

export function itemFont(item: MotionItem, sizePx: number, weight?: number): string {
  return fontString(item.font.family, weight ?? item.font.weight, sizePx, item.font.italic)
}

export function caseOf(item: MotionItem, s: string): string {
  return item.font.uppercase ? s.toLocaleUpperCase() : s
}

export function resetSpacing(ctx: Ctx): void {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = '0px'
}

/** Greedy word wrap of tokens into lines no wider than maxW (using the current ctx font). */
export function wrapTokens<T extends { text: string }>(ctx: Ctx, tokens: readonly T[], maxW: number, maxLines = 6): T[][] {
  const lines: T[][] = []
  const space = ctx.measureText(' ').width
  let line: T[] = []
  let w = 0
  for (const tok of tokens) {
    const tw = ctx.measureText(tok.text).width
    if (line.length && w + space + tw > maxW) {
      lines.push(line)
      line = []
      w = 0
    }
    w += (line.length ? space : 0) + tw
    line.push(tok)
  }
  if (line.length) lines.push(line)
  if (lines.length > maxLines) {
    const head = lines.slice(0, maxLines - 1)
    head.push(lines.slice(maxLines - 1).flat())
    return head
  }
  return lines
}

/** Largest font size ≤ `size` at which `text` fits `maxW` on one line. */
export function fitSize(ctx: Ctx, item: MotionItem, text: string, size: number, maxW: number, min = 0.35): number {
  ctx.font = itemFont(item, size)
  const w = ctx.measureText(text).width
  if (w <= maxW) return size
  return size * Math.max(min, maxW / w)
}

// ── numbers ──

const DIGIT_BASE: Record<DigitSystem, number> = { latin: 0x30, bengali: 0x09e6, devanagari: 0x0966 }

function group(int: string, grouping: Grouping): string {
  if (grouping === 'none' || int.length <= 3) return int
  if (grouping === 'indian') {
    const last = int.slice(-3)
    let rest = int.slice(0, -3)
    const parts: string[] = []
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2))
      rest = rest.slice(0, -2)
    }
    if (rest) parts.unshift(rest)
    return [...parts, last].join(',')
  }
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Deterministic number formatting (no locale lookups, so every thread prints the same). */
export function formatNumber(v: number, decimals = 0, grouping: Grouping = 'intl', digits: DigitSystem = 'latin'): string {
  if (!Number.isFinite(v)) return '–'
  const d = Math.max(0, Math.min(4, Math.floor(decimals)))
  const neg = v < 0
  const fixed = Math.abs(v).toFixed(d)
  const [int, frac] = fixed.split('.')
  let s = group(int, grouping) + (frac ? `.${frac}` : '')
  if (neg) s = `−${s}`
  if (digits !== 'latin') {
    const base = DIGIT_BASE[digits]
    s = s.replace(/[0-9]/g, (c) => String.fromCharCode(base + (c.charCodeAt(0) - 0x30)))
  }
  return s
}
