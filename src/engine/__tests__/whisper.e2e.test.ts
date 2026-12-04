// @vitest-environment node
/**
 * Real Whisper run in Node (onnxruntime-node) on a public-domain clip: JFK's 1961 inaugural
 * address excerpt, hosted by Hugging Face for transformers.js docs. Downloads ~40 MB of model
 * weights on first run, so it is opt-in:  OC_WHISPER_E2E=1 npx vitest run src/engine
 */
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { decodeWav, downmix, resampleLinear } from '../audio'
import { buildCutList, keptDuration } from '../cutlist'
import { toASS, toSRT } from '../exporters'
import { transcribeSamples, type WhisperRunner } from '../pipeline'
import { createWhisper, detectLanguage, transcribeWindow } from '../whisper'

const RUN = process.env.OC_WHISPER_E2E === '1'
const CLIP_URL = 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav'
const FR_URL = 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/french-audio.mp3'
const ALLOWED_HOSTS = new Set(['huggingface.co'])
const MAX_BYTES = 20 * 1024 * 1024

/**
 * Fetch a fixture clip into memory (nothing is written to disk). Only HTTPS from the expected
 * host, bounded in size, and it must start with the magic bytes of the expected format.
 */
async function download(url: string, kind: 'wav' | 'mp3'): Promise<Uint8Array> {
  const u = new URL(url)
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname)) throw new Error(`refusing to fetch ${url}`)
  const res = await fetch(u)
  if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`)
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > MAX_BYTES) throw new Error(`download too large: ${declared} bytes`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) throw new Error(`unexpected size ${bytes.byteLength}`)
  const ascii = (a: number, b: number) => String.fromCharCode(...bytes.subarray(a, b))
  const ok =
    kind === 'wav'
      ? ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE'
      : ascii(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  if (!ok) throw new Error(`${url} is not a ${kind} file`)
  return bytes
}

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

async function loadClip(): Promise<Float32Array> {
  const bytes = await download(CLIP_URL, 'wav')
  const wav = decodeWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  if (!wav) throw new Error('not a wav')
  return resampleLinear(downmix(wav.channels), wav.sampleRate)
}

/** Decode an mp3 to 16 kHz mono float samples through ffmpeg pipes (no temp files). */
function decodeWithFfmpeg(input: Uint8Array): Float32Array {
  const out = execFileSync(
    'ffmpeg',
    ['-loglevel', 'error', '-i', 'pipe:0', '-f', 'f32le', '-acodec', 'pcm_f32le', '-ar', '16000', '-ac', '1', 'pipe:1'],
    { input, maxBuffer: 256 * 1024 * 1024 },
  )
  return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength - (out.byteLength % 4)))
}

describe.skipIf(!RUN)('Whisper word timestamps (Node, real model)', () => {
  it(
    'transcribes, auto-detects English and times words across >30 s of audio',
    async () => {
      const clip = await loadClip()
      // clip + 4 s silence + clip  => ~26 s... repeat 3x so the pipeline must window it.
      const gap = new Float32Array(16000 * 4)
      const audio = new Float32Array(clip.length * 3 + gap.length * 2)
      audio.set(clip, 0)
      audio.set(clip, clip.length + gap.length)
      audio.set(clip, 2 * (clip.length + gap.length))

      const h = await createWhisper('tiny', 'cpu')
      const runner: WhisperRunner = {
        detectLanguage: (a) => detectLanguage(h, a),
        transcribeWindow: (a, o) => transcribeWindow(h, a, o),
      }
      const t0 = Date.now()
      const t = await transcribeSamples(audio, runner)
      const elapsed = (Date.now() - t0) / 1000

      const text = t.words.map((w) => w.text).join(' ')
      console.log(`[e2e] ${t.durationSec}s audio in ${elapsed.toFixed(1)}s, lang=${t.language}, ${t.words.length} words`)
      console.log('[e2e]', text)
      console.log('[e2e] first words', JSON.stringify(t.words.slice(0, 6)))
      console.log(toSRT(t).split('\n').slice(0, 12).join('\n'))

      expect(t.language).toBe('en')
      expect(t.durationSec).toBeGreaterThan(30)
      expect(text.match(/Americans/g)?.length).toBe(3)
      expect(text.match(/country/gi)?.length ?? 0).toBeGreaterThanOrEqual(5)
      // Monotonic, in-range timestamps.
      for (let i = 0; i < t.words.length; i++) {
        const w = t.words[i]
        expect(w.end).toBeGreaterThanOrEqual(w.start)
        expect(w.end).toBeLessThanOrEqual(t.durationSec + 0.01)
        if (i) expect(w.start).toBeGreaterThanOrEqual(t.words[i - 1].start)
      }
      // "Americans" in each copy starts ~clipLen+4 s apart.
      const am = t.words.filter((w) => /Americans/.test(w.text)).map((w) => w.start)
      const period = (clip.length + gap.length) / 16000
      expect(am[1] - am[0]).toBeGreaterThan(period - 1)
      expect(am[1] - am[0]).toBeLessThan(period + 1)
      // No word should swallow the 4 s gaps after tightening.
      expect(Math.max(...t.words.map((w) => w.end - w.start))).toBeLessThan(2)

      const kept = buildCutList(t, { minGapSec: 0.5, padSec: 0.1 })
      console.log(`[e2e] cut list keeps ${keptDuration(kept)}s of ${t.durationSec}s in ${kept.length} ranges`)
      expect(keptDuration(kept)).toBeLessThan(t.durationSec - 8)
      expect(toASS(t)).toMatch(/\{\\k\d+\}Americans/)
      await h.asr.dispose()
    },
    600_000,
  )

  it.skipIf(!hasFfmpeg())(
    'auto-detects French',
    async () => {
      const audio = decodeWithFfmpeg(await download(FR_URL, 'mp3'))
      const h = await createWhisper('tiny', 'cpu')
      const lang = await detectLanguage(h, audio)
      const words = await transcribeWindow(h, audio, { language: lang.language })
      console.log('[e2e] fr', lang, words.map((w) => w.text).join(' '))
      expect(lang.language).toBe('fr')
      expect(words.length).toBeGreaterThan(3)
      await h.asr.dispose()
    },
    300_000,
  )
})
