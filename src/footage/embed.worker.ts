/**
 * Footage embedding worker: CLIP / SigLIP on-device via transformers.js (WebGPU, else WASM).
 * Frames arrive as small RGBA buffers; nothing leaves the device. Messages are validated
 * (`isEmbedRequest`) and only same-origin senders are accepted.
 */
import * as transformers from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { loadEmbedder, type EmbedDevice, type Embedder, type TransformersLike } from './embed'
import { isEmbedRequest, type EmbedRequest, type EmbedResponse } from './protocol'

const ctx = self as unknown as { postMessage(msg: EmbedResponse, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null }

transformers.env.allowLocalModels = false
const onnxWasm = transformers.env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

let loaded: { model: string; embedder: Embedder } | null = null
let queue: Promise<unknown> = Promise.resolve()

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

async function handle(req: EmbedRequest): Promise<void> {
  try {
    if (req.type === 'unload') {
      await loaded?.embedder.dispose()
      loaded = null
      ctx.postMessage({ id: req.id, type: 'unloaded' })
      return
    }
    if (loaded?.model !== req.model) {
      await loaded?.embedder.dispose()
      loaded = null
      const devices: EmbedDevice[] = req.preferGpu && (await hasWebGPU()) ? ['webgpu', 'wasm'] : ['wasm']
      const embedder = await loadEmbedder(transformers as unknown as TransformersLike, req.model, devices, (p) => ctx.postMessage({ id: req.id, type: 'progress', progress: p }))
      loaded = { model: req.model, embedder }
    }
    const vectors = req.type === 'images' ? await loaded.embedder.images(req.frames) : await loaded.embedder.texts(req.texts)
    ctx.postMessage({ id: req.id, type: 'ok', vectors, device: loaded.embedder.device }, vectors.map((v) => v.buffer as ArrayBuffer))
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

ctx.onmessage = (e: MessageEvent) => {
  if (e.origin !== '' && e.origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isEmbedRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed embedding request' })
    return
  }
  queue = queue.then(() => handle(req))
}
