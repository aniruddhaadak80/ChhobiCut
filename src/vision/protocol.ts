/** Messages between the main thread and the vision worker (./worker.ts). */
import type { EngineProgress } from '../engine/types'

/** Florence-2 base (MIT), ONNX export for transformers.js. ~270 MB at q4/fp16. */
export const VLM_ID = 'onnx-community/Florence-2-base-ft'
export const VLM_SIZE_MB = 270
export const VLM_TASKS = ['<CAPTION>', '<DETAILED_CAPTION>', '<MORE_DETAILED_CAPTION>'] as const
export type VlmTask = (typeof VLM_TASKS)[number]

export type VisionRequest =
  | { id: number; type: 'describe'; device: 'webgpu' | 'wasm'; task: VlmTask; width: number; height: number; data: ArrayBuffer }
  | { id: number; type: 'unload' }

export type VisionResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  | { id: number; type: 'ok'; result: string }
  | { id: number; type: 'error'; message: string }

/** Florence-2 takes task tokens, not free prompts: map a prompt to the closest task. */
export function taskFor(prompt: string): VlmTask {
  return /detail/i.test(prompt) ? '<MORE_DETAILED_CAPTION>' : /review|problem/i.test(prompt) ? '<DETAILED_CAPTION>' : '<CAPTION>'
}
