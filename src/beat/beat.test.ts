import { describe, expect, it } from 'vitest'
import { defaultTimeline, getSequence, type NleEnv } from '../nle/model'
import * as ops from '../nle/ops'
import { validateTimeline } from '../nle/serialize'
import type { Clip, MediaRef, Timeline } from '../nle/schema'
import { BeatError, clickTrack, detectBeats, energyAt, fft, type BeatAnalysis } from './detect'
import { buildMontage, planMontage } from './montage'
import { BEAT_MARKER_PREFIX, beatSync, musicOffsetOf, nearestIndex, sequenceGrid, snapToGrid } from './sync'
import { isBeatRequest } from './protocol'

const env: NleEnv = { mainDuration: 20 }
const CLIP: MediaRef = { id: 'med_a', name: 'a.mp4', kind: 'video', mime: 'video/mp4', duration: 30, width: 1280, height: 720, hasAudio: true }
const CLIP_B: MediaRef = { id: 'med_b', name: 'b.mp4', kind: 'video', mime: 'video/mp4', duration: 20, width: 1280, height: 720, hasAudio: true }
const SONG: MediaRef = { id: 'med_song', name: 'song.mp3', kind: 'audio', mime: 'audio/mpeg', duration: 60, width: 0, height: 0 }

/** A steady 120 BPM grid (0.5 s), bars of 4 starting at `offset`. */
function grid120(seconds = 60, offset = 0): BeatAnalysis {
  const beats: number[] = []
  for (let k = 0; offset + k * 0.5 < seconds; k++) beats.push(Math.round((offset + k * 0.5) * 1000) / 1000)
  return { version: 1, duration: seconds, bpm: 120, confidence: 0.9, beats, downbeats: beats.filter((_, i) => i % 4 === 0), onsets: [], energy: { hop: 0.1, values: [] } }
}

function clipsOf(tl: Timeline, trackId: string): Clip[] {
  return getSequence(tl).tracks.find((t) => t.id === trackId)!.clips
}

/** V2 holds three shots: 0.2–1.1 and 1.1–2.3 butted, then a loose one at 2.6–4.3; T1 a title 0–2. */
function shots(): Timeline {
  let tl = defaultTimeline()
  tl = ops.addMedia(tl, CLIP)
  tl = ops.addMedia(tl, SONG)
  tl = ops.addTrack(tl, { kind: 'video', id: 'trk_v2' })
  tl = ops.addTrack(tl, { kind: 'text', id: 'trk_t1' })
  tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 's1', source: { type: 'media', mediaId: 'med_a' }, start: 0.2, in: 2, duration: 0.9 } }, env)
  tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 's2', source: { type: 'media', mediaId: 'med_a' }, start: 1.1, in: 6, duration: 1.2 } }, env)
  tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 's3', source: { type: 'media', mediaId: 'med_a' }, start: 2.6, in: 10, duration: 1.7 } }, env)
  tl = ops.addClip(tl, { track: 'trk_t1', clip: { id: 'title', source: { type: 'text', text: 'DROP' }, start: 0, duration: 2 } }, env)
  return tl
}

describe('beat detection', () => {
  it('fft matches a known transform', () => {
    const re = Float64Array.from([1, 0, 0, 0, 0, 0, 0, 0])
    const im = new Float64Array(8)
    fft(re, im)
    expect([...re].every((v) => Math.abs(v - 1) < 1e-12)).toBe(true)
    const re2 = Float64Array.from({ length: 8 }, (_, i) => Math.cos((2 * Math.PI * i) / 8))
    const im2 = new Float64Array(8)
    fft(re2, im2)
    expect(re2[1]).toBeCloseTo(4, 9)
    expect(re2[7]).toBeCloseTo(4, 9)
    expect(Math.abs(re2[2])).toBeLessThan(1e-9)
  })

  it.each([90, 120, 128, 150])('finds %i BPM, the beat grid and the bar phase of a click track', (bpm) => {
    const pcm = clickTrack(bpm, 16, 22050, { accentEvery: 4, offset: 0.3, noise: 0.02 })
    const a = detectBeats(pcm, 22050)
    expect(Math.abs(a.bpm - bpm)).toBeLessThan(bpm * 0.02)
    expect(a.confidence).toBeGreaterThan(0.3)
    const period = 60 / bpm
    for (const b of a.beats.filter((t) => t > 0.2)) {
      const k = Math.round((b - 0.3) / period)
      expect(Math.abs(b - (0.3 + k * period))).toBeLessThan(0.03)
    }
    expect(a.beats.length).toBeGreaterThan(16 / period - 3)
    for (const d of a.downbeats.filter((t) => t > 0.2).slice(0, 3)) expect((((Math.round((d - 0.3) / period) % 4) + 4) % 4)).toBe(0)
    expect(a.onsets.length).toBeGreaterThan(10)
    expect(a.duration).toBeCloseTo(16, 2)
  })

  it('returns no tempo for silence and rejects bad input', () => {
    const a = detectBeats(new Float32Array(22050 * 4), 22050)
    expect(a.bpm).toBe(0)
    expect(a.beats).toEqual([])
    expect(() => detectBeats(new Float32Array(10), 100)).toThrow(BeatError)
    expect(() => detectBeats([0, 1] as unknown as Float32Array, 22050)).toThrow(BeatError)
  })

  it('caps the analysed length (low-end mode) but reports the full duration', () => {
    const a = detectBeats(clickTrack(120, 12, 16000), 16000, { maxSeconds: 6 })
    expect(a.duration).toBeCloseTo(12, 2)
    expect(Math.max(...a.beats)).toBeLessThan(6.1)
  })

  it('builds a normalised energy curve', () => {
    const pcm = new Float32Array(22050 * 6)
    for (let i = 22050 * 3; i < pcm.length; i++) pcm[i] = Math.sin(i / 5) * 0.8
    const a = detectBeats(pcm, 22050)
    expect(Math.max(...a.energy.values)).toBeCloseTo(1, 2)
    expect(energyAt(a.energy, 4, 5.5)).toBeGreaterThan(0.8)
    expect(energyAt(a.energy, 0, 2)).toBeLessThan(0.05)
  })
})

describe('grid helpers', () => {
  it('finds the nearest grid point and respects the max shift', () => {
    const g = [0, 0.5, 1, 1.5]
    expect(nearestIndex(g, 0.74)).toBe(1)
    expect(nearestIndex(g, 0.76)).toBe(2)
    expect(nearestIndex([], 1)).toBe(-1)
    expect(snapToGrid(1.2, g, 0.25)).toBe(1)
    expect(snapToGrid(1.2, g, 0.1)).toBeNull()
  })

  it('maps music time to sequence time through the music clip', () => {
    expect(musicOffsetOf({ start: 3, in: 1, speed: 2 })).toBe(2.5)
    expect(sequenceGrid(grid120(3), -1).slice(0, 2)).toEqual([0, 0.5])
    expect(sequenceGrid(grid120(4), 0, 'downbeats')).toEqual([0, 2])
  })
})

describe('beatSync on the timeline', () => {
  it('snaps butt cuts and loose starts onto beats, keeping shots butted', () => {
    const { timeline, report } = beatSync(shots(), grid120(), { markers: false }, env)
    const c = clipsOf(timeline, 'trk_v2')
    expect(c.map((x) => x.start)).toEqual([0, 1, 2.5])
    expect(c[0].start + c[0].duration).toBeCloseTo(1, 6)
    expect(report.cutsSnapped).toBe(1)
    expect(report.clipsMoved).toBe(2)
    expect(() => validateTimeline(timeline)).not.toThrow()
  })

  it('adds beat markers idempotently, with bar labels and downbeat colours', () => {
    const once = beatSync(shots(), grid120(4), { snapCuts: false }, env)
    const twice = beatSync(once.timeline, grid120(4), { snapCuts: false }, env)
    const m = getSequence(twice.timeline).markers!
    expect(m.filter((x) => x.id.startsWith(BEAT_MARKER_PREFIX))).toHaveLength(8)
    expect(m.map((x) => x.label).slice(0, 5)).toEqual(['♪ 1.1', '♪ 1.2', '♪ 1.3', '♪ 1.4', '♪ 2.1'])
    expect(m[0].color).not.toBe(m[1].color)
    const downs = beatSync(shots(), grid120(4), { snapCuts: false, grid: 'downbeats' }, env)
    expect(getSequence(downs.timeline).markers).toHaveLength(2)
  })

  it('adds and retimes transitions to one beat', () => {
    let tl = shots()
    tl = ops.setTransition(tl, { clip: 's3', transition: { type: 'wipe', duration: 1.3 } })
    const r = beatSync(tl, grid120(), { markers: false, snapCuts: false, transitions: { add: 'dissolve' } }, env)
    const c = clipsOf(r.timeline, 'trk_v2')
    expect(c[1].transitionIn).toEqual({ type: 'dissolve', duration: 0.5 })
    expect(c[2].transitionIn).toEqual({ type: 'wipe', duration: 0.5 })
    expect(r.report.transitions).toBe(2)
  })

  it('pops text clips on every beat they cover, bigger on the downbeat', () => {
    const r = beatSync(shots(), grid120(), { markers: false, snapCuts: false, pulse: true }, env)
    const k = clipsOf(r.timeline, 'trk_t1')[0].keyframes!.scale!
    expect(r.report.pulses).toBe(4)
    expect(k[0]).toMatchObject({ t: 0, ease: 'ease-out' })
    expect(k[0].v).toBeGreaterThan(k[2].v)
    expect(k[2].v).toBeGreaterThan(1)
    expect(k[1].v).toBe(1)
  })

  it('leaves locked tracks alone and replays as plain NLE ops', () => {
    const locked = beatSync(ops.setTrack(shots(), { track: 'trk_v2', locked: true }), grid120(), { markers: false }, env)
    expect(clipsOf(locked.timeline, 'trk_v2').map((x) => x.start)).toEqual([0.2, 1.1, 2.6])
    const r = beatSync(shots(), grid120(), { transitions: 'retime', pulse: true }, env)
    expect(ops.applyOps(shots(), r.ops, env)).toEqual(r.timeline)
  })

  it('does nothing without beats', () => {
    expect(beatSync(shots(), { ...grid120(), beats: [], downbeats: [] }, {}, env).ops).toEqual([])
  })
})

describe('highlight montage', () => {
  const energy = (duration: number, peaks: number[]) => ({
    hop: 0.1,
    values: Array.from({ length: Math.round(duration * 10) }, (_, i) => (peaks.some((p) => Math.abs(i / 10 - p) < 1.5) ? 1 : 0.1)),
  })

  it('cuts on bars, picks the loudest moments and keeps source order', () => {
    const plan = planMontage(
      grid120(60, 0.25),
      [
        { id: 'med_a', duration: 30, energy: energy(30, [5, 20]) },
        { id: 'med_b', duration: 20, energy: energy(20, [12]) },
      ],
      { targetDuration: 6, beatsPerShot: 4 },
    )
    expect(plan.musicIn).toBe(0.25)
    expect(plan.shots.map((s) => s.duration)).toEqual([2, 2, 2])
    expect(plan.shots.map((s) => s.start)).toEqual([0, 2, 4])
    expect(plan.duration).toBe(6)
    expect(plan.shots.map((s) => s.source)).toEqual(['med_a', 'med_a', 'med_b'])
    for (const s of plan.shots) expect(s.energy).toBeGreaterThan(0.5)
  })

  it('orders by energy on request and reuses moments when sources are short', () => {
    const plan = planMontage(grid120(60), [{ id: 'x', duration: 1.5, energy: energy(1.5, [1]) }], { targetDuration: 4, beatsPerShot: 2, order: 'energy' })
    expect(plan.shots.length).toBe(4)
    expect(plan.shots.every((s) => s.in + s.duration <= 1.5 + 1e-9)).toBe(true)
    expect(planMontage(grid120(), [], {}).shots).toEqual([])
  })

  it('builds a valid new sequence with shots on V1 and the music on A1', () => {
    let tl = defaultTimeline()
    for (const m of [CLIP, CLIP_B, SONG]) tl = ops.addMedia(tl, m)
    const plan = planMontage(
      grid120(),
      [
        { id: 'med_a', duration: 30, energy: energy(30, [5, 20]) },
        { id: 'med_b', duration: 20, energy: energy(20, [12]) },
      ],
      { targetDuration: 8 },
    )
    const { timeline, seq } = buildMontage(tl, plan, { seq: 'seq_montage', name: 'Montage', aspect: '9:16', musicMediaId: 'med_song' })
    expect(() => validateTimeline(timeline)).not.toThrow()
    const s = getSequence(timeline, seq)
    expect(timeline.activeSequenceId).toBe('seq_montage')
    expect(s.aspect).toBe('9:16')
    expect(s.tracks.find((t) => t.kind === 'video')!.clips).toHaveLength(plan.shots.length)
    expect(s.tracks.find((t) => t.kind === 'audio')!.clips[0]).toMatchObject({ in: plan.musicIn, duration: plan.duration })
  })
})

describe('worker protocol', () => {
  it('accepts only well-formed analyse requests', () => {
    expect(isBeatRequest({ type: 'analyze', id: 1, samples: new Float32Array(4), sampleRate: 22050 })).toBe(true)
    expect(isBeatRequest({ type: 'analyze', id: 1, samples: [1, 2], sampleRate: 22050 })).toBe(false)
    expect(isBeatRequest({ type: 'analyze', id: 1, samples: new Float32Array(4), sampleRate: 'x' })).toBe(false)
    expect(isBeatRequest({ type: 'analyze', id: 1, samples: new Float32Array(4), sampleRate: 22050, options: { sensitivity: 5 } })).toBe(false)
    expect(isBeatRequest({ type: 'analyze', id: 1, samples: new Float32Array(4), sampleRate: 22050, options: { evil: 1 } })).toBe(false)
    expect(isBeatRequest(null)).toBe(false)
  })
})
