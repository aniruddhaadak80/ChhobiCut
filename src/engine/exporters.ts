import { regroupWords, type RegroupOptions } from './regroup'
import type { CaptionPage, Transcript } from './types'
import { assertTextSize, LIMITS } from '../security/limits'
import { firstIssue, transcriptJsonSchema } from '../security/schemas'

type CaptionSource = Transcript | readonly CaptionPage[]

function toPages(src: CaptionSource, regroup?: RegroupOptions): readonly CaptionPage[] {
  if (Array.isArray(src)) return src as readonly CaptionPage[]
  const t = src as Transcript
  return regroupWords(t.words, { language: t.language, ...regroup })
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

/** 3661.5 -> "01:01:01,500" (SRT) or "01:01:01.500" (VTT). */
export function formatTimestamp(sec: number, sep: ',' | '.' = ','): string {
  const ms = Math.max(0, Math.round(sec * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`
}

/** 3661.5 -> "1:01:01.50" (ASS uses centiseconds). */
export function formatAssTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100))
  const h = Math.floor(cs / 360_000)
  const m = Math.floor((cs % 360_000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`
}

export function toSRT(src: CaptionSource, regroup?: RegroupOptions): string {
  return (
    toPages(src, regroup)
      .map((p, i) => `${i + 1}\n${formatTimestamp(p.start)} --> ${formatTimestamp(p.end)}\n${p.text}\n`)
      .join('\n')
  )
}

function escapeVtt(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export interface VttOptions {
  /** Add inline `<00:00:01.200>` word timestamps (karaoke-style highlighting in players that support it). */
  wordTimestamps?: boolean
  regroup?: RegroupOptions
}

export function toVTT(src: CaptionSource, opts: VttOptions = {}): string {
  const cues = toPages(src, opts.regroup).map((p) => {
    const body = opts.wordTimestamps
      ? p.lines
          .map((line) =>
            line
              .map((w, i) =>
                i === 0 && w.start <= p.start
                  ? escapeVtt(w.text.trim())
                  : `<${formatTimestamp(w.start, '.')}>${escapeVtt(w.text.trim())}`,
              )
              .join(' '),
          )
          .join('\n')
      : escapeVtt(p.text)
    return `${formatTimestamp(p.start, '.')} --> ${formatTimestamp(p.end, '.')}\n${body}`
  })
  return `WEBVTT\n\n${cues.join('\n\n')}\n`
}

/** "#FFD400" (or "#FFD400CC" with alpha) -> ASS "&H0000D4FF" (&HAABBGGRR). */
export function hexToAssColor(hex: string): string {
  const h = hex.replace('#', '')
  const r = h.slice(0, 2)
  const g = h.slice(2, 4)
  const b = h.slice(4, 6)
  // ASS alpha is inverted: 00 = opaque.
  const a = h.length >= 8 ? (255 - parseInt(h.slice(6, 8), 16)).toString(16).padStart(2, '0') : '00'
  return `&H${a}${b}${g}${r}`.toUpperCase()
}

export interface AssOptions {
  playResX?: number
  playResY?: number
  fontName?: string
  fontSize?: number
  /** Colour of the word being / already spoken (karaoke highlight). */
  highlightColor?: string
  /** Colour of words not yet spoken. */
  baseColor?: string
  outlineColor?: string
  outline?: number
  shadow?: number
  bold?: boolean
  /** Numpad alignment, 2 = bottom centre, 5 = middle centre (default 2). */
  alignment?: number
  /** Distance from the bottom edge in pixels (default 25% of height, clear of Shorts UI). */
  marginV?: number
  uppercase?: boolean
  /** `\k` switches each word instantly (default); `\kf` sweeps it. */
  karaoke?: 'k' | 'kf' | 'none'
  regroup?: RegroupOptions
  title?: string
}

function escapeAss(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, '\\N')
}

/** Advanced SubStation Alpha with per-word karaoke tags, sized for 9:16 by default. */
export function toASS(src: CaptionSource, opts: AssOptions = {}): string {
  const W = opts.playResX ?? 1080
  const H = opts.playResY ?? 1920
  const fontSize = opts.fontSize ?? Math.round(H * 0.045)
  const primary = hexToAssColor(opts.highlightColor ?? '#FFD400')
  const secondary = hexToAssColor(opts.baseColor ?? '#FFFFFF')
  const outlineC = hexToAssColor(opts.outlineColor ?? '#000000')
  const back = '&H80000000'
  const tag = opts.karaoke ?? 'k'
  const marginV = opts.marginV ?? Math.round(H * 0.25)
  const style = [
    'Default', opts.fontName ?? 'Montserrat', fontSize, primary, secondary, outlineC, back,
    opts.bold === false ? 0 : -1, 0, 0, 0, 100, 100, 0, 0, 1, opts.outline ?? 6, opts.shadow ?? 0,
    opts.alignment ?? 2, 60, 60, marginV, 1,
  ].join(',')

  const events = toPages(src, opts.regroup).map((p) => {
    const textOf = (s: string) => escapeAss(opts.uppercase ? s.toUpperCase() : s.trim())
    let body: string
    if (tag === 'none') {
      body = p.lines.map((l) => l.map((w) => textOf(w.text)).join(' ')).join('\\N')
    } else {
      // Each word's \k duration runs until the next word starts, so highlights stay in sync with gaps.
      const flat = p.words
      const lead = Math.max(0, Math.round((flat[0].start - p.start) * 100))
      let idx = 0
      body =
        (lead > 0 ? `{\\${tag}${lead}}` : '') +
        p.lines
          .map((l) =>
            l
              .map((w) => {
                const next = flat[idx + 1]
                const until = next ? next.start : p.end
                idx++
                const cs = Math.max(1, Math.round((until - w.start) * 100))
                return `{\\${tag}${cs}}${textOf(w.text)}`
              })
              .join(' '),
          )
          .join('\\N')
    }
    return `Dialogue: 0,${formatAssTime(p.start)},${formatAssTime(p.end)},Default,,0,0,0,,${body}`
  })

  return [
    '[Script Info]',
    `Title: ${opts.title ?? 'ChhobiCut'}`,
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: ${style}`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n')
}

export interface JsonExport {
  version: 1
  generator: 'ChhobiCut'
  transcript: Transcript
  pages?: CaptionPage[]
}

export function toJSON(transcript: Transcript, pages?: readonly CaptionPage[], space = 2): string {
  const doc: JsonExport = { version: 1, generator: 'ChhobiCut', transcript, ...(pages ? { pages: [...pages] } : {}) }
  return JSON.stringify(doc, null, space)
}

/**
 * Parse a document produced by toJSON. The input is size-limited and validated with zod
 * (finite, bounded times; bounded strings and arrays; unknown keys dropped), so a hostile file
 * can only be refused, never crash the editor or smuggle extra fields into state.
 */
export function fromJSON(json: string): JsonExport {
  assertTextSize(json, LIMITS.transcriptJsonChars, 'Transcript file')
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error('Not a ChhobiCut JSON file (invalid JSON)')
  }
  if (!raw || typeof raw !== 'object' || !('transcript' in raw)) throw new Error('Not a ChhobiCut JSON file')
  const parsed = transcriptJsonSchema.safeParse(raw)
  if (!parsed.success) throw new Error(`Invalid ChhobiCut JSON file at ${firstIssue(parsed.error)}`)
  const doc = parsed.data
  return { version: 1, generator: 'ChhobiCut', transcript: doc.transcript, pages: doc.pages }
}
