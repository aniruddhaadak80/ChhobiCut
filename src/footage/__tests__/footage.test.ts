import { describe, expect, it } from 'vitest'
import { fixtureProject } from '../../agent/__tests__/fixture'
import { checkCall, runCall, getTool } from '../../agent/tools'
import { editStats } from '../../agent/diff'
import { getSequence } from '../../nle/model'
import { validateTimeline } from '../../nle'
import { applyAutoBroll, brollQueries, brollTrack, planAutoBroll } from '../autobroll'
import { dot, keywordScore, searchFootage, searchKeyword, searchVector } from '../search'
import { sourceToEdited, splitSentences } from '../sentences'
import { FootageFileError, parseFootage, serializeFootage } from '../serialize'
import { FOOTAGE_LIMITS } from '../types'
import { clip, DIM, fakeEmbed, library, vectorsFor } from './fake-model'

describe('footage search', () => {
  it('ranks the clip and the second whose frame matches the query', () => {
    const idx = library()
    const hits = searchVector(idx, fakeEmbed('captions keep people watching'), { topK: 3 })
    expect(hits[0]).toMatchObject({ mediaId: 'med_cap', t: 8, via: 'vector' })
    expect(hits[0].score).toBeGreaterThan(hits[1].score)
  })

  it('returns several spaced moments per clip and honours exclude + minScore', () => {
    const idx = { ...library(), clips: [clip('a', 'a.mp4', 'red car', 2), { ...clip('b', 'b.mp4', 'red car', 4) }] }
    idx.clips[0].frames.push({ t: 2.5, v: fakeEmbed('red car') }, { t: 9, v: fakeEmbed('red car') })
    const hits = searchVector(idx, fakeEmbed('red car'), { perClip: 3, spacingSec: 3, minScore: 0.5, exclude: new Set(['b']) })
    expect(hits.map((h) => h.t)).toEqual([2, 9])
    expect(searchVector(idx, fakeEmbed('blue boat'), { minScore: 0.5 })).toEqual([])
  })

  it('falls back to file names when no query vector is prepared', () => {
    const idx = library()
    expect(keywordScore('a cat on the sofa', 'cat_on_sofa.mp4')).toBe(1)
    expect(searchFootage({ index: idx }, 'hook')[0]).toMatchObject({ mediaId: 'med_hook', via: 'keyword' })
    expect(searchKeyword(idx, 'the and')).toEqual([])
    expect(searchFootage({ index: idx }, '   ')).toEqual([])
  })

  it('ignores a prepared vector of the wrong size', () => {
    const idx = library()
    const hits = searchFootage({ index: idx, vectors: new Map([['cat', new Float32Array(DIM + 1)]]) }, 'cat')
    expect(hits[0].via).toBe('keyword')
  })

  it('dot product of unit vectors stays in [-1, 1]', () => {
    const a = fakeEmbed('hello world')
    expect(dot(a, a)).toBeCloseTo(1, 5)
  })
})

describe('sentences', () => {
  it('splits at punctuation, pauses and long runs, skipping cut words', () => {
    const p = fixtureProject()
    const s = splitSentences(p.words)
    expect(s.length).toBeGreaterThanOrEqual(10)
    expect(s.every((x) => x.end > x.start && x.text.length > 0)).toBe(true)
    const cut = p.words.map((w, i) => (i < 5 ? { ...w, cut: true } : w))
    expect(splitSentences(cut)[0].text.startsWith('So today I want to show')).toBe(true)
    const run = Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, text: 'word', start: i * 0.3, end: i * 0.3 + 0.2 }))
    expect(splitSentences(run, { maxWords: 10 })).toHaveLength(4)
  })

  it('maps source time to edited time', () => {
    const removed = [
      { start: 1, end: 2 },
      { start: 5, end: 7 },
    ]
    expect(sourceToEdited(0.5, removed)).toBe(0.5)
    expect(sourceToEdited(1.5, removed)).toBe(1)
    expect(sourceToEdited(4, removed)).toBe(3)
    expect(sourceToEdited(8, removed)).toBe(5)
  })
})

describe('auto B-roll', () => {
  const ctx = () => {
    const p = fixtureProject()
    return { p, footage: { index: library(), vectors: vectorsFor(brollQueries(p)) } }
  }

  it('plans spaced, non-overlapping shots after the hook, best matches first', () => {
    const { p, footage } = ctx()
    const plan = planAutoBroll(p, footage, { maxShots: 4, minScore: 0.2 })
    expect(plan.length).toBeGreaterThanOrEqual(2)
    expect(plan.every((x) => x.start >= 2 && x.duration >= 1 && x.duration <= 4)).toBe(true)
    for (let i = 1; i < plan.length; i++) expect(plan[i].start).toBeGreaterThanOrEqual(plan[i - 1].start + plan[i - 1].duration + 2 - 1e-6)
    expect(new Set(plan.map((x) => x.mediaId)).size).toBe(plan.length)
    expect(plan.some((x) => x.mediaId === 'med_cat')).toBe(false)
    const cap = plan.find((x) => x.mediaId === 'med_cap')
    expect(cap && cap.in).toBeGreaterThan(5) // centred on the matching frame at 8 s
  })

  it('places muted clips on a new V2 track and adds the media to the bin', () => {
    const { p, footage } = ctx()
    const plan = planAutoBroll(p, footage, { maxShots: 3 })
    const next = applyAutoBroll(p, footage, plan)
    const seq = getSequence(next.timeline!)
    const v2 = brollTrack(next.timeline!)!
    expect(v2.name).toBe('V2')
    expect(seq.tracks.filter((t) => t.kind === 'video')).toHaveLength(2)
    expect(v2.clips).toHaveLength(plan.length)
    expect(v2.clips.every((c) => c.source.type === 'media' && c.volume === 0)).toBe(true)
    expect(next.timeline!.media.map((m) => m.id).sort()).toEqual([...new Set(plan.map((x) => x.mediaId))].sort())
    expect(() => validateTimeline(next.timeline)).not.toThrow()
    // Running again does not stack shots on top of the existing B-roll.
    for (const x of planAutoBroll(next, footage, { maxShots: 3, reuse: true }))
      for (const c of v2.clips) expect(x.start >= c.start + c.duration || x.start + x.duration <= c.start).toBe(true)
  })

  it('is exposed as typed tools with size-capped arguments', () => {
    const { p, footage } = ctx()
    const tool = getTool('auto_broll')!
    expect(tool.touches).toEqual(['timeline'])
    const call = checkCall('auto_broll', { max_shots: '3' })
    expect(call.ok).toBe(true)
    if (!call.ok) return
    const res = runCall(p, call.call, { footage })
    expect(editStats(res.project).broll).toBeGreaterThan(0)
    expect(res.note).toMatch(/B-roll shot/)
    expect(checkCall('find_footage', { query: 'x'.repeat(FOOTAGE_LIMITS.maxQueryChars + 1) }).ok).toBe(false)
    expect(checkCall('auto_broll', { max_shots: 500 }).ok).toBe(false)
  })

  it('find_footage reports matches and can place the best one', () => {
    const { p } = ctx()
    const q = 'cat sleeping'
    const footage = { index: library(), vectors: vectorsFor([q]) }
    const report = runCall(p, { tool: 'find_footage', args: { query: q } }, { footage })
    expect(report.note).toMatch(/cat_on_sofa\.mp4 @ 6s/)
    expect(report.project.timeline).toBeUndefined()
    const placed = runCall(p, { tool: 'find_footage', args: { query: q, place: true, at_sec: 10, length_sec: 2 } }, { footage })
    const v2 = brollTrack(placed.project.timeline!)!
    expect(v2.clips[0]).toMatchObject({ start: 10, duration: 2, in: 5 })
  })

  it('explains what is missing instead of guessing', () => {
    const p = fixtureProject()
    expect(() => runCall(p, { tool: 'auto_broll', args: {} }, {})).toThrow(/No footage library/)
    expect(() => runCall({ ...p, words: [] }, { tool: 'auto_broll', args: {} }, { footage: { index: library() } })).toThrow(/transcript/)
  })
})

describe('footage index files', () => {
  it('round-trips vectors through base64', () => {
    const idx = library()
    const back = parseFootage(serializeFootage(idx))
    expect(back.clips).toHaveLength(idx.clips.length)
    expect(dot(back.clips[2].frames[4].v, idx.clips[2].frames[4].v)).toBeCloseTo(1, 5)
  })

  it('rejects malformed, oversized or hostile files', () => {
    const good = JSON.parse(serializeFootage(library()))
    expect(() => parseFootage('{')).toThrow(FootageFileError)
    expect(() => parseFootage(JSON.stringify({ ...good, dim: 4 }))).toThrow(/Invalid footage index/)
    expect(() => parseFootage(JSON.stringify({ ...good, extra: 1 }))).toThrow(FootageFileError)
    const short = structuredClone(good)
    short.clips[0].frames[0].v = btoa('abcd')
    expect(() => parseFootage(JSON.stringify(short))).toThrow(/expected 64/)
    const nan = structuredClone(good)
    const bad = new Float32Array(DIM).fill(Number.NaN)
    nan.clips[0].frames[0].v = btoa(String.fromCharCode(...new Uint8Array(bad.buffer)))
    expect(() => parseFootage(JSON.stringify(nan))).toThrow(/non-finite/)
    const dup = structuredClone(good)
    dup.clips[1].media.id = dup.clips[0].media.id
    expect(() => parseFootage(JSON.stringify(dup))).toThrow(/Duplicate/)
    const many = structuredClone(good)
    many.clips[0].frames = Array.from({ length: FOOTAGE_LIMITS.maxFramesPerClip + 1 }, () => good.clips[0].frames[0])
    expect(() => parseFootage(JSON.stringify(many))).toThrow(FootageFileError)
  })
})
