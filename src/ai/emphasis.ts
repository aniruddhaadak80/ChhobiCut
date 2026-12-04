/**
 * Smarter auto-emphasis and emoji: score every word on meaning (numbers, power words, topic
 * terms), position (end of a thought) and, when audio is available, vocal stress, then keep
 * only the best few so captions stay readable.
 */
import { emojiFor, normalizeWord } from '../captions/emoji'
import { isKeyword } from '../captions/keywords'
import type { WordMeta } from '../captions/types'
import type { Word } from '../engine/types'
import { wordStress, type EnergyTrack } from './energy'
import { EXTRA_EMOJI, NEGATIVE, POSITIVE, POWER_WORDS, STOPWORDS } from './lexicon'
import { splitSegments } from './segments'

type W = Word & { cut?: boolean }

export interface EmphasisOptions {
  /** Target share of words to emphasise (0.04–0.3). */
  density?: number
  /** Minimum number of words between two emphasised words. */
  minGapWords?: number
  energy?: EnergyTrack | null
}

/** Importance of one word in context. 0 = never emphasise. */
export function wordScores(words: readonly W[], energy?: EnergyTrack | null): number[] {
  const freq = new Map<string, number>()
  for (const w of words) {
    const n = normalizeWord(w.text)
    if (n.length > 3 && !STOPWORDS.has(n)) freq.set(n, (freq.get(n) ?? 0) + 1)
  }
  const ends = new Set<number>()
  const starts = new Set<number>()
  for (const s of splitSegments(words)) {
    ends.add(s.to - 1)
    starts.add(s.from)
  }
  return words.map((w, i) => {
    if (w.cut || w.isFiller) return 0
    const raw = w.text.trim()
    const n = normalizeWord(raw)
    const numeric = /\d/.test(raw) || /[$€£₹%]/.test(raw)
    if (!n || (!numeric && (n.length < 3 || STOPWORDS.has(n)))) return 0
    let s = 0
    if (numeric) s += 3
    if (POWER_WORDS.has(n)) s += 2.5
    if (isKeyword(raw)) s += 1.5
    s += Math.max(0, Math.min(1, (n.length - 4) / 6))
    s += Math.min(1, ((freq.get(n) ?? 1) - 1) * 0.3)
    if (ends.has(i)) s += 0.4
    if (!starts.has(i) && /^\p{Lu}/u.test(raw) && /^[\p{Script=Latin}]/u.test(raw) && n !== 'i') s += 0.5
    if (energy) {
      const stress = wordStress(energy, w.start, w.end)
      if (stress > 2) s += Math.min(1, stress / 6)
    }
    return s
  })
}

/** Ids of the words to emphasise. */
export function pickEmphasis(words: readonly W[], opts: EmphasisOptions = {}): Set<string> {
  const density = Math.max(0.02, Math.min(0.4, opts.density ?? 0.12))
  const gap = opts.minGapWords ?? 3
  const scores = wordScores(words, opts.energy)
  const eligible = scores.filter((s) => s > 0).length
  const target = Math.max(eligible ? 1 : 0, Math.round(words.filter((w) => !w.cut).length * density))
  const order = scores
    .map((s, i) => [s, i] as const)
    .filter(([s]) => s >= 1.5)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
  const taken: number[] = []
  for (const [, i] of order) {
    if (taken.length >= target) break
    if (taken.some((j) => Math.abs(j - i) <= gap)) continue
    taken.push(i)
  }
  return new Set(taken.map((i) => words[i].id))
}

/** Emoji for a word from the base map plus the extended map (stems and long prefixes). */
export function smartEmojiFor(text: string): string | null {
  const base = emojiFor(text)
  if (base) return base
  const w = normalizeWord(text)
  if (!w) return null
  if (EXTRA_EMOJI[w]) return EXTRA_EMOJI[w]
  for (const stem of [w.replace(/(ing|ed|es|s)$/, ''), w.replace(/(ies)$/, 'y')]) if (stem.length >= 3 && EXTRA_EMOJI[stem]) return EXTRA_EMOJI[stem]
  if (w.length >= 5) for (const k of Object.keys(EXTRA_EMOJI)) if (k.length >= 5 && w.startsWith(k)) return EXTRA_EMOJI[k]
  return null
}

export interface EmojiOptions {
  /** Minimum seconds between two emoji. */
  minGapSec?: number
  /** Don't reuse the same emoji within this many seconds. */
  repeatSec?: number
  /** Fall back to a mood emoji (🙌 / 😬) for sentences with clear sentiment and no keyword. */
  mood?: boolean
  energy?: EnergyTrack | null
}

/** At most one emoji per sentence, on its most important emoji-able word. id → emoji. */
export function pickEmoji(words: readonly W[], opts: EmojiOptions = {}): Map<string, string> {
  const minGap = opts.minGapSec ?? 3.5
  const repeat = opts.repeatSec ?? 12
  const scores = wordScores(words, opts.energy)
  const out = new Map<string, string>()
  let lastAt = -Infinity
  const lastUse = new Map<string, number>()
  for (const seg of splitSegments(words)) {
    let best: { i: number; e: string; s: number } | null = null
    for (let i = seg.from; i < seg.to; i++) {
      const w = words[i]
      if (w.cut || w.isFiller) continue
      const e = smartEmojiFor(w.text)
      if (!e) continue
      const s = scores[i] + 1
      if (!best || s > best.s) best = { i, e, s }
    }
    if (!best && opts.mood !== false) {
      const toks = words.slice(seg.from, seg.to).map((w) => normalizeWord(w.text))
      const pos = toks.filter((t) => POSITIVE.has(t)).length
      const neg = toks.filter((t) => NEGATIVE.has(t)).length
      if (pos !== neg) {
        const k = toks.findIndex((t) => (pos > neg ? POSITIVE : NEGATIVE).has(t))
        best = { i: seg.from + k, e: pos > neg ? '🙌' : '😬', s: 0.5 }
      }
    }
    if (!best) continue
    const w = words[best.i]
    if (w.start - lastAt < minGap) continue
    if (w.start - (lastUse.get(best.e) ?? -Infinity) < repeat) continue
    out.set(w.id, best.e)
    lastAt = w.start
    lastUse.set(best.e, w.start)
  }
  return out
}

/**
 * Write emphasis picks into word meta: picked → true; words the style's default keyword rule
 * would have emphasised → false; everything else falls back to the default (key removed).
 */
export function applyEmphasisMeta(meta: Readonly<Record<string, WordMeta>>, words: readonly W[], picked: ReadonlySet<string>): Record<string, WordMeta> {
  const next: Record<string, WordMeta> = { ...meta }
  for (const w of words) {
    const cur: WordMeta = { ...next[w.id] }
    if (picked.has(w.id)) cur.emphasis = true
    else if (isKeyword(w.text)) cur.emphasis = false
    else delete cur.emphasis
    if (Object.keys(cur).length) next[w.id] = cur
    else delete next[w.id]
  }
  return next
}

/** Write emoji picks into word meta, suppressing ("") every automatic emoji not picked. */
export function applyEmojiMeta(meta: Readonly<Record<string, WordMeta>>, words: readonly W[], picked: ReadonlyMap<string, string>): Record<string, WordMeta> {
  const next: Record<string, WordMeta> = { ...meta }
  for (const w of words) {
    const cur: WordMeta = { ...next[w.id] }
    const e = picked.get(w.id)
    if (e) cur.emoji = e
    else if (emojiFor(w.text)) cur.emoji = ''
    else delete cur.emoji
    if (Object.keys(cur).length) next[w.id] = cur
    else delete next[w.id]
  }
  return next
}
