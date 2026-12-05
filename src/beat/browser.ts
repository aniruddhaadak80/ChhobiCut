/**
 * Browser side of beat sync: decode media with Web Audio, mix to mono 22.05 kHz with an
 * OfflineAudioContext, and analyse in a Web Worker (main-thread fallback). Nothing is uploaded.
 */
import type { BeatAnalysis, DetectOptions } from './detect'
import type { BeatResponse } from './protocol'

export const BEAT_RATE = 22050
/** Cap on decoded audio: low-end devices (≤ 4 GB) analyse at most 5 minutes, others 15. */
export function maxAnalyseSeconds(): number {
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return mem !== undefined && mem <= 4 ? 300 : 900
}

/** Decode any audio/video blob to mono PCM at 22.05 kHz. */
export async function decodeMono(blob: Blob, maxSeconds = maxAnalyseSeconds()): Promise<Float32Array> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx || typeof OfflineAudioContext === 'undefined') throw new Error('Web Audio is not available in this browser')
  const ctx = new Ctx()
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
    const seconds = Math.min(decoded.duration, maxSeconds)
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(seconds * BEAT_RATE)), BEAT_RATE)
    const src = off.createBufferSource()
    src.buffer = decoded
    src.connect(off.destination)
    src.start(0)
    const out = await off.startRendering()
    return out.getChannelData(0).slice()
  } finally {
    void ctx.close()
  }
}

let worker: Worker | null = null
let seq = 0

/** Analyse PCM in the beat worker (falls back to the main thread when workers are unavailable). */
export async function analyzePcm(samples: Float32Array, opts: DetectOptions = {}): Promise<BeatAnalysis> {
  if (typeof Worker === 'undefined') return (await import('./detect')).detectBeats(samples, BEAT_RATE, opts)
  worker ??= new Worker(new URL('./beat.worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-beat' })
  const w = worker
  const id = ++seq
  return new Promise((resolve, reject) => {
    const onMsg = (e: MessageEvent<BeatResponse>) => {
      const m = e.data
      if (!m || typeof m !== 'object' || m.id !== id) return
      w.removeEventListener('message', onMsg)
      if (m.type === 'result') resolve(m.analysis)
      else reject(new Error(String(m.message)))
    }
    w.addEventListener('message', onMsg)
    w.postMessage({ type: 'analyze', id, samples, sampleRate: BEAT_RATE, options: opts }, [samples.buffer])
  })
}

export async function analyzeBlob(blob: Blob, opts: DetectOptions = {}): Promise<BeatAnalysis> {
  return analyzePcm(await decodeMono(blob), { maxSeconds: maxAnalyseSeconds(), ...opts })
}
