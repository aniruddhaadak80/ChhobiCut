import { env } from '@huggingface/transformers'
// Self-host the ONNX Runtime WASM build (bundled by Vite) instead of transformers.js' jsDelivr
// default, so the app keeps working offline and makes no third-party requests besides model weights.
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { isIdRequest } from '../lib/worker-message'
import type { WorkerRequest, WorkerResponse } from './protocol'
import type { ModelSize } from './types'
import { createWhisper, detectLanguage, transcribeWindow, type WhisperHandle } from './whisper'

const ctx = self as unknown as {
  postMessage(msg: WorkerResponse): void
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null
}

const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

let handle: WhisperHandle | null = null
let loading: Promise<WhisperHandle> | null = null
let loadedKey = ''
// Requests run one at a time; the ONNX session is not re-entrant.
let queue: Promise<unknown> = Promise.resolve()

async function ensure(model: ModelSize, device: 'webgpu' | 'wasm', id: number): Promise<WhisperHandle> {
  const key = `${model}:${device}`
  if (handle && loadedKey === key) return handle
  if (loading && loadedKey === key) return loading
  if (handle) await handle.asr.dispose().catch(() => undefined)
  handle = null
  loadedKey = key
  loading = createWhisper(model, device, (progress) => ctx.postMessage({ id, type: 'progress', progress }))
  try {
    handle = await loading
    return handle
  } finally {
    loading = null
  }
}

async function handleRequest(req: WorkerRequest): Promise<void> {
  try {
    switch (req.type) {
      case 'load': {
        const h = await ensure(req.model, req.device, req.id)
        ctx.postMessage({ id: req.id, type: 'ok', result: { model: h.model, device: h.device === 'webgpu' ? 'webgpu' : 'wasm' } })
        break
      }
      case 'detect': {
        if (!handle) throw new Error('Engine not loaded')
        ctx.postMessage({ id: req.id, type: 'ok', result: await detectLanguage(handle, req.audio) })
        break
      }
      case 'transcribe': {
        if (!handle) throw new Error('Engine not loaded')
        const words = await transcribeWindow(handle, req.audio, { language: req.language, offsetSec: req.offsetSec })
        ctx.postMessage({ id: req.id, type: 'ok', result: words })
        break
      }
    }
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

const MODELS: readonly string[] = ['tiny', 'base', 'small']
const DEVICES: readonly string[] = ['webgpu', 'wasm']

/** Accept only the request shapes in ./protocol. */
function isWorkerRequest(v: unknown): v is WorkerRequest {
  if (!isIdRequest(v, ['load', 'detect', 'transcribe'] as const)) return false
  if (v.type === 'load') return typeof v.model === 'string' && MODELS.includes(v.model) && typeof v.device === 'string' && DEVICES.includes(v.device)
  if (!(v.audio instanceof Float32Array)) return false
  if (v.type === 'detect') return true
  return typeof v.language === 'string' && typeof v.offsetSec === 'number' && Number.isFinite(v.offsetSec)
}

ctx.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isWorkerRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed engine request' })
    return
  }
  queue = queue.then(() => handleRequest(req))
}
