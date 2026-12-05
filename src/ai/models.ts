/**
 * On-device models used by the AI tools. Nothing here is downloaded until the user runs the
 * matching feature; weights are then cached by the browser (and the PWA's hub cache rule).
 */
import type { Device } from '../engine/types'

/** Small instruct LLM for optional clip re-ranking and metadata (opt-in). */
export const LLM_ID = 'onnx-community/Qwen2.5-0.5B-Instruct'

/** One-time download in MB per device (model file only; tokenizer/config are < 10 MB). */
export const LLM_SIZE_MB: Record<Device, number> = { webgpu: 483, wasm: 512 }

/**
 * In-browser instruct LLMs the chat agent can run (all Apache-2.0, ONNX exports on the Hugging
 * Face hub). Sizes are the q4f16 (WebGPU) / q8 (WASM) model files. `lowEnd` models are safe on
 * 4 GB phones; the 1.5B is offered only with WebGPU.
 */
export interface BrowserLlm {
  id: string
  label: string
  sizeMB: Record<Device, number>
  lowEnd: boolean
  webgpuOnly?: boolean
}

export const BROWSER_LLMS: readonly BrowserLlm[] = [
  { id: 'HuggingFaceTB/SmolLM2-360M-Instruct', label: 'SmolLM2 360M', sizeMB: { webgpu: 273, wasm: 365 }, lowEnd: true },
  { id: LLM_ID, label: 'Qwen2.5 0.5B', sizeMB: LLM_SIZE_MB, lowEnd: true },
  { id: 'onnx-community/Qwen3-0.6B-ONNX', label: 'Qwen3 0.6B', sizeMB: { webgpu: 570, wasm: 618 }, lowEnd: false },
  { id: 'onnx-community/Qwen2.5-1.5B-Instruct', label: 'Qwen2.5 1.5B', sizeMB: { webgpu: 1222, wasm: 1579 }, lowEnd: false, webgpuOnly: true },
]

export function isBrowserLlm(id: unknown): id is string {
  return typeof id === 'string' && BROWSER_LLMS.some((m) => m.id === id)
}

/** q4f16 is fast on WebGPU; q8 is the best size/speed trade-off on WASM. */
export function llmDtype(device: Device): string {
  return device === 'webgpu' ? 'q4f16' : 'q8'
}

/** Translation models always run q8 on WASM: small encoder-decoders gain little from WebGPU. */
export const TRANSLATION_DTYPE = 'q8'
