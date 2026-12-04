import { decodeToMono16k } from './audio'
import { transcribeSamples, type WhisperRunner } from './pipeline'
import type { DetectResult, LoadResult, WorkerRequest, WorkerResponse } from './protocol'
import type { Device, LoadEngineOptions, ModelSize, ProgressCallback, Transcript, TranscribeOptions, Word } from './types'

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: ProgressCallback }
type RequestBody = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()
let loaded: LoadResult | null = null
let loadPromise: Promise<LoadResult> | null = null

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-whisper' })
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const msg = e.data
    const p = pending.get(msg.id)
    if (!p) return
    if (msg.type === 'progress') p.onProgress?.(msg.progress)
    else {
      pending.delete(msg.id)
      if (msg.type === 'ok') p.resolve(msg.result)
      else p.reject(new Error(msg.message))
    }
  }
  worker.onerror = (e) => {
    const err = new Error(e.message || 'Transcription worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    worker?.terminate()
    worker = null
    loaded = null
    loadPromise = null
  }
  return worker
}

function call<T>(body: RequestBody, onProgress?: ProgressCallback, transfer: Transferable[] = []): Promise<T> {
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress })
    getWorker().postMessage({ ...body, id } as WorkerRequest, transfer)
  })
}

/**
 * Download (first time) and initialise Whisper in a Web Worker. Safe to call repeatedly;
 * calling with a different model swaps it. Resolves with the device actually used.
 */
export async function loadEngine(opts: LoadEngineOptions = {}): Promise<LoadResult> {
  const model: ModelSize = opts.model ?? 'base'
  const device: Device = opts.device ?? 'webgpu'
  if (loaded && loaded.model === model && (loaded.device === device || device === 'webgpu')) return loaded
  if (loadPromise) await loadPromise.catch(() => undefined)
  loadPromise = call<LoadResult>({ type: 'load', model, device }, opts.onProgress)
  try {
    loaded = await loadPromise
    opts.onProgress?.({ stage: 'ready', progress: 1, detail: loaded.device })
    return loaded
  } finally {
    loadPromise = null
  }
}

/** Model/device currently loaded, or null. */
export function getEngineInfo(): LoadResult | null {
  return loaded
}

const workerRunner: WhisperRunner = {
  detectLanguage: (audio) => {
    const copy = audio.slice()
    return call<DetectResult>({ type: 'detect', audio: copy }, undefined, [copy.buffer])
  },
  transcribeWindow: (audio, { language, offsetSec }) =>
    call<Word[]>({ type: 'transcribe', audio, language, offsetSec }, undefined, [audio.buffer]),
}

/** Transcribe 16 kHz mono samples you already have (e.g. extracted with ffmpeg.wasm). */
export async function transcribeAudio(samples: Float32Array, opts: TranscribeOptions = {}): Promise<Transcript> {
  if (!loaded) await loadEngine({ onProgress: opts.onProgress })
  return transcribeSamples(samples, workerRunner, opts)
}

/**
 * Transcribe an audio or video file entirely on-device. Loads the default engine if
 * `loadEngine` has not been called. Throws `AudioDecodeError` if the browser can't decode it.
 */
export async function transcribe(media: File | Blob, opts: TranscribeOptions = {}): Promise<Transcript> {
  if (!loaded) await loadEngine({ onProgress: opts.onProgress })
  opts.onProgress?.({ stage: 'decode', progress: 0 })
  const samples = await decodeToMono16k(media, (p) => opts.onProgress?.({ stage: 'decode', progress: p }))
  const t = await transcribeSamples(samples, workerRunner, opts)
  opts.onProgress?.({ stage: 'done', progress: 1 })
  return t
}

/** Free the model and terminate the worker (e.g. on page hide or model switch). */
export function disposeEngine(): void {
  worker?.terminate()
  worker = null
  loaded = null
  loadPromise = null
  for (const p of pending.values()) p.reject(new Error('Engine disposed'))
  pending.clear()
}
