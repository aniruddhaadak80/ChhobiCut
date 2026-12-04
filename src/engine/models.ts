import type { Device, ModelSize } from './types'

/** Whisper checkpoints exported with cross-attention outputs (needed for word timestamps). */
export const MODEL_IDS: Record<ModelSize, string> = {
  tiny: 'onnx-community/whisper-tiny_timestamped',
  base: 'onnx-community/whisper-base_timestamped',
  small: 'onnx-community/whisper-small_timestamped',
}

/**
 * One-time download size in MB per model/device with the dtypes below
 * (encoder + merged decoder, from the Hugging Face file listing, Dec 2026).
 */
export const MODEL_SIZE_MB: Record<ModelSize, Record<Device, number>> = {
  tiny: { webgpu: 120, wasm: 41 },
  base: { webgpu: 206, wasm: 77 },
  small: { webgpu: 586, wasm: 249 },
}

/** Quantisation per device: fp32 encoder is required for accuracy on WebGPU; q8 is fastest on WASM. */
export function dtypeFor(device: Device): Record<string, string> {
  return device === 'webgpu'
    ? { encoder_model: 'fp32', decoder_model_merged: 'q4' }
    : { encoder_model: 'q8', decoder_model_merged: 'q8' }
}
