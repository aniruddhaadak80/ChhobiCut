import { describe, expect, it } from 'vitest'
import { getPreset, PRESETS } from '../../captions/presets'
import { createProject } from '../../state/project'
import { withPack, withReference } from '../actions'
import { PackSchema, packItems, packKeyword, packMotion, STYLE_PACKS, type PackContext } from '../packs'
import { analyzeReference, detectCuts, matchReference, type SampleFrame } from '../reference'
import { gradeIsIdentity, motionOf, TEMPLATE_KINDS } from '../types'

const words = 'Today I will show you how we grew revenue 250% to $1,200,000 with three incredible strategies. Remember this framework always.'
  .split(' ')
  .map((text, i) => ({ id: `w${i}`, text, start: 0.5 + i * 0.9, end: 1.2 + i * 0.9 }))

const ctx: PackContext = { words, kept: [{ start: 0, end: 30 }], duration: 30, title: 'Growth story' }

describe('style packs', () => {
  it('ships at least 12 named packs with unique ids', () => {
    expect(STYLE_PACKS.length).toBeGreaterThanOrEqual(12)
    expect(new Set(STYLE_PACKS.map((p) => p.id)).size).toBe(STYLE_PACKS.length)
    for (const name of ['Clean OS', 'Caption News', 'Swiss Grid', 'Tactile Paper', 'Kinetic Doc', 'Hologram HUD', 'Whiteboard', 'Data Story', 'Bollywood Masala', 'Kolkata Film Noir'])
      expect(STYLE_PACKS.map((p) => p.name)).toContain(name)
  })

  for (const pack of STYLE_PACKS) {
    it(`${pack.id} matches the pack schema`, () => {
      const r = PackSchema.safeParse(pack)
      expect(r.success, JSON.stringify(r.error?.issues)).toBe(true)
      expect(PRESETS.some((p) => p.id === pack.captionStyle)).toBe(true)
      for (const g of pack.graphics) expect(TEMPLATE_KINDS).toContain(g.kind)
    })
  }

  it('the schema rejects broken packs', () => {
    const base = STYLE_PACKS[0]
    expect(PackSchema.safeParse({ ...base, captionStyle: 'nope' }).success).toBe(false)
    expect(PackSchema.safeParse({ ...base, font: 'Comic Sans MS' }).success).toBe(false)
    expect(PackSchema.safeParse({ ...base, graphics: [] }).success).toBe(false)
    expect(PackSchema.safeParse({ ...base, id: 'Bad Id' }).success).toBe(false)
    expect(PackSchema.safeParse({ ...base, grade: { saturation: 5 } }).success).toBe(false)
  })

  it('places graphics deterministically, inside the edit, without overlaps', () => {
    for (const pack of STYLE_PACKS) {
      const a = packItems(pack, ctx)
      const b = packItems(pack, ctx)
      expect(a).toEqual(b)
      expect(a.length, pack.id).toBeGreaterThan(0)
      const timed = a.filter((i) => i.kind !== 'progress-steps')
      for (let i = 0; i < timed.length; i++) {
        expect(timed[i].start).toBeGreaterThanOrEqual(0)
        expect(timed[i].start + timed[i].duration).toBeLessThanOrEqual(ctx.duration + 1e-6)
        for (let j = i + 1; j < timed.length; j++) {
          const x = timed[i]
          const y = timed[j]
          expect(x.start + x.duration <= y.start || y.start + y.duration <= x.start, `${pack.id} overlap`).toBe(true)
        }
      }
    }
    // Spoken numbers become counters / stat cards with the right value.
    const data = packItems(STYLE_PACKS.find((p) => p.id === 'data-story')!, ctx)
    const stats = data.filter((i) => i.kind === 'stat-card')
    expect(stats.map((s) => s.value)).toContain(250)
    expect(stats.find((s) => s.value === 1200000)?.prefix).toBe('$')
    expect(data.some((i) => i.kind === 'chart-race')).toBe(true)
  })

  it('applying a pack sets captions, graphics, grade, transitions and music in one step', () => {
    const p = { ...createProject({ name: 'v.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 30 }), words }
    for (const pack of STYLE_PACKS) {
      const next = withPack(p, pack.id)
      expect(next.styleId).toBe(pack.captionStyle)
      expect(getPreset(next.styleId).id).toBe(pack.captionStyle)
      const m = motionOf(next)
      expect(m.packId).toBe(pack.id)
      expect(m.items.length).toBeGreaterThan(0)
      expect(m.look.transition.kind).toBe(pack.look.transition.kind)
      expect(gradeIsIdentity(m.grade)).toBe(false)
      if (pack.music.mood !== 'none') {
        expect(next.audio?.music.enabled).toBe(true)
        expect(next.audio?.music.source).toEqual({ kind: 'bed', id: pack.music.mood })
      }
      expect(next.overlays?.progress.enabled).toBe(!!pack.progressBar)
    }
    // A user's own music track is never replaced.
    const own = { ...p, audio: { ...motionlessAudio(), music: { ...motionlessAudio().music, enabled: true, source: { kind: 'file' as const, name: 'mine.mp3', at: 1 } } } }
    expect(withPack(own, 'bollywood-masala').audio?.music.source).toEqual({ kind: 'file', name: 'mine.mp3', at: 1 })
    // Keeps an imported LUT.
    const lut = { name: 'x', size: 2, data: 'AAAA' }
    const withLut = { ...p, motion: { ...motionOf(p), grade: { ...motionOf(p).grade, lut } } }
    expect(motionOf(withPack(withLut, 'swiss-grid')).grade.lut).toEqual(lut)
    expect(packMotion(STYLE_PACKS[0], ctx).packId).toBe(STYLE_PACKS[0].id)
  })

  it('treats Bengali and Hindi content words as keywords', () => {
    expect(packKeyword('ভালোবাসা')).toBe(true)
    expect(packKeyword('ज़िंदगी')).toBe(true)
    expect(packKeyword('का')).toBe(false)
  })
})

function motionlessAudio() {
  return {
    denoise: { enabled: false, strength: 0.85 },
    loudness: { target: 'off' as const, truePeak: -1 },
    music: { enabled: false, source: { kind: 'bed' as const, id: 'lofi' as const }, volumeDb: -18, duck: true, duckDb: 12, fadeIn: 1, fadeOut: 2 },
  }
}

// ── edit mine like this ──

function solid(t: number, r: number, g: number, b: number, text = false): SampleFrame {
  const w = 48
  const h = 64
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const n = ((x * 7 + y * 13) % 9) - 4 // a little texture, no cuts
      let v = [r + n, g + n, b + n]
      if (text && y > 44 && y < 52 && x > 8 && x < 40) v = x % 2 ? [255, 255, 255] : [0, 0, 0]
      data[i] = v[0]
      data[i + 1] = v[1]
      data[i + 2] = v[2]
      data[i + 3] = 255
    }
  return { t, width: w, height: h, data }
}

describe('edit mine like this', () => {
  const fast: SampleFrame[] = []
  const slow: SampleFrame[] = []
  const shades: [number, number, number][] = [
    [220, 60, 40],
    [30, 80, 200],
    [240, 200, 40],
    [40, 180, 90],
  ]
  for (let i = 0; i < 80; i++) {
    const t = i / 4
    const s = shades[Math.floor(t / 1.5) % shades.length] // a cut every 1.5 s
    fast.push(solid(t, ...s, true))
    slow.push(solid(t, 90, 85, 80)) // one long, flat, grey shot
  }

  it('detects cuts and measures pacing, text and colour', () => {
    const cuts = detectCuts(fast)
    expect(cuts.length).toBeGreaterThanOrEqual(11)
    expect(cuts.length).toBeLessThanOrEqual(13)
    expect(detectCuts(slow)).toEqual([])
    const p = analyzeReference(fast)
    expect(p.cutsPerMinute).toBeGreaterThan(30)
    expect(p.avgShotSec).toBeLessThan(2)
    expect(p.textCoverage).toBeGreaterThan(0.9)
    expect(analyzeReference(slow).textCoverage).toBe(0)
    expect(p.saturation).toBeGreaterThan(analyzeReference(slow).saturation)
  })

  it('fast, colourful references give snappy settings; slow ones give calm settings', () => {
    const f = matchReference(analyzeReference(fast))
    const s = matchReference(analyzeReference(slow))
    expect(f.zoom).toBeGreaterThan(s.zoom)
    expect(f.transition.duration).toBeLessThan(s.transition.duration)
    expect(f.cutSettings.minGapSec).toBeLessThan(s.cutSettings.minGapSec)
    expect(f.grade.saturation!).toBeGreaterThan(s.grade.saturation!)
    expect(STYLE_PACKS.some((p) => p.id === f.packId)).toBe(true)
    expect(matchReference(analyzeReference(fast))).toEqual(f)
    const p = { ...createProject({ name: 'v.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 30 }), words }
    const next = withReference(p, f)
    expect(next.cutSettings.minGapSec).toBe(f.cutSettings.minGapSec)
    expect(next.fx?.zoom.enabled).toBe(true)
    expect(motionOf(next).look.transition).toEqual(f.transition)
    expect(motionOf(next).grade.saturation).toBe(f.grade.saturation)
  })
})
