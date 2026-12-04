import { describe, expect, it } from 'vitest'
import { applyLutToPixels, bakeGrade, detectLog, frameStats, gradeKey, linearToDisplay, logToLinear, makeCurve } from '../grade'
import { packLut, parseCube } from '../lut'
import { DEFAULT_GRADE, gradeIsIdentity, LOG_PROFILES, type Grade } from '../types'
import { chroma, histogram, luma, waveformGrid } from '../scopes'

const grade = (p: Partial<Grade>): Grade => ({ ...DEFAULT_GRADE, ...p })

describe('grade bake', () => {
  it('the default grade bakes to an identity LUT and is skipped', () => {
    expect(gradeIsIdentity(DEFAULT_GRADE)).toBe(true)
    const lut = bakeGrade(DEFAULT_GRADE, 9)
    for (let i = 0, k = 0; k < 9 ** 3; k++, i += 3) {
      const r = k % 9
      const g = Math.floor(k / 9) % 9
      const b = Math.floor(k / 81)
      expect(lut.data[i]).toBeCloseTo(r / 8, 5)
      expect(lut.data[i + 1]).toBeCloseTo(g / 8, 5)
      expect(lut.data[i + 2]).toBeCloseTo(b / 8, 5)
    }
  })

  it('is deterministic and keyed by value', () => {
    const g = grade({ exposure: 0.4, saturation: 0.3, lift: { x: 0.2, y: -0.1, l: 0.02 } })
    expect(Array.from(bakeGrade(g, 9).data)).toEqual(Array.from(bakeGrade({ ...g }, 9).data))
    expect(gradeKey(g)).toBe(gradeKey({ ...g }))
    expect(gradeKey(g)).not.toBe(gradeKey({ ...g, exposure: 0.5 }))
  })

  it('saturation 0 makes greys, exposure brightens, warm temperature lifts red over blue', () => {
    const px = new Uint8ClampedArray([200, 60, 30, 255, 40, 120, 220, 255])
    const mono = new Uint8ClampedArray(px)
    applyLutToPixels(mono, bakeGrade(grade({ saturation: 0 })))
    expect(Math.abs(mono[0] - mono[1])).toBeLessThanOrEqual(2)
    expect(Math.abs(mono[1] - mono[2])).toBeLessThanOrEqual(2)
    const bright = new Uint8ClampedArray([100, 100, 100, 255])
    applyLutToPixels(bright, bakeGrade(grade({ exposure: 1 })))
    expect(bright[0]).toBeGreaterThan(125)
    const warm = new Uint8ClampedArray([128, 128, 128, 255])
    applyLutToPixels(warm, bakeGrade(grade({ temperature: 1 })))
    expect(warm[0]).toBeGreaterThan(warm[2] + 20)
  })

  it('applies an imported LUT at the chosen strength', () => {
    const lines = ['LUT_3D_SIZE 2']
    for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${1 - r} ${1 - g} ${1 - b}`)
    const invert = packLut(parseCube(lines.join('\n')), 'invert')
    const full = new Uint8ClampedArray([255, 0, 64, 255])
    applyLutToPixels(full, bakeGrade(grade({ lut: invert, lutStrength: 1 })))
    expect(full[0]).toBeLessThanOrEqual(2)
    expect(full[1]).toBeGreaterThanOrEqual(253)
    const half = new Uint8ClampedArray([255, 0, 64, 255])
    applyLutToPixels(half, bakeGrade(grade({ lut: invert, lutStrength: 0.5 })))
    expect(half[0]).toBeGreaterThan(120)
    expect(half[0]).toBeLessThan(135)
  })

  it('curves: monotone cubic through the points', () => {
    const f = makeCurve([
      [0, 0],
      [0.5, 0.7],
      [1, 1],
    ])
    expect(f(0.5)).toBeCloseTo(0.7, 5)
    let prev = -1
    for (let x = 0; x <= 1; x += 0.01) {
      const y = f(x)
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9)
      prev = y
    }
    expect(makeCurve([])(0.3)).toBe(0.3)
  })
})

describe('camera log', () => {
  it('every log curve is monotone and puts its published mid grey near 0.18 linear', () => {
    const grey: Record<string, number> = { slog3: 420 / 1023, clog3: 0.343389, vlog: 0.423, logc3: 0.391, flog: 0.4598, dlog: 0.39 }
    for (const p of LOG_PROFILES) {
      if (p === 'none') continue
      let prev = -Infinity
      for (let v = 0; v <= 1; v += 0.02) {
        const x = logToLinear(p, v)
        expect(x, p).toBeGreaterThanOrEqual(prev)
        prev = x
      }
      if (grey[p]) expect(logToLinear(p, grey[p]), p).toBeCloseTo(0.18, 1)
    }
    expect(linearToDisplay(0)).toBe(0)
    expect(linearToDisplay(10)).toBeLessThanOrEqual(1)
  })

  it('detects flat log-like frames and leaves normal footage alone', () => {
    const frame = (lo: number, hi: number, sat: number) => {
      const px = new Uint8ClampedArray(64 * 64 * 4)
      for (let i = 0; i < 64 * 64; i++) {
        const v = lo + ((hi - lo) * (i % 64)) / 63
        px[i * 4] = v + sat
        px[i * 4 + 1] = v
        px[i * 4 + 2] = v - sat
        px[i * 4 + 3] = 255
      }
      return frameStats(px)
    }
    const flat = detectLog([frame(40, 170, 6), frame(45, 175, 8)])
    expect(flat.isLog).toBe(true)
    expect(flat.profile).toBe('generic')
    const normal = detectLog([frame(0, 255, 60), frame(5, 250, 50)])
    expect(normal.isLog).toBe(false)
    expect(detectLog([], 'A001_SLOG3_clip.mp4').profile).toBe('slog3')
    expect(detectLog([frame(40, 170, 6)], 'C0012_VLOG.MOV').profile).toBe('vlog')
  })
})

describe('scopes maths', () => {
  it('histogram, waveform and vectorscope coordinates', () => {
    const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255, 0, 0, 0, 255])
    const h = histogram(px)
    expect(h.r[255]).toBe(1)
    expect(h.b[255]).toBe(1)
    expect(h.l[128]).toBe(1)
    const g = waveformGrid(px, 2, 2, 4)
    expect(g.reduce((a, b) => a + b, 0)).toBe(4)
    const [cb, cr] = chroma(1, 0, 0)
    expect(cr).toBeCloseTo(0.5, 5)
    expect(cb).toBeLessThan(0)
    const [gb, gr] = chroma(0.5, 0.5, 0.5)
    expect(Math.abs(gb) + Math.abs(gr)).toBeLessThan(1e-9)
    expect(luma(1, 1, 1)).toBeCloseTo(1, 9)
  })
})
