import { describe, expect, it } from 'vitest'
import { decodeWav, downmix, resampleLinear, splitIntoWindows } from '../audio'
import { supportedLanguages, isSupportedLanguage } from '../languages'
import { tightenWordEnds } from '../silence'
import { transcribeSamples, type WhisperRunner } from '../pipeline'

function wav16(samples: number[][], rate: number): ArrayBuffer {
  const ch = samples.length
  const n = samples[0].length
  const buf = new ArrayBuffer(44 + n * ch * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, rate, true)
  v.setUint32(28, rate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, n * ch * 2, true)
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) v.setInt16(44 + (i * ch + c) * 2, Math.round(samples[c][i] * 32767), true)
  return buf
}

describe('audio utils', () => {
  it('decodes 16-bit stereo WAV', () => {
    const d = decodeWav(wav16([[0, 0.5, -0.5], [0, 0.25, 1]], 44100))!
    expect(d.sampleRate).toBe(44100)
    expect(d.channels).toHaveLength(2)
    expect(d.channels[0][1]).toBeCloseTo(0.5, 3)
    expect(decodeWav(new ArrayBuffer(10))).toBeNull()
  })
  it('downmixes and resamples', () => {
    expect([...downmix([new Float32Array([1, 0]), new Float32Array([0, 0])])]).toEqual([0.5, 0])
    const r = resampleLinear(new Float32Array(48000).fill(0.2), 48000, 16000)
    expect(r.length).toBe(16000)
    expect(r[100]).toBeCloseTo(0.2)
  })
  it('splits long audio at quiet points under 30 s', () => {
    const sr = 16000
    const a = new Float32Array(sr * 70)
    for (let i = 0; i < a.length; i++) a[i] = 0.3 * Math.sin(i / 7)
    // quiet dip at 25 s and 50 s
    for (const t of [25, 50]) a.fill(0, t * sr, (t + 0.3) * sr)
    const w = splitIntoWindows(a)
    expect(w.length).toBe(3)
    expect(w[0].end).toBeGreaterThan(25)
    expect(w[0].end).toBeLessThan(25.4)
    expect(w[1].end).toBeGreaterThan(50)
    expect(w.every((r) => r.end - r.start <= 28)).toBe(true)
    expect(w[2].end).toBe(70)
  })
  it('tightens word ends stretched over silence', () => {
    const sr = 16000
    const a = new Float32Array(sr * 3)
    for (let i = 0; i < sr; i++) a[i] = 0.5 * Math.sin(i / 5)
    const [w] = tightenWordEnds([{ id: 'a', text: 'country', start: 0.5, end: 2.9 }], a)
    expect(w.end).toBeGreaterThan(1)
    expect(w.end).toBeLessThan(1.15)
  })
})

describe('languages', () => {
  it('exposes the 99 Whisper languages', () => {
    expect(supportedLanguages.length).toBe(99)
    expect(isSupportedLanguage('bn')).toBe(true)
    expect(isSupportedLanguage('xx')).toBe(false)
  })
})

describe('transcribeSamples orchestration', () => {
  it('detects language once, offsets windows, ids words and marks fillers', async () => {
    const sr = 16000
    const audio = new Float32Array(sr * 40)
    for (let i = 0; i < audio.length; i++) audio[i] = 0.3 * Math.sin(i / 7)
    const calls: number[] = []
    const runner: WhisperRunner = {
      detectLanguage: async () => ({ language: 'en', probability: 0.9 }),
      transcribeWindow: async (chunk, { offsetSec }) => {
        calls.push(offsetSec)
        return [
          { id: 'x', text: 'um', start: offsetSec + 0.1, end: offsetSec + 0.3 },
          { id: 'y', text: 'hello', start: offsetSec + 0.4, end: offsetSec + Math.min(1, chunk.length / sr) },
        ]
      },
    }
    const stages: string[] = []
    const t = await transcribeSamples(audio, runner, { onProgress: (p) => stages.push(p.stage) })
    expect(t.language).toBe('en')
    expect(t.durationSec).toBe(40)
    expect(calls[0]).toBe(0)
    expect(calls.length).toBe(2)
    expect(t.words.map((w) => w.id)).toEqual(['w0', 'w1', 'w2', 'w3'])
    expect(t.words.filter((w) => w.isFiller)).toHaveLength(2)
    expect(stages).toContain('detect-language')
  })
  it('honours an explicit language and abort signal', async () => {
    const audio = new Float32Array(16000)
    let detected = false
    const runner: WhisperRunner = {
      detectLanguage: async () => ((detected = true), { language: 'fr', probability: 1 }),
      transcribeWindow: async () => [],
    }
    expect((await transcribeSamples(audio, runner, { language: 'bn' })).language).toBe('bn')
    expect(detected).toBe(false)
    const ac = new AbortController()
    ac.abort()
    await expect(transcribeSamples(audio, runner, { language: 'en', signal: ac.signal })).rejects.toThrow()
  })
})
