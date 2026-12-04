/**
 * Caption translation helpers (pure). The model runs in the AI worker; this module picks the
 * model, cuts the transcript into translatable segments, and re-times translated text so
 * each translated word lands where the matching part of the original was spoken.
 */
import type { Word } from '../engine/types'
import { splitSegments, type Segment } from './segments'

export interface TranslationTarget {
  code: string
  label: string
}

/** Languages offered in the UI (Whisper-style ISO codes). */
export const TRANSLATION_TARGETS: TranslationTarget[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'ru', label: 'Русский' },
  { code: 'uk', label: 'Українська' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'ar', label: 'العربية' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'bn', label: 'বাংলা' },
  { code: 'ur', label: 'اردو' },
  { code: 'ta', label: 'தமிழ்' },
  { code: 'te', label: 'తెలుగు' },
  { code: 'mr', label: 'मराठी' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'zh', label: '中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
]

/** FLORES-200 codes used by NLLB. */
export const NLLB_CODES: Record<string, string> = {
  en: 'eng_Latn', es: 'spa_Latn', fr: 'fra_Latn', de: 'deu_Latn', it: 'ita_Latn', pt: 'por_Latn', nl: 'nld_Latn',
  ru: 'rus_Cyrl', uk: 'ukr_Cyrl', tr: 'tur_Latn', ar: 'arb_Arab', hi: 'hin_Deva', bn: 'ben_Beng', ur: 'urd_Arab',
  ta: 'tam_Taml', te: 'tel_Telu', mr: 'mar_Deva', id: 'ind_Latn', vi: 'vie_Latn', zh: 'zho_Hans', ja: 'jpn_Jpan',
  ko: 'kor_Hang', pl: 'pol_Latn', sv: 'swe_Latn', cs: 'ces_Latn', da: 'dan_Latn', fi: 'fin_Latn', hu: 'hun_Latn',
  ro: 'ron_Latn', th: 'tha_Thai', fa: 'pes_Arab', he: 'heb_Hebr', el: 'ell_Grek', ms: 'zsm_Latn', gu: 'guj_Gujr',
  pa: 'pan_Guru', kn: 'kan_Knda', ml: 'mal_Mlym', ne: 'npi_Deva', sw: 'swh_Latn', tl: 'tgl_Latn',
}

/** Direct Opus-MT pairs published as ONNX by Xenova (≈113 MB each at q8). */
export const OPUS_PAIRS = new Set([
  'en-es', 'en-fr', 'en-de', 'en-it', 'en-nl', 'en-ru', 'en-uk', 'en-ar', 'en-hi', 'en-id', 'en-vi', 'en-zh', 'en-sv',
  'en-cs', 'en-da', 'en-fi', 'en-hu', 'en-ro', 'en-af',
  'es-en', 'fr-en', 'de-en', 'it-en', 'nl-en', 'ru-en', 'uk-en', 'ar-en', 'hi-en', 'id-en', 'vi-en', 'zh-en', 'ja-en',
  'ko-en', 'tr-en', 'pl-en', 'sv-en', 'cs-en', 'da-en', 'fi-en', 'hu-en', 'th-en', 'af-en',
  'de-es', 'de-fr', 'es-de', 'es-fr', 'es-it', 'es-ru', 'fr-de', 'fr-es', 'fr-ru', 'it-es', 'it-fr', 'ru-es', 'ru-fr', 'ru-uk', 'uk-ru',
])

export type TranslationModel =
  | { kind: 'opus'; id: string; sizeMB: number }
  | { kind: 'nllb'; id: string; sizeMB: number; src: string; tgt: string }

export const OPUS_SIZE_MB = 113
export const NLLB_ID = 'Xenova/nllb-200-distilled-600M'
export const NLLB_SIZE_MB = 895

/** The smallest model that covers src → tgt, or null when neither can. */
export function pickTranslationModel(src: string, tgt: string): TranslationModel | null {
  const s = src.split('-')[0].toLowerCase()
  const t = tgt.split('-')[0].toLowerCase()
  if (!s || !t || s === t) return null
  if (OPUS_PAIRS.has(`${s}-${t}`)) return { kind: 'opus', id: `Xenova/opus-mt-${s}-${t}`, sizeMB: OPUS_SIZE_MB }
  if (NLLB_CODES[s] && NLLB_CODES[t]) return { kind: 'nllb', id: NLLB_ID, sizeMB: NLLB_SIZE_MB, src: NLLB_CODES[s], tgt: NLLB_CODES[t] }
  return null
}

const NO_SPACE = new Set(['zh', 'ja', 'th', 'lo', 'my', 'km', 'yue', 'bo'])
export function isSpaced(lang: string | null | undefined): boolean {
  return !NO_SPACE.has((lang ?? '').split('-')[0])
}

/** Segments sized for MT: sentence-ish, at most ~24 words so timing stays local. */
export function translationSegments(words: readonly Word[], lang?: string | null): Segment[] {
  return splitSegments(words, { pauseSec: 0.6, maxWords: 24, spaced: isSpaced(lang) })
}

/**
 * Split translated text into caption tokens. Spaced scripts split on whitespace; CJK/Thai
 * is chunked into runs of ~`chunk` characters, breaking after punctuation.
 */
export function tokenizeTranslation(text: string, targetLang: string, chunk = 3): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  if (isSpaced(targetLang)) return clean.split(' ')
  const chars = Array.from(clean.replace(/\s+/g, ''))
  const out: string[] = []
  let cur = ''
  for (const ch of chars) {
    cur += ch
    if (/[，。！？、,.!?…]/.test(ch) || Array.from(cur).length >= chunk) {
      out.push(cur)
      cur = ''
    }
  }
  if (cur) {
    if (out.length && /^[，。！？、,.!?…]+$/.test(cur)) out[out.length - 1] += cur
    else out.push(cur)
  }
  return out
}

/**
 * Map a fraction of the source text (by character count, 0..1) to a source time, walking
 * the original word timings so pauses inside the segment are respected.
 */
export function makeTimeMap(words: readonly Pick<Word, 'text' | 'start' | 'end'>[]): (f: number) => number {
  const lens = words.map((w) => Math.max(1, Array.from(w.text.trim()).length))
  const total = lens.reduce((s, x) => s + x, 0)
  const cum: number[] = [0]
  for (const l of lens) cum.push(cum[cum.length - 1] + l / total)
  return (f: number) => {
    const x = Math.max(0, Math.min(1, f))
    let i = 0
    while (i < words.length - 1 && cum[i + 1] < x) i++
    const span = cum[i + 1] - cum[i] || 1
    const local = (x - cum[i]) / span
    return words[i].start + (words[i].end - words[i].start) * Math.max(0, Math.min(1, local))
  }
}

export interface RetimeOptions {
  targetLang: string
  /** Prefix for new word ids (keeps them unique across runs). */
  idPrefix: string
  /** Minimum on-screen time per word. */
  minDur?: number
}

/**
 * Give each translated token a start/end proportional to its share of the translation,
 * laid over the original speech timing of the segment. Output is monotonic, gap-free
 * within the segment, and stays inside [segment.start, segment.end].
 */
export function retimeTranslation(
  source: readonly Pick<Word, 'text' | 'start' | 'end'>[],
  translated: string,
  opts: RetimeOptions,
): Word[] {
  if (!source.length) return []
  const toks = tokenizeTranslation(translated, opts.targetLang)
  if (!toks.length) return []
  const segStart = source[0].start
  const segEnd = Math.max(segStart, source[source.length - 1].end)
  const map = makeTimeMap(source)
  const weights = toks.map((t) => Array.from(t).length + 1)
  const total = weights.reduce((s, x) => s + x, 0)
  const minDur = Math.min(opts.minDur ?? 0.06, (segEnd - segStart) / toks.length)
  const out: Word[] = []
  let acc = 0
  let prevEnd = segStart
  toks.forEach((text, k) => {
    const a = acc / total
    acc += weights[k]
    const b = acc / total
    const start = Math.max(prevEnd, map(a))
    let end = k === toks.length - 1 ? segEnd : Math.max(start + minDur, map(b))
    end = Math.min(end, segEnd - minDur * (toks.length - 1 - k))
    if (end < start) end = start
    out.push({ id: `${opts.idPrefix}.${k}`, text, start, end })
    prevEnd = end
  })
  return out
}

export interface SubCue {
  start: number
  end: number
  text: string
}

/** Bilingual mode: one cue per segment carrying the translated sentence. */
export function buildSubCues(segments: readonly Pick<Segment, 'start' | 'end'>[], translations: readonly string[]): SubCue[] {
  return segments
    .map((s, i) => ({ start: s.start, end: s.end, text: (translations[i] ?? '').replace(/\s+/g, ' ').trim() }))
    .filter((c) => c.text)
}

/** The cue visible at time t (binary search; cues are sorted and non-overlapping). */
export function cueAt(cues: readonly SubCue[], t: number, hold = 0.35): SubCue | null {
  let lo = 0
  let hi = cues.length - 1
  let idx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].start <= t) {
      idx = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  if (idx < 0) return null
  const c = cues[idx]
  const next = cues[idx + 1]
  const h = next ? Math.min(hold, Math.max(0, next.start - c.end)) : hold
  return t < c.end + h ? c : null
}
