/**
 * Hybrid footage search helpers (pure): CLIP prompt ensembling and a transcript boost, so
 * "where I laugh" also finds the moments where the transcript says "haha" or "[laughter]" even
 * when the picture alone is ambiguous.
 */
import { STOPWORDS } from '../ai/lexicon'
import type { Word } from '../engine/types'

/** Prompts sent to the CLIP text encoder for one query (averaged). */
export function promptsFor(query: string): string[] {
  const q = query.trim().replace(/\s+/g, ' ').slice(0, 120)
  if (!q) return []
  const out = [q, `a photo of ${q}`, `a video frame of ${q}`]
  return [...new Set(out)]
}

/** Words that stand for a sound or an action that a transcript writes differently. */
const EXPANSIONS: Record<string, string[]> = {
  laugh: ['haha', 'hahaha', 'lol', 'laugh', 'laughs', 'laughing', 'laughter', 'funny', 'hehe'],
  laughing: ['haha', 'hahaha', 'lol', 'laugh', 'laughter'],
  applause: ['applause', 'clapping', 'clap'],
  music: ['music', '♪', '♫'],
  cheer: ['cheer', 'cheering', 'yay', 'woo', 'wow'],
}

export function queryTerms(query: string): string[] {
  const toks = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}♪♫]+/u)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t) && !['where', 'shot', 'scene', 'clip', 'moment', 'when'].includes(t))
  const out = new Set<string>()
  for (const t of toks) {
    out.add(t)
    for (const e of EXPANSIONS[t] ?? []) out.add(e)
  }
  return [...out]
}

const clean = (s: string) => s.toLowerCase().replace(/^[^\p{L}\p{N}♪♫]+|[^\p{L}\p{N}♪♫]+$/gu, '')

/**
 * Score boost for a frame time: +`weight` when a query term is spoken within `windowSec`
 * of `t` (prefix match, so "laugh" matches "laughing").
 */
export function transcriptBoost(words: readonly Word[], query: string, opts: { windowSec?: number; weight?: number } = {}): (t: number) => number {
  const terms = queryTerms(query)
  const win = opts.windowSec ?? 2
  const weight = opts.weight ?? 0.06
  if (!terms.length || !words.length) return () => 0
  const hits = words.filter((w) => {
    const c = clean(w.text)
    return c && terms.some((term) => c === term || (term.length >= 4 && c.startsWith(term)))
  })
  if (!hits.length) return () => 0
  return (t) => (hits.some((w) => t >= w.start - win && t <= w.end + win) ? weight : 0)
}
