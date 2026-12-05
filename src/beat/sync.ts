/**
 * Beat sync for the NLE timeline: snap cuts, transitions, text pops and markers to the beat grid
 * of a music analysis. Every change is expressed as serialisable NLE ops, so the web app, the CLI
 * and the MCP server share one implementation (and the app applies it as one undo step).
 */
import { applyOp, type NleOp } from '../nle/ops'
import { clipDuration, getSequence, isVisualTrack, NleError, type NleEnv } from '../nle/model'
import type { Clip, Sequence, Timeline, TransitionType } from '../nle/schema'
import type { BeatAnalysis } from './detect'

export const BEAT_MARKER_PREFIX = 'mrk_beat_'
export const BEAT_MARKER_COLOR = '#f5b301'
export const DOWNBEAT_MARKER_COLOR = '#ff4d6d'
const MAX_MARKERS = 2000
const MAX_PULSES_PER_CLIP = 240

export interface BeatSyncOptions {
  /** Sequence to edit (default: the active one). */
  seq?: string
  /** Where music time 0 sits on the sequence (seconds; default 0). See `musicOffsetOf`. */
  offset?: number
  /** Snap targets: every beat or only bar starts (default beats). */
  grid?: 'beats' | 'downbeats'
  /** Add beat markers (also makes manual drags snap to the beat). Default true. */
  markers?: boolean
  /** Move cut points and loose clip starts onto the nearest beat. Default true. */
  snapCuts?: boolean
  /** Farthest a cut may move, in seconds (default: half a beat, or two beats on the bar grid). */
  maxShift?: number
  /** Retime existing transitions to the beat; `{ add }` also puts one on every butt cut. */
  transitions?: false | 'retime' | { add: TransitionType }
  /** Beats per transition (default 1). */
  transitionBeats?: number
  /** Scale "pop" on text/title clips at each beat they cover. Default false. */
  pulse?: boolean
  /** Pop strength (scale factor on the beat; default 1.12, a bit more on downbeats). */
  pulseScale?: number
}

export interface BeatSyncReport {
  cutsSnapped: number
  cutsSkipped: number
  clipsMoved: number
  transitions: number
  pulses: number
  markers: number
  bpm: number
}

export interface BeatSyncResult {
  timeline: Timeline
  ops: NleOp[]
  report: BeatSyncReport
}

const EPS = 1e-3
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** Index of the value in sorted `xs` nearest to `t` (-1 for an empty list). */
export function nearestIndex(xs: readonly number[], t: number): number {
  if (!xs.length) return -1
  let lo = 0
  let hi = xs.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (xs[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo > 0 && Math.abs(xs[lo - 1] - t) <= Math.abs(xs[lo] - t) ? lo - 1 : lo
}

/** Nearest grid time within `maxShift` of `t`, or null. */
export function snapToGrid(t: number, grid: readonly number[], maxShift: number): number | null {
  const i = nearestIndex(grid, t)
  if (i < 0) return null
  return Math.abs(grid[i] - t) <= maxShift + 1e-9 ? grid[i] : null
}

/** Seconds per beat (0.5 when the analysis has no tempo). */
export function beatPeriod(a: Pick<BeatAnalysis, 'bpm'>): number {
  return a.bpm > 0 ? 60 / a.bpm : 0.5
}

/** Sequence time of music time 0 for a music clip (its start minus its in-point at its speed). */
export function musicOffsetOf(clip: Pick<Clip, 'start' | 'in' | 'speed'>): number {
  return clip.start - clip.in / (clip.speed ?? 1)
}

/** Beat grid in sequence time (non-negative), optionally only downbeats. */
export function sequenceGrid(a: BeatAnalysis, offset = 0, grid: 'beats' | 'downbeats' = 'beats'): number[] {
  const src = grid === 'downbeats' && a.downbeats.length ? a.downbeats : a.beats
  return src.map((b) => r3(b + offset)).filter((t) => t >= 0)
}

/** Apply ops in order; a refused op (locked track, no handles) drops the whole step, not the run. */
function tryApply(tl: Timeline, step: NleOp[], env: NleEnv | undefined, accepted: NleOp[]): Timeline | null {
  let next = tl
  try {
    for (const op of step) next = applyOp(next, op, env)
  } catch (e) {
    if (e instanceof NleError) return null
    throw e
  }
  accepted.push(...step)
  return next
}

function editableVisual(seq: Sequence) {
  return seq.tracks.filter((t) => isVisualTrack(t) && !t.locked)
}

function cutAt(seq: Sequence, a: string, b: string, t: number, env?: NleEnv): boolean {
  let ca: Clip | undefined
  let cb: Clip | undefined
  for (const tr of seq.tracks)
    for (const c of tr.clips) {
      if (c.id === a) ca = c
      if (c.id === b) cb = c
    }
  if (!ca || !cb) return false
  return Math.abs(ca.start + clipDuration(ca, env) - t) < 0.02 && Math.abs(cb.start - t) < 0.02
}

/** Snap the cuts, transitions, text pops and markers of one sequence to the beat grid. */
export function beatSync(tl: Timeline, analysis: BeatAnalysis, opts: BeatSyncOptions = {}, env?: NleEnv): BeatSyncResult {
  const seqId = getSequence(tl, opts.seq).id
  const period = beatPeriod(analysis)
  const offset = opts.offset ?? 0
  const grid = sequenceGrid(analysis, offset, opts.grid ?? 'beats')
  const allBeats = sequenceGrid(analysis, offset, 'beats')
  const downs = new Set(sequenceGrid(analysis, offset, 'downbeats'))
  const maxShift = Math.max(0.01, opts.maxShift ?? (opts.grid === 'downbeats' ? period * 2 : period / 2))
  const report: BeatSyncReport = { cutsSnapped: 0, cutsSkipped: 0, clipsMoved: 0, transitions: 0, pulses: 0, markers: 0, bpm: analysis.bpm }
  const ops: NleOp[] = []
  let cur = tl
  if (!grid.length) return { timeline: tl, ops, report }

  // 1. Cut points: butt cuts between neighbours (trim both sides), then loose clip starts (move).
  if (opts.snapCuts !== false) {
    const done = new Set<string>()
    for (const trackId of editableVisual(getSequence(cur, seqId)).map((t) => t.id)) {
      for (let guard = 0; guard < 2000; guard++) {
        const track = getSequence(cur, seqId).tracks.find((t) => t.id === trackId)
        if (!track) break
        const clips = track.clips
        let changed = false
        for (let i = 0; i < clips.length; i++) {
          const c = clips[i]
          if (done.has(c.id)) continue
          done.add(c.id)
          const prev = clips[i - 1]
          const prevEnd = prev ? prev.start + clipDuration(prev, env) : -1
          const target = snapToGrid(c.start, grid, maxShift)
          if (target === null || Math.abs(target - c.start) < EPS) continue
          if (prev && Math.abs(prevEnd - c.start) < 0.02) {
            const step: NleOp[] =
              target > c.start
                ? [
                    { op: 'trimClip', seq: seqId, clip: c.id, edge: 'start', time: target },
                    { op: 'trimClip', seq: seqId, clip: prev.id, edge: 'end', time: target },
                  ]
                : [
                    { op: 'trimClip', seq: seqId, clip: prev.id, edge: 'end', time: target },
                    { op: 'trimClip', seq: seqId, clip: c.id, edge: 'start', time: target },
                  ]
            const attempt: NleOp[] = []
            const next = tryApply(cur, step, env, attempt)
            if (next && cutAt(getSequence(next, seqId), prev.id, c.id, target, env)) {
              cur = next
              ops.push(...attempt)
              report.cutsSnapped++
              changed = true
              break
            }
            report.cutsSkipped++
            continue
          }
          // Clips at 0 stay put; never move onto a neighbour (moves overwrite what they land on).
          if (c.start < EPS || (prev && target < prevEnd - EPS)) continue
          const after = clips[i + 1]
          const end = c.start + clipDuration(c, env)
          // Heading a butted run: trim the head so the cut after it stays put; else move the clip.
          const headOfRun = after && Math.abs(after.start - end) < 0.02
          if (!headOfRun && after && target + clipDuration(c, env) > after.start + EPS) continue
          const op: NleOp = headOfRun ? { op: 'trimClip', seq: seqId, clip: c.id, edge: 'start', time: target } : { op: 'moveClip', seq: seqId, clip: c.id, start: target }
          const next = tryApply(cur, [op], env, ops)
          if (next) {
            cur = next
            report.clipsMoved++
            changed = true
            break
          }
        }
        if (!changed) break
      }
    }
  }

  // 2. Transitions: `transitionBeats` beats long.
  if (opts.transitions) {
    const len = r3(Math.max(0.04, Math.min(10, period * Math.max(0.25, opts.transitionBeats ?? 1))))
    for (const track of editableVisual(getSequence(cur, seqId))) {
      for (let i = 1; i < track.clips.length; i++) {
        const c = track.clips[i]
        const prev = track.clips[i - 1]
        const butt = Math.abs(prev.start + clipDuration(prev, env) - c.start) < 0.02
        let op: NleOp | null = null
        if (c.transitionIn) op = { op: 'setTransition', seq: seqId, clip: c.id, transition: { ...c.transitionIn, duration: len } }
        else if (butt && typeof opts.transitions === 'object') op = { op: 'setTransition', seq: seqId, clip: c.id, transition: { type: opts.transitions.add, duration: len } }
        if (!op) continue
        const next = tryApply(cur, [op], env, ops)
        if (next) {
          cur = next
          report.transitions++
        }
      }
    }
  }

  // 3. Pops on text clips: scale up on the beat, settle back before the next one.
  if (opts.pulse) {
    const k = Math.max(1.01, Math.min(2, opts.pulseScale ?? 1.12))
    const settle = r3(Math.min(0.18, period * 0.45))
    for (const track of getSequence(cur, seqId).tracks) {
      if (track.kind !== 'text' || track.locked) continue
      for (const c of track.clips) {
        const base = c.transform?.scale ?? 1
        const dur = clipDuration(c, env)
        const local = allBeats.filter((b) => b >= c.start - EPS && b < c.start + dur - 0.02).slice(0, MAX_PULSES_PER_CLIP)
        if (!local.length) continue
        const step: NleOp[] = [{ op: 'clearKeyframes', seq: seqId, clip: c.id, prop: 'scale' }]
        for (const b of local) {
          const t = r3(Math.max(0, b - c.start))
          const peak = downs.has(b) ? k + (k - 1) * 0.5 : k
          step.push({ op: 'setKeyframe', seq: seqId, clip: c.id, prop: 'scale', t, value: r3(base * peak), ease: 'ease-out' })
          if (t + settle < dur) step.push({ op: 'setKeyframe', seq: seqId, clip: c.id, prop: 'scale', t: r3(t + settle), value: base, ease: 'linear' })
        }
        const next = tryApply(cur, step, env, ops)
        if (next) {
          cur = next
          report.pulses += local.length
        }
      }
    }
  }

  // 4. Markers, replacing earlier beat markers so re-running is idempotent.
  if (opts.markers !== false) {
    const seq = getSequence(cur, seqId)
    const stale: NleOp[] = (seq.markers ?? []).filter((m) => m.id.startsWith(BEAT_MARKER_PREFIX)).map((m) => ({ op: 'removeMarker', seq: seqId, marker: m.id }))
    const add: NleOp[] = []
    let bar = 0
    let beatInBar = 0
    for (const t of allBeats) {
      if (add.length >= MAX_MARKERS) break
      const isDown = downs.has(t)
      if (isDown) {
        bar += 1
        beatInBar = 1
      } else beatInBar += 1
      if (opts.grid === 'downbeats' && !isDown) continue
      add.push({
        op: 'addMarker',
        seq: seqId,
        id: `${BEAT_MARKER_PREFIX}${add.length + 1}`,
        t,
        label: bar ? `♪ ${bar}.${beatInBar}` : '♪',
        color: isDown ? DOWNBEAT_MARKER_COLOR : BEAT_MARKER_COLOR,
      })
    }
    const next = tryApply(cur, [...stale, ...add], env, ops)
    if (next) {
      cur = next
      report.markers = add.length
    }
  }

  return { timeline: cur, ops, report }
}
