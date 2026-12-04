import { describe, expect, it } from 'vitest'
import { drawSubline, wrapLines } from '../subline'
import { DEFAULT_BRAND } from '../../captions/types'
import { getPreset, DEFAULT_STYLE_ID } from '../../captions/presets'

const measure = (s: string) => Array.from(s).length * 10

describe('wrapLines', () => {
  it('keeps short text on one line', () => {
    expect(wrapLines('Hola mundo', 200, measure)).toEqual(['Hola mundo'])
  })
  it('wraps greedily and caps lines with an ellipsis', () => {
    const lines = wrapLines('uno dos tres cuatro cinco seis siete ocho nueve diez', 120, measure)
    expect(lines.length).toBe(2)
    expect(lines.every((l) => measure(l.replace('…', '')) <= 120)).toBe(true)
    expect(lines[1].endsWith('…')).toBe(true)
  })
  it('wraps unspaced scripts by character', () => {
    const lines = wrapLines('这是一个很长的中文句子需要换行', 60, measure, 3)
    expect(lines[0]).toBe('这是一个很长')
    expect(lines.length).toBe(3)
  })
})

describe('drawSubline', () => {
  const xs = (positionX?: number) => {
    const calls: number[] = []
    const noop = () => undefined
    const ctx = {
      save: noop, restore: noop, beginPath: noop, moveTo: noop, arcTo: noop, closePath: noop, fill: noop,
      measureText: (s: string) => ({ width: Array.from(s).length * 10 }),
      fillText: (_t: string, x: number) => calls.push(x),
      font: '', fillStyle: '', textAlign: 'center', textBaseline: 'middle',
    } as unknown as CanvasRenderingContext2D
    drawSubline(ctx, {
      cues: [{ start: 0, end: 2, text: 'Hola' }],
      time: 1,
      style: getPreset(DEFAULT_STYLE_ID),
      brand: { ...DEFAULT_BRAND, safeZone: 'none', positionX },
      width: 1080,
      height: 1920,
    })
    return calls[0]
  }
  it('centres by default and follows the caption block horizontally', () => {
    const centre = xs()
    expect(centre).toBeCloseTo(540, 0)
    expect(xs(0.3)).toBeLessThan(centre)
    expect(xs(0.7)).toBeGreaterThan(centre)
    expect(xs(0.3)).toBeCloseTo(0.3 * 1080, 0)
  })
})
