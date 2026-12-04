import { describe, expect, it } from 'vitest'
import { clipActive, clipClock, editedAt, kenBurns, pipRect, splitRects, transitionState } from './timing'
import { activeBroll, drawBroll, type BrollFrameSource } from './render'
import { suggestBroll, cueScore } from './suggest'
import { kindOf, newClip, type Broll } from './types'
import { buildPlan, planBroll } from '../export'
import { composeFrame } from '../export/render-plan'
import { createProject } from '../state/project'
import { DEFAULT_EXPORT } from '../export/presets'
import type { EditorWord } from '../timeline/edit'

const kept = [
  { start: 0, end: 2 },
  { start: 4, end: 10 },
]

describe('B-roll timing', () => {
  it('maps source time to the edited timeline, clamped inside cuts', () => {
    expect(editedAt(1, kept)).toBe(1)
    expect(editedAt(3, kept)).toBe(2)
    expect(editedAt(5, kept)).toBe(3)
    expect(editedAt(20, kept)).toBe(8)
    expect(editedAt(3, [])).toBe(3)
  })
  it('clip clock runs on the edited timeline so clips play straight through cuts', () => {
    const c = newClip({ id: 'c', start: 1, end: 6 })
    expect(clipClock(c, 1, kept)).toEqual({ local: 0, length: 3 })
    expect(clipClock(c, 4.5, kept).local).toBeCloseTo(1.5)
    expect(clipActive(c, 0.99)).toBe(false)
    expect(clipActive(c, 1)).toBe(true)
    expect(clipActive(c, 6)).toBe(false)
  })
  it('transitions: cut is instant, fade ramps alpha, zoom also scales', () => {
    const cut = newClip({ id: 'a', start: 0, end: 3, transition: 'cut' })
    expect(transitionState(cut, 0, 3)).toEqual({ alpha: 1, scale: 1 })
    const fade = { ...cut, transition: 'fade' as const }
    expect(transitionState(fade, 0, 3).alpha).toBe(0)
    expect(transitionState(fade, 1.5, 3)).toEqual({ alpha: 1, scale: 1 })
    expect(transitionState(fade, 2.99, 3).alpha).toBeLessThan(0.1)
    const zoom = { ...cut, transition: 'zoom' as const }
    expect(transitionState(zoom, 0.05, 3).scale).toBeGreaterThan(1.05)
    expect(transitionState(zoom, 1.5, 3).scale).toBe(1)
  })
  it('Ken Burns is deterministic per clip and moves over time', () => {
    const c = newClip({ id: 'kb-1', start: 0, end: 3 })
    expect(kenBurns(c, 0.3)).toEqual(kenBurns(c, 0.3))
    const a = kenBurns(c, 0)
    const b = kenBurns(c, 1)
    expect(a.zoom).not.toBe(b.zoom)
    expect(Math.min(a.zoom, b.zoom)).toBeGreaterThanOrEqual(1)
  })
  it('PiP stays inside the frame and keeps the media aspect', () => {
    const c = newClip({ id: 'p', start: 0, end: 1, x: 0.99, y: 0.99, w: 0.5 })
    const r = pipRect(c, 1080, 1920, 16 / 9)
    expect(r.w / r.h).toBeCloseTo(16 / 9)
    expect(r.x + r.w).toBeLessThanOrEqual(1080)
    expect(r.y + r.h).toBeLessThanOrEqual(1920)
  })
  it('split is top/bottom on portrait and left/right on landscape', () => {
    expect(splitRects(1080, 1920)).toEqual({ broll: { x: 0, y: 0, w: 1080, h: 960 }, speaker: { x: 0, y: 960, w: 1080, h: 960 } })
    expect(splitRects(1920, 1080).speaker.x).toBe(960)
  })
  it('classifies files', () => {
    expect(kindOf({ type: 'image/gif', name: 'a.gif' })).toBe('gif')
    expect(kindOf({ type: 'image/jpeg', name: 'a.jpg' })).toBe('image')
    expect(kindOf({ type: '', name: 'clip.MOV' })).toBe('video')
    expect(kindOf({ type: 'audio/mpeg', name: 'a.mp3' })).toBeNull()
  })
})

const words = (texts: string, step = 0.5): EditorWord[] =>
  texts.split(' ').map((text, i) => ({ id: `w${i}`, text, start: i * step, end: i * step + step * 0.9, confidence: 1, isFiller: false }))

describe('Suggest B-roll', () => {
  it('prefers emphasised words, names and content words over function words', () => {
    const ws = words('so I went to the Himalayas with my camera and it was absolutely incredible')
    expect(cueScore(ws[1], ws[0])).toBe(0)
    expect(cueScore(ws[5], ws[4])).toBeGreaterThan(cueScore(ws[8], ws[7]))
    expect(cueScore(ws[8], ws[7], { emphasis: true })).toBeGreaterThan(cueScore(ws[5], ws[4]))
  })
  it('spaces slots out, skips cut words and existing clips, and caps the count', () => {
    const ws = words('Himalayas mountains glacier sunrise monastery camera village festival market spices teacher journey', 1)
    ws[0].cut = true
    const s = suggestBroll(ws, {}, { duration: 12, spacing: 4, existing: [{ start: 8, end: 10 }] })
    expect(s.length).toBeGreaterThan(0)
    expect(s.map((x) => x.keyword)).not.toContain('Himalayas')
    for (let i = 1; i < s.length; i++) expect(s[i].start - s[i - 1].start).toBeGreaterThanOrEqual(4)
    expect(s.every((x) => x.end <= 12)).toBe(true)
    expect(s.every((x) => x.end < 8 - 2 || x.start > 10 + 2)).toBe(true)
    expect(suggestBroll(ws, {}, { duration: 12, max: 1 }).length).toBe(1)
  })
  it('works on Bengali and Hindi words', () => {
    const bn = words('আমি কলকাতার রসগোল্লা খুব ভালোবাসি', 1)
    expect(suggestBroll(bn, {}, { duration: 5, spacing: 1 }).length).toBeGreaterThan(0)
    expect(cueScore(bn[0], null)).toBe(0)
    const hi = words('मैं दिल्ली में रहता हूँ', 1)
    expect(suggestBroll(hi, {}, { duration: 5, spacing: 1 }).map((x) => x.keyword)).toContain('दिल्ली')
  })
})

type Call = [string, ...unknown[]]
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = { globalAlpha: 1 }
  const ctx = new Proxy(state, {
    get(t, k: string) {
      if (k in t) return t[k]
      return (...a: unknown[]) => {
        calls.push([k, ...a])
      }
    },
    set(t, k: string, v) {
      t[k] = v
      if (k === 'globalAlpha') calls.push(['alpha', v])
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const IMG = { width: 400, height: 300 } as unknown as CanvasImageSource
const frames: BrollFrameSource = { frame: () => ({ image: IMG, width: 400, height: 300 }) }

const broll = (over: Partial<Parameters<typeof newClip>[0]> = {}): Broll => ({
  assets: [{ id: 'img', name: 'a.png', kind: 'image', mime: 'image/png', width: 400, height: 300, duration: 0 }],
  clips: [newClip({ id: 'c1', assetId: 'img', start: 1, end: 3, transition: 'cut', kenBurns: false, ...over }), newClip({ id: 'ph', start: 0, end: 5 })],
})

describe('drawBroll', () => {
  const base = { frames, kept: [{ start: 0, end: 10 }], width: 1080, height: 1920, video: null, srcW: 0, srcH: 0, reframe: { aspect: '9:16' as const, fit: 'fill' as const, x: 0.5, y: 0.5, zoom: 1 } }
  it('skips placeholders and inactive clips', () => {
    expect(activeBroll(broll(), 0.5)).toEqual([])
    expect(activeBroll(broll(), 2).map((x) => x.clip.id)).toEqual(['c1'])
    const { ctx, calls } = recorder()
    drawBroll(ctx, { ...base, broll: broll(), time: 0.5 })
    expect(calls.filter((c) => c[0] === 'drawImage')).toEqual([])
  })
  it('full screen covers the frame', () => {
    const { ctx, calls } = recorder()
    drawBroll(ctx, { ...base, broll: broll(), time: 2 })
    const d = calls.find((c) => c[0] === 'drawImage')!
    const [, , x, y, w, h] = d as [string, unknown, number, number, number, number]
    expect(w).toBeGreaterThanOrEqual(1080)
    expect(h).toBeGreaterThanOrEqual(1920)
    expect(x).toBeLessThanOrEqual(0)
    expect(y).toBeLessThanOrEqual(0)
  })
  it('PiP draws a framed window, split also redraws the speaker half', () => {
    const pip = recorder()
    drawBroll(pip.ctx, { ...base, broll: broll({ mode: 'pip', w: 0.4 }), time: 2 })
    expect(pip.calls.some((c) => c[0] === 'roundRect')).toBe(true)
    const img = pip.calls.find((c) => c[0] === 'drawImage') as [string, unknown, number, number, number, number]
    expect(img[4]).toBeLessThan(1080)
    const split = recorder()
    drawBroll(split.ctx, { ...base, broll: broll({ mode: 'split' }), time: 2 })
    // speaker half: black fill from drawVideoFrame inside the clip
    expect(split.calls.some((c) => c[0] === 'fillRect')).toBe(true)
  })
  it('fade sets the opacity from the transition', () => {
    const { ctx, calls } = recorder()
    drawBroll(ctx, { ...base, broll: broll({ transition: 'fade' }), time: 1.05 })
    const a = calls.filter((c) => c[0] === 'alpha').map((c) => c[1] as number)
    expect(a.some((x) => x > 0 && x < 0.6)).toBe(true)
  })
})

describe('export plan', () => {
  const project = () => {
    const p = createProject({ name: 'v.mp4', type: 'video/mp4', size: 1, width: 1920, height: 1080, duration: 10 })
    p.broll = broll()
    return p
  }
  it('keeps clips with media only, and none in the transparent overlay export', () => {
    const b = planBroll(project())!
    expect(b.clips.map((c) => c.id)).toEqual(['c1'])
    expect(b.assets.map((a) => a.id)).toEqual(['img'])
    expect(planBroll({ broll: { assets: [], clips: [newClip({ id: 'x', start: 0, end: 1 })] } })).toBeUndefined()
    expect(buildPlan(project(), DEFAULT_EXPORT).broll?.clips.length).toBe(1)
    expect(buildPlan(project(), { ...DEFAULT_EXPORT, format: 'webm-overlay' }).broll).toBeUndefined()
  })
  it('composeFrame draws B-roll between the video and the captions', () => {
    const plan = { ...buildPlan(project(), DEFAULT_EXPORT), captions: false }
    const { ctx, calls } = recorder()
    composeFrame(ctx, plan, null, 0, 0, 2, frames)
    expect(calls.some((c) => c[0] === 'drawImage' && c[1] === IMG)).toBe(true)
    const none = recorder()
    composeFrame(none.ctx, plan, null, 0, 0, 2, null)
    expect(none.calls.some((c) => c[0] === 'drawImage' && c[1] === IMG)).toBe(false)
  })
  it('censored words are masked in the exported captions and subtitle files', async () => {
    const { exportSubtitles } = await import('../export')
    const p = project()
    p.words = words('this is fucking great', 0.5)
    p.censor = { enabled: true, mode: 'both', overrides: {} }
    expect(exportSubtitles(p, 'srt').text).toContain('f*****g')
    expect(buildPlan(p, DEFAULT_EXPORT).pages.flatMap((pg) => pg.words.map((w) => w.text))).toContain('f*****g')
    p.censor = { enabled: true, mode: 'bleep', overrides: {} }
    expect(exportSubtitles(p, 'srt').text).toContain('fucking')
  })
})
