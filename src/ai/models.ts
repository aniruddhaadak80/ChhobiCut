/**
 * On-device models used by the AI tools. Nothing here is downloaded until the user runs the
 * matching feature; weights are then cached by the browser (and the PWA's hub cache rule).
 */
import type { Device } from '../engine/types'

/** Small instruct LLM for optional clip re-ranking and metadata (opt-in). */
export const LLM_ID = 'onnx-community/Qwen2.5-0.5B-Instruct'

/** One-time download in MB per device (model file only; tokenizer/config are < 10 MB). */
export const LLM_SIZE_MB: Record<Device, number> = { webgpu: 483, wasm: 512 }

/** q4f16 is fast on WebGPU; q8 is the best size/speed trade-off on WASM. */
export function llmDtype(device: Device): string {
  return device === 'webgpu' ? 'q4f16' : 'q8'
}

/** Translation models always run q8 on WASM: small encoder-decoders gain little from WebGPU. */
export const TRANSLATION_DTYPE = 'q8'
