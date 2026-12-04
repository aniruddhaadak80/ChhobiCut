/**
 * Main-thread client for the vision worker. The worker (and transformers.js) is created on the
 * first embed / describe call, so opening the Vision panel downloads nothing.
 */
import type { Device, ProgressCallback } from '../engine/types'
import type { VisionProfile } from './models'
import type { FrameData, VisionRequest, VisionResponse, VisionResult } from './protocol'

type Body = VisionRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never
type Pending = { resolve: (v: VisionResult) => void; reject: (e: Error) => void; onProgress?: ProgressCallback }

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-vision' })
  worker.onmessage = (e: MessageEvent<VisionResponse>) => {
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
    const err = new Error(e.message || 'Vision worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

function call(body: Body, transfer: Transferable[], onProgress?: ProgressCallback, signal?: AbortSignal): Promise<VisionResult> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  const id = nextId++
  return new Promise<VisionResult>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    signal?.addEventListener(
      'abort',
      () => {
        // A running ONNX session cannot be interrupted: stop the worker (models reload from cache).
        pending.delete(id)
        disposeVision()
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    getWorker().postMessage({ ...body, id } as VisionRequest, transfer)
  })
}

export interface EmbedOptions {
  device?: Device
  profile?: VisionProfile
  onProgress?: ProgressCallback
  signal?: AbortSignal
}

export interface Embeddings {
  dim: number
  rows: Float32Array[]
  device: Device
}

function rowsOf(r: VisionResult): Embeddings {
  if (!r || r.kind !== 'embeddings') throw new Error('Unexpected vision result')
  const rows: Float32Array[] = []
  for (let i = 0; i < r.count; i++) rows.push(r.data.slice(i * r.dim, (i + 1) * r.dim))
  return { dim: r.dim, rows, device: r.device }
}

/** CLIP image embeddings (unit length). Frame buffers are transferred to the worker. */
export async function embedFrames(frames: FrameData[], opts: EmbedOptions = {}): Promise<Embeddings> {
  const r = await call(
    { type: 'embed-images', device: opts.device ?? 'webgpu', profile: opts.profile ?? 'standard', frames },
    frames.map((f) => f.data.buffer),
    opts.onProgress,
    opts.signal,
  )
  return rowsOf(r)
}

/** CLIP text embeddings (unit length). */
export async function embedTexts(texts: string[], opts: EmbedOptions = {}): Promise<Embeddings> {
  return rowsOf(await call({ type: 'embed-text', device: opts.device ?? 'webgpu', profile: opts.profile ?? 'standard', texts }, [], opts.onProgress, opts.signal))
}

/** Ask the local vision-language model about one frame. Downloads it on first use (opt-in). */
export async function describeFrame(frame: FrameData, prompt: string, opts: { device?: Device; maxNewTokens?: number; onProgress?: ProgressCallback; signal?: AbortSignal } = {}): Promise<string> {
  const r = await call(
    { type: 'describe', device: opts.device ?? 'webgpu', frame, prompt, maxNewTokens: opts.maxNewTokens ?? 48 },
    [frame.data.buffer],
    opts.onProgress,
    opts.signal,
  )
  if (!r || r.kind !== 'text') throw new Error('Unexpected vision result')
  return r.text
}

/** Free every vision model and stop the worker. */
export function disposeVision(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('Vision models unloaded'))
  pending.clear()
}
