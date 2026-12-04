// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas'
import { freeY, newItem } from '../defaults'
import { chartState, counterValue, drawMotionItems, itemActive, TEMPLATES } from '../templates'
import { formatNumber, graphemes, parseMarked } from '../text'
import { cutPoints, transitionPhase, drawLook, drawTransition } from '../look'
import { buildMotionPlan, drawMotionBase, drawMotionGraphics } from '../render'
import { setGradeGpu } from '../apply-grade'
import { DEFAULT_MOTION, TEMPLATE_KINDS, TRANSITION_KINDS, type MotionItem } from '../types'

type Ctx = CanvasRenderingContext2D

function render(items: MotionItem[], t: number, W = 270, H = 480): Buffer {
  const c = createCanvas(W, H)
  const ctx = c.getContext('2d') as SKRSContext2D
  ctx.fillStyle = '#336'
  ctx.fillRect(0, 0, W, H)
  drawMotionItems(ctx as unknown as Ctx, items, t, W, H)
  return Buffer.from(ctx.getImageData(0, 0, W, H).data)
}

const hash = (b: Buffer) => createHash('sha1').update(b).digest('hex')

const fixed = (kind: (typeof TEMPLATE_KINDS)[number]): MotionItem => ({ ...newItem(kind, 0), id: `t-${kind}` })

describe('motion templates', () => {
  it('ships ten template kinds, each with a renderer', () => {
    expect(TEMPLATE_KINDS.length).toBeGreaterThanOrEqual(10)
    for (const k of TEMPLATE_KINDS) expect(typeof TEMPLATES[k]).toBe('function')
  })

  for (const kind of TEMPLATE_KINDS) {
    it(`${kind}: deterministic per frame and visibly drawn`, () => {
      const item = fixed(kind)
      const blank = hash(render([], 1.2))
      for (const t of [0.1, 0.6, 1.2, item.duration - 0.1]) {
        const a = render([item], t)
        const b = render([{ ...item }], t)
        // Same input → byte-identical frame (no clocks, no randomness).
        expect(hash(a), `${kind}@${t}`).toBe(hash(b))
      }
      expect(hash(render([item], 1.2))).not.toBe(blank)
      // Outside its window nothing is drawn.
      expect(hash(render([item], item.duration + 0.5))).toBe(blank)
    })
  }

  it('renders the same picture at any resolution (lengths are relative to the frame)', () => {
    const item = fixed('title-card')
    const small = render([item], 1.5, 180, 320)
    const big = createCanvas(360, 640)
    const ctx = big.getContext('2d')
    ctx.fillStyle = '#336'
    ctx.fillRect(0, 0, 360, 640)
    drawMotionItems(ctx as unknown as Ctx, [item], 1.5, 360, 640)
    const down = createCanvas(180, 320)
    const dctx = down.getContext('2d')
    dctx.drawImage(big, 0, 0, 180, 320)
    const d = dctx.getImageData(0, 0, 180, 320).data
    let diff = 0
    for (let i = 0; i < d.length; i += 4) diff += Math.abs(d[i] - small[i])
    expect(diff / (d.length / 4)).toBeLessThan(12)
  })

  it('handles Bengali and Hindi text without splitting conjuncts', () => {
    expect(graphemes('ক্ষমা')).toEqual(['ক্ষ', 'মা'])
    expect(graphemes('क्षत्रिय').join('')).toBe('क्षत्रिय')
    expect(graphemes('क्षत्रिय')[0]).toBe('क्ष')
    const bn = { ...fixed('typewriter'), text: 'আমার সোনার বাংলা' }
    expect(hash(render([bn], 1))).toBe(hash(render([bn], 1)))
    const hi = { ...fixed('word-pop'), text: 'यह *सब कुछ* बदल देगा' }
    expect(hash(render([hi], 1))).not.toBe(hash(render([], 1)))
  })

  it('accent markup, counters and number formatting', () => {
    expect(parseMarked('the *one thing* now')).toEqual([
      { text: 'the', accent: false },
      { text: 'one', accent: true },
      { text: 'thing', accent: true },
      { text: 'now', accent: false },
    ])
    expect(formatNumber(1234567)).toBe('1,234,567')
    expect(formatNumber(1234567, 0, 'indian')).toBe('12,34,567')
    expect(formatNumber(1234567.5, 1, 'indian', 'bengali')).toBe('১২,৩৪,৫৬৭.৫')
    expect(formatNumber(42, 0, 'none', 'devanagari')).toBe('४२')
    expect(formatNumber(-3.14159, 2)).toBe('−3.14')
    const c = { ...fixed('counter'), value: 1000, from: 0, duration: 3 }
    expect(counterValue(c, 0)).toBe(0)
    expect(counterValue(c, 10)).toBe(1000)
    expect(counterValue(c, 0.5)).toBeGreaterThan(counterValue(c, 0.2))
  })

  it('chart race interpolates values and swaps ranks smoothly', () => {
    const series = [
      { label: 'A', values: [10, 10] },
      { label: 'B', values: [5, 20] },
    ]
    const start = chartState(series, 0, 10)
    expect(start[0].rank).toBe(0)
    expect(start[1].rank).toBe(1)
    const end = chartState(series, 10, 10)
    expect(end[1].rank).toBe(0)
    expect(end[1].value).toBe(20)
    const mid = chartState(series, 4.25, 10)
    expect(mid[1].rank).toBeGreaterThan(0)
    expect(mid[1].rank).toBeLessThan(1)
  })

  it('item windows and cut transitions', () => {
    const it0 = { ...fixed('callout'), start: 2, duration: 1 }
    expect(itemActive(it0, 1.99)).toBe(false)
    expect(itemActive(it0, 2)).toBe(true)
    expect(itemActive(it0, 3)).toBe(false)
    const cuts = cutPoints([
      { start: 0, end: 2 },
      { start: 5, end: 6 },
      { start: 8, end: 9 },
    ])
    expect(cuts).toEqual([2, 3])
    expect(transitionPhase(2, cuts, 0.4)).toBe(0)
    expect(transitionPhase(1.9, cuts, 0.4)).toBeCloseTo(-0.5, 5)
    expect(transitionPhase(2.5, cuts, 0.4)).toBeNull()
    // Every transition and the full look render deterministically.
    for (const kind of TRANSITION_KINDS) {
      const draw = () => {
        const c = createCanvas(120, 200)
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#884'
        ctx.fillRect(0, 0, 120, 200)
        drawTransition(ctx as unknown as Ctx, kind, -0.3, 120, 200, 17)
        drawLook(ctx as unknown as Ctx, { transition: { kind, duration: 0.3 }, vignette: 0.5, grain: 0.5, letterbox: 0.1, wash: 'rgba(0,200,255,0.1)', scanlines: 0.4 }, 120, 200, 1.234)
        return hash(Buffer.from(ctx.getImageData(0, 0, 120, 200).data))
      }
      expect(draw(), kind).toBe(draw())
    }
  })

  it('the motion plan composes grade + look + graphics identically on repeat', () => {
    setGradeGpu(false)
    const plan = buildMotionPlan(
      {
        ...DEFAULT_MOTION,
        items: [fixed('lower-third'), fixed('stat-card')],
        grade: { ...DEFAULT_MOTION.grade, saturation: 0.2, exposure: 0.3 },
        look: { ...DEFAULT_MOTION.look, vignette: 0.4, transition: { kind: 'flash', duration: 0.4 } },
      },
      [
        { start: 0, end: 1 },
        { start: 2, end: 5 },
      ],
    )!
    expect(plan.cuts).toEqual([1])
    const frame = (t: number) => {
      const c = createCanvas(180, 320)
      const ctx = c.getContext('2d')
      const g = ctx.createLinearGradient(0, 0, 180, 320)
      g.addColorStop(0, '#e33')
      g.addColorStop(1, '#3e3')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, 180, 320)
      drawMotionBase(ctx as unknown as Ctx, plan, t, 180, 320)
      drawMotionGraphics(ctx as unknown as Ctx, plan, t, 180, 320)
      return hash(Buffer.from(ctx.getImageData(0, 0, 180, 320).data))
    }
    for (const t of [0.95, 1, 1.5, 2.7]) expect(frame(t)).toBe(frame(t))
    expect(frame(1)).not.toBe(frame(1.5))
    expect(buildMotionPlan(DEFAULT_MOTION, [])).toBeUndefined()
  })
})

describe('placing a new graphic', () => {
  it('keeps its own spot when nothing else is showing', () => {
    expect(freeY([], 'word-pop', 2, 3)).toBe(0.45)
  })
  it('moves off a graphic already on screen at that time, but not off one that has ended', () => {
    const title = newItem('title-card', 0, undefined, undefined, { y: 0.42, duration: 4 })
    const y = freeY([title], 'word-pop', 2, 3)
    expect(Math.abs(y - 0.42)).toBeGreaterThanOrEqual(0.18)
    expect(freeY([title], 'word-pop', 5, 3)).toBe(0.45)
  })
  it('chapter bars never move', () => {
    const title = newItem('title-card', 0)
    expect(freeY([title], 'progress-steps', 0, 10, 0.05)).toBe(0.05)
  })
})
