import { describe, expect, it } from 'vitest'
import { DEFAULT_REFRAME } from '../../render/frame'
import { buildFxPlan, buildZooms, DEFAULT_FX, envelope, fxOf, reframeAt, zoomAt } from '../fx'
import { script } from './helpers'

const words = script([
  'What if you could save 5 hours a week?',
  'Most people waste their mornings on email.',
  'Here is the secret nobody tells you.',
  'Batch everything into one block.',
])

describe('auto-zoom', () => {
  it('punches in on marked emphasis and strong hooks, spaced apart', () => {
    const meta = { [words[10].id]: { emphasis: true }, [words[11].id]: { emphasis: true } }
    const z = buildZooms(words, { intensity: 0.6, meta })
    expect(z.length).toBeGreaterThan(0)
    expect(z.some((e) => e.kind === 'hook')).toBe(true)
    for (let i = 1; i < z.length; i++) expect(z[i].start - z[i - 1].start).toBeGreaterThanOrEqual(1.8)
    for (const e of z) expect(e.scale).toBeGreaterThan(1)
  })

  it('is off at zero intensity and with no words', () => {
    expect(buildZooms(words, { intensity: 0, meta: {} })).toEqual([])
    expect(buildZooms([], { intensity: 1, meta: {} })).toEqual([])
  })

  it('scales with intensity', () => {
    const lo = buildZooms(words, { intensity: 0.2, meta: {} })
    const hi = buildZooms(words, { intensity: 1, meta: {} })
    expect(hi[0].scale).toBeGreaterThan(lo[0].scale)
  })

  it('has a smooth envelope: 0 outside, 1 at the hold, continuous', () => {
    const [e] = buildZooms(words, { intensity: 0.5, meta: {} })
    expect(envelope(e, e.start - 0.01)).toBe(0)
    expect(envelope(e, e.start + e.attack + 0.01)).toBe(1)
    expect(envelope(e, e.end + e.release + 0.01)).toBe(0)
    let prev = 0
    for (let t = e.start; t < e.end + e.release; t += 1 / 60) {
      const v = envelope(e, t)
      expect(Math.abs(v - prev)).toBeLessThan(0.2)
      prev = v
    }
    expect(zoomAt([e], e.start + e.attack + 0.05).scale).toBeCloseTo(e.scale)
  })

  it('reframeAt applies zoom and pan, and returns the base frame when idle', () => {
    const plan = buildFxPlan({ fx: { ...DEFAULT_FX, zoom: { enabled: true, intensity: 0.8 } }, words, meta: {}, styleEmphasis: false, spaced: true })!
    const e = plan.zooms[0]
    const r = reframeAt(DEFAULT_REFRAME, plan, e.start + e.attack + 0.05, 1920, 1080, 1080, 1920)
    expect(r.zoom).toBeGreaterThan(1.1)
    expect(reframeAt(DEFAULT_REFRAME, plan, 999, 1920, 1080, 1080, 1920)).toBe(DEFAULT_REFRAME)
    expect(reframeAt(DEFAULT_REFRAME, undefined, 1, 1920, 1080, 1080, 1920)).toBe(DEFAULT_REFRAME)
  })

  it('follows the face track in fill mode', () => {
    const fx = { ...DEFAULT_FX, faceTrack: true, track: { points: [{ t: 0, x: 0.2, y: 0.5 }, { t: 10, x: 0.8, y: 0.5 }], coverage: 1, fps: 3 } }
    const plan = buildFxPlan({ fx, words, meta: {}, styleEmphasis: false, spaced: true })!
    expect(plan.track).toHaveLength(2)
    const a = reframeAt(DEFAULT_REFRAME, plan, 0, 1920, 1080, 1080, 1920)
    const b = reframeAt(DEFAULT_REFRAME, plan, 10, 1920, 1080, 1080, 1920)
    expect(a.x).toBeLessThan(0.3)
    expect(b.x).toBeGreaterThan(0.7)
    // Blur (fit) mode shows the whole frame: the track does not move it.
    expect(reframeAt({ ...DEFAULT_REFRAME, fit: 'blur' }, plan, 10, 1920, 1080, 1080, 1920).x).toBe(0.5)
  })

  it('is undefined when nothing is on, and fills defaults for older projects', () => {
    expect(buildFxPlan({ fx: DEFAULT_FX, words, meta: {}, styleEmphasis: true, spaced: true })).toBeUndefined()
    expect(fxOf({}).zoom.enabled).toBe(false)
    expect(fxOf({ fx: { zoom: { enabled: true } } as never }).zoom.intensity).toBe(0.5)
  })

  it('plans are structured-clonable (posted to the export worker)', () => {
    const plan = buildFxPlan({ fx: { ...DEFAULT_FX, zoom: { enabled: true, intensity: 0.5 } }, words, meta: {}, styleEmphasis: true, spaced: true })
    expect(structuredClone(plan)).toEqual(plan)
  })
})
