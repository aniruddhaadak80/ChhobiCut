/**
 * Embedding models for footage search. Only ids from this list are ever loaded (the worker
 * looks the id up, it never trusts a URL). Both are permissively licensed (MIT / Apache-2.0),
 * downloaded once on opt-in from the Hugging Face hub and cached by the browser.
 */
export interface FootageModel {
  id: string
  label: string
  licence: string
  /** Approximate one-time download (vision + text towers, quantised), MB. */
  sizeMB: number
  dim: number
  /** Safe on 4 GB RAM devices. */
  lowEnd: boolean
}

export const FOOTAGE_MODELS: readonly FootageModel[] = [
  { id: 'Xenova/clip-vit-base-patch32', label: 'CLIP ViT-B/32', licence: 'MIT', sizeMB: 150, dim: 512, lowEnd: true },
  { id: 'Xenova/siglip-base-patch16-224', label: 'SigLIP B/16', licence: 'Apache-2.0', sizeMB: 210, dim: 768, lowEnd: false },
]

export const DEFAULT_FOOTAGE_MODEL = FOOTAGE_MODELS[0].id

export function findFootageModel(id: string): FootageModel | undefined {
  return FOOTAGE_MODELS.find((m) => m.id === id)
}
