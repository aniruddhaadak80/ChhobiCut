/**
 * Vision critic (pure). Decides which problems the sampled frames of an edit show and which
 * registry tool call would fix each one. Pixel capture lives elsewhere (./browser.ts in the app,
 * packages/cli/src/vision.ts in Node); this module only plans the samples and judges them.
 *
 * Checks: black frames, jump cuts, captions covering a face, low caption contrast, shaky shots,
 * off-brand caption colours, plus free-form notes from an optional local vision-language model.
 */
import type { TimeRange } from '../engine/types'
import { getPreset } from '../captions/presets'
import { DEFAULT_BRAND } from '../captions/types'
import { keptRanges, removedRanges } from '../timeline/edit'
import type { Project } from '../state/project'
import type { Args } from '../agent/schema'
import { colorDistance, contrastRatio, frameDiff, globalShift, overlap, regionLuma, relLuminance, type Box, type FrameStats } from './stats'

export type IssueKind = 'black' | 'jumpCut' | 'captionFace' | 'lowContrast' | 'shaky' | 'offBrand' | 'vlm'
export type Severity = 'high' | 'medium' | 'low'

export const ISSUE_KINDS: readonly IssueKind[] = ['black', 'jumpCut', 'captionFace', 'lowContrast', 'shaky', 'offBrand', 'vlm']

export interface Issue {
  id: string
  kind: IssueKind
  severity: Severity
  /** Output (edited) time, seconds. */
  at: number
  /** Source time to seek to, seconds. */
  sourceAt: number
  /** Short English explanation (logs, MCP); the UI localizes by `kind`. */
  message: string
  /** Model note for `vlm`, measured values for the rest. */
  detail?: string
  /** One registry tool call that fixes it, queued as a proposal. */
  fix?: { tool: string; args: Args }
}

/** Where one frame is taken. `pair` links the two frames around a cut or a shake probe. */
export interface SamplePoint {
  /** Source time, seconds. */
  t: number
  /** Output time, seconds. */
  out: number
  role: 'even' | 'cutBefore' | 'cutAfter' | 'shake'
  /** Index of the cut (cutBefore/cutAfter) or the even sample a shake probe follows. */
  pair?: number
}

export interface FrameSample extends SamplePoint {
  stats: FrameStats
  /** Face boxes (0..1) when a detector ran on this frame; undefined = not checked. */
  faces?: Box[]
}

export interface CritiqueInput {
  samples: FrameSample[]
  /** Caption block in 0..1 frame coordinates (null when the project has no captions). */
  captionBox: Box | null
  /** Effective caption text colour, #rrggbb. */
  captionColor: string
  /** Brand palette (#rrggbb); empty disables the off-brand check. */
  palette: string[]
  /** Notes from a vision-language model, keyed by output time. */
  notes?: { out: number; t: number; text: string }[]
}

export const fmtTime = (sec: number): string => {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Kept source ranges of the edit (after every cut). */
export function editRanges(p: Project): TimeRange[] {
  const d = p.media?.duration ?? p.words.at(-1)?.end ?? 0
  return keptRanges(removedRanges(p.words, p.autoCuts), d)
}

function toOutput(kept: readonly TimeRange[], t: number): number {
  let acc = 0
  for (const r of kept) {
    if (t <= r.end) return acc + Math.max(0, t - r.start)
    acc += r.end - r.start
  }
  return acc
}

function toSource(kept: readonly TimeRange[], out: number): number {
  let acc = 0
  for (const r of kept) {
    const len = r.end - r.start
    if (out <= acc + len) return r.start + (out - acc)
    acc += len
  }
  return kept.at(-1)?.end ?? 0
}

/**
 * Frames to grab: `count` evenly over the edit (each with a shake probe 0.2 s later in the same
 * kept range) plus the last/first frame around every cut. Capped so low-end devices stay quick.
 */
export function samplePlan(kept: readonly TimeRange[], count = 16, maxCuts = 24): SamplePoint[] {
  const total = kept.reduce((s, r) => s + (r.end - r.start), 0)
  if (total <= 0) return []
  const n = Math.max(1, Math.min(60, Math.round(count)))
  const out: SamplePoint[] = []
  for (let i = 0; i < n; i++) {
    const o = ((i + 0.5) / n) * total
    const t = toSource(kept, o)
    out.push({ t, out: o, role: 'even', pair: i })
    const r = kept.find((k) => t >= k.start && t <= k.end)
    if (r && t + 0.2 < r.end) out.push({ t: t + 0.2, out: o + 0.2, role: 'shake', pair: i })
  }
  let acc = 0
  for (let i = 0; i < kept.length - 1 && i < maxCuts; i++) {
    acc += kept[i].end - kept[i].start
    out.push({ t: Math.max(kept[i].start, kept[i].end - 0.04), out: acc - 0.04, role: 'cutBefore', pair: i })
    out.push({ t: Math.min(kept[i + 1].end, kept[i + 1].start + 0.04), out: acc + 0.04, role: 'cutAfter', pair: i })
  }
  return out.sort((a, b) => a.out - b.out)
}

/** Caption block (0..1) from the brand kit: centred on positionY, ~18% tall. */
export function captionBoxOf(p: Project): Box | null {
  if (!p.words.some((w) => !w.cut)) return null
  const b = { ...DEFAULT_BRAND, ...p.brand }
  const h = Math.min(0.3, 0.18 * (b.scale || 1))
  const w = Math.min(0.92, 0.84 * (b.scale || 1))
  const cx = b.positionX ?? 0.5
  return { x: Math.max(0, cx - w / 2), y: Math.max(0, Math.min(1 - h, b.positionY - h / 2)), w, h }
}

/** The caption colour viewers actually see: brand override, else the style's text colour. */
export function captionColorOf(p: Project): string {
  const c = p.brand?.textColor ?? getPreset(p.styleId).colors.text
  return /^#[0-9a-f]{6}$/i.test(c) ? c : '#ffffff'
}

/** Brand palette: the colours the user set in the brand kit. */
export function paletteOf(p: Project): string[] {
  const b = p.brand
  return [b?.textColor, b?.activeColor, b?.emphasisColor].filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))
}

/** Thresholds, exported for docs and tests. */
export const LIMITS = {
  blackMean: 0.06,
  blackStd: 0.035,
  /** Frames this similar across a cut are the same shot (jump cut); identical means a freeze. */
  jumpDiffMax: 0.085,
  jumpDiffMin: 0.004,
  /** Caption contrast below this (vs. the picture behind it) is hard to read. */
  minContrast: 3,
  faceOverlap: 0.15,
  /** Average shift (thumbnail px) in 0.2 s that reads as shake, with this many probes agreeing. */
  shakePx: 1.5,
  shakeShare: 0.4,
  /** Colour distance (redmean) beyond which a caption colour is off the brand palette. */
  offBrand: 120,
} as const

let counter = 0
const nextId = () => `vi${(++counter).toString(36)}${Date.now().toString(36).slice(-3)}`

/** Judge the samples. Issues come back sorted by time, at most one per kind per 2 s. */
export function critique(input: CritiqueInput): Issue[] {
  const issues: Issue[] = []
  const add = (i: Omit<Issue, 'id'>) => {
    if (issues.some((x) => x.kind === i.kind && Math.abs(x.at - i.at) < 2)) return
    issues.push({ id: nextId(), ...i })
  }
  const samples = [...input.samples].sort((a, b) => a.out - b.out)

  // ── black frames: merge consecutive dark samples into one cut proposal ──
  const dark = samples.filter((s) => s.role !== 'shake' && s.stats.mean < LIMITS.blackMean && s.stats.std < LIMITS.blackStd)
  for (let i = 0; i < dark.length; i++) {
    let j = i
    while (j + 1 < dark.length && dark[j + 1].t - dark[j].t < 1.5) j++
    const start = Math.max(0, dark[i].t - 0.1)
    const end = dark[j].t + 0.1
    add({
      kind: 'black',
      severity: 'high',
      at: dark[i].out,
      sourceAt: dark[i].t,
      message: `${fmtTime(dark[i].out)} black frame${j > i ? 's' : ''}: remove ${(end - start).toFixed(1)} s`,
      detail: `luma ${dark[i].stats.mean.toFixed(3)}`,
      fix: { tool: 'cut_range', args: { start_sec: round2(start), end_sec: round2(end) } },
    })
    i = j
  }

  // ── jump cuts: the frames either side of a cut are nearly the same shot ──
  const before = new Map(samples.filter((s) => s.role === 'cutBefore').map((s) => [s.pair, s]))
  for (const a of samples.filter((s) => s.role === 'cutAfter')) {
    const b = before.get(a.pair)
    if (!b || dark.includes(a) || dark.includes(b)) continue
    const d = frameDiff(b.stats, a.stats)
    if (d < LIMITS.jumpDiffMax && d > LIMITS.jumpDiffMin)
      add({
        kind: 'jumpCut',
        severity: 'medium',
        at: a.out,
        sourceAt: a.t,
        message: `${fmtTime(a.out)} jump cut (same framing either side of the cut): add punch-in zooms to hide it`,
        detail: `diff ${d.toFixed(3)}`,
        fix: { tool: 'auto_zoom', args: { enabled: true, intensity: 0.5 } },
      })
  }

  // ── caption legibility + faces ──
  const box = input.captionBox
  if (box) {
    const capLum = relLuminance(input.captionColor)
    for (const s of samples) {
      if (s.role === 'shake' || dark.includes(s)) continue
      if (s.faces?.some((f) => overlap(f, box) > LIMITS.faceOverlap || overlap(box, f) > LIMITS.faceOverlap)) {
        const faceMid = s.faces.reduce((m, f) => m + f.y + f.h / 2, 0) / s.faces.length
        const position = faceMid < 0.5 ? 'bottom' : 'top'
        add({
          kind: 'captionFace',
          severity: 'high',
          at: s.out,
          sourceAt: s.t,
          message: `${fmtTime(s.out)} captions cover a face: move them to the ${position}`,
          fix: { tool: 'caption_position', args: { position } },
        })
      }
      const bg = regionLuma(s.stats, box)
      // Treat the region's luma as sRGB-ish brightness → approximate relative luminance.
      const bgLum = Math.pow(bg.mean, 2.2)
      const ratio = contrastRatio(capLum, bgLum)
      if (ratio < LIMITS.minContrast && bg.std < 0.2) {
        const better = contrastRatio(1, bgLum) >= contrastRatio(relLuminance('#111111'), bgLum) ? '#FFFFFF' : '#111111'
        add({
          kind: 'lowContrast',
          severity: ratio < 2 ? 'high' : 'medium',
          at: s.out,
          sourceAt: s.t,
          message: `${fmtTime(s.out)} captions are hard to read (contrast ${ratio.toFixed(1)}:1): switch the text to ${better}`,
          detail: `contrast ${ratio.toFixed(2)}`,
          fix: { tool: 'caption_colors', args: { text_color: better } },
        })
      }
    }
  }

  // ── shaky shots: many shake probes with a sizeable global shift ──
  const evens = new Map(samples.filter((s) => s.role === 'even').map((s) => [s.pair, s]))
  const shakes = samples
    .filter((s) => s.role === 'shake')
    .map((s) => {
      const e = evens.get(s.pair)
      if (!e || frameDiff(e.stats, s.stats) > 0.2) return null // a cut or a flash, not shake
      const g = globalShift(e.stats, s.stats)
      return { s, mag: Math.hypot(g.dx, g.dy) }
    })
    .filter((x): x is { s: FrameSample; mag: number } => x !== null)
  const moving = shakes.filter((x) => x.mag >= LIMITS.shakePx)
  if (shakes.length >= 3 && moving.length / shakes.length >= LIMITS.shakeShare) {
    const worst = moving.sort((a, b) => b.mag - a.mag)[0]
    add({
      kind: 'shaky',
      severity: 'medium',
      at: worst.s.out,
      sourceAt: worst.s.t,
      message: `${fmtTime(worst.s.out)} shaky footage in ${moving.length} of ${shakes.length} probes: a punch-in crop steadies the look`,
      detail: `shift ${worst.mag.toFixed(1)} px`,
      fix: { tool: 'auto_zoom', args: { enabled: true, intensity: 0.3 } },
    })
  }

  // ── off-brand caption colour ──
  if (input.palette.length && box) {
    const nearest = [...input.palette].sort((a, b) => colorDistance(input.captionColor, a) - colorDistance(input.captionColor, b))[0]
    if (colorDistance(input.captionColor, nearest) > LIMITS.offBrand) {
      const first = samples.find((s) => s.role === 'even')
      add({
        kind: 'offBrand',
        severity: 'low',
        at: first?.out ?? 0,
        sourceAt: first?.t ?? 0,
        message: `Caption colour ${input.captionColor} is off your brand palette: use ${nearest}`,
        fix: { tool: 'caption_colors', args: { text_color: nearest.toUpperCase() } },
      })
    }
  }

  for (const n of input.notes ?? []) {
    const text = n.text.replace(/\s+/g, ' ').trim().slice(0, 240)
    if (text) add({ kind: 'vlm', severity: 'low', at: n.out, sourceAt: n.t, message: `${fmtTime(n.out)} ${text}`, detail: text })
  }

  const rank: Record<Severity, number> = { high: 0, medium: 1, low: 2 }
  return issues.sort((a, b) => a.at - b.at || rank[a.severity] - rank[b.severity])
}

const round2 = (v: number) => Math.round(v * 100) / 100

export { toOutput, toSource }
