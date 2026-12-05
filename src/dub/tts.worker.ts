/**
 * TTS worker: synthesises dub lines on-device with transformers.js. Only voices from the
 * catalogue can be loaded (the id is looked up, never trusted as a URL).
 */
import { env, pipeline } from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { isTtsRequest, type TtsRequest, type TtsResponse } from './protocol'
import { loadVoice, speak, type LoadedVoice, type PipelineFactory, type TtsDevice } from './tts'
import { findVoice } from './voices'

const ctx = self as unknown as { postMessage(msg: TtsResponse, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null }

env.allowLocalModels = false
const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

let loaded: LoadedVoice | null = null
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

async function handle(req: TtsRequest): Promise<void> {
  try {
    if (req.type === 'unload') {
      await loaded?.pipe.dispose?.().catch(() => undefined)
      loaded = null
      ctx.postMessage({ id: req.id, type: 'unloaded' })
      return
    }
    const voice = findVoice(req.voiceId)
    if (!voice) throw new Error('Unknown voice')
    if (loaded?.voice.id !== voice.id) {
      await loaded?.pipe.dispose?.().catch(() => undefined)
      loaded = null
      const devices: TtsDevice[] = req.preferGpu && (await hasWebGPU()) ? ['webgpu', 'wasm'] : ['wasm']
      loaded = await loadVoice(pipeline as unknown as PipelineFactory, voice, devices, (p) => ctx.postMessage({ id: req.id, type: 'progress', progress: p }))
    }
    const r = await speak(loaded, req.text)
    ctx.postMessage({ id: req.id, type: 'ok', audio: r.audio, sampleRate: r.sampleRate, device: loaded.device }, [r.audio.buffer])
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

ctx.onmessage = (e: MessageEvent) => {
  if (e.origin !== '' && e.origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isTtsRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed TTS request' })
    return
  }
  queue = queue.then(() => handle(req))
}
