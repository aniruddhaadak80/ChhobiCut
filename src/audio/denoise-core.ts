/**
 * RNNoise denoising of a mono signal (pure given a loaded module; runs in a worker or in Node tests).
 * RNNoise works on 48 kHz, 480-sample frames in 16-bit scale and has one frame of latency,
 * which is compensated so the output lines up with the input sample-for-sample.
 */
import type { RnnoiseModule } from '@jitsi/rnnoise-wasm/dist/rnnoise.js'

export const RNN_RATE = 48000
export const RNN_FRAME = 480

/** Linear resampler (used only when the decoded audio is not already 48 kHz). */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x
  const ratio = from / to
  const n = Math.max(1, Math.round(x.length / ratio))
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p = i * ratio
    const a = Math.floor(p)
    const f = p - a
    out[i] = (x[a] ?? 0) * (1 - f) + (x[a + 1] ?? x[a] ?? 0) * f
  }
  return out
}

export interface DenoiseOutput {
  data: Float32Array
  /** Per-frame voice probability (one value per 10 ms). */
  vad: Float32Array
}

export function denoiseMono(mod: RnnoiseModule, x: Float32Array, sampleRate: number, onProgress?: (p: number) => void, isAborted?: () => boolean): DenoiseOutput {
  const src = resample(x, sampleRate, RNN_RATE)
  const frames = Math.ceil(src.length / RNN_FRAME) + 1 // +1 flushes the one-frame latency
  const out48 = new Float32Array(frames * RNN_FRAME)
  const vad = new Float32Array(frames)
  const st = mod._rnnoise_create()
  const bytes = RNN_FRAME * 4
  const inPtr = mod._malloc(bytes)
  const outPtr = mod._malloc(bytes)
  try {
    for (let f = 0; f < frames; f++) {
      if (isAborted?.()) throw new DOMException('Aborted', 'AbortError')
      const heap = mod.HEAPF32 // re-read: memory growth replaces the view
      const io = inPtr >> 2
      const o = f * RNN_FRAME
      for (let i = 0; i < RNN_FRAME; i++) heap[io + i] = (src[o + i] ?? 0) * 32768
      vad[f] = mod._rnnoise_process_frame(st, outPtr, inPtr)
      const h2 = mod.HEAPF32
      const oo = outPtr >> 2
      for (let i = 0; i < RNN_FRAME; i++) out48[o + i] = h2[oo + i] / 32768
      if (onProgress && f % 200 === 0) onProgress(f / frames)
    }
  } finally {
    mod._free(inPtr)
    mod._free(outPtr)
    mod._rnnoise_destroy(st)
  }
  const aligned = out48.subarray(RNN_FRAME, RNN_FRAME + src.length)
  const data = sampleRate === RNN_RATE ? new Float32Array(aligned) : resample(aligned, RNN_RATE, sampleRate).subarray(0, x.length)
  onProgress?.(1)
  return { data: data.length === x.length ? data : padTo(data, x.length), vad }
}

function padTo(x: Float32Array, n: number): Float32Array {
  const o = new Float32Array(n)
  o.set(x.subarray(0, n))
  return o
}

/** Downmix to mono. */
export function toMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const n = channels[0]?.length ?? 0
  const out = new Float32Array(n)
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] / channels.length
  return out
}

/** Dry/wet blend of the denoised mono voice into every channel. */
export function blendDenoised(channels: readonly Float32Array[], wet: Float32Array, strength: number): Float32Array[] {
  const s = Math.min(1, Math.max(0, strength))
  return channels.map((c) => {
    const o = new Float32Array(c.length)
    for (let i = 0; i < c.length; i++) o[i] = c[i] * (1 - s) + (wet[i] ?? 0) * s
    return o
  })
}
