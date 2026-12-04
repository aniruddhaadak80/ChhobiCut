import type { TimeRange } from '../engine/types'
import type { EditorWord } from '../timeline/edit'
import { EXACT, STEMS } from './words'

/**
 * Auto profanity censor. Detection runs on every caption word; each word can be forced on or off
 * by hand. The same censored set drives the caption text (asterisks), the preview audio
 * (bleep / mute) and the export mix, so all three agree.
 */
export type CensorMode = 'bleep' | 'mute' | 'asterisk' | 'both'

export interface CensorSettings {
  enabled: boolean
  mode: CensorMode
  /** Per-word override by word id: true = always censor, false = never. */
  overrides: Record<string, boolean>
}

export const CENSOR_MODES: readonly CensorMode[] = ['bleep', 'mute', 'asterisk', 'both']
export const DEFAULT_CENSOR: CensorSettings = { enabled: false, mode: 'both', overrides: {} }
/** Bleep tone frequency (Hz) and level, shared by the preview and the export mix. */
export const BLEEP_HZ = 1000
export const BLEEP_GAIN = 0.35
/** Fade (seconds) at the edges of a censored span, to avoid clicks. */
export const CENSOR_RAMP = 0.005

export function censorOf(p: { censor?: Partial<CensorSettings> | null }): CensorSettings {
  return { ...DEFAULT_CENSOR, ...p.censor, overrides: p.censor?.overrides ?? {} }
}

const ALL_STEMS = [...STEMS.en, ...STEMS.hi, ...STEMS.bn]
const ALL_EXACT = new Set([...EXACT.en, ...EXACT.hi, ...EXACT.bn])
// Clean English words that begin with a stem.
const ALLOW = new Set(['shitake', 'shiitake', 'cocktail', 'cockpit', 'peacock', 'dickens', 'scunthorpe', 'chodorov', 'pussycat', 'pussywillow'])

export function normalizeCensorWord(text: string): string {
  return text.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
}

/** True when the word is on the profanity list (any supported language). */
export function isProfane(text: string): boolean {
  const w = normalizeCensorWord(text)
  if (!w || ALLOW.has(w)) return false
  if (ALL_EXACT.has(w)) return true
  // Leetspeak / starred spellings: f*ck, sh!t.
  const leet = text.toLowerCase().replace(/[@4]/g, 'a').replace(/[!1]/g, 'i').replace(/0/g, 'o').replace(/\$/g, 's').replace(/3/g, 'e').replace(/[^\p{L}\p{M}*]+/gu, '')
  if (/^f\*+c?k/.test(leet) || /^sh\*+t/.test(leet)) return true
  const l2 = leet.replace(/\*/g, '')
  return ALL_STEMS.some((s) => w.startsWith(s) || (l2 !== w && l2.startsWith(s)))
}

/**
 * Mask a word for captions, keeping the first and last letter and any punctuation:
 * "fuck!" → "f**k!", "shit," → "s**t,". Words of 1–2 letters are fully starred after the first.
 */
export function maskWord(text: string): string {
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  const clusters = seg ? [...seg.segment(text)].map((x) => x.segment) : [...text]
  const letters = clusters.map((c, i) => (/[\p{L}\p{N}]/u.test(c) ? i : -1)).filter((i) => i >= 0)
  if (!letters.length) return text
  const first = letters[0]
  const last = letters[letters.length - 1]
  return clusters.map((c, i) => (!letters.includes(i) || i === first || (i === last && letters.length > 3) ? c : '*')).join('')
}

/** Ids of the words that are censored with these settings. */
export function censoredIds(words: readonly EditorWord[], s: CensorSettings): Set<string> {
  const out = new Set<string>()
  if (!s.enabled) return out
  for (const w of words) {
    const o = s.overrides[w.id]
    if (o === true || (o !== false && isProfane(w.text))) out.add(w.id)
  }
  return out
}

/** Whether the word would be censored automatically (ignoring overrides). */
export function autoCensored(w: { text: string }): boolean {
  return isProfane(w.text)
}

/** Caption words with censored ones masked (asterisk / both modes only). Others are returned as-is. */
export function maskCaptionWords<W extends { id: string; text: string }>(words: readonly W[], ids: ReadonlySet<string>, mode: CensorMode): W[] {
  if (!ids.size || (mode !== 'asterisk' && mode !== 'both')) return words as W[]
  return words.map((w) => (ids.has(w.id) ? { ...w, text: maskWord(w.text) } : w))
}

/** Source-time spans of the censored words, merged. Empty when the mode has no audio effect. */
export function censorRanges(words: readonly EditorWord[], ids: ReadonlySet<string>, mode: CensorMode): TimeRange[] {
  if (!ids.size || mode === 'asterisk') return []
  const r = words.filter((w) => ids.has(w.id) && w.end > w.start).map((w) => ({ start: w.start, end: w.end }))
  r.sort((a, b) => a.start - b.start)
  const out: TimeRange[] = []
  for (const x of r) {
    const last = out[out.length - 1]
    if (last && x.start <= last.end + 0.02) last.end = Math.max(last.end, x.end)
    else out.push({ ...x })
  }
  return out
}

/** The audio effect of a mode: what replaces the speech inside a censored span. */
export function audioEffect(mode: CensorMode): 'bleep' | 'mute' | null {
  return mode === 'bleep' || mode === 'both' ? 'bleep' : mode === 'mute' ? 'mute' : null
}

/**
 * Apply the censor to source-timeline PCM (before the edit is spliced): inside every span the
 * speech is faded out over 5 ms and, for bleep, replaced with a 1 kHz tone faded in over 5 ms.
 * Returns new arrays; the input is not modified.
 */
export function applyCensorAudio(channels: readonly Float32Array[], sampleRate: number, ranges: readonly TimeRange[], effect: 'bleep' | 'mute' | null): Float32Array[] {
  if (!effect || !ranges.length) return channels.slice()
  const ramp = Math.max(1, Math.round(CENSOR_RAMP * sampleRate))
  return channels.map((src) => {
    const ch = new Float32Array(src)
    for (const r of ranges) {
      const a = Math.max(0, Math.round(r.start * sampleRate))
      const b = Math.min(ch.length, Math.round(r.end * sampleRate))
      for (let i = a - ramp; i < b + ramp; i++) {
        if (i < 0 || i >= ch.length) continue
        // g = how much of the original survives (0 inside, ramps at both edges).
        const g = i < a ? (a - i) / ramp : i >= b ? (i - b + 1) / ramp : 0
        const tone = effect === 'bleep' && i >= a && i < b ? Math.sin((2 * Math.PI * BLEEP_HZ * (i - a)) / sampleRate) * BLEEP_GAIN * Math.min(1, (i - a) / ramp, (b - 1 - i) / ramp) : 0
        ch[i] = ch[i] * Math.min(1, g) + tone
      }
    }
    return ch
  })
}
