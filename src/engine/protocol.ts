import type { Device, EngineProgress, ModelSize, Word } from './types'

/** Messages main thread -> worker. */
export type WorkerRequest =
  | { id: number; type: 'load'; model: ModelSize; device: Device }
  | { id: number; type: 'detect'; audio: Float32Array }
  | { id: number; type: 'transcribe'; audio: Float32Array; language: string; offsetSec: number }

export interface LoadResult {
  model: ModelSize
  device: Device
}
export interface DetectResult {
  language: string
  probability: number
}

/** Messages worker -> main thread. */
export type WorkerResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  | { id: number; type: 'ok'; result: LoadResult | DetectResult | Word[] }
  | { id: number; type: 'error'; message: string }
