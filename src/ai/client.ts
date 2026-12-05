/**
 * Main-thread client for the AI worker. The worker (and transformers.js) is only created on
 * the first translate / generate call, so opening the AI panel downloads nothing.
 */
import type { Device, ProgressCallback } from '../engine/types'
import type { AiRequest, AiResponse, ChatMessage } from './protocol'
import type { TranslationModel } from './translate'

type Body = AiRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: ProgressCallback; onToken?: (text: string) => void }

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-ai' })
  worker.onmessage = (e: MessageEvent<AiResponse>) => {
    const msg = e.data
    const p = pending.get(msg.id)
    if (!p) return
    if (msg.type === 'progress') p.onProgress?.(msg.progress)
    else if (msg.type === 'token') {
      if (typeof msg.text === 'string') p.onToken?.(msg.text)
    }
    else {
      pending.delete(msg.id)
      if (msg.type === 'ok') p.resolve(msg.result)
      else p.reject(new Error(msg.message))
    }
  }
  worker.onerror = (e) => {
    const err = new Error(e.message || 'AI worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

function call<T>(body: Body, onProgress?: ProgressCallback, signal?: AbortSignal, onToken?: (text: string) => void): Promise<T> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress, onToken })
    signal?.addEventListener(
      'abort',
      () => {
        // A running ONNX session can't be interrupted: terminate the worker (models reload next time).
        pending.delete(id)
        disposeAi()
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    getWorker().postMessage({ ...body, id } as AiRequest)
  })
}

/** Translate sentences on-device. Downloads the model on first use. */
export function translateTexts(model: TranslationModel, texts: string[], onProgress?: ProgressCallback, signal?: AbortSignal): Promise<string[]> {
  if (!texts.length) return Promise.resolve([])
  return call<string[]>({ type: 'translate', model, texts }, onProgress, signal)
}

/** Run the small instruct LLM on a chat. Downloads it on first use. */
export function generateText(
  messages: ChatMessage[],
  opts: { device?: Device; maxNewTokens?: number; model?: string; onProgress?: ProgressCallback; signal?: AbortSignal; onToken?: (text: string) => void } = {},
): Promise<string> {
  return call<string>(
    { type: 'generate', device: opts.device ?? 'webgpu', messages, maxNewTokens: opts.maxNewTokens ?? 200, model: opts.model, stream: !!opts.onToken },
    opts.onProgress,
    opts.signal,
    opts.onToken,
  )
}

/** Free every AI model and stop the worker. */
export function disposeAi(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('AI models unloaded'))
  pending.clear()
}
