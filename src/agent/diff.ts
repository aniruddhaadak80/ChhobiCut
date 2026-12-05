/**
 * Before/after summary of a proposal: the facts a reviewer needs to keep or reject an edit
 * without playing it (length, cuts, style, frame, sound). Pure; shared by the review queue and
 * the MCP server's dry runs.
 */
import { fxOf } from '../ai/fx'
import { audioOf } from '../audio/settings'
import { getPreset } from '../captions/presets'
import { censorOf } from '../censor'
import type { TimeRange } from '../engine/types'
import type { Project } from '../state/project'
import { keptRanges, removedRanges } from '../timeline/edit'
import { editedDuration } from './tools'
import { getSequence } from '../nle/model'

export interface EditStats {
  /** Edited length, seconds. */
  length: number
  cuts: number
  style: string
  aspect: string
  music: string
  zoom: string
  sfx: string
  cleanup: string
  highlights: number
  emoji: number
  censor: string
  captionsY: string
  colors: string
  /** Library shots on video tracks above V1 (B-roll). */
  broll: number
  /** Kept source ranges as 0..1 fractions of the full media (for the mini timeline). */
  kept: TimeRange[]
}

export function editStats(p: Project): EditStats {
  const d = p.media?.duration ?? p.words.at(-1)?.end ?? 0
  const removed = removedRanges(p.words, p.autoCuts)
  const kept = d > 0 ? keptRanges(removed, d).map((r) => ({ start: r.start / d, end: r.end / d })) : []
  const a = audioOf(p)
  const fx = fxOf(p)
  const c = censorOf(p)
  const meta = Object.values(p.meta)
  const y = p.brand?.positionY ?? 0.7
  return {
    length: Math.round(editedDuration(p) * 10) / 10,
    cuts: removed.length,
    style: getPreset(p.styleId).name,
    aspect: `${p.reframe.aspect}${p.reframe.fit === 'blur' ? ' blur' : ''}${fx.faceTrack ? ' +face' : ''}`,
    music: a.music.enabled ? `${a.music.source.kind === 'bed' ? a.music.source.id : 'file'} ${a.music.volumeDb} dB` : 'off',
    zoom: fx.zoom.enabled ? `${Math.round(fx.zoom.intensity * 100)}%` : 'off',
    sfx: fx.sfx.enabled ? `${Math.round(fx.sfx.volume * 100)}%` : 'off',
    cleanup: [a.denoise.enabled ? 'denoise' : '', a.loudness.target !== 'off' ? `${a.loudness.target} LUFS` : ''].filter(Boolean).join(' + ') || 'off',
    highlights: meta.filter((m) => m.emphasis === true).length,
    emoji: meta.filter((m) => !!m.emoji).length,
    censor: c.enabled ? c.mode : 'off',
    captionsY: y < 0.35 ? 'top' : y < 0.62 ? 'middle' : 'bottom',
    colors: [p.brand?.textColor, p.brand?.activeColor, p.brand?.emphasisColor].map((x) => x ?? '–').join(' / '),
    broll: brollCount(p),
    kept,
  }
}

function brollCount(p: Project): number {
  if (!p.timeline) return 0
  const video = getSequence(p.timeline).tracks.filter((t) => t.kind === 'video')
  return video.slice(1).reduce((n, t) => n + t.clips.filter((c) => c.source.type === 'media').length, 0)
}

export type StatKey = Exclude<keyof EditStats, 'kept'>
export const STAT_KEYS: readonly StatKey[] = ['length', 'cuts', 'style', 'aspect', 'music', 'zoom', 'sfx', 'cleanup', 'highlights', 'emoji', 'censor', 'captionsY', 'colors', 'broll']

export interface StatChange {
  key: StatKey
  from: string | number
  to: string | number
}

export function diffStats(before: EditStats, after: EditStats): StatChange[] {
  return STAT_KEYS.filter((k) => before[k] !== after[k]).map((k) => ({ key: k, from: before[k], to: after[k] }))
}

/** "1:05" for seconds. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
