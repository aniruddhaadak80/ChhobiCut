import { describe, expect, it } from 'vitest'
import { DEFAULT_BRAND } from '../captions/types'
import { getPreset } from '../captions/presets'
import { DEFAULT_REFRAME } from '../render/frame'
import { absolutizeSrc } from './fonts'
import {
  DEFAULT_EXPORT,
  EXPORT_PRESETS,
  applyPreset,
  audioBitrate,
  clampQuality,
  gifShortSide,
  videoBitrate,
  x264Crf,
} from './presets'
import { frameCount, frameTimes, type RenderPlan } from './render-plan'
import { videoCodecOrder } from './webcodecs'

const plan = (over: Partial<RenderPlan> = {}): RenderPlan => ({
  width: 1080,
  height: 1920,
  fps: 30,
  kept: [
    { start: 0, end: 1 },
    { start: 5, end: 6 },
  ],
  pages: [],
  style: getPreset('hormozi'),
  brand: DEFAULT_BRAND,
  meta: {},
  reframe: DEFAULT_REFRAME,
  captions: true,
  ...over,
})

describe('export presets', () => {
  it('social presets are 1080x1920 vertical MP4 at 30 / 60 fps', () => {
    const s30 = applyPreset(DEFAULT_EXPORT, 'social-30')
    const s60 = applyPreset(DEFAULT_EXPORT, 'social-60')
    for (const s of [s30, s60]) expect(s).toMatchObject({ format: 'mp4', aspect: '9:16', resolution: 1080 })
    expect([s30.fps, s60.fps]).toEqual([30, 60])
  })
  it('square and landscape presets pick their aspect', () => {
    expect(applyPreset(DEFAULT_EXPORT, 'square')).toMatchObject({ format: 'mp4', aspect: '1:1', resolution: 1080, fps: 30 })
    expect(applyPreset(DEFAULT_EXPORT, 'landscape')).toMatchObject({ format: 'mp4', aspect: '16:9', resolution: 1080, fps: 30 })
  })
  it('gif and overlay presets pick their formats', () => {
    expect(applyPreset(DEFAULT_EXPORT, 'gif').format).toBe('gif')
    expect(applyPreset(DEFAULT_EXPORT, 'overlay').format).toBe('webm-overlay')
    expect(new Set(EXPORT_PRESETS.map((p) => p.id)).size).toBe(EXPORT_PRESETS.length)
    expect(() => applyPreset(DEFAULT_EXPORT, 'nope' as never)).toThrow()
  })
  it('quality maps monotonically to bitrate, CRF and GIF size', () => {
    expect(clampQuality(undefined)).toBe(0.5)
    expect(clampQuality(7)).toBe(1)
    expect(clampQuality(Number.NaN)).toBe(0.5)
    // quality 0.5 keeps the previous fixed 0.12 bits/pixel/frame
    expect(videoBitrate(1080, 1920, 30, 0.5)).toBe(Math.round(1080 * 1920 * 30 * 0.12))
    expect(videoBitrate(1080, 1920, 30, 0)).toBeLessThan(videoBitrate(1080, 1920, 30, 1))
    expect(videoBitrate(1080, 1920, 60)).toBeLessThan(2 * videoBitrate(1080, 1920, 30))
    expect(x264Crf(0)).toBeGreaterThan(x264Crf(0.5))
    expect(x264Crf(0.5)).toBe(23)
    expect(x264Crf(1)).toBeLessThan(x264Crf(0.5))
    expect(audioBitrate(0)).toBeLessThan(audioBitrate(1))
    expect(gifShortSide(0)).toBe(360)
    expect(gifShortSide(1)).toBe(600)
    expect(gifShortSide(0.5) % 2).toBe(0)
  })
})

describe('render plan timing', () => {
  it('maps output frames onto the kept ranges, monotonically', () => {
    const p = plan()
    expect(frameCount(p)).toBe(60)
    const t = frameTimes(p)
    expect(t).toHaveLength(60)
    expect(t[0]).toBe(0)
    expect(t[29]).toBeCloseTo(29 / 30, 3)
    expect(t[31]).toBeGreaterThanOrEqual(5)
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThanOrEqual(t[i - 1])
  })
})

describe('codec order', () => {
  it('prefers H.264 in MP4 and VP9 for alpha', () => {
    expect(videoCodecOrder('mp4', false)[0]).toBe('avc')
    expect(videoCodecOrder('webm', true)).toEqual(['vp9', 'vp8'])
  })
})

describe('worker fonts', () => {
  it('resolves @font-face urls against the stylesheet', () => {
    const src = `url(./a.woff2) format("woff2"), url("/ChhobiCut/assets/b.woff") format("woff")`
    expect(absolutizeSrc(src, 'https://x.dev/ChhobiCut/assets/index.css')).toBe(
      `url("https://x.dev/ChhobiCut/assets/a.woff2") format("woff2"), url("https://x.dev/ChhobiCut/assets/b.woff") format("woff")`,
    )
  })
})
