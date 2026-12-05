import type { Word } from './types'

/**
 * Filler detection.
 *
 * "Hard" fillers (um, uh, hmm...) are always fillers. "Soft" fillers (like, basically,
 * you know, मतलब, মানে...) are also real words, so by default they are only marked when
 * they look like a discourse marker: set off by punctuation, at the start of a sentence,
 * or next to another filler. Pass `{ aggressive: true }` to mark every occurrence.
 */

/** Patterns for vocalised hesitations, matched against the normalised token (any language). */
const HARD_PATTERNS: RegExp[] = [
  /^u+[hm]+$/, // uh, uhh, um, umm, uhm
  /^h+m+$/, // hm, hmm
  /^m+h?m+$/, // mm, mmm, mhm
  /^e+r+m*$/, // er, erm
  /^a+h+$/, // ah, ahh
  /^e+h+$/, // eh
]

const HARD_WORDS: Record<string, string[]> = {
  en: [],
  hi: ['उम', 'उम्म', 'अं', 'अम्म', 'हम्म', 'ऊं', 'आं'],
  bn: ['উম', 'উম্‌ম', 'অ্যা', 'ইয়ে', 'হুম', 'উঁ', 'আঁ'],
}

/** Single-word soft fillers per language (romanised Hinglish/Banglish included). */
const SOFT_WORDS: Record<string, string[]> = {
  en: ['like', 'basically', 'actually', 'literally', 'so', 'well', 'right', 'okay', 'ok', 'anyway', 'totally', 'honestly', 'seriously'],
  hi: ['मतलब', 'यानी', 'यानि', 'अच्छा', 'वो', 'तो', 'बस', 'matlab', 'yaani', 'yani', 'acha', 'accha', 'achha', 'toh', 'bas', 'basically', 'actually', 'arey', 'arre'],
  bn: ['মানে', 'আসলে', 'তো', 'আচ্ছা', 'তাই', 'মানেটা', 'যাকগে', 'mane', 'asole', 'ashole', 'achha', 'acha', 'jakge'],
}

/** Multi-word soft fillers (matched on consecutive normalised tokens). */
const SOFT_PHRASES: Record<string, string[][]> = {
  en: [['you', 'know'], ['i', 'mean'], ['kind', 'of'], ['sort', 'of'], ['you', 'see']],
  hi: [['क्या', 'बोलते', 'हैं'], ['क्या', 'कहते', 'हैं'], ['kya', 'bolte', 'hain'], ['kya', 'kehte', 'hain'], ['matlab', 'ki'], ['मतलब', 'कि'], ['you', 'know', 'na']],
  bn: [['কী', 'বলে'], ['কি', 'বলে'], ['ki', 'bole'], ['কী', 'বলব'], ['ki', 'bolbo'], ['মানে', 'হল'], ['mane', 'holo']],
}

export interface MarkFillersOptions {
  /** Mark soft fillers everywhere, not only where they look like discourse markers. */
  aggressive?: boolean
  /** Extra words (any language) to always treat as fillers. */
  extra?: string[]
}

/** Lowercase and strip punctuation/symbols (Unicode-aware), keeping combining marks. */
export function normalizeToken(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]/gu, '')
}

/** Soft words that are fillers only when surrounded by breaks ("..., so, ..." but not "I think so,"). */
const NEEDS_BOTH_SIDES = new Set(['so', 'well', 'right', 'okay', 'ok', 'kind of', 'sort of', 'toh', 'তো', 'तो', 'वो'])
/** Soft words that are fillers when they open a sentence, comma or not. */
const SENTENCE_OPENERS = new Set(['basically', 'literally', 'honestly', 'i mean', 'matlab', 'मतलब', 'matlab ki', 'मतलब कि', 'mane', 'মানে', 'mane holo', 'মানে হল', 'asole', 'ashole', 'আসলে'])

const SENTENCE_END = /[.!?।॥…]["'”’)]*$/u
const CLAUSE_BREAK = /[,;:—–-]["'”’)]*$/u

function endsClause(text: string): boolean {
  const t = text.trim()
  return SENTENCE_END.test(t) || CLAUSE_BREAK.test(t)
}

function languagesFor(lang: string | undefined): string[] {
  // English fillers are always on: code-mixing (Hinglish/Banglish) is the norm.
  const base = lang ? lang.toLowerCase().split(/[-_]/)[0] : 'en'
  return base === 'en' ? ['en'] : ['en', base]
}

export function isHardFiller(token: string, lang?: string): boolean {
  const n = normalizeToken(token)
  if (!n) return false
  if (HARD_PATTERNS.some((re) => re.test(n))) return true
  return languagesFor(lang).some((l) => (HARD_WORDS[l] ?? []).includes(n))
}

/**
 * Return a copy of `words` with `isFiller` set. `lang` is a Whisper language code;
 * English fillers are always checked in addition to the language's own.
 */
export function markFillers(words: readonly Word[], lang?: string, opts: MarkFillersOptions = {}): Word[] {
  const langs = languagesFor(lang)
  const softWords = new Set(langs.flatMap((l) => SOFT_WORDS[l] ?? []))
  const phrases = langs.flatMap((l) => SOFT_PHRASES[l] ?? []).sort((a, b) => b.length - a.length)
  const extra = new Set((opts.extra ?? []).map(normalizeToken))
  const norm = words.map((w) => normalizeToken(w.text))
  const out = words.map((w) => ({ ...w, isFiller: false }))

  const hard = norm.map((n, i) => n !== '' && (extra.has(n) || isHardFiller(words[i].text, lang)))

  const breakBefore = (i: number) => i === 0 || endsClause(words[i - 1].text)
  const commaAfter = (i: number) => CLAUSE_BREAK.test(words[i].text.trim())

  // Soft fillers count only when set off from the sentence around them.
  const isMarker = (from: number, to: number): boolean => {
    if (opts.aggressive) return true
    const key = norm.slice(from, to + 1).join(' ')
    // "so", "well", "right"... carry meaning too often ("I think so, um") unless fully set off.
    if (NEEDS_BOTH_SIDES.has(key)) return breakBefore(from) && commaAfter(to)
    if ((from > 0 && hard[from - 1]) || (to + 1 < words.length && hard[to + 1])) return true
    if (commaAfter(to)) return true
    // "Basically we ...", "मतलब ...": pure openers even without a comma.
    return breakBefore(from) && SENTENCE_OPENERS.has(key) && to + 1 < words.length
  }

  for (let i = 0; i < words.length; i++) {
    if (hard[i]) {
      out[i].isFiller = true
      continue
    }
    // Multi-word phrases first (longest match).
    let matched = false
    for (const p of phrases) {
      if (i + p.length > words.length) continue
      if (p.every((tok, k) => norm[i + k] === tok) && isMarker(i, i + p.length - 1)) {
        for (let k = 0; k < p.length; k++) out[i + k].isFiller = true
        i += p.length - 1
        matched = true
        break
      }
    }
    if (matched) continue
    if (softWords.has(norm[i]) && isMarker(i, i)) out[i].isFiller = true
  }
  return out
}
