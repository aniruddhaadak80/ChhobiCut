import { describe, expect, it } from 'vitest'
import { focusForCenter, pickFace, smoothTrack, trackAt, type FaceSample } from './track'

const face = (t: number, x: number, y = 0.4, score = 0.9): FaceSample => ({ t, x, y, size: 0.3, score })
const none = (t: number): FaceSample => ({ t, x: 0.5, y: 0.5, size: 0, score: 0 })

describe('face track smoothing', () => {
  it('falls back to centre without faces', () => {
    const tr = smoothTrack([none(0), none(0.33), none(0.66)])
    expect(tr.coverage).toBe(0)
    expect(tr.points.every((p) => p.x === 0.5 && p.y === 0.5)).toBe(true)
  })

  it('removes jitter (dead zone) and follows real moves smoothly', () => {
    const samples: FaceSample[] = []
    for (let i = 0; i < 30; i++) samples.push(face(i / 3, 0.3 + (i % 2 ? 0.015 : -0.015)))
    for (let i = 30; i < 60; i++) samples.push(face(i / 3, 0.7))
    const tr = smoothTrack(samples)
    expect(tr.coverage).toBe(1)
    const early = tr.points.slice(2, 25).map((p) => p.x)
    expect(Math.max(...early) - Math.min(...early)).toBeLessThan(0.01)
    expect(tr.points[tr.points.length - 1].x).toBeGreaterThan(0.6)
    for (let i = 1; i < tr.points.length; i++) {
      const dt = tr.points[i].t - tr.points[i - 1].t
      expect(Math.abs(tr.points[i].x - tr.points[i - 1].x)).toBeLessThanOrEqual(0.6 * dt + 1e-3)
    }
  })

  it('holds the last face through short gaps and drifts to centre after long ones', () => {
    const s = [face(0, 0.2), face(0.33, 0.2), none(0.66), none(1), ...Array.from({ length: 20 }, (_, i) => none(1.33 + i / 3))]
    const tr = smoothTrack(s, { tau: 0.01, deadZone: 0 })
    expect(trackAt(tr.points, 1)!.x).toBeCloseTo(0.2, 1)
    expect(trackAt(tr.points, 7)!.x).toBeCloseTo(0.5, 1)
  })

  it('interpolates between keyframes and clamps at the ends', () => {
    const pts = [{ t: 0, x: 0, y: 0 }, { t: 1, x: 1, y: 1 }]
    expect(trackAt(pts, -1)).toEqual({ x: 0, y: 0 })
    expect(trackAt(pts, 2)).toEqual({ x: 1, y: 1 })
    expect(trackAt(pts, 0.5)!.x).toBeCloseTo(0.5)
    expect(trackAt([], 1)).toBeNull()
  })

  it('converts a subject centre into a crop focus that keeps it in the middle', () => {
    // 16:9 source into a 9:16 crop: visible width is 1080*(1080/1920)... subject at the left third.
    const f = focusForCenter(0.3, 0.5, 1920, 1080, 1080, 1920, 1)
    const s = Math.max(1080 / 1920, 1920 / 1080)
    const visW = 1080 / s
    const left = (1920 - visW) * f.x
    expect(left + visW / 2).toBeCloseTo(0.3 * 1920, 0)
    expect(focusForCenter(0.01, 0.5, 1920, 1080, 1080, 1920, 1).x).toBe(0)
    expect(focusForCenter(0.5, 0.5, 0, 0, 1080, 1920, 1)).toEqual({ x: 0.5, y: 0.5 })
  })

  it('prefers the face that continues the shot', () => {
    const a = { x: 0.2, y: 0.5, size: 0.3, score: 0.9 }
    const b = { x: 0.8, y: 0.5, size: 0.32, score: 0.9 }
    expect(pickFace([a, b], { x: 0.22, y: 0.5 })).toBe(a)
    expect(pickFace([a, b], null)).toBe(b)
    expect(pickFace([], null)).toBeNull()
  })
})
