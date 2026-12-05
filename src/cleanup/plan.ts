/**
 * Smart cleanup: one reviewable plan of every cut that would tighten a talking-head video.
 *
 *   filler  um / uh / "you know" / matlab / mane / actually (en, bn, hi, Hinglish, Banglish)
 *   pause   silences and long pauses longer than a threshold, trimmed with padding
 *   retake  abandoned sentence attempts (the last take is kept)
 *   repeat  stutters and doubled words ("the the", "I think I think")
 *
 * The plan is a list of cuts the user can toggle one by one before applying. Applying is a
 * single `Project → Project` transform (one undo step) expressed with the existing cut model
 * (`EditorWord.cut` + `Project.autoCuts`), so preview, timeline and every exporter follow it.
 *
 * Pure and DOM-free: shared by the Cuts panel, the agent tool registry, the MCP server and the
 * `chhobicut clean` CLI command.
 */
import { markFillers } from '../engine/fillers'
import { mergeRanges } from '../engine/cutlist'
import type { TimeRange } from '../engine/types'
import { findBadTakes } from '../textedit/badtakes'
import { findPauses, findRepeats, isGone } from '../textedit/model'
import { removedRanges, type EditorWord } from '../timeline/edit'

export type CleanupKind = 'filler' | 'pause' | 'retake' | 'repeat'
export const CLEANUP_KINDS: readonly CleanupKind[] = ['filler', 'pause', 'retake', 'repeat']

export interface CleanupCut {
  /** Stable id inside one plan (`kind:start`). */
  id: string
  kind: CleanupKind
  /** Source time range that disappears. */
  start: number
  end: number
  /** Words removed (empty for pauses). */
  indices: number[]
  /** What is removed, for the preview list ("um", "So today I want to", "1.8 s pause"). */
  text: string
  /** Included when the plan is applied. Users toggle this per cut. */
  enabled: boolean
  /** Retakes: 0..1 how closely the kept take repeats the abandoned one. */
  similarity?: number
}

export interface CleanupOptions {
  fillers?: boolean
  pauses?: boolean
  retakes?: boolean
  repeats?: boolean
  /** Shortest pause to remove, seconds (default 0.6). */
  minPauseSec?: number
  /** Breathing room left on each side of a removed pause, seconds (default 0.12). */
  padSec?: number
  /** Whisper language code; English fillers are always checked too (code-mixing). */
  language?: string
  /** Extra words (any language) to always treat as fillers. */
  extraFillers?: readonly string[]
  /** Mark soft fillers (like, actually, matlab…) everywhere, not only as discourse markers. */
  aggressiveFillers?: boolean
}

export const CLEANUP_DEFAULTS = {
  fillers: true,
  pauses: true,
  retakes: true,
  repeats: true,
  minPauseSec: 0.6,
  padSec: 0.12,
} as const

/** Limits shared by the UI sliders, the agent tool schema, MCP and the CLI. */
export const CLEANUP_LIMITS = {
  minPauseSec: { min: 0.15, max: 5 },
  padSec: { min: 0, max: 1 },
  extraFillers: 50,
} as const

const r3 = (x: number) => Math.round(x * 1000) / 1000
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

function runs(indices: readonly number[]): number[][] {
  const out: number[][] = []
  for (const i of [...indices].sort((a, b) => a - b)) {
    const last = out[out.length - 1]
    if (last && last[last.length - 1] === i - 1) last.push(i)
    else out.push([i])
  }
  return out
}

function wordsCut(kind: CleanupKind, words: readonly EditorWord[], idx: number[], similarity?: number): CleanupCut {
  const start = words[idx[0]].start
  const end = words[idx[idx.length - 1]].end
  return {
    id: `${kind}:${r3(start)}`,
    kind,
    start: r3(start),
    end: r3(end),
    indices: idx,
    text: idx.map((i) => words[i].text.trim()).join(' '),
    enabled: true,
    ...(similarity !== undefined ? { similarity } : {}),
  }
}

/** Sanitise user-provided filler words (trim, cap length and count). */
export function cleanExtraFillers(list: readonly unknown[] | undefined): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const x of list) {
    if (typeof x !== 'string') continue
    const s = x.trim().slice(0, 40)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= CLEANUP_LIMITS.extraFillers) break
  }
  return out
}

/**
 * Every cut the cleanup would make, sorted by time. Words already cut (by hand or by automatic
 * cuts) are ignored, so planning twice in a row finds nothing new.
 */
export function planCleanup(
  words: readonly EditorWord[],
  autoCuts: readonly TimeRange[],
  duration: number,
  opts: CleanupOptions = {},
): CleanupCut[] {
  // Undefined options (e.g. omitted MCP / agent arguments) fall back to the defaults.
  const given = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) as CleanupOptions
  const o = { ...CLEANUP_DEFAULTS, ...given }
  const minPause = clamp(o.minPauseSec, CLEANUP_LIMITS.minPauseSec.min, CLEANUP_LIMITS.minPauseSec.max)
  const pad = clamp(o.padSec, CLEANUP_LIMITS.padSec.min, Math.min(CLEANUP_LIMITS.padSec.max, minPause / 2))
  const removed = removedRanges(words, autoCuts)
  const gone = (i: number) => isGone(words[i], removed)
  const taken = new Set<number>()
  const cuts: CleanupCut[] = []

  // 1. Retakes first: an abandoned attempt often contains fillers and repeats of its own.
  if (o.retakes) {
    for (const take of findBadTakes(words, { isGone: gone })) {
      const idx = take.indices.filter((i) => !taken.has(i))
      if (!idx.length) continue
      idx.forEach((i) => taken.add(i))
      cuts.push(wordsCut('retake', words, idx, take.similarity))
    }
  }

  // 2. Fillers: re-detected on the live words (with context), plus any the transcript flagged.
  if (o.fillers) {
    const liveIdx = words.map((_, i) => i).filter((i) => !gone(i))
    const marked = markFillers(
      liveIdx.map((i) => words[i]),
      o.language,
      { aggressive: o.aggressiveFillers, extra: cleanExtraFillers(o.extraFillers) },
    )
    const fillers = liveIdx.filter((i, k) => (marked[k].isFiller || words[i].isFiller) && !taken.has(i))
    for (const run of runs(fillers)) {
      run.forEach((i) => taken.add(i))
      cuts.push(wordsCut('filler', words, run))
    }
  }

  // 3. Stutters and doubled words (the last copy stays).
  if (o.repeats) {
    const rep = findRepeats(words, removed).filter((i) => !taken.has(i))
    for (const run of runs(rep)) {
      run.forEach((i) => taken.add(i))
      cuts.push(wordsCut('repeat', words, run))
    }
  }

  // 4. Pauses between the words still in the edit.
  if (o.pauses && duration > 0) {
    for (const g of findPauses(words, duration, removed, { minGapSec: minPause, padSec: pad })) {
      const len = r3(g.end - g.start)
      if (len <= 0.02) continue
      cuts.push({ id: `pause:${r3(g.start)}`, kind: 'pause', start: r3(g.start), end: r3(g.end), indices: [], text: `${len.toFixed(1)}s`, enabled: true })
    }
  }
  return cuts.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Apply the enabled cuts to the project fields they touch. Pure; callers make it one undo step. */
export function applyCleanup<P extends { words: EditorWord[]; autoCuts: TimeRange[] }>(p: P, cuts: readonly CleanupCut[]): P {
  const on = cuts.filter((c) => c.enabled)
  if (!on.length) return p
  const idx = new Set(on.flatMap((c) => c.indices))
  const pauses = on.filter((c) => c.kind === 'pause').map((c) => ({ start: c.start, end: c.end }))
  const words = idx.size ? p.words.map((w, i) => (idx.has(i) && !w.cut ? { ...w, cut: true } : w)) : p.words
  const autoCuts = pauses.length ? mergeRanges([...p.autoCuts, ...pauses]) : p.autoCuts
  return { ...p, words, autoCuts }
}

export interface CleanupSummary {
  counts: Record<CleanupKind, number>
  /** Enabled cuts only. */
  enabled: number
  /** Seconds removed by the enabled cuts (overlaps counted once). */
  savedSec: number
}

export function summarizeCleanup(cuts: readonly CleanupCut[]): CleanupSummary {
  const counts: Record<CleanupKind, number> = { filler: 0, pause: 0, retake: 0, repeat: 0 }
  const on = cuts.filter((c) => c.enabled)
  for (const c of on) counts[c.kind]++
  const saved = mergeRanges(on.map((c) => ({ start: c.start, end: c.end }))).reduce((s, r) => s + r.end - r.start, 0)
  return { counts, enabled: on.length, savedSec: r3(saved) }
}

/** Flip one cut, or every cut of a kind. Returns a new array. */
export function toggleCut(cuts: readonly CleanupCut[], id: string, enabled?: boolean): CleanupCut[] {
  return cuts.map((c) => (c.id === id ? { ...c, enabled: enabled ?? !c.enabled } : c))
}

export function toggleKind(cuts: readonly CleanupCut[], kind: CleanupKind, enabled: boolean): CleanupCut[] {
  return cuts.map((c) => (c.kind === kind ? { ...c, enabled } : c))
}
