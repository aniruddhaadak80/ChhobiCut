/**
 * AI tools worker: on-device translation (Opus-MT / NLLB-200) and an optional small instruct
 * LLM, via transformers.js. Separate from the Whisper worker so neither blocks the other
 * and each can be freed independently.
 */
import { env, pipeline, TextStreamer } from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import type { Device, EngineProgress } from '../engine/types'
import { isBrowserLlm, LLM_ID, llmDtype, TRANSLATION_DTYPE } from './models'
import { isIdRequest, isRecord, isStringArray } from '../lib/worker-message'
import type { AiRequest, AiResponse, ChatMessage } from './protocol'
import type { TranslationModel } from './translate'

const ctx = self as unknown as {
  postMessage(msg: AiResponse): void
  onmessage: ((e: MessageEvent<AiRequest>) => void) | null
}

env.allowLocalModels = false
const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

interface Disposable {
  dispose(): Promise<void>
}
type Translator = Disposable & ((texts: string[], opts?: Record<string, unknown>) => Promise<{ translation_text: string }[]>)
type Generator = Disposable &
  ((messages: ChatMessage[], opts?: Record<string, unknown>) => Promise<{ generated_text: string | ChatMessage[] }[]>)

let translator: { key: string; pipe: Translator } | null = null
let generator: { device: Device; model: string; pipe: Generator } | null = null
let queue: Promise<unknown> = Promise.resolve()

function progress(id: number, stage: string) {
  return (info: { status: string; progress?: number; file?: string }) => {
    let p: EngineProgress | null = null
    if (info.status === 'progress_total') p = { stage, progress: (info.progress ?? 0) / 100 }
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

async function getTranslator(model: TranslationModel, id: number): Promise<Translator> {
  if (translator?.key === model.id) return translator.pipe
  await translator?.pipe.dispose().catch(() => undefined)
  translator = null
  const pipe = (await pipeline('translation', model.id, {
    device: 'wasm',
    dtype: TRANSLATION_DTYPE as never,
    progress_callback: progress(id, 'download') as never,
  })) as unknown as Translator
  translator = { key: model.id, pipe }
  return pipe
}

async function getGenerator(device: Device, id: number, model = LLM_ID): Promise<{ device: Device; model: string; pipe: Generator }> {
  const want: Device = device === 'webgpu' && (await hasWebGPU()) ? 'webgpu' : 'wasm'
  if (generator?.device === want && generator.model === model) return generator
  await generator?.pipe.dispose().catch(() => undefined)
  generator = null
  const pipe = (await pipeline('text-generation', model, {
    device: want,
    dtype: llmDtype(want) as never,
    progress_callback: progress(id, 'download') as never,
  })) as unknown as Generator
  generator = { device: want, model, pipe }
  return generator
}

async function translate(req: Extract<AiRequest, { type: 'translate' }>): Promise<string[]> {
  const pipe = await getTranslator(req.model, req.id)
  const opts: Record<string, unknown> = { max_new_tokens: 256 }
  if (req.model.kind === 'nllb') Object.assign(opts, { src_lang: req.model.src, tgt_lang: req.model.tgt })
  // One sentence per call: batched (padded) Marian/NLLB decoding at q8 produces trailing garbage.
  const out: string[] = []
  for (let i = 0; i < req.texts.length; i++) {
    const res = await pipe([req.texts[i]], opts)
    out.push(res[0]?.translation_text ?? '')
    ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'translate', progress: (i + 1) / req.texts.length } })
  }
  return out
}

async function generate(req: Extract<AiRequest, { type: 'generate' }>): Promise<string> {
  const { pipe } = await getGenerator(req.device, req.id, req.model ?? LLM_ID)
  ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'generate', progress: 0 } })
  const opts: Record<string, unknown> = { max_new_tokens: req.maxNewTokens, do_sample: false }
  const tokenizer = (pipe as unknown as { tokenizer?: unknown }).tokenizer
  if (req.stream && tokenizer) {
    opts.streamer = new TextStreamer(tokenizer as never, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: (text: string) => {
        if (text) ctx.postMessage({ id: req.id, type: 'token', text })
      },
    })
  }
  const res = await pipe(req.messages, opts)
  const g = res[0]?.generated_text
  if (typeof g === 'string') return g
  return g?.[g.length - 1]?.content ?? ''
}

async function handle(req: AiRequest): Promise<void> {
  try {
    let result: string[] | string | null
    if (req.type === 'translate') result = await translate(req)
    else if (req.type === 'generate') result = await generate(req)
    else {
      await translator?.pipe.dispose().catch(() => undefined)
      await generator?.pipe.dispose().catch(() => undefined)
      translator = generator = null
      result = null
    }
    ctx.postMessage({ id: req.id, type: 'ok', result })
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

const ROLES: readonly string[] = ['system', 'user', 'assistant']

function isTranslationModel(v: unknown): v is TranslationModel {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.sizeMB !== 'number') return false
  if (v.kind === 'opus') return true
  return v.kind === 'nllb' && typeof v.src === 'string' && typeof v.tgt === 'string'
}

function isChatMessages(v: unknown): v is ChatMessage[] {
  return Array.isArray(v) && v.every((m) => isRecord(m) && typeof m.role === 'string' && ROLES.includes(m.role) && typeof m.content === 'string')
}

/** Accept only the request shapes in ./protocol. */
function isAiRequest(v: unknown): v is AiRequest {
  if (!isIdRequest(v, ['translate', 'generate', 'unload'] as const)) return false
  if (v.type === 'unload') return true
  if (v.type === 'translate') return isTranslationModel(v.model) && isStringArray(v.texts)
  return (
    (v.device === 'webgpu' || v.device === 'wasm') &&
    isChatMessages(v.messages) &&
    typeof v.maxNewTokens === 'number' &&
    Number.isFinite(v.maxNewTokens) &&
    (v.model === undefined || isBrowserLlm(v.model)) &&
    (v.stream === undefined || typeof v.stream === 'boolean')
  )
}

ctx.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isAiRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed AI request' })
    return
  }
  queue = queue.then(() => handle(req))
}
