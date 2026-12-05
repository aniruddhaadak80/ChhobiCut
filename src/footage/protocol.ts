/** Main thread ⇄ embedding worker messages, with strict validation of everything posted in. */
import { findFootageModel } from './models'
import { FOOTAGE_LIMITS } from './types'

export interface RgbaFrame {
  width: number
  height: number
  data: Uint8ClampedArray
}

export type EmbedRequest =
  | { id: number; type: 'images'; model: string; frames: RgbaFrame[]; preferGpu: boolean }
  | { id: number; type: 'texts'; model: string; texts: string[]; preferGpu: boolean }
  | { id: number; type: 'unload' }

export type EmbedResponse =
  | { id: number; type: 'progress'; progress: number }
  | { id: number; type: 'ok'; vectors: Float32Array[]; device: string }
  | { id: number; type: 'unloaded' }
  | { id: number; type: 'error'; message: string }

export const MAX_BATCH = 16
export const MAX_SIDE = 512
export const MAX_TEXTS = 64

function isFrame(f: unknown): f is RgbaFrame {
  if (typeof f !== 'object' || f === null) return false
  const r = f as Record<string, unknown>
  const w = r.width
  const h = r.height
  return (
    typeof w === 'number' &&
    typeof h === 'number' &&
    Number.isInteger(w) &&
    Number.isInteger(h) &&
    w > 0 &&
    h > 0 &&
    w <= MAX_SIDE &&
    h <= MAX_SIDE &&
    r.data instanceof Uint8ClampedArray &&
    r.data.length === w * h * 4
  )
}

export function isEmbedRequest(v: unknown): v is EmbedRequest {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  if (typeof r.id !== 'number' || !Number.isInteger(r.id)) return false
  if (r.type === 'unload') return true
  if (typeof r.model !== 'string' || !findFootageModel(r.model) || typeof r.preferGpu !== 'boolean') return false
  if (r.type === 'images') return Array.isArray(r.frames) && r.frames.length > 0 && r.frames.length <= MAX_BATCH && r.frames.every(isFrame)
  if (r.type === 'texts')
    return (
      Array.isArray(r.texts) &&
      r.texts.length > 0 &&
      r.texts.length <= MAX_TEXTS &&
      r.texts.every((s) => typeof s === 'string' && s.length > 0 && s.length <= FOOTAGE_LIMITS.maxQueryChars)
    )
  return false
}
