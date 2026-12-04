/** Store-bound text-edit actions. Each is one undo step. */
import { mergeRanges } from '../engine'
import type { Project } from '../state/project'
import { getProject, updateProject } from '../state/store'
import { isRemoved, removedRanges } from '../timeline/edit'
import { badTakeIndices, findBadTakes } from './badtakes'
import {
  cutSpan,
  findFillers,
  findPauses,
  findRepeats,
  nudgeWord,
  renameSpeaker,
  replaceAll,
  replaceMatch,
  replaceSpan,
  restoreSpan,
  spanIsGone,
  toggleGap,
  toggleJoin,
  toggleSplit,
  type NudgeEdge,
  type SearchOptions,
  type Span,
} from './model'

const removedOf = (p: Project) => removedRanges(p.words, p.autoCuts)

/** Delete key: cut the span, or restore it when it is already entirely gone. Returns 'cut' | 'restore'. */
export function toggleSpan(span: Span): 'cut' | 'restore' | null {
  const p = getProject()
  if (!p || !p.words[span.from]) return null
  const mode = spanIsGone(p.words, span, removedOf(p)) ? 'restore' : 'cut'
  if (mode === 'cut') cutWords(span)
  else restoreWords(span)
  return mode
}

export function cutWords(span: Span): void {
  updateProject((p) => ({ ...p, words: cutSpan(p.words, span) }))
}

export function restoreWords(span: Span): void {
  updateProject((p) => ({ ...p, ...restoreSpan(p.words, p.autoCuts, span) }))
}

/** Cut every listed word index in one step. */
function cutIndices(p: Project, idx: number[]): Project {
  if (!idx.length) return p
  const set = new Set(idx)
  return { ...p, words: p.words.map((w, i) => (set.has(i) && !w.cut ? { ...w, cut: true } : w)) }
}

export interface CleanupCounts {
  fillers: number
  repeats: number
  /** Abandoned attempts (each one a run of words). */
  badTakes: number
  pauses: number
}

/** Abandoned sentence attempts still in the edit (the retake that follows is kept). */
function badTakesOf(p: Pick<Project, 'words' | 'autoCuts'>) {
  const removed = removedRanges(p.words, p.autoCuts)
  return findBadTakes(p.words, { isGone: (i) => !!p.words[i].cut || isRemoved(p.words[i], removed) })
}

export function cleanupCounts(p: Pick<Project, 'words' | 'autoCuts' | 'cutSettings'>, duration: number): CleanupCounts {
  const removed = removedRanges(p.words, p.autoCuts)
  return {
    fillers: findFillers(p.words, removed).length,
    repeats: findRepeats(p.words, removed).length,
    badTakes: badTakesOf(p).length,
    pauses: findPauses(p.words, duration, removed, p.cutSettings).length,
  }
}

function withFillers(p: Project): Project {
  return cutIndices(p, findFillers(p.words, removedOf(p)))
}
function withRepeats(p: Project): Project {
  return cutIndices(p, findRepeats(p.words, removedOf(p)))
}
function withBadTakes(p: Project): Project {
  return cutIndices(p, badTakeIndices(badTakesOf(p)))
}
function withPauses(p: Project): Project {
  const pauses = findPauses(p.words, p.media?.duration ?? 0, removedOf(p), p.cutSettings)
  return pauses.length ? { ...p, autoCuts: mergeRanges([...p.autoCuts, ...pauses]) } : p
}

export const removeFillers = () => updateProject(withFillers)
export const removeRepeats = () => updateProject(withRepeats)
export const removePauses = () => updateProject(withPauses)
/** Cut every abandoned attempt, keeping the last take. One undo step. */
export const removeBadTakes = () => updateProject(withBadTakes)
/** Fillers, bad takes, stutters/repeats and pauses in a single undo step. */
export const cleanUpAll = () => updateProject((p) => withPauses(withRepeats(withBadTakes(withFillers(p)))))

export function toggleGapCut(gap: { start: number; end: number }): void {
  updateProject((p) => ({ ...p, autoCuts: toggleGap(p.autoCuts, removedOf(p), gap, p.cutSettings.padSec) }))
}

export function replaceWords(span: Span, text: string): void {
  updateProject((p) => ({ ...p, words: replaceSpan(p.words, span, text) }))
}

export function replaceOne(span: Span, query: string, replacement: string, opts: SearchOptions): void {
  updateProject((p) => ({ ...p, words: replaceMatch(p.words, span, query, replacement, opts) }))
}

export function replaceEvery(query: string, replacement: string, opts: SearchOptions): number {
  let count = 0
  updateProject((p) => {
    const r = replaceAll(p.words, query, replacement, opts)
    count = r.count
    return r.count ? { ...p, words: r.words } : p
  })
  return count
}

export function cutSpans(spans: Span[]): void {
  updateProject((p) => {
    let words = p.words
    for (const s of spans) words = cutSpan(words, s)
    return { ...p, words }
  })
}

export function nudge(i: number, edge: NudgeEdge, delta: number): void {
  updateProject((p) => ({ ...p, words: nudgeWord(p.words, i, edge, delta, p.media?.duration ?? Infinity) }), { key: `nudge:${i}:${edge}` })
}

export function splitAt(i: number): void {
  updateProject((p) => ({ ...p, words: toggleSplit(p.words, i) }))
}

export function joinAt(i: number): void {
  updateProject((p) => ({ ...p, words: toggleJoin(p.words, i) }))
}

export function renameSpeakerAll(from: string, to: string): void {
  updateProject((p) => ({ ...p, words: renameSpeaker(p.words, from, to) }))
}
