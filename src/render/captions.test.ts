import { describe, expect, it } from 'vitest'
import { PRESETS, getPreset } from '../captions/presets'
import { DEFAULT_BRAND } from '../captions/types'
import { buildPages, drawCaptions, findPage } from './captions'
import { outputSize } from './frame'

const words = ['This', 'is', 'how', 'you', 'grow', 'money', 'fast'].map((text, i) => ({
  id: `w${i}`,
  text,
  start: i * 0.4,
  end: i * 0.4 + 0.35,
}))

/** Minimal 2D context that records text draws. */
function mockCtx() {
  const calls: { text: string; fill: unknown }[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'fillText') return (text: string) => calls.push({ text, fill: target.fillStyle })
      if (prop === 'measureText') return (text: string) => ({ width: text.length * 20 })
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => undefined })
      if (prop in target) return target[prop]
      return () => undefined
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

describe('caption renderer', () => {
  it('ships at least 12 presets with unique ids', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(12)
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length)
  })

  it('groups pages by style line rules', () => {
    const pages = buildPages(words, getPreset('hormozi'))
    expect(pages.every((p) => p.words.length <= 3)).toBe(true)
    const punch = buildPages(words, getPreset('punch'))
    expect(punch.every((p) => p.words.length === 1)).toBe(true)
  })

  it('finds the visible page and holds over short gaps', () => {
    const pages = buildPages(words, getPreset('hormozi'))
    expect(findPage(pages, -1)).toBeNull()
    expect(findPage(pages, 0.1)?.index).toBe(0)
    expect(findPage(pages, 99)).toBeNull()
  })

  it('draws the active word in the active colour', () => {
    const style = getPreset('hormozi')
    const pages = buildPages(words, style)
    const { ctx, calls } = mockCtx()
    drawCaptions(ctx, { pages, time: 0.45, style, brand: DEFAULT_BRAND, width: 1080, height: 1920 })
    const is = calls.find((c) => c.text === 'IS')
    expect(is?.fill).toBe(style.colors.active)
    expect(calls.find((c) => c.text === 'THIS')?.fill).toBe(style.colors.text)
  })

  it('reveal style hides unspoken words', () => {
    const style = getPreset('storyteller')
    const pages = buildPages(words, style)
    const { ctx, calls } = mockCtx()
    drawCaptions(ctx, { pages, time: 0.05, style, brand: DEFAULT_BRAND, width: 1080, height: 1920 })
    expect(calls.map((c) => c.text)).toContain('This')
    expect(calls.map((c) => c.text)).not.toContain('how')
  })

  it('every preset renders without throwing', () => {
    for (const style of PRESETS) {
      const pages = buildPages(words, style)
      const { ctx, calls } = mockCtx()
      drawCaptions(ctx, { pages, time: 1.7, style, brand: DEFAULT_BRAND, width: 1920, height: 1080 })
      expect(calls.length).toBeGreaterThan(0)
    }
  })

  it('computes even output sizes', () => {
    expect(outputSize('9:16', 1920, 1080)).toEqual({ width: 1080, height: 1920 })
    expect(outputSize('16:9', 1080, 1920, 720)).toEqual({ width: 1280, height: 720 })
    expect(outputSize('original', 641, 361, 720).width % 2).toBe(0)
  })
})
