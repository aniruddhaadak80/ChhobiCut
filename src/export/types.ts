export interface ExportProgress {
  phase: 'prepare' | 'audio' | 'video' | 'finalize'
  progress: number
  /** Frames rendered per second (video phase). */
  fps?: number
  /** Seconds remaining (video phase). */
  eta?: number
  detail?: string
}

export type ExportProgressFn = (p: ExportProgress) => void

/**
 * - `mp4`: H.264 (VP9 / AV1 fallback) + AAC (Opus fallback), captions burned in.
 * - `gif`: small looping GIF (no audio).
 * - `webm-overlay`: captions only on a transparent background (VP9 + alpha), for layering in an editor.
 */
export type ExportFormat = 'mp4' | 'gif' | 'webm-overlay'

export type EncoderId = 'webcodecs' | 'ffmpeg'

/** Decoded, interleaving-free PCM (one Float32Array per channel). */
export interface AudioPCM {
  channels: Float32Array[]
  sampleRate: number
}

export function abortError(): Error {
  return new DOMException('Export cancelled', 'AbortError')
}

export const MIME: Record<ExportFormat, string> = {
  mp4: 'video/mp4',
  gif: 'image/gif',
  'webm-overlay': 'video/webm',
}

export const EXTENSION: Record<ExportFormat, string> = {
  mp4: 'mp4',
  gif: 'gif',
  'webm-overlay': 'webm',
}
