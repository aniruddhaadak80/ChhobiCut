import { frameRms, SAMPLE_RATE } from './silence'
import type { TimeRange } from './types'

/** Thrown when the browser cannot decode the media's audio track (e.g. some MOV/MKV codecs). */
export class AudioDecodeError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message)
    this.name = 'AudioDecodeError'
  }
}

/** Average all channels into one. */
export function downmix(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const n = Math.min(...channels.map((c) => c.length))
  const out = new Float32Array(n)
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i]
  const k = 1 / channels.length
  for (let i = 0; i < n; i++) out[i] *= k
  return out
}

/** Linear-interpolation resampler (good enough for speech recognition input). */
export function resampleLinear(input: Float32Array, fromRate: number, toRate = SAMPLE_RATE): Float32Array {
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const n = Math.floor(input.length / ratio)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = i * ratio
    const i0 = Math.floor(x)
    const i1 = Math.min(i0 + 1, input.length - 1)
    const f = x - i0
    out[i] = input[i0] * (1 - f) + input[i1] * f
  }
  return out
}

/** Minimal RIFF/WAVE reader (PCM 8/16/24/32-bit int and 32/64-bit float). Returns null if not a WAV. */
export function decodeWav(buf: ArrayBuffer): { sampleRate: number; channels: Float32Array[] } | null {
  const v = new DataView(buf)
  if (buf.byteLength < 44) return null
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let off = 12
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null
  while (off + 8 <= buf.byteLength) {
    const id = tag(off)
    const size = v.getUint32(off + 4, true)
    const body = off + 8
    if (id === 'fmt ') {
      let format = v.getUint16(body, true)
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true) // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) }
    } else if (id === 'data' && fmt) {
      const bytes = fmt.bits / 8
      const len = Math.min(size, buf.byteLength - body)
      const frames = Math.floor(len / (bytes * fmt.channels))
      const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames))
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < fmt.channels; c++) {
          const p = body + (i * fmt.channels + c) * bytes
          let s: number
          if (fmt.format === 3) s = bytes === 4 ? v.getFloat32(p, true) : v.getFloat64(p, true)
          else if (bytes === 1) s = (v.getUint8(p) - 128) / 128
          else if (bytes === 2) s = v.getInt16(p, true) / 32768
          else if (bytes === 3) s = (((v.getUint8(p + 2) << 24) | (v.getUint8(p + 1) << 16) | (v.getUint8(p) << 8)) >> 8) / 8388608
          else s = v.getInt32(p, true) / 2147483648
          channels[c][i] = s
        }
      }
      return { sampleRate: fmt.rate, channels }
    }
    off = body + size + (size % 2)
  }
  return null
}

/**
 * Decode any browser-playable audio/video file to 16 kHz mono Float32 samples.
 * Runs on the main thread (AudioContext is not available in workers).
 */
export async function decodeToMono16k(media: Blob, onProgress?: (p: number) => void): Promise<Float32Array> {
  const buf = await media.arrayBuffer()
  onProgress?.(0.3)
  const wav = decodeWav(buf)
  if (wav) {
    onProgress?.(1)
    return resampleLinear(downmix(wav.channels), wav.sampleRate)
  }
  const Ctx: typeof AudioContext | undefined =
    globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) throw new AudioDecodeError('Web Audio is not available in this environment')

  // Ask the browser to decode straight to 16 kHz; fall back to native rate + JS resampling.
  let ctx: AudioContext
  let native = false
  try {
    ctx = new Ctx({ sampleRate: SAMPLE_RATE })
  } catch {
    ctx = new Ctx()
    native = true
  }
  try {
    const decoded = await ctx.decodeAudioData(buf)
    onProgress?.(0.8)
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c))
    const mono = downmix(channels)
    const out = native || decoded.sampleRate !== SAMPLE_RATE ? resampleLinear(mono, decoded.sampleRate) : mono
    onProgress?.(1)
    return out
  } catch (e) {
    throw new AudioDecodeError('This browser could not decode the audio track of this file', e)
  } finally {
    void ctx.close().catch(() => undefined)
  }
}

/**
 * Split audio into windows of at most `maxSec` (Whisper sees 30 s at a time), cutting at the
 * quietest point in the last `searchSec` of each window so words are not split in half.
 */
export function splitIntoWindows(
  audio: Float32Array,
  opts: { maxSec?: number; searchSec?: number; sampleRate?: number } = {},
): TimeRange[] {
  const sr = opts.sampleRate ?? SAMPLE_RATE
  const maxSec = opts.maxSec ?? 28
  const searchSec = opts.searchSec ?? 6
  const duration = audio.length / sr
  const frameSec = 0.05
  const rms = frameRms(audio, sr, frameSec)
  const windows: TimeRange[] = []
  let start = 0
  while (duration - start > maxSec) {
    const hi = Math.floor((start + maxSec) / frameSec)
    const lo = Math.max(Math.floor((start + maxSec - searchSec) / frameSec), Math.floor(start / frameSec) + 1)
    let best = hi
    for (let f = hi; f >= lo; f--) if (rms[f] < rms[best]) best = f
    const cut = (best + 0.5) * frameSec
    windows.push({ start, end: cut })
    start = cut
  }
  if (duration - start > 0.05 || windows.length === 0) windows.push({ start, end: duration })
  return windows
}
