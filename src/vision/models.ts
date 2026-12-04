/**
 * Vision models and the low-end profile. Nothing downloads until a feature is used; weights are
 * cached by the browser (and the PWA's Hugging Face cache rule) after the first run.
 *
 * | use               | model                                  | licence    | size (one-time)          |
 * |-------------------|----------------------------------------|------------|--------------------------|
 * | footage search    | Xenova/clip-vit-base-patch32 (OpenAI)  | MIT        | ~125 MB GPU / ~150 MB CPU |
 * | render critic     | HuggingFaceTB/SmolVLM-256M-Instruct    | Apache-2.0 | ~200 MB (opt-in)          |
 * | shots, highlights | none (signal processing)               |            | 0                         |
 * | subject reframe   | MediaPipe BlazeFace (self-hosted)      | Apache-2.0 | ~0.2 MB + runtime         |
 */
import type { Device } from '../engine/types'

export const CLIP_ID = 'Xenova/clip-vit-base-patch32'
export const VLM_ID = 'HuggingFaceTB/SmolVLM-256M-Instruct'

export type VisionProfile = 'standard' | 'low'

/** Per-file dtypes for the CLIP towers by device and profile. */
export function clipDtypes(device: Device, profile: VisionProfile): { vision: string; text: string } {
  if (device === 'webgpu' && profile === 'standard') return { vision: 'q4f16', text: 'q4f16' }
  if (profile === 'low') return { vision: 'q4', text: 'int8' }
  return { vision: 'q8', text: 'q8' }
}

/** Approximate one-time download (MB) for the CLIP towers. */
export function clipSizeMB(device: Device, profile: VisionProfile): number {
  const d = clipDtypes(device, profile)
  const vision: Record<string, number> = { q4f16: 53, q4: 64, q8: 89 }
  const text: Record<string, number> = { q4f16: 73, int8: 64, q8: 65 }
  return (vision[d.vision] ?? 89) + (text[d.text] ?? 65)
}

/** SmolVLM per-part dtypes (q4 everywhere keeps it ~200 MB and runs on WASM too). */
export function vlmDtypes(device: Device): Record<string, string> {
  return device === 'webgpu'
    ? { embed_tokens: 'fp16', vision_encoder: 'q4', decoder_model_merged: 'q4' }
    : { embed_tokens: 'int8', vision_encoder: 'q4', decoder_model_merged: 'q4' }
}

export function vlmSizeMB(device: Device): number {
  return device === 'webgpu' ? 57 + 64 + 87 : 28 + 64 + 87
}

/** Sampling plan per profile: frames per second for analysis, and the cap on indexed frames. */
export interface SamplingPlan {
  /** Frames per second for shots / motion / subjects. */
  fps: number
  /** Seconds between frames embedded for search (CLIP is the expensive part). */
  embedEvery: number
  /** Hard cap on embedded frames per media item. */
  maxEmbeds: number
  /** Long side of the analysis frame in pixels. */
  size: number
}

export function samplingPlan(profile: VisionProfile, duration: number): SamplingPlan {
  const base = profile === 'low' ? { fps: 2, embedEvery: 3, maxEmbeds: 200, size: 160 } : { fps: 4, embedEvery: 1, maxEmbeds: 900, size: 224 }
  // Very long media: keep the pass bounded (~2400 analysis frames, maxEmbeds embeddings).
  const fps = Math.min(base.fps, Math.max(0.5, 2400 / Math.max(1, duration)))
  const embedEvery = Math.max(base.embedEvery, duration / base.maxEmbeds)
  return { ...base, fps, embedEvery }
}

/**
 * Low-end detection: ≤ 4 GB RAM, ≤ 4 cores, Save-Data, or the user's explicit choice.
 * `navigator.deviceMemory` is Chromium-only; elsewhere we go by cores.
 */
export function detectProfile(nav: { deviceMemory?: number; hardwareConcurrency?: number; connection?: { saveData?: boolean } } | undefined): VisionProfile {
  if (!nav) return 'standard'
  if (nav.connection?.saveData) return 'low'
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) return 'low'
  if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4 && nav.deviceMemory === undefined) return 'low'
  return 'standard'
}
