import type { AspectId } from '../render/frame'
import type { ExportFormat } from './types'

export interface ExportOptions {
  /** Length of the short side. */
  resolution: 720 | 1080
  fps: 24 | 30 | 60
  captions: boolean
  engine: 'auto' | 'webcodecs' | 'ffmpeg'
  /** Output container / kind. Defaults to `mp4`. */
  format?: ExportFormat
  /** 0 (smallest file) … 1 (best quality). Defaults to {@link DEFAULT_QUALITY}. */
  quality?: number
  /** Force an output aspect (presets use this); defaults to the project's reframe aspect. */
  aspect?: AspectId
  /**
   * Render in a Web Worker on an OffscreenCanvas when possible (default true). The exporter
   * falls back to the main thread automatically when the worker cannot be used.
   */
  worker?: boolean
  /** Attach Content Credentials: a provenance manifest embedded in MP4 and returned as a sidecar (default true). */
  provenance?: boolean
  /** Burn a small visible "AI-edited" badge into the frames (default false). */
  aiBadge?: boolean
  /** Badge text (localised by the UI; default "AI-edited"). */
  aiBadgeText?: string
}

export const DEFAULT_QUALITY = 0.5

export const DEFAULT_EXPORT: ExportOptions = { resolution: 1080, fps: 30, captions: true, engine: 'auto', format: 'mp4', quality: DEFAULT_QUALITY }

export type ExportPresetId = 'social-30' | 'social-60' | 'square' | 'landscape' | 'gif' | 'overlay'

export interface ExportPreset {
  id: ExportPresetId
  label: string
  description: string
  options: Partial<ExportOptions>
}

export const EXPORT_PRESETS: readonly ExportPreset[] = [
  {
    id: 'social-30',
    label: 'TikTok · Reels · Shorts (30 fps)',
    description: '1080×1920 vertical MP4 at 30 fps',
    options: { format: 'mp4', aspect: '9:16', resolution: 1080, fps: 30, quality: 0.6, captions: true },
  },
  {
    id: 'social-60',
    label: 'TikTok · Reels · Shorts (60 fps)',
    description: '1080×1920 vertical MP4 at 60 fps',
    options: { format: 'mp4', aspect: '9:16', resolution: 1080, fps: 60, quality: 0.6, captions: true },
  },
  {
    id: 'square',
    label: 'Square (feed)',
    description: '1080×1080 MP4 at 30 fps for Instagram / LinkedIn / X feeds',
    options: { format: 'mp4', aspect: '1:1', resolution: 1080, fps: 30, quality: 0.6, captions: true },
  },
  {
    id: 'landscape',
    label: 'Landscape (YouTube)',
    description: '1920×1080 MP4 at 30 fps',
    options: { format: 'mp4', aspect: '16:9', resolution: 1080, fps: 30, quality: 0.6, captions: true },
  },
  {
    id: 'gif',
    label: 'GIF',
    description: 'Small looping GIF (no sound), 15 fps',
    options: { format: 'gif', fps: 30, quality: 0.5, captions: true },
  },
  {
    id: 'overlay',
    label: 'Transparent caption overlay',
    description: 'Captions only on a transparent background (WebM VP9 + alpha) to layer in Premiere, Resolve or CapCut',
    options: { format: 'webm-overlay', fps: 30, quality: 0.6, captions: true },
  },
]

export function applyPreset(base: ExportOptions, id: ExportPresetId): ExportOptions {
  const preset = EXPORT_PRESETS.find((p) => p.id === id)
  if (!preset) throw new Error(`Unknown export preset: ${id}`)
  return { ...base, ...preset.options }
}

export const clampQuality = (q: number | undefined): number => (q == null || !Number.isFinite(q) ? DEFAULT_QUALITY : Math.min(1, Math.max(0, q)))

/**
 * Target video bitrate. Bits per pixel per frame scales from 0.04 (quality 0) to 0.2 (quality 1);
 * quality 0.5 gives 0.12, the previous fixed setting. Frames above 30 fps cost half as much each,
 * since consecutive frames are more alike.
 */
export function videoBitrate(width: number, height: number, fps: number, quality?: number): number {
  const bpp = 0.04 + 0.16 * clampQuality(quality)
  const effFps = fps <= 30 ? fps : 30 + (fps - 30) * 0.5
  return Math.round(width * height * effFps * bpp)
}

export function audioBitrate(quality?: number): number {
  const q = clampQuality(quality)
  return q < 0.35 ? 96_000 : q < 0.7 ? 128_000 : 192_000
}

/** GIFs are kept small: 15 fps, short side 360–600 px depending on quality. */
export const GIF_FPS = 15
export function gifShortSide(quality?: number): number {
  return Math.round((360 + 240 * clampQuality(quality)) / 2) * 2
}

/** x264 CRF for the ffmpeg.wasm fallback (quality 0 → 32, 0.5 → 23, 1 → 16). */
export function x264Crf(quality?: number): number {
  const q = clampQuality(quality)
  return Math.round(q <= 0.5 ? 32 - q * 18 : 23 - (q - 0.5) * 14)
}
