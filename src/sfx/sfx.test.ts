import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ZoomEvent } from '../ai/fx'
import { sfxEvents } from './events'
import { mixSfx } from './mix'
import { parseWav } from './wav'

const buf = (path: string) => {
  const b = readFileSync(path)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

const zoom = (start: number, kind: ZoomEvent['kind'] = 'emphasis'): ZoomEvent => ({ start, end: start + 0.5, attack: 0.14, release: 0.3, scale: 1.1, panX: 0, panY: 0, kind, wordId: 'w' })

describe('bundled samples', () => {
  it('are short mono WAVs that parse', () => {
    for (const name of ['pop', 'whoosh']) {
      const w = parseWav(buf(`public/sfx/${name}.wav`))
      expect(w.sampleRate).toBe(24000)
      expect(w.data.length / w.sampleRate).toBeLessThan(0.6)
      expect(Math.max(...w.data.map(Math.abs))).toBeGreaterThan(0.5)
    }
  })
  it('rejects non-WAV data', () => {
    expect(() => parseWav(new ArrayBuffer(16))).toThrow()
  })
})

describe('sfx events', () => {
  it('whooshes on real cuts in edited time and pops on punch-ins', () => {
    const kept = [
      { start: 0, end: 4 },
      { start: 6, end: 10 },
      { start: 10.2, end: 14 },
    ]
    const ev = sfxEvents(kept, [zoom(1), zoom(8, 'hook')])
    const whooshes = ev.filter((e) => e.kind === 'whoosh')
    expect(whooshes.map((e) => e.t)).toEqual([4]) // the 0.2 s trim is too small for a whoosh
    const pops = ev.filter((e) => e.kind === 'pop')
    expect(pops).toHaveLength(2)
    expect(pops[1].t).toBeCloseTo(8 - 2 + 0.12, 5) // source 8.12 → edited 6.12
  })

  it('skips pops inside removed ranges and next to a whoosh', () => {
    const kept = [
      { start: 0, end: 4 },
      { start: 6, end: 10 },
    ]
    expect(sfxEvents(kept, [zoom(5)]).filter((e) => e.kind === 'pop')).toHaveLength(0)
    expect(sfxEvents(kept, [zoom(5.95)]).filter((e) => e.kind === 'pop')).toHaveLength(0)
  })
})

describe('mixing', () => {
  const bank = { pop: { data: new Float32Array([1, 1, 1, 1]), sampleRate: 4 }, whoosh: { data: new Float32Array(8).fill(0.5), sampleRate: 8 } }
  it('adds samples at the event time without touching the input', () => {
    const ch = new Float32Array(16)
    const out = mixSfx([ch], 8, [{ t: 1, kind: 'pop', gain: 1 }], bank, 0.5)
    expect(ch.every((v) => v === 0)).toBe(true)
    // pop peak offset 4 ms ≈ 0 samples at 8 Hz; 4 samples at 4 Hz → 8 samples at 8 Hz.
    expect(out[0][8]).toBeCloseTo(0.5)
    expect(out[0][7]).toBe(0)
  })
  it('soft-limits instead of clipping and handles volume 0', () => {
    const ch = new Float32Array(16).fill(0.9)
    const out = mixSfx([ch, ch], 8, [{ t: 0.5, kind: 'pop', gain: 1 }], bank, 1)
    expect(Math.max(...out[0])).toBeLessThanOrEqual(1)
    expect(out[1][6]).toBe(out[0][6])
    expect(mixSfx([ch], 8, [{ t: 0.5, kind: 'pop', gain: 1 }], bank, 0)[0]).toEqual(ch)
  })
})
