/**
 * Render critic (pure): inspects the frames around every cut of the edit and flags problems as
 * review items. The DOM side (`critic-run.ts`) renders the real composed frames (reframe, zoom,
 * captions) and measures them; this module only decides.
 *
 * Checks: black / near-black frames, cuts that slice a word, captions covering a face, jump cuts
 * (same shot, subject jumps), flash frames (a sliver of a shot) and, optionally, notes from a
 * local vision-language model.
 */
import type { TimeRange, Word } from '../engine/types'
import { coverage, type Rect } from './subjects'

export type ReviewKind = 'black' | 'midWord' | 'captionFace' | 'jump' | 'flash' | 'vlm'
export type Severity = 'high' | 'medium' | 'low'

export interface ReviewItem {
  id: string
  kind: ReviewKind
  severity: Severity
  /** Output (edited) time of the problem, seconds. */
  at: number
  /** Source time to seek to. */
  sourceAt: number
  /** Index of the cut (join between kept ranges), when tied to one. */
  cut?: number
  /** Word text for midWord, model note for vlm. */
  detail?: string
  /** A source range the one-click fix keeps (midWord) or removes (black, flash). */
  fix?: { action: 'keep' | 'remove'; range: TimeRange }
}

/** One join between two kept ranges of the edit. */
export interface CutPoint {
  index: number
  /** Output time of the join. */
  at: number
  /** Source time of the last frame before / first frame after the join. */
  before: number
  after: number
}

/** Joins of an edit, in output time. */
export function cutPoints(kept: readonly TimeRange[]): CutPoint[] {
  const out: CutPoint[] = []
  let acc = 0
  for (let i = 0; i < kept.length; i++) {
    acc += kept[i].end - kept[i].start
    if (i < kept.length - 1) out.push({ index: i, at: acc, before: kept[i].end, after: kept[i + 1].start })
  }
  return out
}

/** Measurements of one composed frame near a cut. */
export interface FrameProbe {
  /** Source time of the frame. */
  t: number
  /** Mean / std-dev of luma (0..1). */
  mean: number
  std: number
  /** Face boxes in output pixels. */
  faces: Rect[]
  /** Caption block in output pixels, or null when no caption shows. */
  caption: Rect | null
}

/** Before/after signatures for jump-cut detection. */
export interface CutPair {
  cut: CutPoint
  /** Colour-histogram distance across the join (0 same look .. 1 different shot). */
  hist: number
  /** Mean absolute luma change across the join (0..1). */
  luma: number
}

export interface CriticInput {
  kept: readonly TimeRange[]
  /** Kept caption words of the edit (source time). */
  words?: readonly Word[]
  /** Probes around cuts (and optionally spread through the edit). */
  probes?: readonly FrameProbe[]
  pairs?: readonly CutPair[]
  /** Black ranges from the shot analysis (source time). */
  blacks?: readonly TimeRange[]
  /** Model notes per cut index: true = model says something is wrong. */
  vlm?: readonly { cut: number; flagged: boolean; note: string }[]
}

export interface CriticOptions {
  /** Max luma for a black frame (default 0.08). */
  blackMean?: number
  /** How much of a word must be cut off to flag it (seconds, default 0.06). */
  wordSlack?: number
  /** Share of a face a caption may cover before flagging (default 0.2). */
  faceCover?: number
  /** Kept ranges shorter than this are flash frames (default 0.3 s). */
  flashSec?: number
}

const sevRank: Record<Severity, number> = { high: 0, medium: 1, low: 2 }

/** Output time of a source time (clamped into the edit). */
export function toOutput(t: number, kept: readonly TimeRange[]): number {
  let acc = 0
  for (const r of kept) {
    if (t < r.start) return acc
    if (t <= r.end) return acc + (t - r.start)
    acc += r.end - r.start
  }
  return acc
}

/** Words sliced by a join: the edit keeps only part of them. */
export function slicedWords(kept: readonly TimeRange[], words: readonly Word[], slack = 0.06): { word: Word; cut: CutPoint; side: 'before' | 'after' }[] {
  const out: { word: Word; cut: CutPoint; side: 'before' | 'after' }[] = []
  const cuts = cutPoints(kept)
  for (const w of words) {
    for (const c of cuts) {
      if (w.start < c.before - slack && w.end > c.before + slack) out.push({ word: w, cut: c, side: 'before' })
      else if (w.start < c.after - slack && w.end > c.after + slack) out.push({ word: w, cut: c, side: 'after' })
    }
  }
  return out
}

/** Jump cut: the same framing on both sides (similar colours) but the picture visibly jumps. */
export function isJumpCut(pair: Pick<CutPair, 'hist' | 'luma'>): boolean {
  return pair.hist < 0.18 && pair.luma > 0.035 && pair.luma < 0.2
}

/** Run every check and return review items, worst first. */
export function critique(input: CriticInput, opts: CriticOptions = {}): ReviewItem[] {
  const { kept } = input
  const items: ReviewItem[] = []
  const add = (it: Omit<ReviewItem, 'id'>) => items.push({ ...it, id: `${it.kind}-${it.cut ?? 'x'}-${Math.round(it.sourceAt * 100)}` })
  const cuts = cutPoints(kept)
  const blackMean = opts.blackMean ?? 0.08

  // Black frames inside the edit (analysis ranges) and in probed frames.
  for (const b of input.blacks ?? []) {
    for (const r of kept) {
      const s = Math.max(b.start, r.start)
      const e = Math.min(b.end, r.end)
      if (e - s <= 0.02) continue
      add({ kind: 'black', severity: e - s >= 0.5 ? 'high' : 'medium', at: toOutput(s, kept), sourceAt: s, fix: { action: 'remove', range: { start: s, end: e } } })
    }
  }
  for (const p of input.probes ?? []) {
    if (p.mean > blackMean || p.std > 0.05) continue
    if (items.some((i) => i.kind === 'black' && Math.abs(i.sourceAt - p.t) < 0.6)) continue
    const cut = cuts.find((c) => Math.abs(c.before - p.t) < 0.5 || Math.abs(c.after - p.t) < 0.5)
    add({ kind: 'black', severity: 'medium', at: toOutput(p.t, kept), sourceAt: p.t, cut: cut?.index })
  }

  // Words sliced by a cut.
  for (const s of slicedWords(kept, input.words ?? [], opts.wordSlack)) {
    add({
      kind: 'midWord',
      severity: 'high',
      at: s.cut.at,
      sourceAt: s.side === 'before' ? s.cut.before : s.cut.after,
      cut: s.cut.index,
      detail: s.word.text,
      fix: { action: 'keep', range: { start: s.word.start, end: s.word.end } },
    })
  }

  // Captions over a face.
  const faceCover = opts.faceCover ?? 0.2
  for (const p of input.probes ?? []) {
    if (!p.caption) continue
    const worst = Math.max(0, ...p.faces.map((f) => coverage(f, p.caption as Rect)))
    if (worst < faceCover) continue
    if (items.some((i) => i.kind === 'captionFace' && Math.abs(i.sourceAt - p.t) < 2)) continue
    const cut = cuts.find((c) => Math.abs(c.before - p.t) < 0.5 || Math.abs(c.after - p.t) < 0.5)
    add({ kind: 'captionFace', severity: worst > 0.5 ? 'high' : 'medium', at: toOutput(p.t, kept), sourceAt: p.t, cut: cut?.index, detail: `${Math.round(worst * 100)}%` })
  }

  // Jump cuts.
  for (const pair of input.pairs ?? []) {
    if (isJumpCut(pair)) add({ kind: 'jump', severity: 'low', at: pair.cut.at, sourceAt: pair.cut.after, cut: pair.cut.index })
  }

  // Flash frames: a kept sliver between two cuts.
  const flashSec = opts.flashSec ?? 0.3
  kept.forEach((r, i) => {
    if (kept.length < 2 || r.end - r.start >= flashSec) return
    add({ kind: 'flash', severity: 'medium', at: toOutput(r.start, kept), sourceAt: r.start, cut: i > 0 ? i - 1 : i, fix: { action: 'remove', range: { start: r.start, end: r.end } } })
  })

  // Model notes.
  for (const v of input.vlm ?? []) {
    const cut = cuts[v.cut]
    if (!v.flagged || !cut) continue
    add({ kind: 'vlm', severity: 'low', at: cut.at, sourceAt: cut.after, cut: v.cut, detail: v.note })
  }

  return items.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || a.at - b.at)
}

/** Parse a VLM answer: flagged when it starts with "yes" (the prompt asks for yes/no + reason). */
export function parseVlmVerdict(text: string): { flagged: boolean; note: string } {
  const clean = text.replace(/\s+/g, ' ').trim()
  const flagged = /^(yes|yeah|yep)\b/i.test(clean)
  const note = clean.replace(/^(yes|no|yeah|yep|nope)[\s,.:;-]*/i, '').slice(0, 160)
  return { flagged, note: note || clean.slice(0, 160) }
}
