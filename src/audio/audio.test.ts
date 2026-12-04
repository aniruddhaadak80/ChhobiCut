import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import createRNNWasmModule from '@jitsi/rnnoise-wasm/dist/rnnoise.js'
import type { EditorWord } from '../timeline/edit'
import { BEDS, renderBed } from './beds'
import { blendDenoised, denoiseMono, resample, toMono } from './denoise-core'
import { duckEnvelope, duckGainAt, energyRegions, mergeSpeech, speechRegions } from './duck'
import { integratedLoudness, limitTruePeak, normalizeLoudness, truePeak } from './loudness'
import { fadeAt, mixMusic, musicTrack } from './music'
import { audioActive, audioOf, DEFAULT_AUDIO, gainToDb } from './settings'
import { finishMix, type ProAudioReport } from './apply'

const SR = 48000

function sine(freq: number, amp: number, seconds: number, sr = SR, phase = 0): Float32Array {
  const n = Math.round(seconds * sr)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr + phase)
  return x
}

function rand(seed = 1) {
  let s = seed
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return (s / 0x7fffffff) * 2 - 1
  }
}

/** Voiced, formant-shaped "speech" in bursts (on 0.35 s / off 0.15 s), plus optional noise. */
function speechLike(seconds: number, noise = 0, sr = SR): { clean: Float32Array; noisy: Float32Array } {
  const n = Math.round(seconds * sr)
  const clean = new Float32Array(n)
  const noisy = new Float32Array(n)
  const r = rand(7)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    const f0 = 120 + 20 * Math.sin(2 * Math.PI * 0.7 * t)
    let v = 0
    for (let h = 1; h < 25; h++) v += (Math.sin(2 * Math.PI * f0 * h * t) / h) * (3 * Math.exp(-((h * f0 - 700) ** 2) / (2 * 400 ** 2)) + 0.3)
    const on = Math.sin(2 * Math.PI * 2 * t) > -0.3 ? 1 : 0
    clean[i] = v * 0.15 * on
    noisy[i] = clean[i] + r() * noise
  }
  return { clean, noisy }
}

const rms = (x: Float32Array, a = 0, b = x.length) => {
  let q = 0
  for (let i = a; i < b; i++) q += x[i] * x[i]
  return Math.sqrt(q / Math.max(1, b - a))
}

describe('settings', () => {
  it('fills defaults and detects activity', () => {
    expect(audioOf({})).toEqual(DEFAULT_AUDIO)
    expect(audioActive(DEFAULT_AUDIO)).toBe(false)
    const a = audioOf({ audio: { loudness: { target: '-14', truePeak: -1 } } })
    expect(a.denoise).toEqual(DEFAULT_AUDIO.denoise)
    expect(audioActive(a)).toBe(true)
  })
})

describe('BS.1770 loudness', () => {
  it('reads a -20 dBFS 997 Hz mono sine as -23 LUFS (48 kHz and 44.1 kHz)', () => {
    expect(integratedLoudness([sine(997, 0.1, 5)], SR)).toBeCloseTo(-23.01, 1)
    expect(integratedLoudness([sine(997, 0.1, 5, 44100)], 44100)).toBeCloseTo(-23.01, 1)
  })

  it('sums channel power (identical stereo = +3 dB)', () => {
    const x = sine(997, 0.1, 4)
    expect(integratedLoudness([x, x], SR)).toBeCloseTo(-20.0, 1)
  })

  it('applies K-weighting (low frequencies count less)', () => {
    expect(integratedLoudness([sine(50, 0.1, 4)], SR)).toBeLessThan(-23.5)
  })

  it('gates out silence (absolute -70 LUFS gate)', () => {
    // Long tone, so the few blocks straddling its edges barely move the average.
    const tone = sine(997, 0.1, 20)
    const padded = new Float32Array(tone.length * 2)
    padded.set(tone, tone.length / 2)
    expect(integratedLoudness([padded], SR)).toBeCloseTo(-23.01, 0)
    expect(integratedLoudness([new Float32Array(SR)], SR)).toBe(-Infinity)
  })

  it('relative gate ignores quiet passages 20 dB down', () => {
    const loud = sine(997, 0.1, 3)
    const quiet = sine(997, 0.01, 3)
    const x = new Float32Array(loud.length + quiet.length)
    x.set(loud)
    x.set(quiet, loud.length)
    expect(integratedLoudness([x], SR)).toBeCloseTo(-23.01, 0)
  })
})

describe('true peak', () => {
  it('catches inter-sample peaks the sample peak misses', () => {
    // fs/4 sine at 45°: every sample sits at ±0.707 while the waveform peaks at 1.0.
    const x = sine(SR / 4, 1, 0.1, SR, Math.PI / 4)
    let sp = 0
    for (const v of x) sp = Math.max(sp, Math.abs(v))
    expect(sp).toBeCloseTo(0.707, 2)
    expect(truePeak([x])).toBeGreaterThan(0.97)
  })

  it('the limiter holds the interpolated waveform under the ceiling', () => {
    const x = sine(3000, 1.6, 1)
    const y = [new Float32Array(x)]
    limitTruePeak(y, SR, 0.89)
    expect(truePeak(y)).toBeLessThanOrEqual(0.89 * 1.02)
    // ... without crushing the signal to nothing.
    expect(rms(y[0])).toBeGreaterThan(0.5)
  })
})

describe('loudness normalisation', () => {
  it('hits -14 LUFS with a -1 dBTP ceiling', () => {
    const { noisy } = speechLike(6, 0.01)
    const quiet = noisy.map((v) => v * 0.1)
    const r = normalizeLoudness([quiet, quiet], SR, -14, -1)
    expect(r.outputLufs).toBeGreaterThan(-14.6)
    expect(r.outputLufs).toBeLessThan(-13.5)
    expect(r.truePeakDb).toBeLessThanOrEqual(-0.9)
    expect(r.gainDb).toBeGreaterThan(0)
  })

  it('turns hot audio down to -16 LUFS', () => {
    const x = sine(440, 0.9, 4)
    const r = normalizeLoudness([x], SR, -16, -1)
    expect(r.outputLufs).toBeCloseTo(-16, 0)
    expect(r.gainDb).toBeLessThan(0)
  })

  it('leaves silence alone', () => {
    const r = normalizeLoudness([new Float32Array(SR)], SR, -14)
    expect(r.gainDb).toBe(0)
  })
})

describe('ducking', () => {
  const w = (id: string, start: number, end: number, cut = false): EditorWord => ({ id, text: id, start, end, cut }) as EditorWord

  it('merges close words into regions and maps them onto the edited timeline', () => {
    const words = [w('a', 1, 1.4), w('b', 1.5, 2), w('c', 5, 5.5)]
    // 2..4 s cut from the source: "c" moves from 5 s to 3 s.
    const kept = [
      { start: 0, end: 2 },
      { start: 4, end: 8 },
    ]
    expect(speechRegions(words, kept)).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 3.5 },
    ])
    expect(mergeSpeech([{ start: 0, end: 1 }, { start: 3, end: 4 }], 0.6)).toHaveLength(2)
  })

  it('dips before speech, holds, then releases', () => {
    const regions = [{ start: 2, end: 3 }]
    const o = { depth: 0.25, attack: 0.2, release: 0.5 }
    expect(duckGainAt(regions, 0.5, o)).toBe(1)
    expect(duckGainAt(regions, 1.9, o)).toBeCloseTo(0.625, 3)
    expect(duckGainAt(regions, 2.5, o)).toBe(0.25)
    expect(duckGainAt(regions, 3.25, o)).toBeCloseTo(0.625, 3)
    expect(duckGainAt(regions, 4, o)).toBe(1)
    const env = duckEnvelope(regions, 5 * 1000, 1000, o)
    expect(env[500]).toBeCloseTo(1, 5)
    expect(env[2500]).toBeCloseTo(0.25, 2)
  })

  it('finds speech from audio energy when there is no transcript', () => {
    const { clean } = speechLike(3)
    const regs = energyRegions(clean, SR, 0.05)
    expect(regs.length).toBeGreaterThanOrEqual(5)
    expect(regs[0].start).toBeLessThan(0.1)
  })
})

describe('music', () => {
  it('ships three level-matched, deterministic, loopable beds', () => {
    for (const b of BEDS) {
      const x = renderBed(b.id, SR)
      expect(x.length).toBe(Math.round(16 * (60 / b.bpm) * SR))
      expect(integratedLoudness([x], SR)).toBeGreaterThan(-21.5)
      expect(integratedLoudness([x], SR)).toBeLessThan(-18.5)
      expect(renderBed(b.id, SR)[12345]).toBe(x[12345])
    }
    // Renders six 48 kHz loops in JS: ~1 s locally, over 5 s on a busy CI runner.
  }, 30_000)

  it('loops, fades and ducks the bed under speech', () => {
    const loop = new Float32Array(SR).fill(0.5)
    const len = 6 * SR
    const m = musicTrack(loop, len, SR, { volumeDb: 0, fadeIn: 1, fadeOut: 1, regions: [{ start: 3, end: 4 }], duckDb: 12, seamless: true })
    expect(m[0]).toBe(0)
    expect(m[Math.round(0.5 * SR)]).toBeCloseTo(0.25, 2)
    expect(m[Math.round(2 * SR)]).toBeCloseTo(0.5, 3)
    expect(m[Math.round(3.5 * SR)]).toBeCloseTo(0.5 * Math.pow(10, -12 / 20), 2)
    expect(Math.abs(m[len - 1])).toBeLessThan(0.01)
    expect(fadeAt(5.5, 6, 1, 1)).toBeCloseTo(0.5)
    const mixed = mixMusic([new Float32Array(len)], SR, loop, { volumeDb: -6, fadeIn: 0, fadeOut: 0, regions: [], duckDb: 0 })
    expect(mixed[0][SR * 2 + 5000]).toBeCloseTo(0.5 * 0.501, 2)
  })

  it('finishMix adds the bed and normalises the whole mix to the target', async () => {
    const { noisy } = speechLike(6, 0.003)
    const words: EditorWord[] = [{ id: 'a', text: 'hello', start: 0.2, end: 1.0 } as EditorWord, { id: 'b', text: 'world', start: 3, end: 4 } as EditorWord]
    const report: ProAudioReport = {}
    const out = await finishMix(
      { channels: [noisy, new Float32Array(noisy)], sampleRate: SR },
      { id: 'test', words, autoCuts: [], audio: { ...DEFAULT_AUDIO, loudness: { target: '-14', truePeak: -1 }, music: { ...DEFAULT_AUDIO.music, enabled: true } } },
      [{ start: 0, end: 6 }],
      6,
      report,
    )
    expect(report.music).toBe(true)
    expect(report.loudness?.outputLufs).toBeCloseTo(-14, 0)
    expect(out?.channels).toHaveLength(2)
    expect(integratedLoudness(out!.channels, SR)).toBeCloseTo(-14, 0)
    expect(gainToDb(truePeak(out!.channels))).toBeLessThanOrEqual(-0.9)
  }, 30_000)

  it('finishMix makes a music-only track for silent videos', async () => {
    const out = await finishMix(null, { id: 't2', words: [], autoCuts: [], audio: { ...DEFAULT_AUDIO, music: { ...DEFAULT_AUDIO.music, enabled: true } } }, [{ start: 0, end: 2 }], 2)
    expect(out?.channels[0].length).toBe(2 * 48000)
    expect(rms(out!.channels[0])).toBeGreaterThan(0.005)
  })
})

describe('RNNoise noise removal (real wasm)', () => {
  const wasm = readFileSync('node_modules/@jitsi/rnnoise-wasm/dist/rnnoise.wasm')
  const load = () => createRNNWasmModule({ wasmBinary: wasm })

  it('removes broadband noise, keeps the voice, and stays sample-aligned', async () => {
    const mod = await load()
    const { clean, noisy } = speechLike(3, 0.03)
    const { data, vad } = denoiseMono(mod, noisy, SR)
    expect(data.length).toBe(noisy.length)
    expect(vad.length).toBeGreaterThan(290)
    // Noise in the gaps (well away from any speech).
    let nIn = 0,
      nOut = 0,
      c = 0
    for (let i = 3000; i < clean.length - 3000; i++) {
      if (clean[i - 2400] === 0 && clean[i] === 0 && clean[i + 2400] === 0) {
        nIn += noisy[i] ** 2
        nOut += data[i] ** 2
        c++
      }
    }
    expect(c).toBeGreaterThan(1000)
    const reductionDb = 10 * Math.log10(nIn / nOut)
    expect(reductionDb).toBeGreaterThan(12)
    // Voice level preserved within ~2 dB.
    expect(Math.abs(20 * Math.log10(rms(data) / rms(clean)))).toBeLessThan(2)
    // Latency compensated: best correlation at lag 0.
    let best = -Infinity
    let bestLag = 99
    for (let lag = -8; lag <= 8; lag++) {
      let s = 0
      for (let i = 10000; i < clean.length - 10000; i += 2) s += clean[i] * data[i + lag]
      if (s > best) {
        best = s
        bestLag = lag
      }
    }
    expect(Math.abs(bestLag)).toBeLessThanOrEqual(1)
  })

  it('resamples non-48 kHz input and blends dry/wet by strength', async () => {
    const mod = await load()
    const { noisy } = speechLike(1, 0.02, 44100)
    const { data } = denoiseMono(mod, noisy, 44100)
    expect(data.length).toBe(noisy.length)
    expect(resample(new Float32Array(441), 44100, 48000).length).toBe(480)
    const half = blendDenoised([noisy], data, 0.5)[0]
    expect(half[1000]).toBeCloseTo((noisy[1000] + data[1000]) / 2, 6)
    expect(toMono([new Float32Array([1, 1]), new Float32Array([0, 0])])[0]).toBe(0.5)
  })
})
