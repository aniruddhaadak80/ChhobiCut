/**
 * Bad-take detection: find sentences (or sentence starts) the speaker abandoned and said
 * again, and keep only the last attempt.
 *
 *   "So today I want to… [pause] So today I want to show you this."  → cut the first attempt
 *   "This is the. This is the best way. This is the best way to learn." → keep only the last
 *
 * Pure and DOM-free: shared by the text editor (one-click "Bad takes") and the Node CLI / MCP
 * server (`chhobicut cut --bad-takes`). Exact short repeats ("the the", "I think I think")
 * are left to `findRepeats`; this looks for longer, fuzzy restarts.
 */
import { normalizeToken } from '../engine/fillers'

/** The bits of a word this needs (structurally a `Word`). */
export interface TakeWord {
  text: string
  start: number
  end: number
}

export interface BadTake {
  /** Word indices (into the input array) of the abandoned attempt, in order. */
  indices: number[]
  /** Index of the first word of the attempt that is kept (the retake). */
  keptFrom: number
  /** Source time range of the abandoned attempt. */
  start: number
  end: number
  /** 0..1 how closely the retake repeats the abandoned attempt. */
  similarity: number
  /** Text of the abandoned attempt (for UIs / agents). */
  text: string
}

export interface BadTakeOptions {
  /** Words already removed from the edit (ignored, so a retake across a cut is still found). */
  isGone?: (index: number) => boolean
  /** Minimum share of the abandoned attempt the retake must repeat (default 0.6). */
  minSimilarity?: number
  /** Longest abandoned attempt, in words (default 30). */
  maxTakeWords?: number
  /** Longest abandoned attempt, in seconds (default 20). */
  maxTakeSec?: number
  /** A pause at least this long counts as a break between attempts (default 0.35 s). */
  breakSec?: number
}

const SENTENCE_END = /[.!?।॥…]["'”’)]*$/u
const SOFT_BREAK = /([-–—,;:]|\.\.\.|…)["'”’)]*$/u

/** Longest common subsequence length of two token lists. */
export function lcsLength(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0
  let prev = new Array<number>(b.length + 1).fill(0)
  let cur = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    ;[prev, cur] = [cur, prev]
  }
  return prev[b.length]
}

/**
 * Abandoned attempts, in order. Each one is a run of live words that is followed (after a
 * pause, a dash or a sentence end) by an attempt that starts with the same two words and
 * repeats most of it. Chains of attempts collapse onto the last one.
 */
export function findBadTakes(words: readonly TakeWord[], opts: BadTakeOptions = {}): BadTake[] {
  const minSim = opts.minSimilarity ?? 0.6
  const maxWords = opts.maxTakeWords ?? 30
  const maxSec = opts.maxTakeSec ?? 20
  const breakSec = opts.breakSec ?? 0.35

  const live: number[] = []
  for (let i = 0; i < words.length; i++) {
    if (opts.isGone?.(i)) continue
    if (!normalizeToken(words[i].text)) continue
    live.push(i)
  }
  const norm = live.map((i) => normalizeToken(words[i].text))
  const raw = live.map((i) => words[i].text.trim())
  const n = live.length

  // How strongly the speaker broke off right before live word k: 2 = sentence end / start,
  // 1 = pause, dash, comma or ellipsis, 0 = mid-flow.
  const breakBefore = (k: number): number => {
    if (k <= 0) return 2
    if (SENTENCE_END.test(raw[k - 1])) return 2
    const gap = words[live[k]].start - words[live[k - 1]].end
    if (gap >= breakSec || SOFT_BREAK.test(raw[k - 1])) return 1
    return 0
  }

  const out: BadTake[] = []
  const cut = new Set<number>() // live positions already assigned to a bad take
  for (let j = 2; j < n - 1; j++) {
    const bj = breakBefore(j)
    if (!bj) continue
    let best: { k: number; sim: number } | null = null
    for (let k = j - 2; k >= Math.max(0, j - maxWords); k--) {
      if (cut.has(k)) break
      if (words[live[j]].start - words[live[k]].start > maxSec) break
      if (norm[k] !== norm[j] || norm[k + 1] !== norm[j + 1]) continue
      const len = j - k
      const a = norm.slice(k, j)
      const b = norm.slice(j, Math.min(n, j + len + 3))
      const sim = lcsLength(a, b) / len
      if (sim < minSim) continue
      // Exact 1–3 word doubles inside a sentence are findRepeats' job.
      if (len <= 3 && bj < 2 && a.every((t, m) => t === norm[j + m])) continue
      // The first attempt must start where a thought starts, or be a short, clearly abandoned run.
      const bk = breakBefore(k)
      if (!bk && !(len <= 8 && (bj === 2 || SOFT_BREAK.test(raw[j - 1]) || words[live[j]].start - words[live[j - 1]].end >= breakSec * 1.4))) continue
      // A complete sentence only counts as a bad take when the retake repeats nearly all of it.
      if (SENTENCE_END.test(raw[j - 1]) && sim < 0.75) continue
      // Prefer the longest attempt that still matches (smallest k).
      best = { k, sim }
    }
    if (!best) continue
    const indices: number[] = []
    for (let m = best.k; m < j; m++) {
      cut.add(m)
      indices.push(live[m])
    }
    const first = words[indices[0]]
    const last = words[indices[indices.length - 1]]
    out.push({
      indices,
      keptFrom: live[j],
      start: first.start,
      end: last.end,
      similarity: Math.round(best.sim * 100) / 100,
      text: indices.map((i) => words[i].text.trim()).join(' '),
    })
  }
  return out
}

/** Flat, sorted word indices to cut for every bad take. */
export function badTakeIndices(takes: readonly BadTake[]): number[] {
  return takes.flatMap((t) => t.indices).sort((a, b) => a - b)
}
