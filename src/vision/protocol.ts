import type { Device, EngineProgress } from '../engine/types'
import { isIdRequest, isRecord, isStringArray } from '../lib/worker-message'
import type { VisionProfile } from './models'

/** A small RGBA frame sent to the vision worker (buffer is transferred). */
export interface FrameData {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** Main thread -> vision worker. */
export type VisionRequest =
  | { id: number; type: 'embed-images'; device: Device; profile: VisionProfile; frames: FrameData[] }
  | { id: number; type: 'embed-text'; device: Device; profile: VisionProfile; texts: string[] }
  | { id: number; type: 'describe'; device: Device; frame: FrameData; prompt: string; maxNewTokens: number }
  | { id: number; type: 'unload' }

export type VisionResult =
  /** Unit-length embeddings, row-major (`count * dim`). */
  | { kind: 'embeddings'; dim: number; count: number; data: Float32Array; device: Device }
  | { kind: 'text'; text: string; device: Device }
  | null

/** Vision worker -> main thread. */
export type VisionResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  | { id: number; type: 'ok'; result: VisionResult }
  | { id: number; type: 'error'; message: string }

const MAX_SIDE = 1024
const MAX_FRAMES = 64

export function isFrameData(v: unknown): v is FrameData {
  if (!isRecord(v)) return false
  const { width, height, data } = v
  return (
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= MAX_SIDE &&
    height <= MAX_SIDE &&
    data instanceof Uint8ClampedArray &&
    data.length === width * height * 4
  )
}

const isDevice = (v: unknown) => v === 'webgpu' || v === 'wasm'
const isProfile = (v: unknown) => v === 'standard' || v === 'low'

/** Accept only the request shapes above (sizes bounded so a bad message cannot exhaust memory). */
export function isVisionRequest(v: unknown): v is VisionRequest {
  if (!isIdRequest(v, ['embed-images', 'embed-text', 'describe', 'unload'] as const)) return false
  if (v.type === 'unload') return true
  if (!isDevice(v.device)) return false
  if (v.type === 'embed-images') return isProfile(v.profile) && Array.isArray(v.frames) && v.frames.length > 0 && v.frames.length <= MAX_FRAMES && v.frames.every(isFrameData)
  if (v.type === 'embed-text') return isProfile(v.profile) && isStringArray(v.texts) && v.texts.length > 0 && v.texts.length <= 16 && v.texts.every((t) => t.length <= 300)
  return (
    isFrameData(v.frame) &&
    typeof v.prompt === 'string' &&
    v.prompt.length <= 500 &&
    typeof v.maxNewTokens === 'number' &&
    Number.isFinite(v.maxNewTokens) &&
    v.maxNewTokens > 0 &&
    v.maxNewTokens <= 256
  )
}
