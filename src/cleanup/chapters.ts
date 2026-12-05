/**
 * Auto chapters: split a transcript into topics.
 *
 * Rule-based by default (works offline, zero downloads): sentences are grouped with a
 * TextTiling-style lexical-cohesion score (how many content words two neighbouring windows
 * share), long pauses and spoken topic cues ("next", "now let's", "এবার", "अब") deepen a
 * boundary, and boundaries are picked greedily under YouTube's chapter rules (first chapter
 * at 0:00, at least 3 chapters, each at least 10 s). A local LLM (in-browser, Ollama,
 * LM Studio) or a BYOK cloud model can then rename the chapters via `chapterTitlesPrompt` +
 * `parseChapterTitles`; its output is validated, never trusted.
 */
import type { Word } from '../engine/types'
import { STOPWORDS } from '../ai/lexicon'
import { clampTitle } from '../ai/metadata'
import { joinText, splitSegments, type Segment } from '../ai/segments'

export interface Chapter {
  /** Source seconds. The first chapter always starts at 0. */
  start: number
  end: number
  title: string
  /** Top content words of the chapter (for tags and LLM prompts). */
  keywords: string[]
  /** Word index range [from, to). */
  from: number
  to: number
}

export interface ChapterOptions {
  /** Shortest chapter, seconds (default 30; YouTube requires >= 10). */
  minChapterSec?: number
  /** Roughly one chapter per this many seconds (default 120). */
  targetChapterSec?: number
  /** Most chapters (default 12). */
  maxChapters?: number
  /** Join words with spaces (false for zh/ja/th). */
  spaced?: boolean
  /** Media duration; defaults to the last word's end. */
  durationSec?: number
}

export const CHAPTER_LIMITS = {
  minChapterSec: { min: 10, max: 600 },
  targetChapterSec: { min: 20, max: 1800 },
  maxChapters: { min: 1, max: 50 },
} as const

/** YouTube shows chapters only with >= 3 chapters of >= 10 s, the first at 0:00. */
export const YOUTUBE_MIN_CHAPTERS = 3
export const YOUTUBE_MIN_CHAPTER_SEC = 10

/** Function words of Bengali and Hindi (and their romanised forms); English lives in ai/lexicon. */
const INDIC_STOPWORDS = new Set(
  (
    'আমি আমরা তুমি তোমরা আপনি আপনারা সে তারা এটা ওটা এই ওই যে কি কী না হ্যাঁ আর এবং ও তো তাই কিন্তু হয় হবে হল হলো ছিল করে করা করি আছে নেই থেকে জন্য দিয়ে মধ্যে একটা একটি এখন তখন খুব আরও মানে আসলে ' +
    'मैं हम तुम आप वह वे यह ये वो जो क्या ना नहीं हाँ और या तो कि लेकिन है हैं था थी थे हो होगा करना करते किया का की के को से में पर एक अब तब बहुत भी ही मतलब यानी ' +
    'hai hain tha thi the ki ka ke ko se mein par aur ya toh nahi haan kya matlab yaani bhi hi ek ab tab bahut ami tumi apni ar ebong kintu hoy hobe chilo kore ache nei theke jonno ekta ekhon khub mane asole'
  ).split(/\s+/),
)

/** Spoken cues that usually open a new topic. Matched at the start of a sentence. */
const TOPIC_CUES: readonly RegExp[] = [
  /^(so\s+)?(next|now|first|second|third|finally|lastly|moving on|let'?s (talk|move|look|start|get)|step \d|part \d|another thing|the (next|last|final) (thing|step|part))\b/i,
  /^(ab|chaliye|chalo|agla|doosra|pehla)\b/i,
  /^(अब|चलिए|चलो|अगला|दूसरा|पहला|आखिर में|सबसे पहले)/u,
  /^(এবার|এখন|চলুন|চলো|পরের|দ্বিতীয়|প্রথম|শেষে|সবার আগে)/u,
  /^(ebar|ekhon|cholun|cholo|porer)\b/i,
]

/** Cue and connective words that should never name a chapter. */
const TITLE_STOP = new Set(
  'next now first second third finally lastly okay alright today video guys welcome thanks thank let lets talk start part step thing things really just also going want ebar ekhon cholun porer এবার এখন চলুন চলো পরের প্রথম দ্বিতীয় শেষে अब चलिए चलो अगला दूसरा पहला'.split(' '),
)

/**
 * Lowercase and strip punctuation, keeping combining marks: Bengali and Devanagari vowel signs
 * are marks (\p{M}), and dropping them would turn "আলো" into "আল".
 */
export function normalizeTerm(text: string): string {
  return text.normalize('NFC').toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
}

const r3 = (x: number) => Math.round(x * 1000) / 1000
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

function contentTokens(words: readonly Word[], seg: Segment): string[] {
  const out: string[] = []
  for (let i = seg.from; i < seg.to; i++) {
    const k = normalizeTerm(words[i].text)
    if (k.length < 3 || /^\d+$/.test(k) || STOPWORDS.has(k) || INDIC_STOPWORDS.has(k)) continue
    // Light English stemming so "editing" and "edit" match.
    out.push(k.length > 5 && /^[a-z]+$/.test(k) ? k.replace(/(ing|ed|es|s)$/, '') : k)
  }
  return out
}

function bag(tokens: readonly string[][]): Map<string, number> {
  const m = new Map<string, number>()
  for (const ts of tokens) for (const t of ts) m.set(t, (m.get(t) ?? 0) + 1)
  return m
}

function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (const [k, v] of a) {
    na += v * v
    const w = b.get(k)
    if (w) dot += v * w
  }
  for (const v of b.values()) nb += v * v
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

function isCue(text: string): boolean {
  const t = text.trim()
  return TOPIC_CUES.some((re) => re.test(t))
}

/** Boundary strength before each segment (index i = boundary between segment i-1 and i). */
export function boundaryScores(words: readonly Word[], segs: readonly Segment[], window = 3): number[] {
  const toks = segs.map((s) => contentTokens(words, s))
  const sims = segs.map((_, i) => (i === 0 ? 1 : cosine(bag(toks.slice(Math.max(0, i - window), i)), bag(toks.slice(i, i + window)))))
  return segs.map((s, i) => {
    if (i === 0) return 0
    // Depth: how far this similarity dips below the nearest peaks on each side.
    let l = sims[i]
    for (let k = i - 1; k >= 1 && sims[k] >= l; k--) l = sims[k]
    let r = sims[i]
    for (let k = i + 1; k < sims.length && sims[k] >= r; k++) r = sims[k]
    const depth = Math.max(0, l - sims[i]) + Math.max(0, r - sims[i]) + (1 - sims[i]) * 0.5
    const gap = s.start - segs[i - 1].end
    const pause = gap >= 2 ? 0.35 : gap >= 1.2 ? 0.2 : 0
    return r3(depth + pause + (isCue(s.text) ? 0.3 : 0))
  })
}

function capitalize(s: string): string {
  return s ? s[0].toLocaleUpperCase() + s.slice(1) : s
}

/** Content words ranked by frequency × length (Indic-safe; display form keeps its marks). */
export function chapterTerms(words: readonly Word[], n = 5): string[] {
  const scores = new Map<string, number>()
  const display = new Map<string, string>()
  for (const w of words) {
    const k = normalizeTerm(w.text)
    if (k.length < 3 || /^\d+$/.test(k) || STOPWORDS.has(k) || INDIC_STOPWORDS.has(k) || TITLE_STOP.has(k)) continue
    scores.set(k, (scores.get(k) ?? 0) + Math.min(2, [...k].length / 5))
    if (!display.has(k)) display.set(k, w.text.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ''))
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([k]) => display.get(k) ?? k)
}

/** Short rule-based title for a run of words. */
export function ruleTitle(words: readonly Word[], spaced = true): { title: string; keywords: string[] } {
  const keywords = chapterTerms(words, 5)
  let title: string
  if (keywords.length >= 2) title = `${capitalize(keywords[0])} & ${keywords[1]}`
  else if (keywords.length === 1) title = capitalize(keywords[0])
  else {
    const first = splitSegments([...words], { spaced })[0]
    title = first?.text ?? joinText(words.slice(0, 6), spaced)
  }
  return { title: clampTitle(title, 60), keywords: keywords.slice(0, 5) }
}

/** Remove duplicate titles by appending a counter ("Setup", "Setup (2)"). */
export function dedupeTitles<C extends { title: string }>(chapters: readonly C[]): C[] {
  const seen = new Map<string, number>()
  return chapters.map((c) => {
    const key = c.title.toLocaleLowerCase()
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    return n > 1 ? { ...c, title: `${c.title} (${n})` } : c
  })
}

/** Split `words` into topic chapters. Returns [] for an empty transcript. */
export function detectChapters(words: readonly Word[], opts: ChapterOptions = {}): Chapter[] {
  if (!words.length) return []
  const spaced = opts.spaced ?? true
  const duration = Math.max(opts.durationSec ?? 0, words[words.length - 1].end)
  const minSec = clamp(opts.minChapterSec ?? 30, CHAPTER_LIMITS.minChapterSec.min, CHAPTER_LIMITS.minChapterSec.max)
  const target = clamp(opts.targetChapterSec ?? 120, CHAPTER_LIMITS.targetChapterSec.min, CHAPTER_LIMITS.targetChapterSec.max)
  const maxCh = Math.round(clamp(opts.maxChapters ?? 12, CHAPTER_LIMITS.maxChapters.min, CHAPTER_LIMITS.maxChapters.max))
  const segs = splitSegments([...words], { spaced, pauseSec: 1, maxWords: 35 })
  const scores = boundaryScores(words, segs)
  const want = Math.min(maxCh, Math.max(1, Math.round(duration / target)), Math.max(1, Math.floor(duration / minSec)))

  // Greedy: strongest boundaries first, every chapter (edges included) at least minSec long.
  const order = scores
    .map((s, i) => ({ s, i }))
    .filter((x) => x.i > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
  const chosen: number[] = []
  for (const { i } of order) {
    if (chosen.length >= want - 1) break
    const t = segs[i].start
    if (t < minSec || duration - t < minSec) continue
    if (chosen.some((j) => Math.abs(segs[j].start - t) < minSec)) continue
    chosen.push(i)
  }
  chosen.sort((a, b) => a - b)

  const starts = [0, ...chosen]
  return dedupeTitles(
    starts.map((si, k) => {
      const from = segs[si].from
      const to = k + 1 < starts.length ? segs[starts[k + 1]].from : words.length
      const start = k === 0 ? 0 : r3(segs[si].start)
      const end = k + 1 < starts.length ? r3(segs[starts[k + 1]].start) : r3(duration)
      const { title, keywords } = ruleTitle(words.slice(from, to), spaced)
      return { start, end, title, keywords, from, to }
    }),
  )
}

export type ChapterIssue = 'too-few' | 'first-not-zero' | 'too-short'

/** Why YouTube would not turn these into chapters ([] = fine). */
export function youtubeChapterIssues(chapters: readonly Pick<Chapter, 'start' | 'end'>[]): ChapterIssue[] {
  const issues: ChapterIssue[] = []
  if (chapters.length < YOUTUBE_MIN_CHAPTERS) issues.push('too-few')
  if (chapters.length && chapters[0].start !== 0) issues.push('first-not-zero')
  if (chapters.some((c) => c.end - c.start < YOUTUBE_MIN_CHAPTER_SEC)) issues.push('too-short')
  return issues
}

// ── optional LLM titles ───────────────────────────────────────────────

/** Chat prompt asking a small instruct model for one short title per chapter, as JSON. */
export function chapterTitlesPrompt(
  words: readonly Word[],
  chapters: readonly Chapter[],
  opts: { spaced?: boolean; language?: string } = {},
): { role: 'system' | 'user'; content: string }[] {
  const spaced = opts.spaced ?? true
  const lines = chapters.map((c, i) => `${i + 1}. ${joinText(words.slice(c.from, c.to), spaced).slice(0, 600)}`)
  return [
    {
      role: 'system',
      content:
        'You name YouTube video chapters. Reply with only a JSON array of strings, one title per chapter, in order. ' +
        `Each title: 2-6 words, at most 50 characters, no numbering, no timestamps, no emoji. Write the titles in the language of the transcript${opts.language ? ` (${opts.language})` : ''}.`,
    },
    { role: 'user', content: `${chapters.length} chapters:\n${lines.join('\n')}\nJSON array:` },
  ]
}

// Control characters (C0, DEL, C1) never belong in a title.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g

/**
 * Validate an LLM reply: a JSON array (possibly wrapped in prose or a code fence) of exactly
 * `count` non-empty strings. Titles are stripped of control characters, numbering and quotes
 * and capped at 60 chars. Returns null when the reply does not fit, so callers keep rule titles.
 */
export function parseChapterTitles(text: string, count: number): string[] | null {
  if (typeof text !== 'string' || text.length > 20_000) return null
  const open = text.indexOf('[')
  const close = text.lastIndexOf(']')
  if (open < 0 || close <= open) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(open, close + 1))
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length !== count) return null
  const out: string[] = []
  for (const x of parsed) {
    if (typeof x !== 'string') return null
    const t = x
      .replace(CONTROL, ' ')
      .replace(/^\s*(\d{1,2}:\d{2}(:\d{2})?\s*[-–—]?\s*|\d+[.)]\s*)/, '')
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!t) return null
    out.push(clampTitle(t, 60))
  }
  return out
}

/** Put validated LLM titles on the chapters (unchanged when the reply is unusable). */
export function withLlmTitles(chapters: readonly Chapter[], llmOutput: string): { chapters: Chapter[]; used: boolean } {
  const titles = parseChapterTitles(llmOutput, chapters.length)
  if (!titles) return { chapters: [...chapters], used: false }
  return { chapters: dedupeTitles(chapters.map((c, i) => ({ ...c, title: titles[i] }))), used: true }
}

/** What a project stores: chapter times on the edited timeline (what viewers see). */
export interface ProjectChapter {
  start: number
  end: number
  title: string
}

/**
 * Move chapters from source time to the edited timeline (after cuts). `toEdited` maps a source
 * time to edited time, or null inside a cut; chapter starts snap to the next kept word.
 */
export function toEditedChapters(
  chapters: readonly Chapter[],
  words: readonly Word[],
  toEdited: (t: number) => number | null,
  editedDuration: number,
): ProjectChapter[] {
  const starts = chapters.map((c, k) => {
    if (k === 0) return 0
    for (let i = c.from; i < c.to; i++) {
      const t = toEdited(words[i].start)
      if (t !== null) return t
    }
    return null
  })
  const out: ProjectChapter[] = []
  chapters.forEach((c, k) => {
    const s = starts[k]
    if (s === null || (out.length && s <= out[out.length - 1].start)) return
    out.push({ start: r3(s), end: 0, title: c.title })
  })
  out.forEach((c, k) => (c.end = r3(k + 1 < out.length ? out[k + 1].start : Math.max(c.start, editedDuration))))
  return out
}
