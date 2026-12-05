/** Main thread ⇄ TTS worker messages. */
export type TtsRequest =
  | { id: number; type: 'speak'; voiceId: string; text: string; preferGpu: boolean }
  | { id: number; type: 'unload' }

export type TtsResponse =
  | { id: number; type: 'progress'; progress: number }
  | { id: number; type: 'ok'; audio: Float32Array; sampleRate: number; device: string }
  | { id: number; type: 'unloaded' }
  | { id: number; type: 'error'; message: string }

const MAX_TEXT = 2000

/** Strict validation of anything posted to the worker. */
export function isTtsRequest(v: unknown): v is TtsRequest {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  if (typeof r.id !== 'number' || !Number.isInteger(r.id)) return false
  if (r.type === 'unload') return true
  return (
    r.type === 'speak' &&
    typeof r.voiceId === 'string' &&
    r.voiceId.length <= 200 &&
    typeof r.text === 'string' &&
    r.text.length > 0 &&
    r.text.length <= MAX_TEXT &&
    typeof r.preferGpu === 'boolean'
  )
}
