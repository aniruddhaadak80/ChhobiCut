/** Main-thread client for the footage embedding worker (created lazily on first use). */
import type { EmbedRequest, EmbedResponse, RgbaFrame } from './protocol'

type Pending = { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-footage' })
  worker.onmessage = (e: MessageEvent<EmbedResponse>) => {
    const m = e.data
    const p = pending.get(m.id)
    if (!p) return
    if (m.type === 'progress') return p.onProgress?.(m.progress)
    pending.delete(m.id)
    if (m.type === 'ok') p.resolve(m.vectors)
    else if (m.type === 'error') p.reject(new Error(m.message))
  }
  worker.onerror = (e) => {
    const err = new Error(e.message || 'Footage search worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    disposeFootageWorker()
  }
  return worker
}

export interface EmbedOptions {
  preferGpu?: boolean
  onDownload?: (p: number) => void
  signal?: AbortSignal
}

type Body = { type: 'images'; frames: RgbaFrame[] } | { type: 'texts'; texts: string[] }

function send(model: string, body: Body, opts: EmbedOptions): Promise<Float32Array[]> {
  if (opts.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: opts.onDownload })
    opts.signal?.addEventListener(
      'abort',
      () => {
        if (pending.delete(id)) reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    const msg = { id, model, preferGpu: opts.preferGpu ?? true, ...body } as EmbedRequest
    getWorker().postMessage(msg, body.type === 'images' ? body.frames.map((f) => f.data.buffer as ArrayBuffer) : [])
  })
}

export const embedImages = (model: string, frames: RgbaFrame[], opts: EmbedOptions = {}) => send(model, { type: 'images', frames }, opts)
export const embedTexts = (model: string, texts: string[], opts: EmbedOptions = {}) => send(model, { type: 'texts', texts }, opts)

export function disposeFootageWorker(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('Footage model unloaded'))
  pending.clear()
}
