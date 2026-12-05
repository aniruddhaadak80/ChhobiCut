/**
 * YouTube publishing kit: title ideas, a description with chapter timestamps, tags and
 * hashtags, all within YouTube's limits (title 100 chars, description 5000, tags 500 total,
 * at most 3 hashtags shown above the title). Heuristic and offline by default; a local LLM can
 * suggest a title through `youtubeTitlePrompt` (validated by `parseLlmTitle` in ai/metadata).
 */
import type { Word } from '../engine/types'
import { clampTitle, suggestMetadata, toHashtag, topTerms } from '../ai/metadata'
import { joinText, splitSegments } from '../ai/segments'
import type { Chapter } from './chapters'

export const YOUTUBE_LIMITS = { title: 100, description: 5000, tagsTotal: 500, tag: 100, hashtags: 3 } as const

export interface YouTubeKit {
  titles: string[]
  description: string
  /** Plain tags for the Tags field (no #). */
  tags: string[]
  hashtags: string[]
  /** The chapter block alone ("0:00 Title" lines), for pasting elsewhere. */
  chapterText: string
}

/** `65` → `1:05`, `3725` → `1:02:05` (YouTube's chapter format). */
export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/** One "0:00 Title" line per chapter. Titles are flattened to one line. */
export function chaptersToText(chapters: readonly Pick<Chapter, 'start' | 'title'>[]): string {
  return chapters.map((c) => `${formatTimestamp(c.start)} ${c.title.replace(/\s+/g, ' ').trim()}`).join('\n')
}

/** Fit tags into YouTube's 500-character budget (commas count; tags with spaces get quotes). */
export function fitTags(tags: readonly string[], budget: number = YOUTUBE_LIMITS.tagsTotal): string[] {
  const out: string[] = []
  let used = 0
  for (const raw of tags) {
    const t = raw.replace(/[<>,#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, YOUTUBE_LIMITS.tag)
    if (!t || out.some((x) => x.toLowerCase() === t.toLowerCase())) continue
    const cost = t.length + (t.includes(' ') ? 2 : 0) + (out.length ? 1 : 0)
    if (used + cost > budget) continue
    out.push(t)
    used += cost
  }
  return out
}

export interface YouTubeOptions {
  spaced?: boolean
  /** Channel / extra tags the user always wants. */
  extraTags?: readonly string[]
  /** A validated LLM title to put first. */
  llmTitle?: string | null
}

/** Build the whole kit from the transcript words and (optional) chapters. */
export function youtubeKit(words: readonly Word[], chapters: readonly Chapter[] = [], opts: YouTubeOptions = {}): YouTubeKit {
  const spaced = opts.spaced ?? true
  const meta = suggestMetadata([...words], { spaced, genericTags: [], maxTags: 8 })
  const terms = topTerms(words, 15)

  const titles: string[] = []
  const addTitle = (t: string | null | undefined) => {
    if (!t) return
    const c = clampTitle(t, YOUTUBE_LIMITS.title)
    if (c.length >= 8 && !titles.some((x) => x.toLowerCase() === c.toLowerCase())) titles.push(c)
  }
  addTitle(opts.llmTitle)
  meta.titles.forEach(addTitle)
  if (chapters.length >= 3) addTitle(chapters.slice(1, 4).map((c) => c.title).join(', '))

  const hashtags = meta.hashtags.slice(0, YOUTUBE_LIMITS.hashtags)
  for (const t of terms) {
    if (hashtags.length >= YOUTUBE_LIMITS.hashtags) break
    const h = toHashtag(t)
    if (h && !hashtags.includes(h)) hashtags.push(h)
  }

  // Phrase tags: two-word chapter keyword pairs read well in search.
  const pairs = chapters.filter((c) => c.keywords.length >= 2).map((c) => `${c.keywords[0]} ${c.keywords[1]}`.toLowerCase())
  const tags = fitTags([...(opts.extraTags ?? []), ...terms.map((t) => t.toLowerCase()), ...pairs])

  // Summary: the first few sentences, cut on a sentence boundary.
  let summary = ''
  for (const s of splitSegments([...words], { spaced })) {
    const text = s.text.replace(/\s+/g, ' ').trim()
    if (text.length < 4) continue
    const next = summary ? `${summary} ${text}` : text
    if (next.length > 400) break
    summary = next
  }
  if (!summary) summary = clampTitle(joinText(words.slice(0, 60), spaced), 400)

  const chapterText = chapters.length ? chaptersToText(chapters) : ''
  const parts = [hashtags.join(' '), summary, chapterText && `Chapters\n${chapterText}`].filter(Boolean)
  const description = parts.join('\n\n').slice(0, YOUTUBE_LIMITS.description)
  return { titles: titles.slice(0, 4), description, tags, hashtags, chapterText }
}

/** Prompt for one search-friendly YouTube title (the reply goes through `parseLlmTitle`). */
export function youtubeTitlePrompt(text: string, chapters: readonly Pick<Chapter, 'title'>[] = []): { role: 'system' | 'user'; content: string }[] {
  return [
    {
      role: 'system',
      content: 'You write YouTube video titles. Answer with only the title: at most 10 words, no quotes, no hashtags, in the language of the transcript.',
    },
    { role: 'user', content: `Chapters: ${chapters.map((c) => c.title).join('; ')}\nTranscript: "${text.slice(0, 1200)}"\nTitle:` },
  ]
}
