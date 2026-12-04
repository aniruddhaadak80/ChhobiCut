import { describe, expect, it } from 'vitest'
import { cubicBezier, ease, splitKeyframes, transformAt, upsertKeyframe, valueAt, volumeAt } from '../keyframes'
import { defaultTimeline, findClip, getSequence, isSimpleSequence, MAIN_IDS, sequenceDuration, type NleEnv } from '../model'
import * as ops from '../ops'
import { applyOps, type NleOp } from '../ops'
import { MIGRATIONS, migrateProjectFile, parseProjectFile, ProjectFileError, serializeProject, stableStringify, validateTimeline } from '../serialize'
import { PROJECT_FORMAT, PROJECT_VERSION, timelineSchema, type Clip, type MediaRef, type Timeline } from '../schema'
import { snapPoints, snapTime } from '../snap'
import { crossfadeGains, evaluateAudio, evaluateVisual, topMainLayer, transitionWindows } from '../evaluate'
import { mixSequenceAudio } from '../audio-mix'
import { createHistory } from '../history'
import { createProject } from '../../state/project'

const env: NleEnv = { mainDuration: 20 }
const CLIP: MediaRef = { id: 'med_a', name: 'a.mp4', kind: 'video', mime: 'video/mp4', duration: 10, width: 1920, height: 1080, hasAudio: true }
const IMG: MediaRef = { id: 'med_img', name: 'logo.png', kind: 'image', mime: 'image/png', duration: 0, width: 512, height: 512 }
const SONG: MediaRef = { id: 'med_song', name: 'song.mp3', kind: 'audio', mime: 'audio/mpeg', duration: 60, width: 0, height: 0 }

function clipsOf(tl: Timeline, trackId: string): Clip[] {
  const t = getSequence(tl).tracks.find((x) => x.id === trackId)
  if (!t) throw new Error(`no track ${trackId}`)
  return t.clips
}

/** Main edit + a V2 track with media clip c1 at 2..6 (source 1..5). */
function base(): Timeline {
  let tl = defaultTimeline()
  tl = ops.addMedia(tl, CLIP)
  tl = ops.addMedia(tl, IMG)
  tl = ops.addMedia(tl, SONG)
  tl = ops.addTrack(tl, { kind: 'video', id: 'trk_v2' })
  tl = ops.addTrack(tl, { kind: 'audio', id: 'trk_a2' })
  tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 'c1', source: { type: 'media', mediaId: 'med_a' }, start: 2, in: 1, duration: 4 } }, env)
  return tl
}

describe('keyframes', () => {
  it('interpolates linearly, holds outside the range and eases', () => {
    const k = [
      { t: 0, v: 0 },
      { t: 2, v: 10 },
    ]
    expect(valueAt(k, -1, 5)).toBe(0)
    expect(valueAt(k, 1, 5)).toBeCloseTo(5)
    expect(valueAt(k, 3, 5)).toBe(10)
    expect(valueAt(undefined, 1, 7)).toBe(7)
    expect(valueAt([{ t: 0, v: 0, ease: 'hold' }, { t: 2, v: 10 }], 1.9, 0)).toBe(0)
    const easedIn = valueAt([{ t: 0, v: 0, ease: 'ease-in' }, { t: 2, v: 10 }], 1, 0)
    expect(easedIn).toBeLessThan(5)
    const easedOut = valueAt([{ t: 0, v: 0, ease: 'ease-out' }, { t: 2, v: 10 }], 1, 0)
    expect(easedOut).toBeGreaterThan(5)
  })

  it('cubic bezier matches CSS end points and is monotonic for ease-in-out', () => {
    const f = cubicBezier(0.42, 0, 0.58, 1)
    expect(f(0)).toBe(0)
    expect(f(1)).toBe(1)
    expect(f(0.5)).toBeCloseTo(0.5, 3)
    let prev = 0
    for (let i = 1; i <= 20; i++) {
      const v = f(i / 20)
      expect(v).toBeGreaterThanOrEqual(prev)
      prev = v
    }
    expect(ease({ bezier: [0, 0, 1, 1] }, 0.3)).toBeCloseTo(0.3, 4)
  })

  it('upserts sorted, replaces at the same time, and splits with the interpolated value', () => {
    let k = upsertKeyframe(undefined, { t: 2, v: 1 })
    k = upsertKeyframe(k, { t: 0, v: 0 })
    k = upsertKeyframe(k, { t: 2.0004, v: 3 })
    expect(k).toEqual([
      { t: 0, v: 0 },
      { t: 2.0004, v: 3 },
    ])
    const [l, r] = splitKeyframes({ opacity: [{ t: 0, v: 0 }, { t: 4, v: 1 }] }, 1, () => 1)
    expect(l?.opacity?.at(-1)).toEqual({ t: 1, v: 0.25 })
    expect(r?.opacity?.[0]).toEqual({ t: 0, v: 0.25 })
    expect(r?.opacity?.[1]).toEqual({ t: 3, v: 1 })
  })

  it('resolves transforms and volume with clamping', () => {
    const c = { transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }, keyframes: { opacity: [{ t: 0, v: -1 }, { t: 1, v: 2 }], volume: [{ t: 0, v: 0 }, { t: 2, v: 1 }] }, volume: 1 }
    expect(transformAt(c, 0).opacity).toBe(0)
    expect(transformAt(c, 1).opacity).toBe(1)
    expect(transformAt(c, 0.5).x).toBe(0.5)
    expect(volumeAt(c, 1)).toBeCloseTo(0.5)
  })
})

describe('schema and project file', () => {
  it('the default timeline is valid and simple', () => {
    const tl = defaultTimeline()
    expect(timelineSchema.parse(tl)).toEqual(tl)
    expect(isSimpleSequence(getSequence(tl))).toBe(true)
    expect(sequenceDuration(getSequence(tl), env)).toBe(20)
  })

  it('rejects duplicate ids, unknown media and bad colours', () => {
    const tl = base()
    const dup = structuredClone(tl)
    const v2 = dup.sequences[0].tracks.find((x) => x.id === 'trk_v2')!
    v2.clips.push({ ...v2.clips[0] })
    expect(() => validateTimeline(dup)).toThrow(/duplicate id c1/)
    const unknown = ops.removeMedia(tl, { media: 'med_a' })
    expect(findClip(getSequence(unknown), 'c1')).toBeNull()
    const bad = structuredClone(tl)
    bad.sequences[0].tracks.find((x) => x.id === 'trk_v2')!.clips[0].source = { type: 'media', mediaId: 'nope' }
    expect(() => validateTimeline(bad)).toThrow(/unknown media/)
    const evil = structuredClone(tl)
    evil.sequences[0].background = 'url(javascript:alert(1))'
    expect(() => validateTimeline(evil)).toThrow()
  })

  it('migrates an inherited (v1) project and round-trips byte-identically', () => {
    const legacy = createProject({ name: 'a.mp4', type: 'video/mp4', size: 1, width: 1920, height: 1080, duration: 12 })
    legacy.words = [{ id: 'w1', text: 'Hello', start: 0.1, end: 0.5 }]
    const file = migrateProjectFile(JSON.parse(JSON.stringify(legacy)))
    expect(file.format).toBe(PROJECT_FORMAT)
    expect(file.version).toBe(PROJECT_VERSION)
    expect(file.project.timeline.sequences[0].tracks.map((t) => t.id)).toEqual([MAIN_IDS.video, MAIN_IDS.audio])
    const text = serializeProject(file.project)
    expect(serializeProject(parseProjectFile(text).project)).toBe(text)
    expect(text.startsWith('{\n  "format": "chhobicut.project",\n  "version": 2,\n  "project": {')).toBe(true)
    // One word per line: an edit to a word is a one-line diff.
    expect(text).toContain('{"id": "w1", "end": 0.5, "start": 0.1, "text": "Hello"}')
    expect(Object.keys(MIGRATIONS).map(Number)).toEqual([1])
  })

  it('refuses newer versions and garbage', () => {
    expect(() => parseProjectFile('{')).toThrow(ProjectFileError)
    expect(() => migrateProjectFile({ format: PROJECT_FORMAT, version: 99, project: {} })).toThrow(/newer/)
    expect(() => migrateProjectFile({ hello: 1 })).toThrow(/Not a ChhobiCut/)
  })

  it('stableStringify sorts keys, rounds floats and keeps strings intact', () => {
    const s = stableStringify({ b: 0.1 + 0.2, a: 'x,"y":1', c: [1, 2] })
    expect(s).toBe('{"a": "x,\\"y\\":1", "b": 0.3, "c": [1, 2]}\n')
    expect(JSON.parse(s)).toEqual({ a: 'x,"y":1', b: 0.3, c: [1, 2] })
  })
})

describe('ops', () => {
  it('adds clips clamped to the source and refuses wrong kinds and locked tracks', () => {
    let tl = base()
    expect(clipsOf(tl, 'trk_v2')[0]).toMatchObject({ start: 2, in: 1, duration: 4 })
    tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 'c2', source: { type: 'media', mediaId: 'med_a' }, start: 8, in: 7, duration: 30 } }, env)
    expect(clipsOf(tl, 'trk_v2')[1].duration).toBe(3)
    expect(() => ops.addClip(tl, { track: 'trk_a2', clip: { source: { type: 'media', mediaId: 'med_img' }, start: 0 } })).toThrow(/cannot go/)
    const locked = ops.setTrack(tl, { track: 'trk_v2', locked: true })
    expect(() => ops.moveClip(locked, { clip: 'c1', start: 5 }, env)).toThrow(/locked/)
    expect(() => ops.splitClip(locked, { clip: 'c1', time: 3 }, env)).toThrow(/locked/)
  })

  it('overwrites what a new clip lands on (split, trim, remove)', () => {
    let tl = base()
    tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 'img', source: { type: 'media', mediaId: 'med_img' }, start: 3, duration: 1 } }, env)
    const clips = clipsOf(tl, 'trk_v2')
    expect(clips.map((c) => [c.start, c.duration])).toEqual([
      [2, 1],
      [3, 1],
      [4, 2],
    ])
    expect(clips[2].in).toBe(3)
  })

  it('insert mode pushes later clips right', () => {
    let tl = base()
    tl = ops.addClip(tl, { track: 'trk_v2', mode: 'insert', clip: { id: 'txt', source: { type: 'text', text: 'Hi' }, start: 4, duration: 2 } }, env)
    const clips = clipsOf(tl, 'trk_v2')
    expect(clips.map((c) => [c.id === 'txt' ? 'txt' : 'm', c.start, c.duration])).toEqual([
      ['m', 2, 2],
      ['txt', 4, 2],
      ['m', 6, 2],
    ])
  })

  it('moves with snapping and moves linked clips together', () => {
    let tl = base()
    tl = ops.addClip(tl, { track: 'trk_a2', clip: { id: 'c1a', source: { type: 'media', mediaId: 'med_a' }, start: 2, in: 1, duration: 4 } }, env)
    tl = ops.linkClips(tl, { clips: ['c1', 'c1a'] })
    tl = ops.moveClip(tl, { clip: 'c1', start: 9.95, snap: { threshold: 0.1, playhead: 10 } }, env)
    expect(clipsOf(tl, 'trk_v2')[0].start).toBe(10)
    expect(clipsOf(tl, 'trk_a2')[0].start).toBe(10)
    // End snaps too: moving so the end lands near 20 (main clip end).
    tl = ops.moveClip(tl, { clip: 'c1', start: 15.97, snap: { threshold: 0.1 } }, env)
    expect(clipsOf(tl, 'trk_v2')[0].start).toBe(16)
    // Unlinked moves only the one clip; never before 0.
    tl = ops.moveClip(tl, { clip: 'c1a', start: -5, unlinked: true }, env)
    expect(clipsOf(tl, 'trk_a2')[0].start).toBe(0)
    expect(clipsOf(tl, 'trk_v2')[0].start).toBe(16)
  })

  it('moves a clip to another visual track but not to an audio track', () => {
    let tl = base()
    tl = ops.addTrack(tl, { kind: 'video', id: 'trk_v3' })
    tl = ops.moveClip(tl, { clip: 'c1', start: 2, track: 'trk_v3' }, env)
    expect(clipsOf(tl, 'trk_v3').map((c) => c.id)).toEqual(['c1'])
    expect(clipsOf(tl, 'trk_v2')).toEqual([])
    expect(() => ops.moveClip(tl, { clip: 'c1', start: 2, track: 'trk_a2' }, env)).toThrow(/same kind/)
  })

  it('trims within source handles and ripples', () => {
    let tl = base()
    // Start trim cannot reveal more than the 1 s handle before in=1.
    tl = ops.trimClip(tl, { clip: 'c1', edge: 'start', time: 0 }, env)
    expect(clipsOf(tl, 'trk_v2')[0]).toMatchObject({ start: 1, in: 0, duration: 5 })
    // End trim cannot pass the 10 s source.
    tl = ops.trimClip(tl, { clip: 'c1', edge: 'end', time: 50 }, env)
    expect(clipsOf(tl, 'trk_v2')[0].duration).toBe(10)
    // Ripple end trim pulls later clips on unlocked tracks in.
    tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 'late', source: { type: 'text', text: 'x' }, start: 12, duration: 1 } }, env)
    tl = ops.trimClip(tl, { clip: 'c1', edge: 'end', time: 9, ripple: true }, env)
    expect(clipsOf(tl, 'trk_v2').find((c) => c.id === 'late')?.start).toBe(10)
  })

  it('freezes a follow main clip on its first edit', () => {
    let tl = defaultTimeline()
    tl = ops.trimClip(tl, { clip: MAIN_IDS.videoClip, edge: 'end', time: 15 }, env)
    const [v] = clipsOf(tl, MAIN_IDS.video)
    const [a] = clipsOf(tl, MAIN_IDS.audio)
    expect(v.follow).toBeUndefined()
    expect(v.duration).toBe(15)
    expect(a.duration).toBe(15)
    expect(isSimpleSequence(getSequence(tl))).toBe(false)
  })

  it('splits a clip and its link at the playhead, keyframes included', () => {
    let tl = base()
    tl = ops.setKeyframe(tl, { clip: 'c1', prop: 'opacity', t: 0, value: 0 })
    tl = ops.setKeyframe(tl, { clip: 'c1', prop: 'opacity', t: 4, value: 1 })
    tl = ops.splitClip(tl, { time: 3 }, env)
    const v2 = clipsOf(tl, 'trk_v2')
    expect(v2.map((c) => [c.start, c.duration, c.in])).toEqual([
      [2, 1, 1],
      [3, 3, 2],
    ])
    expect(v2[1].keyframes?.opacity?.[0]).toEqual({ t: 0, v: 0.25 })
    const main = clipsOf(tl, MAIN_IDS.video)
    expect(main.length).toBe(2)
    const audio = clipsOf(tl, MAIN_IDS.audio)
    expect(audio[1].link).toBe(main[1].link)
    expect(main[1].link).not.toBe(main[0].link)
  })

  it('ripple deletes clips and ranges', () => {
    let tl = base()
    tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 'late', source: { type: 'text', text: 'x' }, start: 8, duration: 1 } }, env)
    tl = ops.deleteClips(tl, { clips: ['c1'], ripple: true }, env)
    expect(clipsOf(tl, 'trk_v2').map((c) => [c.id, c.start])).toEqual([['late', 4]])
    let r = base()
    r = ops.rippleDeleteRange(r, { start: 3, end: 5 }, env)
    expect(clipsOf(r, 'trk_v2').map((c) => [c.start, c.duration, c.in])).toEqual([
      [2, 1, 1],
      [3, 1, 4],
    ])
    expect(sequenceDuration(getSequence(r), env)).toBe(18)
  })

  it('sets transitions, track flags and creates a 9:16 short sharing the media', () => {
    let tl = base()
    tl = ops.setTransition(tl, { clip: 'c1', transition: { type: 'push', duration: 0.5, direction: 'up' } })
    tl = ops.setTrack(tl, { track: 'trk_a2', muted: true, solo: true })
    tl = ops.addSequence(tl, { name: 'Short', aspect: '9:16', from: 'seq_main' })
    expect(tl.sequences.length).toBe(2)
    const short = getSequence(tl)
    expect(short.aspect).toBe('9:16')
    expect(short.tracks.flatMap((t) => t.clips).some((c) => c.source.type === 'media' && c.source.mediaId === 'med_a')).toBe(true)
    const ids = new Set(getSequence(tl, 'seq_main').tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)]))
    expect(short.tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)]).some((id) => ids.has(id))).toBe(false)
    expect(() => validateTimeline(tl)).not.toThrow()
    tl = ops.removeSequence(tl, { seq: short.id })
    expect(tl.activeSequenceId).toBe('seq_main')
    expect(() => ops.removeSequence(tl, { seq: 'seq_main' })).toThrow(/at least one/)
  })

  it('applies a serialisable op log, and the history undoes and redoes it', () => {
    const log: NleOp[] = [
      { op: 'addTrack', kind: 'text', id: 'trk_t1' },
      { op: 'addClip', track: 'trk_t1', clip: { id: 'title', source: { type: 'text', text: 'Title' }, start: 0, duration: 3 } },
      { op: 'setKeyframe', clip: 'title', prop: 'scale', t: 0, value: 0.5, ease: 'ease-out' },
      { op: 'setKeyframe', clip: 'title', prop: 'scale', t: 1, value: 1 },
      { op: 'addMarker', t: 1.5, label: 'Hook', id: 'mrk_hook' },
    ]
    const tl = applyOps(base(), log, env)
    expect(clipsOf(tl, 'trk_t1')[0].keyframes?.scale?.length).toBe(2)
    expect(getSequence(tl).markers?.[0].label).toBe('Hook')
    const h = createHistory(base())
    for (const op of log) h.apply(op, env)
    expect(h.present).toEqual(tl)
    h.undo()
    h.undo()
    expect(getSequence(h.present).markers).toEqual([])
    h.redo()
    expect(clipsOf(h.present, 'trk_t1')[0].keyframes?.scale?.length).toBe(2)
    expect(h.canRedo).toBe(true)
    h.apply({ op: 'removeTrack', track: 'trk_t1' }, env)
    expect(h.canRedo).toBe(false)
  })

  it('never mutates its input', () => {
    const tl = base()
    const before = JSON.stringify(tl)
    ops.splitClip(tl, { time: 3 }, env)
    ops.moveClip(tl, { clip: 'c1', start: 7 }, env)
    ops.trimClip(tl, { clip: 'c1', edge: 'start', time: 3, ripple: true }, env)
    ops.setKeyframe(tl, { clip: 'c1', prop: 'x', t: 1, value: 0.2 })
    expect(JSON.stringify(tl)).toBe(before)
  })
})

describe('snap', () => {
  it('collects edit points and snaps within the threshold', () => {
    const pts = snapPoints(getSequence(base()), env, { playhead: 7 })
    expect(pts).toEqual([0, 2, 6, 7, 20])
    expect(snapTime(6.05, pts, 0.1)).toEqual({ time: 6, snapped: true, point: 6 })
    expect(snapTime(6.5, pts, 0.1).snapped).toBe(false)
  })
})

describe('evaluate', () => {
  it('stacks visual tracks bottom to top and maps source time', () => {
    const seq = getSequence(base())
    const items = evaluateVisual(seq, 3, [CLIP], env)
    expect(items.map((i) => i.layer?.clip.id)).toEqual([MAIN_IDS.videoClip, 'c1'])
    expect(items[1].layer?.source).toBe(2)
    expect(topMainLayer(items)?.source).toBe(3)
  })

  it('respects hidden and solo', () => {
    let tl = ops.setTrack(base(), { track: 'trk_v2', hidden: true })
    expect(evaluateVisual(getSequence(tl), 3, [CLIP], env).length).toBe(1)
    tl = ops.setTrack(base(), { track: 'trk_v2', solo: true })
    expect(evaluateVisual(getSequence(tl), 3, [CLIP], env).map((i) => i.layer?.clip.id)).toEqual(['c1'])
  })

  it('centres a transition on the cut between touching clips', () => {
    let tl = base()
    tl = ops.addClip(tl, { track: 'trk_v2', clip: { id: 'c2', source: { type: 'media', mediaId: 'med_a' }, start: 6, in: 5, duration: 2 } }, env)
    tl = ops.setTransition(tl, { clip: 'c2', transition: { type: 'dissolve', duration: 1 } })
    const track = getSequence(tl).tracks.find((t) => t.id === 'trk_v2')!
    expect(transitionWindows(track, env).map((w) => [w.start, w.end, w.from?.id, w.to.id])).toEqual([[5.5, 6.5, 'c1', 'c2']])
    const at = evaluateVisual(getSequence(tl), 6, [CLIP], env)[1]
    expect(at.transition?.p).toBeCloseTo(0.5)
    expect(at.transition?.from?.source).toBeCloseTo(5)
    expect(at.transition?.to.source).toBeCloseTo(5)
    // From empty: the window starts at the clip.
    tl = ops.setTransition(tl, { clip: 'c1', transition: { type: 'wipe', duration: 0.5 } })
    const t2 = getSequence(tl).tracks.find((t) => t.id === 'trk_v2')!
    expect(transitionWindows(t2, env)[0]).toMatchObject({ start: 2, end: 2.5, from: null })
  })

  it('mixes audio with mute, solo, volume keyframes and crossfades', () => {
    let tl = base()
    tl = ops.addClip(tl, { track: 'trk_a2', clip: { id: 'song', source: { type: 'media', mediaId: 'med_song' }, start: 0, duration: 4, volume: 0.5 } }, env)
    const seq = getSequence(tl)
    expect(evaluateAudio(seq, 1, [SONG], env).map((a) => [a.clip.id, a.gain])).toEqual([
      [MAIN_IDS.audioClip, 1],
      ['song', 0.5],
    ])
    const muted = getSequence(ops.setTrack(tl, { track: MAIN_IDS.audio, muted: true }))
    expect(evaluateAudio(muted, 1, [SONG], env).map((a) => a.clip.id)).toEqual(['song'])
    const solo = getSequence(ops.setTrack(tl, { track: MAIN_IDS.audio, solo: true }))
    expect(evaluateAudio(solo, 1, [SONG], env).map((a) => a.clip.id)).toEqual([MAIN_IDS.audioClip])
    const [a, b] = crossfadeGains('dissolve', 0.5)
    expect(a * a + b * b).toBeCloseTo(1)
    expect(crossfadeGains('dip', 0.25)).toEqual([0.5, 0])

    // PCM: main is a constant 0.25, the song a constant 0.5 at half volume → 0.5 total.
    const rate = 1000
    const main = { channels: [new Float32Array(20 * rate).fill(0.25)], sampleRate: rate }
    const song = { channels: [new Float32Array(60 * rate).fill(0.5)], sampleRate: rate }
    const out = mixSequenceAudio(seq, [SONG], env, 6, (k) => (k === 'main' ? main : k === 'med_song' ? song : null), rate, 2)
    expect(out.channels.length).toBe(2)
    expect(out.channels[0][1000]).toBeCloseTo(0.5)
    expect(out.channels[1][5000]).toBeCloseTo(0.25)
  })
})
