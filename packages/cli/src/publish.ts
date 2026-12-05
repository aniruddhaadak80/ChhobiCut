/**
 * `chhobicut clean` and `chhobicut chapters` (and the matching MCP tools): the web app's smart
 * cleanup plan and topic chapters / YouTube kit, on the command line.
 */
import { applyCleanup, planCleanup, summarizeCleanup, type CleanupCut, type CleanupOptions } from '../../../src/cleanup/plan'
import { chapterTitlesPrompt, detectChapters, withLlmTitles, youtubeChapterIssues, type Chapter, type ChapterIssue } from '../../../src/cleanup/chapters'
import { youtubeKit, youtubeTitlePrompt, type YouTubeKit } from '../../../src/cleanup/youtube'
import { parseLlmTitle } from '../../../src/ai/metadata'
import { joinText } from '../../../src/ai/segments'
import { isSpaced } from '../../../src/ai/translate'
import { isLoopbackUrl } from '../../../src/dub/ollama'
import type { TimeRange, Transcript } from '../../../src/engine/types'
import { keptRanges, removedRanges, type EditorWord } from '../../../src/timeline/edit'

export interface CleanOptions extends CleanupOptions {
  /** Cut ids (from a dry run) to leave in the edit. */
  skip?: readonly string[]
}

export interface CleanPlan {
  cuts: CleanupCut[]
  kept: TimeRange[]
  removed: TimeRange[]
  words: EditorWord[]
  stats: { fillers: number; pauses: number; retakes: number; repeats: number; skipped: number; originalSec: number; keptSec: number; removedSec: number }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000

export function planClean(t: Transcript, opts: CleanOptions = {}): CleanPlan {
  const duration = t.durationSec || (t.words.at(-1)?.end ?? 0)
  const skip = new Set(opts.skip ?? [])
  const cuts = planCleanup(t.words, [], duration, { ...opts, language: opts.language ?? t.language }).map((c) => (skip.has(c.id) ? { ...c, enabled: false } : c))
  const applied = applyCleanup({ words: t.words.map((w) => ({ ...w })) as EditorWord[], autoCuts: [] as TimeRange[] }, cuts)
  const removed = removedRanges(applied.words, applied.autoCuts)
  const kept = keptRanges(removed, duration)
  const keptSec = r3(kept.reduce((s, r) => s + r.end - r.start, 0))
  const c = summarizeCleanup(cuts).counts
  return {
    cuts,
    kept,
    removed,
    words: applied.words,
    stats: { fillers: c.filler, pauses: c.pause, retakes: c.retake, repeats: c.repeat, skipped: cuts.filter((x) => !x.enabled).length, originalSec: r3(duration), keptSec, removedSec: r3(duration - keptSec) },
  }
}

export interface OllamaOptions {
  url: string
  model: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

async function ollamaChat(o: OllamaOptions, messages: { role: string; content: string }[]): Promise<string> {
  if (!isLoopbackUrl(o.url)) throw new Error('Ollama URL must be on this machine (localhost)')
  const res = await (o.fetchImpl ?? fetch)(new URL('/api/chat', o.url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: o.model, messages, stream: false, options: { temperature: 0.3 } }),
    signal: AbortSignal.timeout(o.timeoutMs ?? 120_000),
  })
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`)
  const data = (await res.json()) as { message?: { content?: unknown } }
  return typeof data?.message?.content === 'string' ? data.message.content.slice(0, 20_000) : ''
}

export interface ChaptersResult {
  chapters: Pick<Chapter, 'start' | 'end' | 'title' | 'keywords'>[]
  issues: ChapterIssue[]
  youtube: YouTubeKit
  titlesBy: 'rules' | 'ollama'
}

export async function chaptersFor(
  t: Transcript,
  opts: { minChapterSec?: number; maxChapters?: number; targetChapterSec?: number; ollama?: OllamaOptions | null; extraTags?: string[] } = {},
): Promise<ChaptersResult> {
  const spaced = isSpaced(t.language)
  let chapters = detectChapters(t.words, { minChapterSec: opts.minChapterSec, maxChapters: opts.maxChapters, targetChapterSec: opts.targetChapterSec, spaced, durationSec: t.durationSec })
  let titlesBy: ChaptersResult['titlesBy'] = 'rules'
  let llmTitle: string | null = null
  if (opts.ollama && chapters.length) {
    const r = withLlmTitles(chapters, await ollamaChat(opts.ollama, chapterTitlesPrompt(t.words, chapters, { spaced, language: t.language })))
    if (r.used) {
      chapters = r.chapters
      titlesBy = 'ollama'
    }
    llmTitle = parseLlmTitle(await ollamaChat(opts.ollama, youtubeTitlePrompt(joinText(t.words, spaced), chapters)))
  }
  return {
    chapters: chapters.map(({ start, end, title, keywords }) => ({ start, end, title, keywords })),
    issues: youtubeChapterIssues(chapters),
    youtube: youtubeKit(t.words, chapters, { spaced, llmTitle, extraTags: opts.extraTags }),
    titlesBy,
  }
}
