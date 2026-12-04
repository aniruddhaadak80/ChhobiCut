/**
 * Vision worker: CLIP image/text embeddings for semantic footage search and an optional small
 * vision-language model (SmolVLM) for the render critic, via transformers.js on WebGPU or WASM.
 * Frames arrive as small RGBA buffers; nothing ever leaves the device.
 */
import {
  AutoModelForVision2Seq,
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  env,
  RawImage,
} from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import type { Device, EngineProgress } from '../engine/types'
import { CLIP_ID, clipDtypes, VLM_ID, vlmDtypes, type VisionProfile } from './models'
import { isVisionRequest, type FrameData, type VisionRequest, type VisionResponse, type VisionResult } from './protocol'

const ctx = self as unknown as {
  postMessage(msg: VisionResponse): void
  onmessage: ((e: MessageEvent<unknown>) => void) | null
}

env.allowLocalModels = false
const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

interface Disposable {
  dispose(): Promise<unknown>
}
type Callable = Disposable & ((inputs: Record<string, unknown>) => Promise<Record<string, { data: Float32Array; dims: number[] }>>)
type Processor = ((...args: unknown[]) => Promise<Record<string, unknown>>) & {
  apply_chat_template(messages: unknown[], opts: Record<string, unknown>): string
  batch_decode(ids: unknown, opts: Record<string, unknown>): string[]
}
type Tokenizer = (texts: string[], opts: Record<string, unknown>) => Record<string, unknown>
type Generator = Disposable & { generate(inputs: Record<string, unknown>): Promise<{ slice(...a: unknown[]): unknown }> }

let clip: { key: string; device: Device; processor: Processor; vision: Callable; text: Callable | null; tokenizer: Tokenizer | null } | null = null
let vlm: { device: Device; processor: Processor; model: Generator } | null = null
let queue: Promise<unknown> = Promise.resolve()

function progress(id: number) {
  return (info: { status: string; progress?: number }) => {
    let p: EngineProgress | null = null
    if (info.status === 'progress_total') p = { stage: 'download', progress: (info.progress ?? 0) / 100 }
    else if (info.status === 'ready') p = { stage: 'load', progress: 1 }
    if (p) ctx.postMessage({ id, type: 'progress', progress: p })
  }
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

async function pickDevice(want: Device): Promise<Device> {
  return want === 'webgpu' && (await hasWebGPU()) ? 'webgpu' : 'wasm'
}

async function getClip(want: Device, profile: VisionProfile, id: number, needText: boolean) {
  const device = await pickDevice(want)
  const key = `${device}:${profile}`
  if (clip?.key !== key) {
    await clip?.vision.dispose().catch(() => undefined)
    await clip?.text?.dispose().catch(() => undefined)
    clip = null
    const d = clipDtypes(device, profile)
    const opts = { device, progress_callback: progress(id) as never }
    const [processor, vision] = await Promise.all([
      AutoProcessor.from_pretrained(CLIP_ID, { progress_callback: progress(id) as never }),
      CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, { ...opts, dtype: d.vision as never }),
    ])
    clip = { key, device, processor: processor as unknown as Processor, vision: vision as unknown as Callable, text: null, tokenizer: null }
  }
  if (needText && !clip.text) {
    const d = clipDtypes(device, profile)
    const [tokenizer, text] = await Promise.all([
      AutoTokenizer.from_pretrained(CLIP_ID, { progress_callback: progress(id) as never }),
      CLIPTextModelWithProjection.from_pretrained(CLIP_ID, { device, dtype: d.text as never, progress_callback: progress(id) as never }),
    ])
    clip.tokenizer = tokenizer as unknown as Tokenizer
    clip.text = text as unknown as Callable
  }
  return clip
}

function rawImage(f: FrameData) {
  return new RawImage(f.data, f.width, f.height, 4)
}

/** L2-normalise each row in place. */
function normalizeRows(data: Float32Array, dim: number): Float32Array {
  for (let r = 0; r < data.length / dim; r++) {
    let s = 0
    for (let i = 0; i < dim; i++) s += data[r * dim + i] ** 2
    const n = Math.sqrt(s) || 1
    for (let i = 0; i < dim; i++) data[r * dim + i] /= n
  }
  return data
}

async function embedImages(req: Extract<VisionRequest, { type: 'embed-images' }>): Promise<VisionResult> {
  const c = await getClip(req.device, req.profile, req.id, false)
  const inputs = await c.processor(req.frames.map(rawImage))
  const { image_embeds } = await c.vision(inputs)
  const dim = image_embeds.dims[image_embeds.dims.length - 1]
  const data = normalizeRows(Float32Array.from(image_embeds.data), dim)
  return { kind: 'embeddings', dim, count: req.frames.length, data, device: c.device }
}

async function embedText(req: Extract<VisionRequest, { type: 'embed-text' }>): Promise<VisionResult> {
  const c = await getClip(req.device, req.profile, req.id, true)
  const inputs = (c.tokenizer as Tokenizer)(req.texts, { padding: true, truncation: true })
  const { text_embeds } = await (c.text as Callable)(inputs)
  const dim = text_embeds.dims[text_embeds.dims.length - 1]
  const data = normalizeRows(Float32Array.from(text_embeds.data), dim)
  return { kind: 'embeddings', dim, count: req.texts.length, data, device: c.device }
}

async function getVlm(want: Device, id: number) {
  const device = await pickDevice(want)
  if (vlm?.device === device) return vlm
  await vlm?.model.dispose().catch(() => undefined)
  vlm = null
  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(VLM_ID, { progress_callback: progress(id) as never }),
    AutoModelForVision2Seq.from_pretrained(VLM_ID, { device, dtype: vlmDtypes(device) as never, progress_callback: progress(id) as never }),
  ])
  vlm = { device, processor: processor as unknown as Processor, model: model as unknown as Generator }
  return vlm
}

async function describe(req: Extract<VisionRequest, { type: 'describe' }>): Promise<VisionResult> {
  const v = await getVlm(req.device, req.id)
  ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'generate', progress: 0 } })
  const messages = [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: req.prompt }] }]
  const text = v.processor.apply_chat_template(messages, { add_generation_prompt: true })
  const inputs = await v.processor(text, [rawImage(req.frame)], { do_image_splitting: false })
  const ids = await v.model.generate({ ...inputs, max_new_tokens: req.maxNewTokens, do_sample: false })
  const promptLen = (inputs.input_ids as { dims: number[] }).dims.at(-1)
  const out = v.processor.batch_decode(ids.slice(null, [promptLen, null]), { skip_special_tokens: true })
  return { kind: 'text', text: (out[0] ?? '').trim(), device: v.device }
}

async function handle(req: VisionRequest): Promise<void> {
  try {
    let result: VisionResult
    if (req.type === 'embed-images') result = await embedImages(req)
    else if (req.type === 'embed-text') result = await embedText(req)
    else if (req.type === 'describe') result = await describe(req)
    else {
      await clip?.vision.dispose().catch(() => undefined)
      await clip?.text?.dispose().catch(() => undefined)
      await vlm?.model.dispose().catch(() => undefined)
      clip = vlm = null
      result = null
    }
    ctx.postMessage({ id: req.id, type: 'ok', result })
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

ctx.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isVisionRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed vision request' })
    return
  }
  queue = queue.then(() => handle(req))
}
