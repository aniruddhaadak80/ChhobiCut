import { describe, expect, it } from 'vitest'
import { FONT_CHOICES, PRESETS, STYLE_CATEGORIES, getPreset, searchStyles } from '../captions/presets'
import { DEFAULT_BRAND, type CaptionStyle } from '../captions/types'
import { DEFAULT_OVERLAYS, hasOverlays, resolveOverlays, type Overlays } from '../captions/overlays'
import { buildPages, drawCaptions } from './captions'
import { drawOverlays, stickerMotion, stickerVisible } from './overlays'

const words = ['This', 'is', 'how', 'you', 'grow', 'money', 'fast'].map((text, i) => ({
  id: `w${i}`,
  text,
  start: i * 0.4,
  end: i * 0.4 + 0.35,
}))

interface Call {
  op: string
  text?: string
  fill?: unknown
  x?: number
  y?: number
  w?: number
  filter?: unknown
  alpha?: unknown
}

/** 2D context stub that records draw calls with the state they were made in. */
function mockCtx() {
  const calls: Call[] = []
  const state: Record<string, unknown> = { filter: 'none', globalAlpha: 1 }
  const stack: Record<string, unknown>[] = []
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      switch (prop) {
        case 'fillText':
          return (text: string, x: number, y: number) => calls.push({ op: 'fillText', text, x, y, fill: target.fillStyle, filter: target.filter, alpha: target.globalAlpha })
        case 'strokeText':
          return (text: string) => calls.push({ op: 'strokeText', text })
        case 'fillRect':
          return (x: number, y: number, w: number) => calls.push({ op: 'fillRect', x, y, w, fill: target.fillStyle })
        case 'fill':
          return () => calls.push({ op: 'fill', fill: target.fillStyle })
        case 'measureText':
          return (text: string) => ({ width: text.length * 20 })
        case 'createLinearGradient':
          return () => {
            const g = { stops: [] as [number, string][], addColorStop: (o: number, c: string) => g.stops.push([o, c]) }
            return g
          }
        case 'save':
          return () => stack.push({ ...target })
        case 'restore':
          return () => {
            const s = stack.pop()
            if (s) Object.assign(target, s)
          }
      }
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

const draw = (style: CaptionStyle, time: number, extra: Partial<Parameters<typeof drawCaptions>[1]> = {}) => {
  const pages = buildPages(words, style)
  const { ctx, calls } = mockCtx()
  const bounds = drawCaptions(ctx, { pages, time, style, brand: DEFAULT_BRAND, width: 1080, height: 1920, ...extra })
  return { calls, bounds, texts: calls.filter((c) => c.op === 'fillText').map((c) => c.text) }
}

describe('v3 presets', () => {
  it('ships 30+ presets with unique ids, a category and search tags', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(30)
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length)
    for (const p of PRESETS) {
      expect(STYLE_CATEGORIES, p.id).toContain(p.category)
      expect(p.tags?.length, p.id).toBeGreaterThan(0)
    }
  })

  it('only uses fonts the app bundles (so the export worker can load them)', () => {
    for (const p of PRESETS) expect(FONT_CHOICES as readonly string[], p.id).toContain(p.font.family)
  })

  it('covers every word and page animation', () => {
    const word = new Set(PRESETS.map((p) => p.animation.word))
    for (const a of ['pop', 'bounce', 'box', 'sweep', 'reveal', 'glow', 'underline', 'typewriter', 'slide', 'blur', 'highlighter', 'stamp', 'wave', 'fill', 'shake'])
      expect(word, a).toContain(a)
    const page = new Set(PRESETS.map((p) => p.animation.page))
    for (const a of ['pop', 'slide', 'fade', 'zoom', 'blur', 'drop', 'flip']) expect(page, a).toContain(a)
  })

  it('every preset renders at many times without throwing, and never draws NaN', () => {
    for (const style of PRESETS) {
      for (const time of [0, 0.05, 0.21, 0.5, 1.7, 2.6, 2.9]) {
        for (const settled of [false, true]) {
          const { calls } = draw(style, time, { settled })
          for (const c of calls) {
            if (c.x !== undefined) expect(Number.isFinite(c.x), `${style.id}@${time}`).toBe(true)
            if (c.y !== undefined) expect(Number.isFinite(c.y), `${style.id}@${time}`).toBe(true)
          }
        }
      }
    }
  })

  it('searches by name, tag and category, and filters favourites', () => {
    expect(searchStyles(PRESETS, 'mrbeast').map((s) => s.id)).toEqual(expect.arrayContaining(['beast', 'beast-3d']))
    expect(searchStyles(PRESETS, 'KARAOKE').every((s) => /karaoke/i.test([s.name, s.tagline, s.category, ...(s.tags ?? [])].join(' ')))).toBe(true)
    expect(searchStyles(PRESETS, '', { category: 'neon' }).every((s) => s.category === 'neon')).toBe(true)
    expect(searchStyles(PRESETS, '', { category: 'favorites', favorites: new Set(['wave', 'cinema']) }).map((s) => s.id).sort()).toEqual(['cinema', 'wave'])
    expect(searchStyles(PRESETS, 'zzzz-no-match')).toEqual([])
    expect(searchStyles(PRESETS, 'box green').map((s) => s.id)).toContain('hormozi-box')
  })
})

describe('v3 renderer features', () => {
  it('typewriter types the active word letter by letter and hides unspoken words', () => {
    const style = getPreset('typewriter')
    const mid = draw(style, 0.4 * 2 + 0.06).texts // "how" just started
    expect(mid).toContain('This')
    expect(mid).not.toContain('you')
    expect(mid.some((t) => t !== undefined && 'how'.startsWith(t) && t.length < 3)).toBe(true)
    expect(draw(style, 0.4 * 2 + 0.06, { settled: true }).texts).toContain('how')
  })

  it('slide and blur hide unspoken words; blur filters the incoming word', () => {
    for (const id of ['slide-in', 'dreamy']) expect(draw(getPreset(id), 0.05).texts).not.toContain('how')
    const blur = draw(getPreset('dreamy'), 0.82).calls.find((c) => c.op === 'fillText' && c.text === 'how')
    expect(String(blur?.filter)).toMatch(/blur\(/)
  })

  it('karaoke fill and highlighter paint a box behind the active word', () => {
    for (const id of ['karaoke-box', 'marker']) {
      const style = getPreset(id)
      const fills = draw(style, 0.5).calls.filter((c) => c.op === 'fill' && c.fill === style.colors.box)
      expect(fills.length, id).toBeGreaterThan(0)
    }
  })

  it('gradient presets fill words with a gradient', () => {
    const { calls } = draw(getPreset('sunset'), 0.5)
    const grad = calls.find((c) => c.op === 'fillText' && typeof c.fill === 'object')
    expect((grad?.fill as { stops: unknown[] }).stops).toHaveLength(2)
  })

  it('3D extrusion draws stacked copies behind the word', () => {
    const style = getPreset('retro-3d')
    const { calls } = draw(style, 0.5, { settled: true })
    const extr = calls.filter((c) => c.op === 'fillText' && c.fill === style.colors.extrude?.color)
    expect(extr.length).toBeGreaterThan(4)
  })

  it('per-word colour beats active and emphasis colours; per-word scale widens the layout', () => {
    const style = getPreset('hormozi')
    const meta = { w1: { color: '#123456' }, w5: { color: '#abcdef' } }
    const { calls } = draw(style, 0.45, { meta })
    expect(calls.find((c) => c.op === 'fillText' && c.text === 'IS')?.fill).toBe('#123456')
    const plain = draw(style, 0.05).bounds!
    const big = draw(style, 0.05, { meta: { w0: { scale: 1.8 } } }).bounds!
    expect(big.w).toBeGreaterThan(plain.w)
  })

  it('returns the caption block bounds and honours a horizontal position', () => {
    const style = getPreset('hormozi')
    const centred = draw(style, 0.5).bounds!
    expect(centred.w).toBeGreaterThan(0)
    expect(centred.h).toBeGreaterThan(0)
    const left = draw(style, 0.5, { brand: { ...DEFAULT_BRAND, positionX: 0.1 } }).bounds!
    expect(left.cx).toBeLessThan(centred.cx)
    // Clamped inside the safe area: the block never leaves the frame.
    expect(left.x).toBeGreaterThanOrEqual(0)
    expect(draw(style, 99).bounds).toBeNull()
  })

  it('emoji animations stay deterministic for the same time', () => {
    const style = getPreset('wave')
    const a = draw(style, 1.9).calls.filter((c) => c.op === 'fillText')
    const b = draw(style, 1.9).calls.filter((c) => c.op === 'fillText')
    expect(a).toEqual(b)
  })
})

describe('overlays', () => {
  const style = getPreset('hormozi')
  const run = (overlays: Overlays, time: number, progress = 0.5) => {
    const { ctx, calls } = mockCtx()
    drawOverlays(ctx, { overlays, time, progress, style, brand: DEFAULT_BRAND, width: 1080, height: 1920 })
    return calls
  }

  it('fills defaults for old projects and detects when there is something to draw', () => {
    expect(resolveOverlays(undefined)).toEqual(DEFAULT_OVERLAYS)
    expect(hasOverlays(undefined)).toBe(false)
    expect(hasOverlays({ ...DEFAULT_OVERLAYS, title: { ...DEFAULT_OVERLAYS.title, enabled: true, text: '  ' } })).toBe(false)
    expect(hasOverlays({ ...DEFAULT_OVERLAYS, progress: { ...DEFAULT_OVERLAYS.progress, enabled: true } })).toBe(true)
  })

  it('draws the progress bar proportional to progress', () => {
    const o = resolveOverlays({ progress: { ...DEFAULT_OVERLAYS.progress, enabled: true, track: '' } })
    const bar = run(o, 1, 0.25).find((c) => c.op === 'fillRect')
    expect(bar?.w).toBeCloseTo(1080 * 0.25)
  })

  it('shows stickers only inside their window, and the title only for its duration', () => {
    const sticker = { id: 's', content: '🔥', x: 0.5, y: 0.3, size: 0.1, start: 1, end: 2, animation: 'bounce' as const }
    const o = resolveOverlays({ stickers: [sticker], title: { ...DEFAULT_OVERLAYS.title, enabled: true, text: 'Hello', duration: 3 } })
    expect(run(o, 0.5).map((c) => c.text).filter(Boolean)).toEqual(['Hello'])
    expect(run(o, 1.5).map((c) => c.text).filter(Boolean)).toEqual(['🔥', 'Hello'])
    expect(run(o, 4).filter((c) => c.text)).toEqual([])
    expect(stickerVisible(sticker, 2)).toBe(false)
    expect(stickerVisible({ ...sticker, end: null }, 99)).toBe(true)
  })

  it('sticker motion is deterministic and settles to full size', () => {
    const s = { id: 's', content: '🚀', x: 0.5, y: 0.5, size: 0.1, start: 0, end: null, animation: 'spin' as const }
    expect(stickerMotion(s, 1.234)).toEqual(stickerMotion(s, 1.234))
    expect(stickerMotion(s, 0, true).scale).toBeCloseTo(1)
    expect(stickerMotion(s, 0).alpha).toBe(0)
  })
})
