import { describe, expect, it, vi } from 'vitest'
import type { Word } from '../../engine/types'
import { assertConsent, ConsentError, consentGaps } from '../consent'
import { encodeWavMono, fitLines, mixDub, renderTrack, timeStretch, trimSilence } from '../fit'
import { cleanReply, isLoopbackUrl, ollamaTranslate } from '../ollama'
import { dubSrt, runDub, type SynthFn } from '../pipeline'
import { isTtsRequest } from '../protocol'
import { DUB_LANGS, pickVoice, VOICES, voicesFor } from '../voices'

const SR = 8000
const tone = (sec: number, amp = 0.5, f = 220) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR))
const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, b - a))
}
const words = (spec: [string, number, number][]): Word[] => spec.map(([text, start, end], i) => ({ id: `w${i}`, text, start, end }))
const OK = { rights: true, disclose: true, nonCommercial: true }

describe('voices', () => {
  it('covers English, Hindi and Bengali with licence info', () => {
    for (const l of ['en', 'hi', 'bn']) expect(DUB_LANGS).toContain(l)
    expect(VOICES.every((v) => v.licence.length > 0)).toBe(true)
    expect(pickVoice('hi')?.licence).toBe('CC-BY-NC-4.0')
    expect(pickVoice('bn-IN')?.lang).toBe('bn')
    expect(pickVoice('xx')).toBeNull()
    expect(pickVoice('en', 'Xenova/mms-tts-eng')?.kind).toBe('vits')
    expect(pickVoice('en', 'nope')).toBeNull()
    expect(voicesFor('en').length).toBeGreaterThan(0)
    expect(new Set(VOICES.map((v) => v.id)).size).toBe(VOICES.length)
  })
})

describe('consent gate', () => {
  const nc = pickVoice('hi')!
  const free = { nonCommercial: false }
  it('lists what is missing', () => {
    expect(consentGaps(null, nc)).toEqual(['rights', 'disclose', 'nonCommercial'])
    expect(consentGaps({ rights: true, disclose: true }, nc)).toEqual(['nonCommercial'])
    expect(consentGaps({ rights: true, disclose: true }, free)).toEqual([])
  })
  it('throws a ConsentError', () => {
    expect(() => assertConsent({ rights: true }, free)).toThrow(ConsentError)
  })
})

describe('time fitting', () => {
  it('stretches without changing pitch much and hits the target length', () => {
    const x = tone(2)
    const y = timeStretch(x, 1.3, SR)
    expect(y.length).toBe(Math.round(x.length / 1.3))
    // zero crossings per second stay close (pitch kept)
    const zc = (a: Float32Array) => a.reduce((n, v, i) => (i && Math.sign(v) !== Math.sign(a[i - 1]) ? n + 1 : n), 0) / (a.length / SR)
    expect(Math.abs(zc(y) - zc(x)) / zc(x)).toBeLessThan(0.1)
    expect(timeStretch(x, 1.005, SR)).toBe(x)
  })

  it('never slows down, speeds up to the cap, then trims with a fade', () => {
    const [short, long, huge] = fitLines(
      [
        { start: 0, end: 1, limit: 2, audio: tone(1) },
        { start: 2, end: 3, limit: 3, audio: tone(1.2) },
        { start: 3, end: 4, limit: 4, audio: tone(3) },
      ],
      { sampleRate: SR, maxRate: 1.35 },
    )
    expect(short.rate).toBe(1)
    expect(long.rate).toBeCloseTo(1.2, 1)
    expect(long.trimmedSec).toBe(0)
    expect(long.end).toBeLessThanOrEqual(3.0001)
    expect(huge.rate).toBe(1.35)
    expect(huge.trimmedSec).toBeGreaterThan(1)
    expect(huge.end).toBeCloseTo(4, 2)
    expect(Math.abs(huge.audio[huge.audio.length - 1])).toBeLessThan(0.01)
  })

  it('trims TTS padding', () => {
    const x = new Float32Array(SR).fill(0)
    x.set(tone(0.2), SR / 2)
    expect(trimSilence(x, SR).length).toBeLessThan(0.4 * SR)
  })
})

describe('mixing', () => {
  it('ducks the original under the dub and leaves it alone elsewhere', () => {
    const orig = tone(4, 0.4, 100)
    const dubLine = { start: 1, end: 2, rate: 1, trimmedSec: 0, audio: tone(1, 0.3, 300) }
    const track = renderTrack([dubLine], orig.length, SR)
    const mixed = mixDub(orig, track, [dubLine], { sampleRate: SR, duck: 0.1 })
    const origOnly = mixDub(orig, new Float32Array(orig.length), [dubLine], { sampleRate: SR, duck: 0.1 })
    expect(rms(origOnly, 1.3 * SR, 1.7 * SR)).toBeLessThan(0.05) // ducked
    expect(rms(mixed, 3.2 * SR, 3.8 * SR)).toBeCloseTo(rms(orig, 3.2 * SR, 3.8 * SR), 2) // untouched
    expect(Math.max(...mixed.map(Math.abs))).toBeLessThanOrEqual(0.98 + 1e-6)
  })

  it('writes a valid 16-bit mono WAV', () => {
    const w = encodeWavMono(tone(0.1), SR)
    expect(new TextDecoder().decode(w.slice(0, 4))).toBe('RIFF')
    expect(w.length).toBe(44 + Math.round(0.1 * SR) * 2)
  })
})

describe('runDub (mocked models)', () => {
  const ws = words([
    ['Hello', 0.2, 0.5],
    ['there.', 0.55, 1.0],
    ['How', 2.0, 2.2],
    ['are', 2.25, 2.4],
    ['you?', 2.45, 2.8],
  ])
  const synth: SynthFn = vi.fn(async (text: string) => ({ audio: tone(text.length * 0.12, 0.5, 300), sampleRate: SR }))

  it('translates, speaks each sentence at its source time and ducks the original', async () => {
    const translate = vi.fn(async (t: string[]) => t.map((s) => `[bn] ${s}`))
    const progress: string[] = []
    const r = await runDub({
      words: ws,
      sourceLang: 'en',
      targetLang: 'bn',
      voice: pickVoice('bn')!,
      consent: OK,
      original: tone(4, 0.4, 100),
      sampleRate: SR,
      translate,
      synth,
      onProgress: (s) => progress.push(s),
    })
    expect(translate).toHaveBeenCalledWith(['Hello there.', 'How are you?'], 'en', 'bn')
    expect(r.lines.map((l) => l.text)).toEqual(['[bn] Hello there.', '[bn] How are you?'])
    expect(r.lines[0].start).toBeCloseTo(0.2)
    expect(r.lines[1].start).toBeCloseTo(2.0)
    expect(r.lines[0].end).toBeLessThanOrEqual(2.0001) // fitted before the next line starts
    expect(r.mix.length).toBe(4 * SR)
    expect(progress).toContain('speak')
    expect(dubSrt(r.lines)).toContain('00:00:02,000 --> ')
  })

  it('skips translation for same-language voiceover', async () => {
    const translate = vi.fn()
    const r = await runDub({ words: ws, sourceLang: 'en', targetLang: 'en', voice: pickVoice('en')!, consent: OK, original: tone(4), sampleRate: SR, translate, synth })
    expect(translate).not.toHaveBeenCalled()
    expect(r.lines[0].text).toBe('Hello there.')
  })

  it('refuses without consent, on a voice/language mismatch, or a bad translation', async () => {
    const base = { words: ws, sourceLang: 'en', original: tone(4), sampleRate: SR, synth }
    await expect(
      runDub({ ...base, targetLang: 'hi', voice: pickVoice('hi')!, consent: { rights: true, disclose: true }, translate: async (t) => t }),
    ).rejects.toThrow(ConsentError)
    await expect(runDub({ ...base, targetLang: 'hi', voice: pickVoice('bn')!, consent: OK, translate: async (t) => t })).rejects.toThrow(/speaks bn/)
    await expect(runDub({ ...base, targetLang: 'hi', voice: pickVoice('hi')!, consent: OK, translate: async () => ['one'] })).rejects.toThrow(/wrong number/)
  })

  it('stops when aborted', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(
      runDub({
        words: ws,
        sourceLang: 'en',
        targetLang: 'en',
        voice: pickVoice('en')!,
        consent: OK,
        original: tone(4),
        sampleRate: SR,
        translate: async (t) => t,
        synth,
        signal: ac.signal,
      }),
    ).rejects.toThrow(/Abort/)
  })
})

describe('ollama', () => {
  it('only allows loopback URLs', () => {
    expect(isLoopbackUrl('http://localhost:11434')).toBe(true)
    expect(isLoopbackUrl('http://127.0.0.1:1234/')).toBe(true)
    expect(isLoopbackUrl('http://[::1]:11434')).toBe(true)
    expect(isLoopbackUrl('https://api.example.com')).toBe(false)
    expect(isLoopbackUrl('file:///etc/passwd')).toBe(false)
    expect(isLoopbackUrl('not a url')).toBe(false)
  })
  it('translates line by line and cleans replies', async () => {
    const fetch = vi.fn(async (_u: string, init: { body: string }) => ({
      ok: true,
      status: 200,
      json: async () => ({ response: `<think>hmm</think>\nTranslation: "${JSON.parse(init.body).prompt.split('\n\n')[1]}!"` }),
    }))
    const out = await ollamaTranslate({ url: 'http://localhost:11434/', model: 'qwen2.5:3b' }, ['a', 'b'], 'en', 'bn', { fetch })
    expect(out).toEqual(['a!', 'b!'])
    expect(fetch.mock.calls[0][0]).toBe('http://localhost:11434/api/generate')
    await expect(ollamaTranslate({ url: 'http://evil.com', model: 'x' }, ['a'], 'en', 'bn', { fetch })).rejects.toThrow(/localhost/)
    await expect(ollamaTranslate({ url: 'http://localhost', model: 'x y;' }, ['a'], 'en', 'bn', { fetch })).rejects.toThrow(/model/)
    expect(cleanReply('«hola»')).toBe('hola')
  })
})

describe('worker protocol', () => {
  it('validates requests', () => {
    expect(isTtsRequest({ id: 1, type: 'speak', voiceId: 'Xenova/mms-tts-hin', text: 'नमस्ते', preferGpu: true })).toBe(true)
    expect(isTtsRequest({ id: 1, type: 'unload' })).toBe(true)
    expect(isTtsRequest({ id: 1, type: 'speak', voiceId: 'x', text: '', preferGpu: true })).toBe(false)
    expect(isTtsRequest({ id: 1, type: 'speak', voiceId: 'x', text: 'a'.repeat(3000), preferGpu: true })).toBe(false)
    expect(isTtsRequest({ id: '1', type: 'unload' })).toBe(false)
    expect(isTtsRequest(null)).toBe(false)
  })
})
