/** Main-thread client for the TTS worker (created lazily on the first dub). */
import type { SynthResult } from './pipeline'
import type { TtsRequest, TtsResponse } from './protocol'
import type { Voice } from './voices'

type Pending = { resolve: (v: SynthResult) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-tts' })
  worker.onmessage = (e: MessageEvent<TtsResponse>) => {
    const m = e.data
    const p = pending.get(m.id)
    if (!p) return
    if (m.type === 'progress') return p.onProgress?.(m.progress)
    pending.delete(m.id)
    if (m.type === 'ok') p.resolve({ audio: m.audio, sampleRate: m.sampleRate })
    else if (m.type === 'error') p.reject(new Error(m.message))
  }
  worker.onerror = (e) => {
    const err = new Error(e.message || 'Voice worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    disposeTts()
  }
  return worker
}

export function speakInWorker(text: string, voice: Voice, opts: { preferGpu?: boolean; onDownload?: (p: number) => void; signal?: AbortSignal } = {}): Promise<SynthResult> {
  if (opts.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  const id = nextId++
  return new Promise<SynthResult>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: opts.onDownload })
    opts.signal?.addEventListener(
      'abort',
      () => {
        pending.delete(id)
        disposeTts()
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    const msg: TtsRequest = { id, type: 'speak', voiceId: voice.id, text: text.slice(0, 2000), preferGpu: opts.preferGpu ?? true }
    getWorker().postMessage(msg)
  })
}

export function disposeTts(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('Voice model unloaded'))
  pending.clear()
}
