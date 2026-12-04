/**
 * Hook title, hashtags and description suggestions for a clip. Heuristic by default; a local
 * LLM can propose its own via `metadataPrompt` + `parseLlmMetadata`.
 */
import { normalizeWord } from '../captions/emoji'
import type { Word } from '../engine/types'
import { hookScore } from './clips'
import { POWER_WORDS, STOPWORDS } from './lexicon'
import { joinText, splitSegments } from './segments'

export interface ClipMetadata {
  titles: string[]
  hashtags: string[]
  description: string
}

export interface MetadataOptions {
  spaced?: boolean
  /** Generic discovery tags appended after the topical ones. */
  genericTags?: string[]
  maxTags?: number
}

const TITLE_MAX = 70

function tidy(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?…])/g, '$1')
    .trim()
}

/** Trim to `max` chars on a word boundary, without trailing punctuation clutter. */
export function clampTitle(s: string, max = TITLE_MAX): string {
  const t = tidy(s).replace(/^[\s"'“”‘’\-–—,.]+/, '')
  if (t.length <= max) return t.replace(/[,;:]+$/, '')
  const cut = t.slice(0, max + 1)
  const sp = cut.lastIndexOf(' ')
  return `${(sp > 20 ? cut.slice(0, sp) : t.slice(0, max)).replace(/[,;:.\s]+$/, '')}…`
}

function capitalize(s: string): string {
  return s ? s[0].toLocaleUpperCase() + s.slice(1) : s
}

/** Rank content words by frequency × length, with power words and numbers boosted. */
export function topTerms(words: readonly Pick<Word, 'text'>[], n = 6): string[] {
  const scores = new Map<string, number>()
  const display = new Map<string, string>()
  for (const w of words) {
    const key = normalizeWord(w.text)
    if (!key || key.length < 3 || STOPWORDS.has(key) || /^\d+$/.test(key)) continue
    const boost = POWER_WORDS.has(key) ? 1.5 : 1
    scores.set(key, (scores.get(key) ?? 0) + boost * Math.min(2, key.length / 5))
    if (!display.has(key)) display.set(key, w.text.replace(/[^\p{L}\p{N}]+/gu, ''))
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([k]) => display.get(k) ?? k)
}

/** `#CamelCase` hashtag from a term; null for terms that would make a poor tag. */
export function toHashtag(term: string): string | null {
  const parts = term
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  if (!parts.length) return null
  const tag = parts.map((p) => capitalize(p.toLocaleLowerCase())).join('')
  if (tag.length < 3 || tag.length > 30) return null
  return `#${tag}`
}

/** Heuristic title / hashtag / description suggestions for the words of one clip. */
export function suggestMetadata(words: readonly Word[], opts: MetadataOptions = {}): ClipMetadata {
  const spaced = opts.spaced ?? true
  const maxTags = opts.maxTags ?? 8
  const generic = opts.genericTags ?? ['#Shorts', '#Reels', '#fyp']
  const segs = splitSegments(words, { spaced })
  const sentences = segs.map((s) => tidy(s.text)).filter((s) => s.length > 3)
  const terms = topTerms(words)

  const titles: string[] = []
  const add = (t: string | null | undefined) => {
    if (!t) return
    const c = capitalize(clampTitle(t))
    if (c.length >= 8 && !titles.some((x) => x.toLowerCase() === c.toLowerCase())) titles.push(c)
  }
  // 1. The strongest hook sentence in the first half of the clip.
  const firstHalf = sentences.slice(0, Math.max(1, Math.ceil(sentences.length / 2)))
  const bestHook = [...firstHalf].sort((a, b) => hookScore(b).score - hookScore(a).score)[0]
  add(bestHook)
  // 2. A question from anywhere in the clip.
  add(sentences.find((s) => s.includes('?') && s !== bestHook))
  // 3. Keyword templates.
  const numberSentence = sentences.find((s) => /\d/.test(s))
  if (numberSentence && numberSentence !== bestHook) add(numberSentence)
  if (terms.length >= 2) add(`The truth about ${terms[0].toLowerCase()} and ${terms[1].toLowerCase()}`)
  else if (terms.length === 1) add(`What nobody tells you about ${terms[0].toLowerCase()}`)
  if (!titles.length) add(sentences[0] ?? joinText(words.slice(0, 10), spaced))

  const tags: string[] = []
  for (const t of terms) {
    const h = toHashtag(t)
    if (h && !tags.some((x) => x.toLowerCase() === h.toLowerCase())) tags.push(h)
    if (tags.length >= maxTags - generic.length) break
  }
  for (const g of generic) if (tags.length < maxTags && !tags.includes(g)) tags.push(g)

  let description = ''
  for (const s of sentences) {
    const next = description ? `${description} ${s}` : s
    if (next.length > 220) break
    description = next
  }
  if (!description && sentences[0]) description = clampTitle(sentences[0], 220)
  return { titles: titles.slice(0, 3), hashtags: tags, description }
}

/** Prompt asking a small instruct model for one extra title. */
export function titlePrompt(clipText: string): { role: 'system' | 'user'; content: string }[] {
  return [
    { role: 'system', content: 'You write catchy titles for short vertical videos. Answer with only the title: at most 8 words, no quotes, no hashtags.' },
    { role: 'user', content: `Video transcript: "${clipText.slice(0, 800)}"\nTitle:` },
  ]
}

/**
 * Accept an LLM title only if it looks like one: a single short line that doesn't echo the
 * prompt. Returns null otherwise (small models often ramble).
 */
export function parseLlmTitle(text: string): string | null {
  const line = text.trim().split('\n')[0].replace(/^title\s*:\s*/i, '').replace(/^["'“”]+|["'“”]+$/g, '').trim()
  if (!line || /transcript|^sure\b|^here\b|^i\b/i.test(line)) return null
  const words = line.split(/\s+/).length
  if (words < 2 || words > 12 || line.length > TITLE_MAX) return null
  return capitalize(clampTitle(line))
}

/** Put a valid LLM title first, keeping at most 3 distinct titles. */
export function withLlmTitle(meta: ClipMetadata, llmOutput: string): ClipMetadata {
  const t = parseLlmTitle(llmOutput)
  if (!t) return meta
  const titles = [t, ...meta.titles.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, 3)
  return { ...meta, titles }
}
