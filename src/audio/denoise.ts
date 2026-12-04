/**
 * Main-thread client for on-device noise removal. The RNNoise worker (and its wasm) load lazily
 * the first time noise removal runs; results are cached per media so the preview and the export
 * share one pass.
 */
import { toMono } from './denoise-core'
import type { DenoiseRequest, DenoiseResponse } from './denoise.worker'

let worker: Worker | null = null
let seq = 0

function getWorker(): Worker {
  worker ??= new Worker(new URL('./denoise.worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-denoise' })
  return worker
}

/** Denoise a mono signal in the worker. */
export function denoiseInWorker(data: Float32Array, sampleRate: number, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined') return reject(new Error('Noise removal needs Web Workers'))
    const w = getWorker()
    const id = ++seq
    const cleanup = () => {
      w.removeEventListener('message', onMsg)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      cleanup()
      // A running wasm loop can't be interrupted: drop the worker, a fresh one spins up next time.
      w.terminate()
      if (worker === w) worker = null
      cache = null
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const onMsg = (e: MessageEvent<DenoiseResponse>) => {
      const m = e.data
      if (m.id !== id) return
      if (m.type === 'progress') onProgress?.(m.progress)
      else if (m.type === 'done') {
        cleanup()
        resolve(m.data)
      } else {
        cleanup()
        reject(new Error(m.message))
      }
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)
    w.addEventListener('message', onMsg)
    const copy = new Float32Array(data)
    w.postMessage({ id, data: copy, sampleRate } satisfies DenoiseRequest, [copy.buffer])
  })
}

let cache: { key: string; promise: Promise<Float32Array> } | null = null
const progressListeners = new Set<(p: number) => void>()

/**
 * Fully denoised (100 % wet) mono voice for the source audio, cached by `key` (the media URL).
 * Strength is applied afterwards as a dry/wet blend, so moving the slider never re-runs RNNoise.
 */
export function cleanVoice(key: string, channels: readonly Float32Array[], sampleRate: number, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<Float32Array> {
  if (onProgress) progressListeners.add(onProgress)
  if (cache?.key !== key) {
    const promise = denoiseInWorker(toMono(channels), sampleRate, (p) => progressListeners.forEach((f) => f(p)), signal)
    cache = { key, promise }
    promise.catch(() => {
      if (cache?.promise === promise) cache = null
    })
  }
  const p = cache.promise
  return onProgress ? p.finally(() => progressListeners.delete(onProgress)) : p
}

/** Already-computed clean voice for `key`, if any (no work started). */
export function cachedCleanVoice(key: string): Promise<Float32Array> | null {
  return cache?.key === key ? cache.promise : null
}
