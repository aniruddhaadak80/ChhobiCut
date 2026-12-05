/**
 * Energy-based highlight montage: pick the loudest, busiest moments of one or more source clips
 * and lay them on the beat grid of a music track, one shot per N beats. `planMontage` is pure;
 * `buildMontage` adds the plan to a timeline as a new sequence, and the CLI renders the same plan
 * with ffmpeg.
 */
import { addClip, addSequence } from '../nle/ops'
import { getSequence, nid, NleError } from '../nle/model'
import type { AspectId } from '../render/frame'
import type { Timeline } from '../nle/schema'
import { energyAt, type BeatAnalysis, type EnergyCurve } from './detect'

export interface MontageSource {
  /** Media id (NLE) or file path (CLI). */
  id: string
  duration: number
  /** Loudness / activity curve of the source (e.g. `detectBeats(...).energy`). */
  energy: EnergyCurve
}

export interface MontageOptions {
  /** Montage length in seconds (default 30, max 600). */
  targetDuration?: number
  /** Beats per shot (default 4 = one bar; 2 or 1 for faster cutting). */
  beatsPerShot?: number
  /** Keep picked moments in source order (default) or order them by energy, best first. */
  order?: 'chronological' | 'energy'
  /** Seconds kept free between two picks from the same source (default 0.5). */
  gap?: number
  /** Start on the first downbeat (default true). */
  startOnDownbeat?: boolean
}

export interface MontageShot {
  /** Source id. */
  source: string
  /** Seconds into the source. */
  in: number
  /** Position on the montage timeline. */
  start: number
  duration: number
  /** Mean source energy of the shot (0..1). */
  energy: number
}

export interface MontagePlan {
  shots: MontageShot[]
  /** Music in-point (seconds into the track) that lines the first shot up with a beat. */
  musicIn: number
  duration: number
  bpm: number
}

const r3 = (n: number) => Math.round(n * 1000) / 1000

export function planMontage(music: BeatAnalysis, sources: readonly MontageSource[], opts: MontageOptions = {}): MontagePlan {
  const target = Math.max(1, Math.min(600, opts.targetDuration ?? 30))
  const per = Math.max(1, Math.min(16, Math.round(opts.beatsPerShot ?? 4)))
  const gap = Math.max(0, opts.gap ?? 0.5)
  const usable = sources.filter((s) => s.duration > 0.2)
  if (!usable.length || music.beats.length < 2) return { shots: [], musicIn: 0, duration: 0, bpm: music.bpm }
  const first = opts.startOnDownbeat === false ? music.beats[0] : (music.downbeats[0] ?? music.beats[0])
  const startIdx = Math.max(0, music.beats.findIndex((b) => b >= first - 1e-6))
  const musicIn = music.beats[startIdx]
  // Shot boundaries on the music grid, extrapolated past the end of the track when needed.
  const period = music.bpm > 0 ? 60 / music.bpm : 0.5
  const last = music.beats[music.beats.length - 1]
  const grid: number[] = []
  for (let i = startIdx; grid.length < 5000; i += per) {
    grid.push(i < music.beats.length ? music.beats[i] : last + (i - (music.beats.length - 1)) * period)
    if (grid[grid.length - 1] - musicIn >= target - 1e-6) break
  }
  const lengths: number[] = []
  for (let i = 1; i < grid.length; i++) {
    const l = r3(Math.min(grid[i] - grid[i - 1], target - (grid[i - 1] - musicIn)))
    if (l > 0.05) lengths.push(l)
  }
  const nominal = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : period * per

  // Candidate windows every quarter shot through every source, scored by mean energy.
  type Cand = { source: MontageSource; idx: number; in: number; e: number }
  const cands: Cand[] = []
  usable.forEach((src, idx) => {
    const len = Math.min(nominal, src.duration)
    const step = Math.max(0.1, len / 4)
    for (let a = 0; a + len <= src.duration + 1e-6; a += step) cands.push({ source: src, idx, in: r3(a), e: energyAt(src.energy, a, a + len) })
  })
  cands.sort((x, y) => y.e - x.e || x.idx - y.idx || x.in - y.in)
  const taken: Cand[] = []
  const overlaps = (c: Cand) => taken.some((t) => t.source === c.source && c.in < t.in + nominal + gap && t.in < c.in + nominal + gap)
  for (const c of cands) {
    if (taken.length >= lengths.length) break
    if (!overlaps(c)) taken.push(c)
  }
  // Too few distinct moments (short sources): reuse the best ones rather than leaving the montage short.
  for (let i = 0; taken.length < lengths.length && cands.length; i++) taken.push(cands[i % cands.length])
  if ((opts.order ?? 'chronological') === 'chronological') taken.sort((x, y) => x.idx - y.idx || x.in - y.in)

  const shots: MontageShot[] = []
  let at = 0
  lengths.forEach((len, i) => {
    const c = taken[i]
    if (!c) return
    const d = r3(Math.min(len, c.source.duration))
    const inPt = r3(Math.max(0, Math.min(c.in, c.source.duration - d)))
    shots.push({ source: c.source.id, in: inPt, start: r3(at), duration: d, energy: Math.round(energyAt(c.source.energy, inPt, inPt + d) * 100) / 100 })
    at += d
  })
  return { shots, musicIn: r3(musicIn), duration: r3(at), bpm: music.bpm }
}

export interface BuildMontageOptions {
  /** New sequence id (default generated) and name. */
  seq?: string
  name: string
  aspect?: AspectId | null
  /** Media id of the music track in the bin (its clip goes on A1). */
  musicMediaId: string
}

/**
 * Add the montage to a timeline as a new, active sequence: shots on V1, the music on A1.
 * The source media and the music must already be in the bin (`addMedia`).
 */
export function buildMontage(tl: Timeline, plan: MontagePlan, o: BuildMontageOptions): { timeline: Timeline; seq: string } {
  const seq = o.seq ?? nid('seq')
  let next = addSequence(tl, { id: seq, name: o.name, aspect: o.aspect ?? null })
  const s = getSequence(next, seq)
  const v = s.tracks.find((t) => t.kind === 'video')
  const a = s.tracks.find((t) => t.kind === 'audio')
  if (!v || !a) throw new NleError('invalid', 'New sequence has no tracks')
  plan.shots.forEach((shot, i) => {
    next = addClip(next, {
      seq,
      track: v.id,
      clip: { source: { type: 'media', mediaId: shot.source }, start: shot.start, in: shot.in, duration: shot.duration, name: `Shot ${i + 1}` },
    })
  })
  if (plan.duration > 0)
    next = addClip(next, { seq, track: a.id, clip: { source: { type: 'media', mediaId: o.musicMediaId }, start: 0, in: plan.musicIn, duration: plan.duration, name: 'Music' } })
  return { timeline: next, seq }
}
