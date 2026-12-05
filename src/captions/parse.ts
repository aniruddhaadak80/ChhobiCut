import { fromJSON, type Transcript, type Word } from '../engine'
import { assertTextSize, InputLimitError, LIMITS } from '../security/limits'

interface Cue {
  start: number
  end: number
  text: string
}

/** "00:01:02,345" | "01:02.345" | "1:02:03.4" → seconds */
export function parseTimestamp(ts: string): number {
  const m = ts.trim().match(/^(?:(\d{1,6}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/)
  if (!m) throw new Error(`Bad timestamp: ${ts.slice(0, 40)}`)
  const [, h = '0', mi, s, frac = '0'] = m
  const sec = Number(h) * 3600 + Number(mi) * 60 + Number(s) + Number(frac.padEnd(3, '0')) / 1000
  if (!(sec <= LIMITS.maxTimeSec)) throw new Error(`Timestamp out of range: ${ts.slice(0, 40)}`)
  return sec
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  lrm: '\u200e',
  rlm: '\u200f',
}

/** Decode one entity body (`amp`, `#38`, `#x26`), or null when it is not a known entity. */
function decodeEntity(body: string): string | null {
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X'
    const digits = body.slice(hex ? 2 : 1)
    if (!digits || !(hex ? /^[0-9a-f]+$/i : /^[0-9]+$/).test(digits)) return null
    const cp = parseInt(digits, hex ? 16 : 10)
    if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null
    return String.fromCodePoint(cp)
  }
  return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : null
}

/**
 * Cue text to plain text in one left-to-right pass: drops `<…>` markup (WebVTT/SRT tags) and
 * `{\…}` ASS override blocks, and decodes entities exactly once, so `&amp;lt;` becomes the
 * literal text `&lt;` rather than `<`. Decoded characters are never re-scanned as markup.
 */
export function stripTags(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '<') {
      const close = text.indexOf('>', i + 1)
      // An unterminated `<` cannot open a tag: drop it so no partial tag survives.
      if (close < 0) {
        i++
        continue
      }
      i = close + 1
      continue
    }
    if (ch === '{' && text[i + 1] === '\\') {
      const close = text.indexOf('}', i + 2)
      if (close >= 0) {
        i = close + 1
        continue
      }
    }
    if (ch === '&') {
      const semi = text.indexOf(';', i + 1)
      if (semi > i + 1 && semi - i <= 12) {
        const decoded = decodeEntity(text.slice(i + 1, semi))
        if (decoded !== null) {
          out += decoded
          i = semi + 1
          continue
        }
      }
    }
    out += ch
    i++
  }
  return out
}

/**
 * Parse SRT or WebVTT cue blocks. Input larger than `LIMITS.subtitleChars` or with more than
 * `LIMITS.subtitleCues` cues is refused; cue text is capped at `LIMITS.cueTextChars`.
 */
export function parseCues(input: string): Cue[] {
  assertTextSize(input, LIMITS.subtitleChars, 'Caption file')
  const text = input.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  const blocks = text.split(/\n{2,}/)
  const cues: Cue[] = []
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '')
    const idx = lines.findIndex((l) => l.includes('-->'))
    if (idx < 0) continue
    const [a, b = ''] = lines[idx].split('-->')
    const start = parseTimestamp(a)
    const end = parseTimestamp(b.trim().split(/\s+/)[0])
    const body = stripTags(lines.slice(idx + 1).join(' ')).replace(/\s+/g, ' ').trim().slice(0, LIMITS.cueTextChars).trim()
    if (body && end > start) {
      if (cues.length >= LIMITS.subtitleCues) throw new InputLimitError(`Caption file has more than ${LIMITS.subtitleCues} cues`)
      cues.push({ start, end, text: body })
    }
  }
  return cues
}

/**
 * Spread each cue's duration over its words, weighted by character length.
 * Gives usable word-level timing for imported subtitles.
 */
export function cuesToWords(cues: Cue[], idPrefix = 'w'): Word[] {
  const words: Word[] = []
  for (const cue of cues) {
    const tokens = cue.text.split(' ').filter(Boolean)
    const weights = tokens.map((t) => Math.max(1, t.length) + 1)
    const total = weights.reduce((s, x) => s + x, 0)
    let t = cue.start
    tokens.forEach((tok, i) => {
      const dur = ((cue.end - cue.start) * weights[i]) / total
      words.push({ id: `${idPrefix}${words.length}`, text: tok, start: round3(t), end: round3(t + dur) })
      t += dur
    })
  }
  return words
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000
}

/** Import an .srt / .vtt / ChhobiCut .json file into a transcript. */
export function importTranscript(fileName: string, content: string, durationSec: number): Transcript {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.json')) {
    const doc = fromJSON(content)
    return { ...doc.transcript, durationSec: doc.transcript.durationSec || durationSec }
  }
  const cues = parseCues(content)
  if (!cues.length) throw new Error('No captions found in file')
  return {
    language: 'en',
    words: cuesToWords(cues),
    durationSec: Math.max(durationSec, cues[cues.length - 1].end),
  }
}
