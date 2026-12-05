/**
 * In-browser vision-language model (Florence-2 base, MIT) via transformers.js. Lazy: created on
 * the first describe call, weights cached by the browser. Only RGBA pixels of single frames come
 * in; nothing leaves the device.
 */
import { AutoProcessor, AutoTokenizer, env, Florence2ForConditionalGeneration, RawImage } from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { isIdRequest, isRecord } from '../lib/worker-message'
import { VLM_ID, type VisionRequest, type VisionResponse, VLM_TASKS } from './protocol'

const ctx = self as unknown as { postMessage(msg: VisionResponse): void; onmessage: ((e: MessageEvent<unknown>) => void) | null }

env.allowLocalModels = false
const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

type Loaded = { model: unknown; processor: unknown; tokenizer: unknown; device: string }
let loaded: Promise<Loaded> | null = null

function load(id: number, device: 'webgpu' | 'wasm'): Promise<Loaded> {
  loaded ??= (async () => {
    const progress_callback = (info: { status: string; progress?: number }) => {
      if (info.status === 'progress_total') ctx.postMessage({ id, type: 'progress', progress: { stage: 'download', progress: (info.progress ?? 0) / 100 } })
    }
    const model = await Florence2ForConditionalGeneration.from_pretrained(VLM_ID, {
      dtype: { embed_tokens: 'fp16', vision_encoder: 'fp16', encoder_model: 'q4', decoder_model_merged: 'q4' } as never,
      device,
      progress_callback: progress_callback as never,
    })
    const processor = await AutoProcessor.from_pretrained(VLM_ID)
    const tokenizer = await AutoTokenizer.from_pretrained(VLM_ID)
    return { model, processor, tokenizer, device }
  })()
  loaded.catch(() => (loaded = null))
  return loaded
}

async function describe(req: Extract<VisionRequest, { type: 'describe' }>): Promise<string> {
  const { model, processor, tokenizer } = await load(req.id, req.device)
  const image = new RawImage(new Uint8ClampedArray(req.data), req.width, req.height, 4)
  const p = processor as { construct_prompts(t: string): string[]; (img: unknown): Promise<Record<string, unknown>>; post_process_generation(text: string, task: string, size: unknown): Record<string, unknown> }
  const tok = tokenizer as { (t: string[]): Record<string, unknown>; batch_decode(ids: unknown, o: unknown): string[] }
  const prompts = p.construct_prompts(req.task)
  const text = tok(prompts)
  const vision = await p(image)
  const ids = await (model as { generate(o: unknown): Promise<unknown> }).generate({ ...text, ...vision, max_new_tokens: 96 })
  const raw = tok.batch_decode(ids, { skip_special_tokens: false })[0] ?? ''
  const out = p.post_process_generation(raw, req.task, (image as { size: unknown }).size)[req.task]
  return typeof out === 'string' ? out.trim() : JSON.stringify(out)
}

function isVisionRequest(v: unknown): v is VisionRequest {
  if (!isIdRequest(v, ['describe', 'unload'] as const)) return false
  if (v.type === 'unload') return true
  return (
    (v.device === 'webgpu' || v.device === 'wasm') &&
    typeof v.task === 'string' &&
    (VLM_TASKS as readonly string[]).includes(v.task) &&
    Number.isInteger(v.width) &&
    Number.isInteger(v.height) &&
    (v.width as number) > 0 &&
    (v.height as number) > 0 &&
    (v.width as number) * (v.height as number) <= 1024 * 1024 &&
    v.data instanceof ArrayBuffer &&
    v.data.byteLength === (v.width as number) * (v.height as number) * 4
  )
}

ctx.onmessage = async (e: MessageEvent<unknown>) => {
  // Dedicated workers only hear their creator; still refuse any message from another origin.
  if (e.origin !== '' && e.origin !== self.location.origin) return
  const msg = e.data
  if (!isVisionRequest(msg)) {
    if (isRecord(msg) && typeof msg.id === 'number') ctx.postMessage({ id: msg.id, type: 'error', message: 'invalid request' })
    return
  }
  try {
    if (msg.type === 'unload') {
      loaded = null
      ctx.postMessage({ id: msg.id, type: 'ok', result: '' })
      return
    }
    ctx.postMessage({ id: msg.id, type: 'ok', result: await describe(msg) })
  } catch (err) {
    ctx.postMessage({ id: msg.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
