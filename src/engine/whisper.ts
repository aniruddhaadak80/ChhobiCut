/**
 * Whisper inference via transformers.js. Used by the Web Worker in the browser and directly
 * by Node integration tests. Never import this from main-thread code: it pulls in onnxruntime.
 */
import { env, pipeline, Tensor } from '@huggingface/transformers'
import { dtypeFor, MODEL_IDS } from './models'
import type { Device, ModelSize, ProgressCallback, Word } from './types'

/** Structural type of the bits of the ASR pipeline we use (keeps us off library-internal types). */
interface AsrChunk {
  text: string
  timestamp: [number, number | null]
}
interface AsrPipeline {
  (audio: Float32Array, opts: Record<string, unknown>): Promise<{ text: string; chunks?: AsrChunk[] }>
  processor: (audio: Float32Array) => Promise<{ input_features: unknown }>
  model: {
    generation_config: { decoder_start_token_id: number; lang_to_id?: Record<string, number> }
    (inputs: Record<string, unknown>): Promise<{ logits: { data: ArrayLike<number>; dims: number[] } }>
  }
  dispose(): Promise<void>
}

export interface WhisperHandle {
  asr: AsrPipeline
  model: ModelSize
  /** Device actually in use after fallback. `cpu` only in Node. */
  device: Device | 'cpu'
}

env.allowLocalModels = false

/** True when a WebGPU adapter is obtainable in this context. */
export async function hasWebGPU(): Promise<boolean> {
  const gpu = (globalThis.navigator as { gpu?: { requestAdapter(): Promise<unknown> } } | undefined)?.gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

function progressAdapter(onProgress?: ProgressCallback) {
  return (info: { status: string; progress?: number; file?: string }) => {
    if (!onProgress) return
    if (info.status === 'progress_total') onProgress({ stage: 'download', progress: (info.progress ?? 0) / 100 })
    else if (info.status === 'done') onProgress({ stage: 'download', progress: 1, detail: info.file })
    else if (info.status === 'ready') onProgress({ stage: 'load', progress: 1 })
  }
}

async function build(model: ModelSize, device: Device | 'cpu', onProgress?: ProgressCallback): Promise<AsrPipeline> {
  const asr = await pipeline('automatic-speech-recognition', MODEL_IDS[model], {
    device,
    dtype: dtypeFor(device === 'webgpu' ? 'webgpu' : 'wasm') as never,
    progress_callback: progressAdapter(onProgress) as never,
  })
  return asr as unknown as AsrPipeline
}

/**
 * Load Whisper. `webgpu` falls back to `wasm` automatically when WebGPU is missing or the
 * session fails to initialise. Weights are cached by transformers.js in the browser Cache API.
 */
export async function createWhisper(
  model: ModelSize = 'base',
  device: Device | 'cpu' = 'webgpu',
  onProgress?: ProgressCallback,
): Promise<WhisperHandle> {
  let target: Device | 'cpu' = device
  if (target === 'webgpu' && !(await hasWebGPU())) target = 'wasm'
  try {
    return { asr: await build(model, target, onProgress), model, device: target }
  } catch (err) {
    if (target !== 'webgpu') throw err
    onProgress?.({ stage: 'load', progress: 0, detail: 'WebGPU failed, falling back to WASM' })
    return { asr: await build(model, 'wasm', onProgress), model, device: 'wasm' }
  }
}

/** Detect the spoken language from (up to) the first 30 s of 16 kHz audio. */
export async function detectLanguage(h: WhisperHandle, audio: Float32Array): Promise<{ language: string; probability: number }> {
  const cfg = h.asr.model.generation_config
  const langIds = cfg.lang_to_id
  if (!langIds) return { language: 'en', probability: 1 } // English-only checkpoint
  const { input_features } = await h.asr.processor(audio.subarray(0, 30 * 16000))
  const sot = BigInt(cfg.decoder_start_token_id)
  const out = await h.asr.model({ input_features, decoder_input_ids: new Tensor('int64', BigInt64Array.from([sot]), [1, 1]) })
  const vocab = out.logits.dims[out.logits.dims.length - 1]
  const row = out.logits.data
  const base = row.length - vocab // logits of the last (only) position
  const scored = Object.entries(langIds).map(([tok, id]) => ({
    language: /\|([a-z]+)\|/.exec(tok)?.[1] ?? tok,
    logit: Number(row[base + id]),
  }))
  const max = Math.max(...scored.map((s) => s.logit))
  const z = scored.reduce((s, x) => s + Math.exp(x.logit - max), 0)
  const best = scored.reduce((a, b) => (b.logit > a.logit ? b : a))
  return { language: best.language, probability: Math.exp(best.logit - max) / z }
}

/** Peak sample amplitude below which a window is treated as silence and skipped (avoids hallucinations). */
const SILENT_PEAK = 0.01

/**
 * Transcribe one window (≤ 30 s) with word timestamps. Times are shifted by `offsetSec`
 * so they are relative to the whole media.
 */
export async function transcribeWindow(
  h: WhisperHandle,
  audio: Float32Array,
  opts: { language: string; offsetSec?: number; idPrefix?: string },
): Promise<Word[]> {
  let peak = 0
  for (let i = 0; i < audio.length; i++) peak = Math.max(peak, Math.abs(audio[i]))
  if (peak < SILENT_PEAK) return []
  const offset = opts.offsetSec ?? 0
  const winDur = audio.length / 16000
  const result = await h.asr(audio, {
    return_timestamps: 'word',
    language: opts.language,
    task: 'transcribe',
  })
  const words: Word[] = []
  let prevEnd = 0
  for (const c of result.chunks ?? []) {
    const text = c.text.trim()
    if (!text) continue
    const prev = words[words.length - 1]
    // Whisper splits elisions ("J" + "'adore") and stray punctuation into their own chunks: glue them back.
    if (prev && !/^\s/.test(c.text) && /^(['’]|\p{P}+$)/u.test(text)) {
      prev.text += text
      prev.end = round3(offset + Math.min(winDur, Math.max(prev.end - offset, c.timestamp[1] ?? winDur)))
      continue
    }
    const s = Math.min(winDur, Math.max(prevEnd, c.timestamp[0] ?? prevEnd))
    const e = Math.min(winDur, Math.max(s, c.timestamp[1] ?? winDur))
    prevEnd = s
    words.push({
      id: `${opts.idPrefix ?? 'w'}${words.length}`,
      text,
      start: round3(offset + s),
      end: round3(offset + e),
    })
  }
  return words
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000
}
